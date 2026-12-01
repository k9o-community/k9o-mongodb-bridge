/**
 * k9o-mongodb-bridge — Change Stream envelope normalisation.
 *
 *   Change Stream events: opaque resume-token + ordered clusterTime + structured op:
 *     - "insert" → "c"
 *     - "update" → "u"  (with updateDescription.updatedFields + removedFields)
 *     - "replace" → "u" (full-document replacement)
 *     - "delete" → "d"
 *     - "drop" / "rename" / "dropDatabase" → "unknown" (collection-level events)
 *     - "invalidate" → "unknown" (stream-terminating event; caller restarts)
 *
 *   Position cursor: resume-token (opaque BSON; ordering via clusterTime field).
 *   The bridge stores both — `resumeToken` for stream-resume, `clusterTime` for
 *   ordering checks (since resume-tokens are opaque BSON).
 */

import {
  type Position,
  parseNumericPosition,
  type CdcOp,
  deepEqual,
} from "./shared/index.ts";
import { mongoDocumentToStackDocument, type TableMapping } from "./schema-mapper.ts";

export type MongoCdcSource = {
  /** Opaque resume-token (BSON hex-encoded) — for ChangeStream.resumeAfter */
  resumeToken: string;
  /** Cluster timestamp as "<seconds>:<increment>" string (BSON Timestamp shape) */
  clusterTime: string;
  /** Commit wall-clock ms (derived from clusterTime seconds) */
  tsMs: number;
  /** Database name */
  db: string;
  /** Fully-qualified "db.collection" */
  namespace: string;
  /** Replica-set or shard transaction id (optional; absent on non-tx writes) */
  txId?: string;
};

export type MongoCdcEnvelope = {
  op: CdcOp;
  source: MongoCdcSource;
  /** Pre-image (only when collection has changeStreamPreAndPostImages enabled) */
  before: Record<string, string | null> | null;
  /** Post-image (always for insert/update/replace; null on delete) */
  after: Record<string, string | null> | null;
  /** updateDescription delta — only for "update" op */
  updatedFields: Record<string, string | null> | null;
  removedFields: readonly string[] | null;
  receivedAtMs: number;
};

export type NormalisedMongoCdcEvent = {
  op: CdcOp;
  namespace: string;
  resumeToken: string;
  clusterTime: string;
  commitTsMs: number;
  document: Record<string, unknown> | null;
  primaryKeyValues: Record<string, unknown>;
  receivedAtMs: number;
};

/**
 * normaliseMongoEnvelope — convert Change Stream envelope to Stack-side event.
 */
export function normaliseMongoEnvelope(
  env: MongoCdcEnvelope,
  mappings: ReadonlyMap<string, TableMapping>,
): NormalisedMongoCdcEvent | null {
  const mapping = mappings.get(env.source.namespace);
  if (!mapping) return null;

  const rowSource: Record<string, string | null> | null =
    env.op === "d" ? env.before : env.after;

  const document = rowSource ? mongoDocumentToStackDocument(rowSource, mapping) : null;

  const primaryKeyValues: Record<string, unknown> = {};
  if (rowSource) {
    for (const pkCol of mapping.primaryKey) {
      const colMap = mapping.columns.find(c => c.vendorColumn === pkCol);
      if (colMap && pkCol in rowSource) {
        primaryKeyValues[colMap.k9oField] = document?.[colMap.k9oField] ?? null;
      }
    }
  }

  return {
    op: env.op,
    namespace: env.source.namespace,
    resumeToken: env.source.resumeToken,
    clusterTime: env.source.clusterTime,
    commitTsMs: env.source.tsMs,
    document,
    primaryKeyValues,
    receivedAtMs: env.receivedAtMs,
  };
}

/**
 * extractMongoPosition — convert clusterTime to numeric Position.
 *
 * BSON Timestamp shape: `<secondsSinceEpoch>:<incrementWithinSecond>` (e.g.
 * `1700000000:5`). We pack into BigInt as `(seconds * 2^32) | increment` for
 * monotone ordering across the second-boundary.
 */
export function extractMongoPosition(env: MongoCdcEnvelope): Position {
  const ct = env.source.clusterTime;
  if (!ct) return { kind: "mongo-cluster-ts", raw: "", numeric: 0n };
  const parts = ct.split(":");
  if (parts.length !== 2) {
    return parseNumericPosition(ct, "mongo-cluster-ts");
  }
  const seconds = BigInt(parts[0] ?? "0");
  const increment = BigInt(parts[1] ?? "0");
  const numeric = (seconds << 32n) | (increment & 0xFFFFFFFFn);
  return { kind: "mongo-cluster-ts", raw: ct, numeric };
}

/**
 * classifyMongoOperation — convert Change Stream `operationType` to CdcOp.
 */
export function classifyMongoOperation(opType: string): CdcOp {
  switch (opType.toLowerCase()) {
    case "insert": return "c";
    case "update": return "u";
    case "replace": return "u";
    case "delete": return "d";
    case "drop":
    case "rename":
    case "dropdatabase":
    case "invalidate":
    default:
      return "unknown";
  }
}

/**
 * extractUpdateDelta — compute per-field diff from Change Stream updateDescription.
 *
 * Change Streams provide a structured delta on UPDATE events (vs SQL Bridges
 * which compute their own diff via before/after). We surface the same shape as
 * the SQL Bridge `extractBeforeAfterDelta` for caller uniformity.
 *
 * `before` values null when changeStreamPreAndPostImages is disabled; in that
 * case the delta is incomplete but `after` values still flow through.
 */
export function extractUpdateDelta(
  env: MongoCdcEnvelope,
  mapping: TableMapping,
): Record<string, { before: unknown; after: unknown }> {
  if (env.op !== "u") return {};

  const delta: Record<string, { before: unknown; after: unknown }> = {};

  if (env.updatedFields) {
    const afterDoc = mongoDocumentToStackDocument(env.updatedFields, mapping);
    const beforeDoc = env.before ? mongoDocumentToStackDocument(env.before, mapping) : {};
    for (const field of Object.keys(afterDoc)) {
      if (!deepEqual(beforeDoc[field], afterDoc[field])) {
        delta[field] = { before: beforeDoc[field] ?? null, after: afterDoc[field] };
      }
    }
  }

  if (env.removedFields) {
    for (const vendorField of env.removedFields) {
      const colMap = mapping.columns.find(c => c.vendorColumn === vendorField);
      const k9oField = colMap?.k9oField ?? vendorField;
      delta[k9oField] = { before: env.before?.[vendorField] ?? null, after: null };
    }
  }

  return delta;
}
