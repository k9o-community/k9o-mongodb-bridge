import { describe, expect, test, beforeEach } from "bun:test";
import { install, addConflictPolicy, handleCdcTick, runWriteBack, resetAll } from "../src/main.ts";
import { ExplicitMergeUnsupportedError, UnknownConflictStrategyError } from "../src/shared/index.ts";
import type { TableMapping } from "../src/schema-mapper.ts";
import type { MongoCdcEnvelope } from "../src/cdc.ts";
import { extractMongoPosition } from "../src/cdc.ts";

const mapping: TableMapping = {
  bridgeId: "b1",
  collectionSlug: "users",
  vendorTableFqn: "myapp.users",
  columns: [
    { vendorColumn: "_id", vendorType: "objectId", k9oField: "id", nullable: false },
    { vendorColumn: "name", vendorType: "string", k9oField: "name", nullable: false },
  ],
  primaryKey: ["_id"],
};

const config = {
  bridgeId: "b1",
  connectionString: "mongodb+srv://u:p@cluster0.mongo.net/myapp",
  authMechanism: "SCRAM-SHA-256" as const,
  databaseName: "myapp",
  topology: "replica_set" as const,
};

const env = (op: "c" | "u" | "d", pos: number, tx: string | undefined): MongoCdcEnvelope => ({
  op,
  source: { resumeToken: `TOKEN_${pos}`, clusterTime: `1700000000:${pos}`, tsMs: 1700000000000, db: "myapp", namespace: "myapp.users", ...(tx !== undefined ? { txId: tx } : {}) },
  before: null,
  after: { _id: "1", name: "x" },
  updatedFields: null,
  removedFields: null,
  receivedAtMs: 1700000001000,
});

const FQN = "myapp.users";

const updateReq = (document: Record<string, unknown>, vendorPreImage: Record<string, unknown> | null) => ({
  op: "update" as const,
  vendorTargetFqn: FQN,
  mapping,
  document,
  primaryKeyValues: { id: 5 },
  vendorPreImage,
  actorRole: "PROJECT_END_USER",
  endUserId: "u1",
});

describe("runWriteBack applies the policy registered with addConflictPolicy", () => {
  beforeEach(() => resetAll());

  test("a registered vector_clock policy lets the newer vendor row win", () => {
    install(config, [mapping]);
    addConflictPolicy("b1", FQN, { strategy: "vector_clock", stackTsField: "updated_at", vendorTsField: "updated_at" });
    const result = runWriteBack("b1", updateReq(
      { id: 5, name: "Stack", updated_at: "2026-01-01T00:00:00Z" },
      { id: 5, name: "Vendor", updated_at: "2026-02-01T00:00:00Z" },
    ));
    expect(result.outcome.kind).toBe("skipped");
    expect(result.auditRow.resolution).toBe("vendor_won");
    expect(result.operation).toBeUndefined();
  });

  test("the same vector_clock policy lets a newer Stack write proceed", () => {
    install(config, [mapping]);
    addConflictPolicy("b1", FQN, { strategy: "vector_clock", stackTsField: "updated_at", vendorTsField: "updated_at" });
    const result = runWriteBack("b1", updateReq(
      { id: 5, name: "Stack", updated_at: "2026-03-01T00:00:00Z" },
      { id: 5, name: "Vendor", updated_at: "2026-02-01T00:00:00Z" },
    ));
    expect(result.outcome.kind).toBe("built");
    expect(result.auditRow.resolution).toBe("stack_won");
  });

  test("a registered explicit_merge policy is refused", () => {
    install(config, [mapping]);
    addConflictPolicy("b1", FQN, { strategy: "explicit_merge" });
    expect(() => runWriteBack("b1", updateReq({ id: 5, name: "x" }, { id: 5, name: "y" }))).toThrow(ExplicitMergeUnsupportedError);
  });

  test("a registered policy with an unknown strategy is refused", () => {
    install(config, [mapping]);
    addConflictPolicy("b1", FQN, { strategy: "newest_wins" });
    expect(() => runWriteBack("b1", updateReq({ id: 5, name: "x" }, { id: 5, name: "y" }))).toThrow(UnknownConflictStrategyError);
  });

  test("a policy registered for another target does not apply", () => {
    install(config, [mapping]);
    addConflictPolicy("b1", "other.target", { strategy: "explicit_merge" });
    const result = runWriteBack("b1", updateReq({ id: 5, name: "x" }, { id: 5, name: "y" }));
    expect(result.outcome.kind).toBe("built");
  });
});

describe("runWriteBack reports a built statement, not an applied one", () => {
  beforeEach(() => resetAll());

  test("the outcome is built, carries the statement and no rowsAffected", () => {
    install(config, [mapping]);
    const result = runWriteBack("b1", updateReq({ id: 5, name: "x" }, { id: 5, name: "y" }));
    expect(result.outcome.kind).toBe("built");
    expect(result.outcome.statement).toBeTruthy();
    expect(result.outcome.rowsAffected).toBeUndefined();
    expect("rowsAffected" in result.outcome).toBe(false);
  });

  test("the audit row records built with zero rows affected", () => {
    install(config, [mapping]);
    const result = runWriteBack("b1", updateReq({ id: 5, name: "x" }, { id: 5, name: "y" }));
    expect(result.auditRow.outcome_kind).toBe("built");
    expect(result.auditRow.rows_affected).toBe(0);
  });
});

describe("handleCdcTick counts transactions", () => {
  beforeEach(() => resetAll());

  test("three changes in two transactions count as two", () => {
    install(config, [mapping]);
    const [a, b, c] = ["tx-a","tx-a","tx-b"] as const;
    const result = handleCdcTick("b1", [env("c", 1, a), env("u", 2, b), env("u", 3, c)]);
    expect(result.events.length).toBe(3);
    expect(result.txCount).toBe(2);
  });

  test("changes without a transaction id are not counted", () => {
    install(config, [mapping]);
    const [a, b, c] = [undefined,undefined,undefined] as const;
    const result = handleCdcTick("b1", [env("c", 1, a), env("u", 2, b), env("u", 3, c)]);
    expect(result.events.length).toBe(3);
    expect(result.txCount).toBe(0);
  });
});

describe("cluster-time parsing", () => {
  test("a cluster time that is not a plain number is rejected", () => {
    const e = env("c", 1, undefined);
    e.source.clusterTime = "-5";
    expect(() => extractMongoPosition(e)).toThrow(/not a valid number/);
    e.source.clusterTime = " 5";
    expect(() => extractMongoPosition(e)).toThrow(/not a valid number/);
  });
});

