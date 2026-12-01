export const declaration = {
  surfaces: {
    analytics_write: { target: "install-bound", source_vendor: "mongodb" },
    analytics_read: { target: "install-bound", sink_vendor: "mongodb" },
    console: null,
    runtime_api: null,
    background_logic: null,
  },
  permissions: [
    { domain: "databridge", action: "write_analytics", qualifier: "*" },
    { domain: "databridge", action: "read_analytics", qualifier: "*" },
    { domain: "egress", action: "fetch", qualifier: "@binding" },
  ],
};
