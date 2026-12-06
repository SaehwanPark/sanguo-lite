import assert from "node:assert/strict";
import test from "node:test";
import { McpAuditClient, runCampaignViaMcp } from "../scripts/lib/mcp-audit-client.mjs";

test("McpAuditClient supports advisorOverride, advance_turns events, and replay audit", { timeout: 30_000 }, async () => {
  const client = new McpAuditClient({ enableFullReplayExport: true });
  try {
    const scenarios = await client.listScenarios();
    assert.ok(scenarios.some((scenario) => scenario.id === "scen_guandu_realm_200"));

    const created = await client.createSession({
      scenarioId: "scen_guandu_realm_200",
      seed: 5100,
      activeFactionId: "fac_liu_bei",
      difficulty: "normal",
      advisorOverride: { intellect: 88, style: "diplomatic" },
    });
    assert.ok(created.advisorId);
    assert.equal(created.state.generals[created.advisorId]?.stats.intellect, 88);
    assert.equal(created.state.generals[created.advisorId]?.advisorStyle, "diplomatic");

    if (created.state.factions.fac_liu_bei?.activeAdvisorId !== created.advisorId) {
      const assigned = await client.applyCommand(created.sessionId, {
        type: "assignAdvisor",
        generalId: created.advisorId,
      });
      assert.equal(assigned.outcome.ok, true);
    }

    const advanced = await client.advanceTurns(created.sessionId, 2, "auto");
    assert.ok(Array.isArray(advanced.events));
    assert.ok(advanced.turnsAdvanced >= 1);

    const exported = await client.exportReplay(created.sessionId, { format: "compact", compression: "gzip-base64" });
    const audited = await client.auditReplay({ replayGzipBase64: exported.gzipBase64 });
    assert.equal(audited.matches, true, JSON.stringify(audited));
  } finally {
    await client.close();
  }
});

test("runCampaignViaMcp executes a full 12-turn campaign through MCP and verifies replay", { timeout: 30_000 }, async () => {
  const client = new McpAuditClient({ enableFullReplayExport: true });
  try {
    const result = await runCampaignViaMcp(client, {
      scenarioId: "scen_guandu_realm_200",
      policy: "auto",
      powerTier: "weak",
      factionId: "fac_liu_bei",
      intellectTier: "mid",
      intellect: 88,
      advisorStyle: "balanced",
      difficulty: "normal",
      seed: 5100,
      turns: 12,
      comparisonHorizon: 6,
      verifyReplay: true,
    });

    assert.equal(result.replayVerified, true);
    assert.equal(result.snapshots.at(-1)?.outcome, result.outcome);
    assert.equal(result.snapshots.at(-1)?.cityCount, result.finalCities);
    assert.equal(result.comparison.turn <= 6, true);
    assert.ok(result.commandCount > 0);
  } finally {
    await client.close();
  }
});

test("easy:weak:mid (Liu Bei, intellect 88) expands beyond 2 cities within 48 months via MCP", { timeout: 30_000 }, async () => {
  const client = new McpAuditClient({ enableFullReplayExport: true });
  try {
    const result = await runCampaignViaMcp(client, {
      scenarioId: "scen_guandu_realm_200",
      policy: "auto",
      powerTier: "weak",
      factionId: "fac_liu_bei",
      intellectTier: "mid",
      intellect: 88,
      advisorStyle: "balanced",
      difficulty: "easy",
      seed: 5100,
      turns: 48,
      comparisonHorizon: 48,
      verifyReplay: false,
    });

    assert.equal(result.survived, true);
    assert.ok(result.finalCities >= 3, `Expected Liu Bei to expand beyond 2 cities, got ${result.finalCities}`);
  } finally {
    await client.close();
  }
});
