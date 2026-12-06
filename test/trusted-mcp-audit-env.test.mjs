import assert from "node:assert/strict";
import test from "node:test";
import { trustedMcpAuditEnv } from "../scripts/lib/trusted-mcp-audit-env.mjs";

test("trusted MCP audit environment opts into full replay export and preserves string settings", () => {
  assert.deepEqual(trustedMcpAuditEnv({ PATH: "/bin", SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "0", IGNORED: undefined }), {
    PATH: "/bin",
    SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "1",
  });
});
