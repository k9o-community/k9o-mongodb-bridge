/**
 * k9o-mongodb-bridge: MongoDB connector for K9O.
 *
 * A surface-only release: it declares the two install-bound
 * analytics surfaces (MongoDB as a source, MongoDB as a sink) with the databridge grants and egress from the
 * operator binding. A platform driver runs it, so it ships no extension code, no tables, no migrations, no schema
 * block, no runtime API and no background logic. The unshipped helper library stays under src/.
 */

import type { Manifest } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

export const manifest: Manifest = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "mongodb-bridge",
  name: "MongoDB Bridge",
  version: "1.1.2",
  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },
  description:
    "Connects K9O datasets to MongoDB: reads from MongoDB into a dataset and writes a dataset out to MongoDB. The connection comes from the install's binding.",
  permissions: [
    // No documents, collections, attributes or webhooks grants. The extension ships no function, so nothing calls them; a webhook subscription needs a declared verification scheme and a handler.
    // The databridge grants name the two surfaces; there is no extension code and no state table (a surface-only release ships the canonical empty bundle); egress hosts come from the operator binding.
    { domain: "databridge", action: "write_analytics", qualifier: "*" },
    { domain: "databridge", action: "read_analytics", qualifier: "*" },
    { domain: "egress", action: "fetch", qualifier: "@binding" },
  ],
  surfaces: {
    // No extension code: a platform driver runs this bridge. Direction is the surface; the kind is the vendor field.
    console: null,
    runtime_api: null,
    background_logic: null,
    analytics_write: { target: "install-bound", source_vendor: "mongodb" },
    analytics_read: { target: "install-bound", sink_vendor: "mongodb" },
  },
  attribution: {
    built_by: "kilimanjaro",
    function_category: "data-bridge",
  },
  listing: {
    tagline: "Connect K9O to MongoDB",
    documentation_url: "https://github.com/k9o-community/k9o-mongodb-bridge/docs/",
    long_description:
      "**MongoDB connector for K9O.** Reads from MongoDB into a K9O dataset and writes a dataset out to MongoDB, through install-bound analytics surfaces with the databridge grants. The connection is set when the connector is bound to a project. It has no Console, runtime API or background logic.",
    categories_secondary: ["data-bridge", "mongodb-bridge"],
    keywords: ["mongodb-bridge", "data-bridge", "mongodb"],
  } as Manifest["listing"] & {
    readonly appIconUrl?: string;
    readonly bannerUrl?: string;
    readonly previewUrls?: readonly string[];
  },
};
