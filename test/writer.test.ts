import { describe, expect, test } from "bun:test";
import {
  buildInsertOperation,
  buildUpdateOperation,
  buildDeleteOperation,
  stringifyOperation,
  resolveConflict,
  buildAuditLedgerRow,
} from "../src/writer.ts";
import type { TableMapping } from "../src/schema-mapper.ts";

const mapping: TableMapping = {
  bridgeId: "b1",
  collectionSlug: "users",
  vendorTableFqn: "myapp.users",
  columns: [
    { vendorColumn: "_id", vendorType: "objectId", k9oField: "id", nullable: false },
    { vendorColumn: "email", vendorType: "string", k9oField: "email", nullable: false },
    { vendorColumn: "verified", vendorType: "bool", k9oField: "verified", nullable: false },
  ],
  primaryKey: ["_id"],
};

describe("buildInsertOperation", () => {
  test("synthesises insertOne with full document", () => {
    const op = buildInsertOperation(mapping, { id: "abc", email: "a@x", verified: true });
    expect(op.kind).toBe("insertOne");
    if (op.kind === "insertOne") {
      expect(op.namespace).toBe("myapp.users");
      expect(op.document._id).toBe("abc");
      expect(op.document.email).toBe("a@x");
      expect(op.document.verified).toBe("t");
    }
  });
});

describe("buildUpdateOperation", () => {
  test("synthesises updateOne with $set + PK filter", () => {
    const op = buildUpdateOperation(mapping, { id: "abc", email: "new@x", verified: true }, { id: "abc" });
    expect(op.kind).toBe("updateOne");
    if (op.kind === "updateOne") {
      expect(op.namespace).toBe("myapp.users");
      expect(op.filter._id).toBe("abc");
      expect(op.update.$set?.email).toBe("new@x");
      expect(op.update.$set?.verified).toBe("t");
      // _id NOT in $set
      expect("_id" in (op.update.$set ?? {})).toBe(false);
    }
  });

  test("rejects no non-PK fields", () => {
    const idOnly: TableMapping = {
      ...mapping,
      columns: [{ vendorColumn: "_id", vendorType: "objectId", k9oField: "id", nullable: false }],
      primaryKey: ["_id"],
    };
    expect(() => buildUpdateOperation(idOnly, { id: "x" }, { id: "x" })).toThrow(/no non-PK/);
  });

  test("rejects missing PK value", () => {
    expect(() => buildUpdateOperation(mapping, { email: "x", verified: true }, {})).toThrow(/primary key/);
  });
});

describe("buildDeleteOperation", () => {
  test("synthesises deleteOne with PK filter", () => {
    const op = buildDeleteOperation(mapping, { id: "abc" });
    expect(op.kind).toBe("deleteOne");
    if (op.kind === "deleteOne") {
      expect(op.filter._id).toBe("abc");
    }
  });
});

describe("stringifyOperation", () => {
  test("renders each kind stable-sorted", () => {
    const ins = stringifyOperation(buildInsertOperation(mapping, { id: "1", email: "a@x", verified: true }));
    expect(ins).toContain("insertOne(myapp.users");
    const upd = stringifyOperation(buildUpdateOperation(mapping, { id: "1", email: "new", verified: false }, { id: "1" }));
    expect(upd).toContain("updateOne(myapp.users");
    const del = stringifyOperation(buildDeleteOperation(mapping, { id: "1" }));
    expect(del).toContain("deleteOne(myapp.users");
  });
});

describe("resolveConflict delegates", () => {
  test("last_write_wins proceeds", () => {
    const r = resolveConflict({
      op: "update",
      vendorTargetFqn: "myapp.users",
      mapping,
      document: { id: "1", email: "a@x", verified: true },
      primaryKeyValues: { id: "1" },
      vendorPreImage: { _id: "1", email: "b@x", verified: "f" },
      actorRole: "PROJECT_END_USER",
      endUserId: "u1",
    });
    expect(r.decision).toBe("proceed");
  });
});

describe("buildAuditLedgerRow", () => {
  test("populates Mongo outcome with cluster-time vendor_position", () => {
    const row = buildAuditLedgerRow(
      "b1", "myapp.users", "update",
      { kind: "applied", statement: "updateOne(myapp.users,{...},{...})", rowsAffected: 1 },
      "stack_won",
      { role: "PROJECT_END_USER", endUserId: "u1" },
      { vendorPosition: "1700000000:5" },
    );
    expect(row.bridge_id).toBe("b1");
    expect(row.vendor_table_fqn).toBe("myapp.users");
    expect(row.vendor_position).toBe("1700000000:5");
    expect(row.statement_hash.length).toBe(16);
  });
});
