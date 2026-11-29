import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import test from "node:test";

async function callTool(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  let value = null;
  if (text.length > 0) {
    try {
      value = JSON.parse(text);
    } catch {
      value = text;
    }
  }
  return { value, isError: result.isError === true };
}

test("stdio MCP tools run a seeded session and reproduce its replay", { timeout: 20_000 }, async () => {
  const client = new Client({ name: "sanguo-lite-mcp-contract", version: "0.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/packages/mcp/src/server.js"],
    cwd: process.cwd(),
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      "advance_turns",
      "apply_command",
      "audit_replay",
      "create_session",
      "export_replay",
      "get_game_state",
      "list_legal_commands",
      "list_scenarios",
    ]);

    const scenarios = await callTool(client, "list_scenarios");
    assert.equal(scenarios.value[0].id, "scen_guandu_200");
    assert.equal(scenarios.value[0].cities, 8);

    const created = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 2026,
      activeFactionId: "fac_cao",
    });
    const sessionId = created.value.sessionId;
    assert.equal(created.value.state.month, 1);

    const legal = await callTool(client, "list_legal_commands", { sessionId, factionId: "fac_cao" });
    assert.ok(legal.value.some((command) => command.type === "developCity" && command.cityId === "city_xuchang"));
    assert.ok(legal.value.some((command) => command.type === "endTurn"));

    const developed = await callTool(client, "apply_command", {
      sessionId,
      command: { type: "developCity", cityId: "city_xuchang" },
    });
    assert.equal(developed.value.outcome.ok, true);
    assert.equal(developed.value.state.cities.city_xuchang.development, 85);
    assert.equal(developed.value.events[0].type, "cityDevelopmentImproved");

    const advanced = await callTool(client, "advance_turns", { sessionId, turns: 2, aiPolicy: "passive" });
    assert.equal(advanced.value.turnsAdvanced, 2);
    assert.equal(advanced.value.state.month, 3);

    const exported = await callTool(client, "export_replay", { sessionId });
    assert.equal(exported.value.replay.commands.length, 3);
    assert.equal(exported.value.replay.domainEvents.length, 3);
    assert.equal(exported.value.replay.snapshots.length, 4);

    const audited = await callTool(client, "audit_replay", { replayJson: exported.value.json });
    assert.equal(audited.value.matches, true);
    assert.equal(audited.value.commandsReplayed, 3);

    const second = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 2026,
      activeFactionId: "fac_cao",
    });
    await callTool(client, "apply_command", {
      sessionId: second.value.sessionId,
      command: { type: "developCity", cityId: "city_xuchang" },
    });
    await callTool(client, "advance_turns", { sessionId: second.value.sessionId, turns: 2 });
    const secondReplay = await callTool(client, "export_replay", { sessionId: second.value.sessionId });
    assert.deepEqual(secondReplay.value.replay, exported.value.replay);

    const rejectedSession = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 9,
      activeFactionId: "fac_cao",
    });
    const stateBeforeRejection = await callTool(client, "get_game_state", { sessionId: rejectedSession.value.sessionId });
    const rejected = await callTool(client, "apply_command", {
      sessionId: rejectedSession.value.sessionId,
      command: { type: "developCity", cityId: "city_ye" },
    });
    assert.deepEqual(rejected.value.outcome.error, {
      code: "city-not-owned", cityId: "city_ye", factionId: "fac_cao",
    });
    const stateAfterRejection = await callTool(client, "get_game_state", { sessionId: rejectedSession.value.sessionId });
    assert.deepEqual(stateAfterRejection.value, stateBeforeRejection.value);
    const rejectedReplay = await callTool(client, "export_replay", { sessionId: rejectedSession.value.sessionId });
    assert.equal(rejectedReplay.value.replay.commands[0].outcome.ok, false);
    assert.deepEqual(rejectedReplay.value.replay.snapshots[0].state, rejectedReplay.value.replay.snapshots[1].state);
    const rejectedAudit = await callTool(client, "audit_replay", { replayJson: rejectedReplay.value.json });
    assert.equal(rejectedAudit.value.matches, true);

    const tamperedReplay = structuredClone(exported.value.replay);
    tamperedReplay.snapshots[2].state.month = 12;
    const tampered = await callTool(client, "audit_replay", { replayJson: JSON.stringify(tamperedReplay) });
    assert.equal(tampered.value.matches, false);
    assert.equal(tampered.value.mismatch.kind, "snapshot");
    assert.equal(tampered.value.mismatch.afterCommandCount, 2);

    const invalid = await callTool(client, "apply_command", {
      sessionId,
      command: { type: "march", cityId: "city_xuchang" },
    });
    assert.equal(invalid.isError, true);
  } finally {
    await client.close();
  }
});
