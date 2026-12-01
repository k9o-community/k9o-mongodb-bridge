import { describe, expect, test } from "bun:test";
import {
  normaliseMongoEnvelope,
  extractMongoPosition,
  classifyMongoOperation,
  extractUpdateDelta,
  type MongoCdcEnvelope,
} from "../src/cdc.ts";
import type { TableMapping } from "../src/schema-mapper.ts";

const mapping: TableMapping = {
  bridgeId: "b1",
  collectionSlug: "users",
  vendorTableFqn: "myapp.users",
  columns: [
    { vendorColumn: "_id", vendorType: "objectId", k9oField: "id", nullable: false },
    { vendorColumn: "name", vendorType: "string", k9oField: "name", nullable: false },
    { vendorColumn: "verified", vendorType: "bool", k9oField: "verified", nullable: false },
  ],
  primaryKey: ["_id"],
};

const baseEnv = (op: "c" | "u" | "d", after: Record<string, string | null> | null, before: Record<string, string | null> | null = null, extras: Partial<Pick<MongoCdcEnvelope, "updatedFields" | "removedFields">> = {}): MongoCdcEnvelope => ({
  op,
  source: {
    resumeToken: "ENC_RESUME_TOKEN_BSON",
    clusterTime: "1700000000:5",
    tsMs: 1700000000000,
    db: "myapp",
    namespace: "myapp.users",
    txId: "tx-001",
  },
  before,
  after,
  updatedFields: extras.updatedFields ?? null,
  removedFields: extras.removedFields ?? null,
  receivedAtMs: 1700000001000,
});

describe("classifyMongoOperation", () => {
  test("known ops case-insensitive", () => {
    expect(classifyMongoOperation("insert")).toBe("c");
    expect(classifyMongoOperation("INSERT")).toBe("c");
    expect(classifyMongoOperation("update")).toBe("u");
    expect(classifyMongoOperation("replace")).toBe("u");
    expect(classifyMongoOperation("delete")).toBe("d");
  });

  test("collection-level events fold to unknown", () => {
    expect(classifyMongoOperation("drop")).toBe("unknown");
    expect(classifyMongoOperation("rename")).toBe("unknown");
    expect(classifyMongoOperation("dropDatabase")).toBe("unknown");
    expect(classifyMongoOperation("invalidate")).toBe("unknown");
  });
});

describe("normaliseMongoEnvelope", () => {
  test("insert envelope normalises", () => {
    const env = baseEnv("c", { _id: "507f1f77bcf86cd799439011", name: "Alice", verified: "true" });
    const result = normaliseMongoEnvelope(env, new Map([[mapping.vendorTableFqn, mapping]]));
    expect(result?.op).toBe("c");
    expect(result?.namespace).toBe("myapp.users");
    expect(result?.resumeToken).toBe("ENC_RESUME_TOKEN_BSON");
    expect(result?.document?.id).toBe("507f1f77bcf86cd799439011");
    expect(result?.document?.verified).toBe(true);
    expect(result?.primaryKeyValues).toEqual({ id: "507f1f77bcf86cd799439011" });
  });

  test("delete uses before", () => {
    const env = baseEnv("d", null, { _id: "507f1f77bcf86cd799439099", name: "Gone", verified: "f" });
    const result = normaliseMongoEnvelope(env, new Map([[mapping.vendorTableFqn, mapping]]));
    expect(result?.op).toBe("d");
    expect(result?.primaryKeyValues).toEqual({ id: "507f1f77bcf86cd799439099" });
  });

  test("unmapped namespace returns null", () => {
    const env = baseEnv("c", { _id: "1" });
    env.source.namespace = "other.coll";
    expect(normaliseMongoEnvelope(env, new Map([[mapping.vendorTableFqn, mapping]]))).toBeNull();
  });
});

describe("extractMongoPosition", () => {
  test("parses BSON Timestamp <seconds>:<increment>", () => {
    const env = baseEnv("c", { _id: "1" });
    const pos = extractMongoPosition(env);
    expect(pos.kind).toBe("mongo-cluster-ts");
    expect(pos.raw).toBe("1700000000:5");
    expect(pos.numeric).toBe((1700000000n << 32n) | 5n);
  });

  test("monotone ordering: higher seconds wins; same seconds → higher increment wins", () => {
    const a = baseEnv("c", null); a.source.clusterTime = "100:5";
    const b = baseEnv("c", null); b.source.clusterTime = "100:7";
    const c = baseEnv("c", null); c.source.clusterTime = "101:0";
    const pa = extractMongoPosition(a);
    const pb = extractMongoPosition(b);
    const pc = extractMongoPosition(c);
    expect(pa.numeric < pb.numeric).toBe(true);
    expect(pb.numeric < pc.numeric).toBe(true);
  });

  test("empty clusterTime returns zero position", () => {
    const env = baseEnv("c", null); env.source.clusterTime = "";
    const pos = extractMongoPosition(env);
    expect(pos.numeric).toBe(0n);
  });
});

describe("extractUpdateDelta", () => {
  test("uses updatedFields when present", () => {
    const env = baseEnv("u", null, { _id: "1", name: "Old", verified: "f" }, {
      updatedFields: { name: "New" },
    });
    const delta = extractUpdateDelta(env, mapping);
    expect("name" in delta).toBe(true);
    expect(delta.name?.after).toBe("New");
  });

  test("removedFields surface as before=value, after=null", () => {
    const env = baseEnv("u", null, { _id: "1", name: "X", verified: "f" }, {
      removedFields: ["name"],
    });
    const delta = extractUpdateDelta(env, mapping);
    expect("name" in delta).toBe(true);
    expect(delta.name?.after).toBe(null);
  });

  test("non-update returns empty", () => {
    const env = baseEnv("c", { _id: "1", name: "x", verified: "t" });
    expect(extractUpdateDelta(env, mapping)).toEqual({});
  });
});
