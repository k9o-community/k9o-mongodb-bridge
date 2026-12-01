import { describe, expect, test, beforeEach } from "bun:test";
import { install, addTableMapping, addConflictPolicy, handleCdcTick, runWriteBack, uninstall, resetAll } from "../src/main.ts";
import type { TableMapping } from "../src/schema-mapper.ts";
import type { MongoCdcEnvelope } from "../src/cdc.ts";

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

const env = (op: "c" | "u" | "d", clusterTime: string, row: Record<string, string | null> | null): MongoCdcEnvelope => ({
  op,
  source: {
    resumeToken: `TOKEN_${clusterTime}`,
    clusterTime,
    tsMs: 1700000000000,
    db: "myapp",
    namespace: "myapp.users",
  },
  before: op === "d" ? row : null,
  after: op === "d" ? null : row,
  updatedFields: null,
  removedFields: null,
  receivedAtMs: 1700000001000,
});

describe("install + addTableMapping + addConflictPolicy", () => {
  beforeEach(() => resetAll());

  test("install registers", () => {
    const b = install(config, [mapping]);
    expect(b.config.bridgeId).toBe("b1");
    expect(b.mappings.size).toBe(1);
    expect(b.lastResumeToken).toBe("");
  });

  test("rejects topology=single (CDC requires replica/sharded)", () => {
    expect(() => install({ ...config, topology: "single" })).toThrow();
  });

  test("addTableMapping / addConflictPolicy reject unknown bridge", () => {
    expect(() => addTableMapping("nope", mapping)).toThrow();
    expect(() => addConflictPolicy("nope", "x", { strategy: "last_write_wins" })).toThrow();
  });
});

describe("handleCdcTick", () => {
  beforeEach(() => resetAll());

  test("processes events + advances cluster-ts + tracks resume-token", () => {
    install(config, [mapping]);
    const result = handleCdcTick("b1", [
      env("c", "100:0", { _id: "1", name: "x" }),
      env("u", "200:0", { _id: "1", name: "y" }),
    ]);
    expect(result.events.length).toBe(2);
    expect(result.advancedToPosition.raw).toBe("200:0");
    expect(result.latestResumeToken).toBe("TOKEN_200:0");
  });

  test("unmapped namespace filtered", () => {
    install(config);
    const result = handleCdcTick("b1", [env("c", "100:0", { _id: "1", name: "x" })]);
    expect(result.events.length).toBe(0);
  });
});

describe("runWriteBack", () => {
  beforeEach(() => resetAll());

  test("create produces insertOne", () => {
    install(config, [mapping]);
    const result = runWriteBack("b1", {
      op: "create", vendorTargetFqn: "myapp.users", mapping,
      document: { id: "abc", name: "Alice" }, primaryKeyValues: { id: "abc" },
      vendorPreImage: null, actorRole: "PROJECT_END_USER", endUserId: "u1",
    });
    expect(result.outcome.kind).toBe("built");
    expect(result.operation?.kind).toBe("insertOne");
  });

  test("update produces updateOne with $set + PK filter", () => {
    install(config, [mapping]);
    const result = runWriteBack("b1", {
      op: "update", vendorTargetFqn: "myapp.users", mapping,
      document: { id: "abc", name: "Updated" }, primaryKeyValues: { id: "abc" },
      vendorPreImage: { _id: "abc", name: "Old" }, actorRole: "PROJECT_END_USER", endUserId: "u1",
    });
    expect(result.operation?.kind).toBe("updateOne");
  });

  test("delete produces deleteOne", () => {
    install(config, [mapping]);
    const result = runWriteBack("b1", {
      op: "delete", vendorTargetFqn: "myapp.users", mapping,
      document: null, primaryKeyValues: { id: "abc" },
      vendorPreImage: { _id: "abc", name: "X" }, actorRole: "PROJECT_END_USER", endUserId: "u1",
    });
    expect(result.operation?.kind).toBe("deleteOne");
  });
});

describe("uninstall", () => {
  beforeEach(() => resetAll());

  test("idempotent", () => {
    install(config);
    expect(uninstall("b1")).toBe(true);
    expect(uninstall("b1")).toBe(false);
  });
});
