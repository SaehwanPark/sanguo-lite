import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { trustedMcpAuditEnv } from "./lib/trusted-mcp-audit-env.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const options = parseOptions(process.argv.slice(2));
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const playerFactionId = "fac_cao";
const scenarioId = "scen_guandu_realm_200";
const client = new Client({ name: "sanguo-lite-p4b-council-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  env: trustedMcpAuditEnv(),
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write("MCP server: " + chunk.toString()));

await mkdir(resolve(outputDirectory, "replays"), { recursive: true });
let auditError;
let run;
let deterministicRepeat = null;
try {
  await client.connect(transport);
  run = await simulate(client, options.seed, true);
  process.stdout.write(`seed ${options.seed}: ${run.agenda.length} agenda items, ${run.openReplay.commands} commands, replay ok\n`);
  if (options.verifyReplay) {
    const repeated = await simulate(client, options.seed, false);
    assert.equal(repeated.openReplay.sha256, run.openReplay.sha256, "Open-agenda replay changed for the same seed.");
    assert.equal(repeated.ignoredReplay.sha256, run.ignoredReplay.sha256, "Ignored-agenda replay changed for the same seed.");
    deterministicRepeat = {
      seed: options.seed,
      openReplaySha256: repeated.openReplay.sha256,
      ignoredReplaySha256: repeated.ignoredReplay.sha256,
      matches: true,
    };
  }
} catch (error) {
  auditError = error;
} finally {
  try {
    await client.close();
  } catch (error) {
    auditError ??= error;
  }
}
if (auditError !== undefined) throw auditError;

const report = {
  formatVersion: 1,
  title: "P4-4B quarterly council and replay audit",
  applicationVersion: version,
  sourceCommit,
  cli: `node scripts/audit-p4b-council.mjs --seed=${options.seed}${options.verifyReplay ? " --verify-replay" : ""}`,
  scenarioId,
  playerFactionId,
  seed: options.seed,
  monthsAdvanced: run.monthsAdvanced,
  councilRulesVersion: run.councilRulesVersion,
  agenda: run.agenda,
  openedAgenda: run.openedAgenda,
  ignoredAgenda: run.ignoredAgenda,
  replayAudits: [run.openReplay, run.ignoredReplay],
  deterministicRepeat,
  limitations: [
    "This fixed Guandu campaign verifies the council contract and replay serialization, not long-horizon campaign balance or organic agenda frequency.",
    "The two governors are assigned through legal player commands before the simulation so the report contains a reproducible front-and-rear opinion pair.",
    "Public intelligence precision and intervention value remain part of the P5 integrated audit.",
  ],
};
await writeFile(resolve(outputDirectory, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(resolve(outputDirectory, "README.md"), renderReadme(report));
process.stdout.write(`${JSON.stringify({
  report: resolve(outputDirectory, "report.json"),
  agendaItems: report.agenda.length,
  openChoices: report.agenda.reduce((sum, item) => sum + item.options.length, 0),
  openReplayAudit: report.replayAudits[0],
  ignoredReplayAudit: report.replayAudits[1],
  deterministicRepeat,
}, null, 2)}\n`);

async function simulate(activeClient, seed, writeReplays) {
  const created = await callTool(activeClient, "create_session", { scenarioId, seed, activeFactionId: playerFactionId });
  const sessionId = created.sessionId;
  let state = created.state;
  assert.equal(state.councilRulesVersion, 1);
  assert.equal(state.campaignRules.strategy, "realm");
  const initialAbsoluteMonth = state.year * 12 + state.month;

  for (const generalId of ["gen_xuhuang", "gen_liufu"]) {
    const command = { type: "designateKeyRetainer", generalId, role: "governor", assign: true };
    const legal = await callTool(activeClient, "list_legal_commands", { sessionId, factionId: playerFactionId });
    assert.ok(legal.some((candidate) => JSON.stringify(candidate) === JSON.stringify(command)),
      `Governor assignment for ${generalId} is not a legal command.`);
    const result = await callTool(activeClient, "apply_command", { sessionId, command });
    assert.equal(result.outcome.ok, true, `Could not assign governor ${generalId}: ${JSON.stringify(result.outcome.error)}`);
    state = result.state;
  }

  const directive = { version: 1, objective: "preserve", risk: "cautious", rivalFactionId: "fac_yuan", protectedFactionId: "fac_yuan" };
  const directiveResult = await callTool(activeClient, "apply_command", {
    sessionId,
    command: { type: "setCourtDirective", directive },
  });
  assert.equal(directiveResult.outcome.ok, true, `Could not set the protection directive: ${JSON.stringify(directiveResult.outcome.error)}`);
  state = directiveResult.state;

  let actions = 0;
  while (absoluteMonthDifference(state, initialAbsoluteMonth) < 3 && state.phase !== "ended") {
    state = await settlePrompts(activeClient, sessionId, state);
    if (absoluteMonthDifference(state, initialAbsoluteMonth) >= 3 || state.phase === "ended") break;
    const previousMonth = state.year * 12 + state.month;
    const advanced = await callTool(activeClient, "advance_turns", { sessionId, turns: 1, aiPolicy: "auto" });
    state = advanced.state;
    if (advanced.turnsAdvanced === 0 && state.pendingDecision == null && state.phase === "strategy") {
      throw new Error(`MCP made no progress in ${scenarioId}, seed ${seed}, at ${state.year}-${state.month}.`);
    }
    if (state.year * 12 + state.month < previousMonth) throw new Error("Campaign month moved backwards.");
    actions += 1;
    if (actions > 24) throw new Error(`Campaign exceeded the 24-step limit for seed ${seed}.`);
  }
  state = await settlePrompts(activeClient, sessionId, state);
  const monthsAdvanced = absoluteMonthDifference(state, initialAbsoluteMonth);
  assert.equal(monthsAdvanced, 3, `Expected three advanced months; observed ${monthsAdvanced}.`);
  assert.equal(state.phase, "strategy", "The quarterly briefing should be available on the strategy screen.");
  assert.equal(state.pendingDecision, null, "Mandatory decisions must be resolved before the agenda is reviewed.");

  const agenda = state.quarterlyBriefing?.councilAgenda ?? [];
  assert.ok(agenda.length >= 1 && agenda.length <= 2, `Expected one or two quarterly agendas, got ${agenda.length}.`);
  assert.ok(agenda.every((item) => item.status === "open" && item.expiresAtMonth >= state.year * 12 + state.month));
  const roles = new Set(agenda.flatMap((item) => item.opinions.map((opinion) => opinion.role)));
  for (const role of ["front-governor", "rear-governor", "advisor", "high-intellect"]) {
    assert.ok(roles.has(role), `Expected an actual ${role} opinion in the quarterly briefing.`);
  }
  const contested = agenda.find((item) => item.options.length >= 2
    && new Set(item.opinions.map((opinion) => opinion.optionId)).size >= 2);
  assert.ok(contested, "Expected one agenda with multiple legal options and differing advice.");

  const openReplay = await exportAndAudit(activeClient, sessionId, seed, "agenda-open", writeReplays);
  const loyaltyBefore = Object.fromEntries(Object.entries(state.generals).map(([id, general]) => [id, general.loyalty]));
  const openCommand = { type: "proposeCourtAgendaDecision", agendaItemId: contested.id };
  const legal = await callTool(activeClient, "list_legal_commands", { sessionId, factionId: playerFactionId });
  assert.ok(legal.some((candidate) => JSON.stringify(candidate) === JSON.stringify(openCommand)));
  const opened = await callTool(activeClient, "apply_command", { sessionId, command: openCommand });
  assert.equal(opened.outcome.ok, true, `Could not open council agenda ${contested.id}.`);
  assert.equal(opened.state.pendingDecision?.agendaItemId, contested.id);
  assert.equal(opened.state.pendingDecision?.choices?.length, contested.options.length);
  const ignored = await callTool(activeClient, "apply_command", {
    sessionId,
    command: { type: "advisorDecision", choice: "decline" },
  });
  assert.equal(ignored.outcome.ok, true, "Ignoring advice should resolve the decision.");
  assert.equal(ignored.state.quarterlyBriefing.councilAgenda.find((item) => item.id === contested.id)?.status, "ignored");
  assert.deepEqual(Object.fromEntries(Object.entries(ignored.state.generals).map(([id, general]) => [id, general.loyalty])), loyaltyBefore,
    "Ignoring an agenda must not change general loyalty.");
  assert.ok(ignored.events.some((event) => event.type === "advisorAgendaResolved" && event.outcome === "ignored"));
  const ignoredReplay = await exportAndAudit(activeClient, sessionId, seed, "agenda-ignored", writeReplays);

  return {
    monthsAdvanced,
    councilRulesVersion: state.councilRulesVersion,
    agenda: agenda.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      status: item.status,
      openedAtMonth: item.openedAtMonth,
      expiresAtMonth: item.expiresAtMonth,
      confidence: item.confidence ?? null,
      evidenceKind: item.evidenceKind ?? null,
      options: item.options.map((option) => ({ id: option.id, kind: option.kind, commandType: option.order.type })),
      opinions: item.opinions.map((opinion) => ({
        generalId: opinion.generalId,
        role: opinion.role,
        cityId: opinion.cityId ?? null,
        optionId: opinion.optionId,
      })),
      advisorSummary: item.advisorSummary,
    })),
    openedAgenda: { agendaItemId: contested.id, choiceCount: opened.state.pendingDecision.choices.length },
    ignoredAgenda: { agendaItemId: contested.id, status: ignored.state.quarterlyBriefing.councilAgenda.find((item) => item.id === contested.id).status,
      loyaltyUnchanged: true },
    openReplay,
    ignoredReplay,
  };
}

async function settlePrompts(activeClient, sessionId, initialState) {
  let state = initialState;
  for (let guard = 0; guard < 1_000; guard += 1) {
    if (state.phase === "ended") return state;
    if (state.phase === "event") {
      const event = state.events.find(({ id }) => id === state.pendingEventId);
      assert.ok(event?.choices[0], `Missing a legal choice for event ${state.pendingEventId}.`);
      const legal = await callTool(activeClient, "list_legal_commands", { sessionId, factionId: state.activeFactionId });
      const choice = event.choices.find(({ id }) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === id));
      assert.ok(choice, `No legal choice for event ${event.id}.`);
      const result = await callTool(activeClient, "apply_command", { sessionId, command: { type: "chooseEvent", choiceId: choice.id } });
      assert.equal(result.outcome.ok, true, `Could not resolve event ${event.id}.`);
      state = result.state;
      continue;
    }
    if (state.phase === "battle") {
      const factionId = state.battle.activeFactionId;
      const legal = await callTool(activeClient, "list_legal_commands", { sessionId, factionId });
      const command = legal.find((candidate) => candidate.type === "setBattleControl" && candidate.control === "automatic")
        ?? legal.find((candidate) => candidate.type === "delegateBattle");
      assert.ok(command, `No automatic battle command for ${factionId}.`);
      const result = await callTool(activeClient, "apply_command", { sessionId, command, playerBattleAutomation: true });
      assert.equal(result.outcome.ok, true, `Could not resolve battle command ${command.type}.`);
      state = result.state;
      continue;
    }
    if (state.pendingDecision != null) {
      const choice = state.pendingDecision.kind === "prisoners" ? "release"
        : state.pendingDecision.choices !== undefined ? "delegate" : "approve";
      const result = await callTool(activeClient, "apply_command", { sessionId, command: { type: "advisorDecision", choice } });
      assert.equal(result.outcome.ok, true, `Could not resolve pending ${state.pendingDecision.kind} decision.`);
      state = result.state;
      continue;
    }
    return state;
  }
  throw new Error(`Prompt resolution exceeded 1,000 actions in ${sessionId}.`);
}

async function exportAndAudit(activeClient, sessionId, seed, suffix, writeReplay) {
  const exported = await callTool(activeClient, "export_replay", { sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replayAudit = await callTool(activeClient, "audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `${suffix} replay mismatch: ${JSON.stringify(replayAudit.mismatch)}`);
  const replaySha256 = createHash("sha256").update(compressed).digest("hex");
  const replayFile = `replays/guandu-${playerFactionId}-seed-${seed}-${suffix}.json.gz`;
  if (writeReplay) await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    replayFile: writeReplay ? replayFile : null,
    sha256: replaySha256,
    commands: exported.replayMetadata.commandCount,
    events: exported.replayMetadata.eventCount,
    snapshots: exported.replayMetadata.snapshotCount,
    matches: replayAudit.matches,
    commandsReplayed: replayAudit.commandsReplayed,
  };
}

async function callTool(activeClient, name, args = {}) {
  const result = await activeClient.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  if (result.isError === true) throw new Error(`MCP tool ${name} failed: ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

function parseOptions(args) {
  const options = { output: "artifacts/simulation-audit/p4b-council", seed: 809, verifyReplay: false };
  for (const arg of args) {
    if (arg === "--verify-replay") options.verifyReplay = true;
    else {
      const [key, value] = arg.split("=", 2);
      if (key === "--output" && value !== undefined) options.output = value;
      else if (key === "--seed" && value !== undefined) options.seed = Number(value);
      else throw new Error(`Unknown audit option: ${arg}`);
    }
  }
  if (!Number.isInteger(options.seed) || options.seed < 0 || options.seed > 0xffff_ffff) {
    throw new RangeError("The audit seed must be an unsigned 32-bit integer.");
  }
  return options;
}

function absoluteMonthDifference(state, initialAbsoluteMonth) {
  return state.year * 12 + state.month - initialAbsoluteMonth;
}

function renderReadme(report) {
  const agendaLines = report.agenda.map((item) => `- **${item.title}** (${item.kind}, ${item.status}, ${item.options.length} choices, expires ${item.expiresAtMonth})`).join("\n");
  return `# P4-4B 어전회의 재현 감사\n\n`
    + `버전 ${report.applicationVersion}, 코드 기준 \`${report.sourceCommit}\`, 시나리오 \`${report.scenarioId}\`, `
    + `세력 \`${report.playerFactionId}\`, 시드 ${report.seed}로 세 달을 진행했다. 실제 합법 명령으로 낙양 접경 태수와 수춘 후방 태수를 배치하고, 원소 세력 보호 방침을 설정했다.\n\n`
    + `## 분기 안건\n\n${agendaLines}\n\n`
    + `안건은 최대 2건이고, 실제 접경·후방 태수와 책사·고지력 장수의 의견을 담는다. 두 가지 합법 선택지가 있는 안건을 열어 진언 무시를 적용했으며 충성도 변화가 없었다.\n\n`
    + `## 리플레이\n\n`
    + `| 시점 | 명령 | 리플레이 SHA-256 | 감사 | 파일 |\n| --- | ---: | --- | --- | --- |\n`
    + report.replayAudits.map((replay, index) => `| ${index === 0 ? "회의 열기 전" : "진언 무시 후"} | ${replay.commands} | \`${replay.sha256}\` | ${replay.matches ? "통과" : "실패"} | [gzip JSON](${replay.replayFile}) |`).join("\n")
    + `\n\n각 저장 리플레이는 MCP audit_replay로 재생해 명령·이벤트·체크포인트 일치를 확인했다. `
    + `같은 시드 반복 감사 결과는 report.json의 deterministicRepeat에 있다.\n\n`
    + `## 재현\n\n~~~sh\nnpm run audit:p4b-council -- --seed=${report.seed} --verify-replay\n~~~\n\n`
    + `이 표본은 고정 Guandu 판의 계약과 리플레이 재현을 확인하며 장기 밸런스나 자연 안건 빈도를 측정하지 않는다. `
    + `첩보 정밀도와 군주 개입의 효용은 P5 통합 감사에서 별도 판정한다.\n`;
}
