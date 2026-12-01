/**
 * k9o-mongodb-bridge — orchestration + bidirectional sync state machine.
 */

import { type Position, processConsumerTick, comparePositions, withRegisteredPolicy } from "./shared/index.ts";
import {
  type BridgeConnectionConfig,
  validateBridgeConfig,
  deriveAuthMechanism,
  redactConnectionString,
} from "./auth.ts";
import { type TableMapping } from "./schema-mapper.ts";
import {
  type MongoCdcEnvelope,
  type NormalisedMongoCdcEvent,
  normaliseMongoEnvelope,
  extractMongoPosition,
} from "./cdc.ts";
import {
  type MongoWriteBackRequest,
  type MongoWriteOutcome,
  type MongoOperation,
  resolveConflict,
  buildInsertOperation,
  buildUpdateOperation,
  buildDeleteOperation,
  buildAuditLedgerRow,
  stringifyOperation,
} from "./writer.ts";

export type InstalledBridge = {
  config: BridgeConnectionConfig;
  mappings: Map<string, TableMapping>;
  conflictPolicies: Map<string, { strategy: string; stackTsField?: string; vendorTsField?: string }>;
  lastConfirmedPosition: Position;
  lastResumeToken: string;
};

const installed = new Map<string, InstalledBridge>();

export function install(
  config: Partial<BridgeConnectionConfig>,
  initialMappings: readonly TableMapping[] = [],
): InstalledBridge {
  validateBridgeConfig(config);
  config.authMechanism = config.authMechanism ?? deriveAuthMechanism(config.connectionString);
  const bridge: InstalledBridge = {
    config,
    mappings: new Map(initialMappings.map(m => [m.vendorTableFqn, m])),
    conflictPolicies: new Map(),
    lastConfirmedPosition: { kind: "mongo-cluster-ts", raw: "", numeric: 0n },
    lastResumeToken: "",
  };
  installed.set(config.bridgeId, bridge);
  return bridge;
}

export function addTableMapping(bridgeId: string, mapping: TableMapping): void {
  const bridge = installed.get(bridgeId);
  if (!bridge) throw new Error(`bridge "${bridgeId}" not installed`);
  bridge.mappings.set(mapping.vendorTableFqn, mapping);
}

export function addConflictPolicy(
  bridgeId: string,
  namespaceFqn: string,
  policy: { strategy: string; stackTsField?: string; vendorTsField?: string },
): void {
  const bridge = installed.get(bridgeId);
  if (!bridge) throw new Error(`bridge "${bridgeId}" not installed`);
  bridge.conflictPolicies.set(namespaceFqn, policy);
}

export function handleCdcTick(
  bridgeId: string,
  envelopes: readonly MongoCdcEnvelope[],
): { events: NormalisedMongoCdcEvent[]; advancedToPosition: Position; txCount: number; latestResumeToken: string } {
  const bridge = installed.get(bridgeId);
  if (!bridge) throw new Error(`bridge "${bridgeId}" not installed`);

  const result = processConsumerTick(
    envelopes,
    (env) => normaliseMongoEnvelope(env, bridge.mappings),
    extractMongoPosition,
    (env) => env.source.txId ?? null,
  );

  if (comparePositions(result.advancedToPosition, bridge.lastConfirmedPosition) > 0) {
    bridge.lastConfirmedPosition = result.advancedToPosition;
    // Latest resume token tracks the envelope at the advanced position
    const matching = envelopes.find(e => extractMongoPosition(e).numeric === result.advancedToPosition.numeric);
    if (matching) bridge.lastResumeToken = matching.source.resumeToken;
  }

  return { ...result, latestResumeToken: bridge.lastResumeToken };
}

export function runWriteBack(
  bridgeId: string,
  req: MongoWriteBackRequest,
): { outcome: MongoWriteOutcome; operation?: MongoOperation; auditRow: ReturnType<typeof buildAuditLedgerRow> } {
  const bridge = installed.get(bridgeId);
  if (!bridge) throw new Error(`bridge "${bridgeId}" not installed`);

  const resolution = resolveConflict(withRegisteredPolicy(bridgeId, bridge.conflictPolicies, req));

  if (resolution.decision === "skip") {
    const outcome: MongoWriteOutcome = { kind: "skipped", reason: resolution.reason };
    const auditRow = buildAuditLedgerRow(bridgeId, req.vendorTargetFqn, req.op, outcome, resolution.resolution, { role: req.actorRole, endUserId: req.endUserId });
    return { outcome, auditRow };
  }

  const docForWrite = resolution.document ?? req.document;
  if (docForWrite === null && req.op !== "delete") {
    const outcome: MongoWriteOutcome = { kind: "skipped", reason: "no document to write" };
    const auditRow = buildAuditLedgerRow(bridgeId, req.vendorTargetFqn, req.op, outcome, resolution.resolution, { role: req.actorRole, endUserId: req.endUserId });
    return { outcome, auditRow };
  }

  let operation: MongoOperation;
  switch (req.op) {
    case "create": operation = buildInsertOperation(req.mapping, docForWrite!); break;
    case "update": operation = buildUpdateOperation(req.mapping, docForWrite!, req.primaryKeyValues); break;
    case "delete": operation = buildDeleteOperation(req.mapping, req.primaryKeyValues); break;
  }

  const outcome: MongoWriteOutcome = { kind: "built", statement: stringifyOperation(operation) };
  const auditRow = buildAuditLedgerRow(
    bridgeId, req.vendorTargetFqn, req.op, outcome,
    resolution.resolution,
    { role: req.actorRole, endUserId: req.endUserId },
  );
  return { outcome, operation, auditRow };
}

export function uninstall(bridgeId: string): boolean {
  return installed.delete(bridgeId);
}

export function resetAll(): void {
  installed.clear();
}

export { redactConnectionString };
