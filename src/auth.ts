/**
 * k9o-mongodb-bridge — MongoDB connection-string storage + validation.
 *
 * Connection-string shapes:
 *
 *   1. Standard:    mongodb://[user:pass@]host[:port][,host2:port2]/[db][?opts]
 *   2. SRV:         mongodb+srv://[user:pass@]hostname[/db][?opts]
 *      (DNS SRV-record discovery for replica-set / sharded-cluster topology)
 *
 * Auth mechanisms:
 *   - SCRAM-SHA-256 (default 4.0+; preferred)
 *   - SCRAM-SHA-1 (3.x compat; deprecated)
 *   - MONGODB-X509 (certificate-based; `authMechanism=MONGODB-X509`)
 *   - MONGODB-AWS (IAM; `authMechanism=MONGODB-AWS` + ENV creds)
 *   - PLAIN (LDAP integration; not recommended)
 *
 * Change Stream requires replica-set OR sharded-cluster topology (NOT standalone).
 */

import { validateBridgeIdentifier } from "./shared/index.ts";

export type AuthMechanism =
  | "SCRAM-SHA-256" | "SCRAM-SHA-1"
  | "MONGODB-X509" | "MONGODB-AWS"
  | "PLAIN" | "DEFAULT";

export type Topology = "replica_set" | "sharded" | "single";  // single = NOT supported for CDC

export type BridgeConnectionConfig = {
  /** MongoDB connection string (mongodb:// or mongodb+srv://) */
  connectionString: string;
  /** Auth mechanism — derived from URL `authMechanism` query param or SCRAM-SHA-256 default */
  authMechanism: AuthMechanism;
  /** Database name (where collections live + bridge state stores) */
  databaseName: string;
  /** Bridge identifier (operator-chosen) */
  bridgeId: string;
  /** Topology kind — operator-declared (operator verifies via `rs.status()` / `sh.status()`) */
  topology?: Topology;
  /** Read-preference for Change Stream consumer (default: "primary" — must be primary for ChS) */
  readPreference?: "primary" | "primaryPreferred" | "secondary";
};

/**
 * validateConnectionString — defensive shape check for mongodb:// or mongodb+srv://.
 */
export function validateConnectionString(s: string): void {
  if (!s) throw new Error("connectionString is empty.");
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error(`connectionString is not a valid URI: ${s.slice(0, 40)}...`);
  }
  if (parsed.protocol !== "mongodb:" && parsed.protocol !== "mongodb+srv:") {
    throw new Error(`connectionString scheme must be mongodb:// or mongodb+srv://; got ${parsed.protocol}`);
  }
  if (!parsed.hostname) {
    throw new Error("connectionString missing host.");
  }
  // SRV form must NOT include port (DNS SRV provides them)
  if (parsed.protocol === "mongodb+srv:" && parsed.port) {
    throw new Error("mongodb+srv:// URLs must not include an explicit port (DNS SRV provides ports).");
  }
}

/**
 * deriveAuthMechanism — infer auth from URL query param.
 */
export function deriveAuthMechanism(s: string): AuthMechanism {
  try {
    const url = new URL(s);
    const mech = url.searchParams.get("authMechanism")?.toUpperCase();
    switch (mech) {
      case "SCRAM-SHA-256": return "SCRAM-SHA-256";
      case "SCRAM-SHA-1":   return "SCRAM-SHA-1";
      case "MONGODB-X509":  return "MONGODB-X509";
      case "MONGODB-AWS":   return "MONGODB-AWS";
      case "PLAIN":         return "PLAIN";
      default: return "DEFAULT";  // server-side negotiation (SCRAM-SHA-256 on 4.0+)
    }
  } catch {
    return "DEFAULT";
  }
}

/**
 * validateDatabaseName — MongoDB database-name rules.
 *
 * - 64-char limit (3.x+); UTF-8; cannot contain: /\."$*<>:|? + null byte.
 * - Case-sensitive but case-insensitive on Windows.
 * - Cannot be empty.
 */
export function validateDatabaseName(name: string): void {
  if (!name) throw new Error("databaseName is empty.");
  if (name.length > 64) throw new Error("databaseName exceeds 64-char limit.");
  if (/[\/\\."$*<>:|?\x00]/.test(name)) {
    throw new Error(`databaseName contains illegal characters: "${name}".`);
  }
}

/**
 * validateCollectionName — MongoDB collection-name rules.
 *
 * - 120-char limit (effective; full namespace db.coll ≤ 255 chars).
 * - Cannot start with "system." (reserved).
 * - Cannot contain "$" (reserved).
 * - Bridge enforces 63-char floor for back-compat with SQL siblings.
 */
export function validateCollectionName(name: string, sqlBackCompat = true): void {
  if (!name) throw new Error("collectionName is empty.");
  const limit = sqlBackCompat ? 63 : 120;
  if (name.length > limit) {
    throw new Error(`collectionName exceeds ${limit}-char limit${sqlBackCompat ? " (SQL back-compat)" : ""}.`);
  }
  if (name.startsWith("system.")) {
    throw new Error(`collectionName cannot start with "system." (reserved namespace).`);
  }
  if (name.includes("$")) {
    throw new Error(`collectionName cannot contain "$" (reserved character).`);
  }
}

/**
 * validateBridgeConfig — full shape validation.
 */
export function validateBridgeConfig(c: Partial<BridgeConnectionConfig>): asserts c is BridgeConnectionConfig {
  if (!c.bridgeId) throw new Error("bridgeId is required.");
  validateBridgeIdentifier(c.bridgeId, "bridgeId");
  validateConnectionString(c.connectionString ?? "");
  validateDatabaseName(c.databaseName ?? "");
  c.authMechanism = c.authMechanism ?? deriveAuthMechanism(c.connectionString ?? "");
  if (c.topology === "single") {
    throw new Error("topology=single is not supported (Change Streams require replica_set or sharded).");
  }
}

/**
 * redactConnectionString — strip password from mongodb URI.
 */
export function redactConnectionString(s: string): string {
  if (!s) return "";
  try {
    const url = new URL(s);
    if (url.password) url.password = "****";
    return url.toString();
  } catch {
    return "(unparseable connection string)";
  }
}
