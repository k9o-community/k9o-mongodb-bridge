import { describe, expect, test } from "bun:test";
import {
  canonicalBsonType,
  defaultStackType,
  validateMongoTableMapping,
  mongoDocumentToStackDocument,
  stackDocumentToMongoDocument,
  pickIdField,
  type TableMapping,
} from "../src/schema-mapper.ts";

describe("canonicalBsonType", () => {
  test("canonical names pass through", () => {
    expect(canonicalBsonType("string")).toBe("string");
    expect(canonicalBsonType("objectId")).toBe("objectId");
    expect(canonicalBsonType("decimal128")).toBe("decimal128");
  });

  test("aliases", () => {
    expect(canonicalBsonType("int32")).toBe("int");
    expect(canonicalBsonType("int64")).toBe("long");
    expect(canonicalBsonType("decimal")).toBe("decimal128");
    expect(canonicalBsonType("boolean")).toBe("bool");
    expect(canonicalBsonType("oid")).toBe("objectId");
    expect(canonicalBsonType("datetime")).toBe("date");
  });

  test("case-insensitive (within the shared canonicaliser)", () => {
    expect(canonicalBsonType("STRING")).toBe("string");
  });

  test("unknown folds", () => {
    expect(canonicalBsonType("symbol")).toBe("unknown");
  });
});

describe("defaultStackType", () => {
  test("numerics → number", () => {
    expect(defaultStackType("double")).toBe("number");
    expect(defaultStackType("int")).toBe("number");
    expect(defaultStackType("long")).toBe("number");
  });

  test("decimal128 preserved as string", () => {
    expect(defaultStackType("decimal128")).toBe("string");
  });

  test("strings + bson scalars", () => {
    expect(defaultStackType("string")).toBe("string");
    expect(defaultStackType("objectId")).toBe("string");
    expect(defaultStackType("date")).toBe("string");
    expect(defaultStackType("binary")).toBe("string");
    expect(defaultStackType("regex")).toBe("string");
  });

  test("bool → boolean", () => {
    expect(defaultStackType("bool")).toBe("boolean");
  });

  test("object/array → object", () => {
    expect(defaultStackType("object")).toBe("object");
    expect(defaultStackType("array")).toBe("object");
  });

  test("null + unknown → unknown", () => {
    expect(defaultStackType("null")).toBe("unknown");
    expect(defaultStackType("unknown")).toBe("unknown");
  });
});

describe("validateMongoTableMapping", () => {
  const goodMapping: TableMapping = {
    bridgeId: "b1",
    collectionSlug: "users",
    vendorTableFqn: "myapp.users",
    columns: [
      { vendorColumn: "_id", vendorType: "objectId", k9oField: "id", nullable: false },
      { vendorColumn: "email", vendorType: "string", k9oField: "email", nullable: false },
    ],
    primaryKey: ["_id"],
  };

  test("accepts db.collection", () => {
    expect(() => validateMongoTableMapping(goodMapping)).not.toThrow();
  });

  test("rejects single-part fqn", () => {
    expect(() => validateMongoTableMapping({ ...goodMapping, vendorTableFqn: "users" })).toThrow();
  });

  test("rejects system_ prefix collection", () => {
    expect(() => validateMongoTableMapping({ ...goodMapping, vendorTableFqn: "db.system_users" })).toThrow(/system_/);
  });
});

describe("mongoDocumentToStackDocument + stackDocumentToMongoDocument", () => {
  const mapping: TableMapping = {
    bridgeId: "b1",
    collectionSlug: "users",
    vendorTableFqn: "myapp.users",
    columns: [
      { vendorColumn: "_id", vendorType: "objectId", k9oField: "id", nullable: false },
      { vendorColumn: "email", vendorType: "string", k9oField: "email", nullable: false },
      { vendorColumn: "verified", vendorType: "bool", k9oField: "verified", nullable: false },
      { vendorColumn: "score", vendorType: "decimal128", k9oField: "score", nullable: true },
    ],
    primaryKey: ["_id"],
  };

  test("document → stack with type coerce", () => {
    const doc = mongoDocumentToStackDocument({
      _id: "507f1f77bcf86cd799439011",
      email: "a@example.com",
      verified: "true",
      score: "99.5",
    }, mapping);
    expect(doc.id).toBe("507f1f77bcf86cd799439011");
    expect(doc.email).toBe("a@example.com");
    expect(doc.verified).toBe(true);
    expect(doc.score).toBe("99.5");  // decimal128 preserved as string
  });

  test("stack → document reverses", () => {
    const row = stackDocumentToMongoDocument({
      id: "507f1f77bcf86cd799439011",
      email: "x@y",
      verified: false,
      score: "10.0",
    }, mapping);
    expect(row._id).toBe("507f1f77bcf86cd799439011");
    expect(row.verified).toBe("f");
    expect(row.score).toBe("10.0");
  });
});

describe("pickIdField", () => {
  test("finds _id column", () => {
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
    const idCol = pickIdField(mapping);
    expect(idCol?.vendorColumn).toBe("_id");
    expect(idCol?.k9oField).toBe("id");
  });

  test("returns undefined when no _id mapping", () => {
    const mapping: TableMapping = {
      bridgeId: "b1",
      collectionSlug: "x",
      vendorTableFqn: "db.x",
      columns: [{ vendorColumn: "name", vendorType: "string", k9oField: "name", nullable: false }],
      primaryKey: ["name"],
    };
    expect(pickIdField(mapping)).toBeUndefined();
  });
});
