/**
 * k9o-mongodb-bridge — write-back path.
 *
 * MongoDB writes use the document-shape API rather than SQL:
 *   - insert: `db.collection.insertOne(doc)`
 *   - update: `db.collection.updateOne({ _id }, { $set: <fields>, $unset: <removed> })`
 *   - delete: `db.collection.deleteOne({ _id })`
 *
 * We synthesise the operation as a structured object (not a SQL string)
 * since MongoDB doesn't have a SQL surface. Consumers dispatch via the
 * mongodb driver client.
 */

import {
  resolveConflict as sharedResolveConflict,
  buildAuditLedgerRow as sharedBuildAuditLedgerRow,
  type AuditLedgerRow,
  type WriteBackRequest,
  type ConflictResolution,
  type WriteOutcome,
} from "./shared/index.ts";
import { stackDocumentToMongoDocument, validateMongoTableMapping, type TableMapping } from "./schema-mapper.ts";

export type { ConflictResolution, WriteOutcome };

export type MongoWriteOutcome = WriteOutcome;

export type MongoWriteBackRequest = Omit<WriteBackRequest, "vendorTargetFqn"> & {
  vendorTargetFqn: string;
  mapping: TableMapping;
};

export function resolveConflict(req: MongoWriteBackRequest): ConflictResolution {
  return sharedResolveConflict(req);
}

/**
 * MongoOperation — structured form of a single Mongo write.
 *
 * Mirrors the mongodb driver's bulkWrite operation shape (insertOne / updateOne
 * / deleteOne). The bridge synthesises this; the gateway driver executes.
 */
export type MongoOperation =
  | { kind: "insertOne"; namespace: string; document: Record<string, string | null> }
  | { kind: "updateOne"; namespace: string; filter: Record<string, unknown>; update: { $set?: Record<string, string | null>; $unset?: Record<string, "">; } }
  | { kind: "deleteOne"; namespace: string; filter: Record<string, unknown> };

/**
 * buildInsertOperation — synthesise an insertOne operation.
 */
export function buildInsertOperation(
  mapping: TableMapping,
  document: Record<string, unknown>,
): MongoOperation {
  validateMongoTableMapping(mapping);
  const row = stackDocumentToMongoDocument(document, mapping);
  return { kind: "insertOne", namespace: mapping.vendorTableFqn, document: row };
}

/**
 * buildUpdateOperation — synthesise an updateOne with $set.
 *
 * Includes ALL non-PK fields present in the document. To get a partial-update
 * (only changed fields), callers should pre-filter the input document.
 */
export function buildUpdateOperation(
  mapping: TableMapping,
  document: Record<string, unknown>,
  primaryKeyValues: Record<string, unknown>,
): MongoOperation {
  validateMongoTableMapping(mapping);
  const row = stackDocumentToMongoDocument(document, mapping);
  const pkSet = new Set(mapping.primaryKey);

  const setFields: Record<string, string | null> = {};
  for (const col of mapping.columns) {
    if (col.vendorColumn in row && !pkSet.has(col.vendorColumn)) {
      setFields[col.vendorColumn] = row[col.vendorColumn] ?? null;
    }
  }
  if (Object.keys(setFields).length === 0) {
    throw new Error("buildUpdateOperation: no non-PK fields to set");
  }

  const filter = buildPkFilter(mapping, primaryKeyValues);
  return { kind: "updateOne", namespace: mapping.vendorTableFqn, filter, update: { $set: setFields } };
}

/**
 * buildDeleteOperation — synthesise a deleteOne with PK filter.
 */
export function buildDeleteOperation(
  mapping: TableMapping,
  primaryKeyValues: Record<string, unknown>,
): MongoOperation {
  validateMongoTableMapping(mapping);
  const filter = buildPkFilter(mapping, primaryKeyValues);
  return { kind: "deleteOne", namespace: mapping.vendorTableFqn, filter };
}

/**
 * buildPkFilter — synthesise the `{ _id: value }` filter from PK values.
 */
function buildPkFilter(
  mapping: TableMapping,
  primaryKeyValues: Record<string, unknown>,
): Record<string, unknown> {
  const pkCols = mapping.primaryKey;
  const pkColMaps = pkCols.map(pkc => mapping.columns.find(cm => cm.vendorColumn === pkc)!);
  const filter: Record<string, unknown> = {};
  for (const colMap of pkColMaps) {
    const value = primaryKeyValues[colMap.k9oField];
    if (value === null || value === undefined) {
      throw new Error(`buildPkFilter: primary key value missing for ${colMap.k9oField}`);
    }
    filter[colMap.vendorColumn] = value;
  }
  return filter;
}

/**
 * stringifyOperation — render a MongoOperation as a JSON string suitable for
 * the statement_hash field in the audit ledger. Stable key ordering.
 */
export function stringifyOperation(op: MongoOperation): string {
  switch (op.kind) {
    case "insertOne":
      return `insertOne(${op.namespace}, ${JSON.stringify(op.document, Object.keys(op.document).sort())})`;
    case "updateOne":
      return `updateOne(${op.namespace}, ${JSON.stringify(op.filter, Object.keys(op.filter).sort())}, ${JSON.stringify(op.update)})`;
    case "deleteOne":
      return `deleteOne(${op.namespace}, ${JSON.stringify(op.filter, Object.keys(op.filter).sort())})`;
    default: {
      const _exhaustive: never = op;
      void _exhaustive;
      return "";
    }
  }
}

/**
 * buildAuditLedgerRow — delegate to shared.
 */
export function buildAuditLedgerRow(
  bridgeId: string,
  targetNamespace: string,
  op: string,
  outcome: MongoWriteOutcome,
  resolution: string,
  actor: { role: string; endUserId: string },
  options?: { vendorPosition?: string; notes?: string; nowMs?: number },
): AuditLedgerRow {
  return sharedBuildAuditLedgerRow(bridgeId, targetNamespace, op, outcome, resolution, actor, options);
}
