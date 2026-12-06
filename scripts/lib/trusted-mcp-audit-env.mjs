export function trustedMcpAuditEnv(source = process.env) {
  return {
    ...Object.fromEntries(Object.entries(source).filter(([, value]) => typeof value === "string")),
    SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "1",
  };
}
