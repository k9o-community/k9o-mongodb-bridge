/**
 * k9o-mongodb-bridge — Stack-collection ↔ MongoDB schema mapper.
 *
 * NoSQL note: MongoDB documents have no declared schema. The mapper works from a
 * mapping the operator declares: the field set and types are declared up front
 * (as for the SQL bridges), and unmapped BSON fields are dropped silently. The
 * mapper does not sample documents or infer a schema.
 *
 *   BSON Type                Kilimanjaro Stack
 *   ---------                ---------
 *   double                   number (IEEE 754)
 *   int / int32              number
 *   long / int64             number  — unsafe past Number.MAX_SAFE_INTEGER (caller responsibility)
 *   decimal128               string  (precision-preserved)
 *   string                   string
 *   bool                     boolean
 *   date                     string  (ISO 8601)
 *   timestamp                string  (BSON Timestamp; "secs:i" format preserved)
 *   objectId                 string  (24-hex-char preserve)
 *   binary                   string  (base64-encoded)
 *   regex                    string  ("/pattern/flags" form)
 *   code / codeWithScope     string  (JavaScript source preserved)
 *   minKey / maxKey          string  (BSON sentinel; preserved as "MinKey" / "MaxKey")
 *   null                     null
 *   object / document        object  (recurse; deep)
 *   array                    object  (preserve as array; JSON.stringify on wire)
 *
 * Primary key convention: BSON `_id` (any BSON type; typically ObjectId).
 */

import {
  type ColumnMapping as SharedColumnMapping,
  type TableMapping as SharedTableMapping,
  type StackType,
  canonicaliseTypeName,
  validateTableMappingShape,
  mapRowToDocument,
  mapDocumentToRow,
} from "./shared/index.ts";

export type BsonType =
  | "double" | "int" | "long" | "decimal128"
  | "string"
  | "bool"
  | "date" | "timestamp"
  | "objectId"
  | "binary"
  | "regex"
  | "code" | "codeWithScope"
  | "minKey" | "maxKey"
  | "null"
  | "object" | "array"
  | "unknown";

const BSON_ALIASES: Readonly<Record<string, string>> = {
  "int32": "int",
  "int64": "long",
  "decimal": "decimal128",
  "boolean": "bool",
  "oid": "objectId",
  "objectid": "objectId",
  "datetime": "date",
};

const BSON_KNOWN_SET: ReadonlySet<string> = new Set([
  "double", "int", "long", "decimal128",
  "string", "bool",
  "date", "timestamp", "objectId",
  "binary", "regex",
  "code", "codeWithScope",
  "minKey", "maxKey", "null",
  "object", "array",
]);

export type ColumnMapping = SharedColumnMapping<BsonType>;
export type TableMapping = SharedTableMapping<BsonType>;

/**
 * canonicalBsonType — collapse BSON type variants to canonical token.
 */
export function canonicalBsonType(rawType: string): BsonType {
  return canonicaliseTypeName(rawType, BSON_ALIASES, BSON_KNOWN_SET) as BsonType;
}

/**
 * defaultStackType — map BSON type to default Kilimanjaro Stack type.
 */
export function defaultStackType(bsonType: BsonType): StackType {
  switch (bsonType) {
    case "double":
    case "int":
    case "long":
      return "number";
    case "decimal128":
    case "string":
    case "date":
    case "timestamp":
    case "objectId":
    case "binary":
    case "regex":
    case "code":
    case "codeWithScope":
    case "minKey":
    case "maxKey":
      return "string";
    case "bool":
      return "boolean";
    case "object":
    case "array":
      return "object";
    case "null":
    case "unknown":
      return "unknown";
    default: {
      const _exhaustive: never = bsonType;
      void _exhaustive;
      return "unknown";
    }
  }
}

/**
 * validateMongoTableMapping — vendorTableFqn shape: "database.collection".
 *
 * MongoDB convention: namespace = `<db>.<coll>`; total <= 255 chars; collection
 * cannot start with "system." and cannot contain "$". Lowercase identifier
 * convention applied as floor for k9oField interop (BSON itself is case-sensitive
 * but we enforce lowercase on the mapping side).
 */
export function validateMongoTableMapping(t: TableMapping): void {
  validateTableMappingShape(t, BSON_KNOWN_SET as ReadonlySet<BsonType>);
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(t.vendorTableFqn)) {
    throw new Error(`MongoDB vendorTableFqn must be "database.collection" lowercase: got "${t.vendorTableFqn}".`);
  }
  const collPart = t.vendorTableFqn.split(".")[1] ?? "";
  if (collPart.startsWith("system_")) {
    throw new Error(`MongoDB collection part "${collPart}" reserved (system_ prefix).`);
  }
  if (t.vendorTableFqn.length > 255) {
    throw new Error(`MongoDB namespace exceeds 255-char limit.`);
  }
}

/**
 * mongoDocumentToStackDocument — convert raw BSON-like document (string-valued
 * after wire-format decode) to Kilimanjaro Stack document per mapping.
 *
 * Note: actual BSON decode is gateway-driver-side; this fn assumes string
 * representation in the row map.
 */
export function mongoDocumentToStackDocument(
  row: Record<string, string | null>,
  mapping: TableMapping,
): Record<string, unknown> {
  return mapRowToDocument(row, mapping, defaultStackType);
}

/**
 * stackDocumentToMongoDocument — inverse for write-back.
 */
export function stackDocumentToMongoDocument(
  doc: Record<string, unknown>,
  mapping: TableMapping,
): Record<string, string | null> {
  return mapDocumentToRow(doc, mapping, defaultStackType);
}

/**
 * pickIdField — locate the `_id` mapping in a TableMapping for PK extraction.
 *
 * MongoDB convention: `_id` is the implicit PK on every collection. The bridge
 * mapping declares `_id` as a column with k9oField name (typically "id" or
 * "_id"); this helper finds it.
 */
export function pickIdField(mapping: TableMapping): ColumnMapping | undefined {
  return mapping.columns.find(c => c.vendorColumn === "_id");
}
