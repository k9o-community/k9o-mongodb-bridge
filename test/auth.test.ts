import { describe, expect, test } from "bun:test";
import {
  validateConnectionString,
  deriveAuthMechanism,
  validateDatabaseName,
  validateCollectionName,
  validateBridgeConfig,
  redactConnectionString,
} from "../src/auth.ts";

describe("validateConnectionString", () => {
  test("accepts mongodb:// with single host", () => {
    expect(() => validateConnectionString("mongodb://user:pass@host:27017/db")).not.toThrow();
    expect(() => validateConnectionString("mongodb://host:27017/db?replicaSet=rs0")).not.toThrow();
  });

  test("accepts mongodb+srv://", () => {
    expect(() => validateConnectionString("mongodb+srv://user:pass@cluster0.mongo.net/db")).not.toThrow();
  });

  test("rejects bad scheme", () => {
    expect(() => validateConnectionString("postgres://x")).toThrow(/mongodb/);
    expect(() => validateConnectionString("not-a-url")).toThrow();
  });

  test("rejects mongodb+srv with explicit port", () => {
    expect(() => validateConnectionString("mongodb+srv://user:pass@cluster0.mongo.net:27017/db")).toThrow(/SRV/);
  });

  test("rejects empty", () => {
    expect(() => validateConnectionString("")).toThrow(/empty/);
  });
});

describe("deriveAuthMechanism", () => {
  test("DEFAULT when no param", () => {
    expect(deriveAuthMechanism("mongodb://h/db")).toBe("DEFAULT");
  });

  test("SCRAM-SHA-256 from query param", () => {
    expect(deriveAuthMechanism("mongodb://u:p@h/db?authMechanism=SCRAM-SHA-256")).toBe("SCRAM-SHA-256");
  });

  test("MONGODB-X509", () => {
    expect(deriveAuthMechanism("mongodb://h/db?authMechanism=MONGODB-X509")).toBe("MONGODB-X509");
  });

  test("MONGODB-AWS", () => {
    expect(deriveAuthMechanism("mongodb://h/db?authMechanism=MONGODB-AWS")).toBe("MONGODB-AWS");
  });

  test("unparseable URL → DEFAULT", () => {
    expect(deriveAuthMechanism("garbage")).toBe("DEFAULT");
  });
});

describe("validateDatabaseName", () => {
  test("accepts valid", () => {
    expect(() => validateDatabaseName("my_app_db")).not.toThrow();
  });

  test("rejects empty / too long / illegal chars", () => {
    expect(() => validateDatabaseName("")).toThrow();
    expect(() => validateDatabaseName("a".repeat(65))).toThrow();
    expect(() => validateDatabaseName("has space")).not.toThrow();  // space allowed
    expect(() => validateDatabaseName("has/slash")).toThrow(/illegal/);
    expect(() => validateDatabaseName("has.dot")).toThrow();
    expect(() => validateDatabaseName('has"quote')).toThrow();
  });
});

describe("validateCollectionName", () => {
  test("accepts valid", () => {
    expect(() => validateCollectionName("users")).not.toThrow();
  });

  test("rejects system. prefix", () => {
    expect(() => validateCollectionName("system.indexes")).toThrow(/system\./);
  });

  test("rejects $", () => {
    expect(() => validateCollectionName("has$dollar")).toThrow(/\$/);
  });

  test("SQL back-compat 63-char limit (default)", () => {
    expect(() => validateCollectionName("a".repeat(63))).not.toThrow();
    expect(() => validateCollectionName("a".repeat(64))).toThrow(/63/);
  });

  test("relax to 120 with sqlBackCompat=false", () => {
    expect(() => validateCollectionName("a".repeat(120), false)).not.toThrow();
    expect(() => validateCollectionName("a".repeat(121), false)).toThrow(/120/);
  });
});

describe("validateBridgeConfig + redactConnectionString", () => {
  test("happy path", () => {
    const c = {
      bridgeId: "mongo-prod",
      connectionString: "mongodb+srv://u:p@cluster0.mongo.net/myapp",
      databaseName: "myapp",
      topology: "replica_set" as const,
    };
    expect(() => validateBridgeConfig(c)).not.toThrow();
  });

  test("rejects topology=single (Change Streams require replica/sharded)", () => {
    expect(() => validateBridgeConfig({
      bridgeId: "x",
      connectionString: "mongodb://u:p@h/db",
      databaseName: "db",
      topology: "single",
    })).toThrow(/single/);
  });

  test("redacts password", () => {
    const r = redactConnectionString("mongodb://user:secret@host:27017/db");
    expect(r).toContain("user");
    expect(r).not.toContain("secret");
    expect(r).toContain("****");
  });

  test("empty + unparseable", () => {
    expect(redactConnectionString("")).toBe("");
    expect(redactConnectionString("garbage")).toContain("unparseable");
  });
});
