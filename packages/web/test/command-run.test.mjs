import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { reduceCampaignScreen } from "../../../dist/packages/web/src/campaign-screen.js";
import { createBrowserCommandRun } from "../../../dist/packages/web/src/command-run.js";
import { createBrowserSession } from "../../../dist/packages/web/src/session.js";

const source = readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8");
const { value: scenario } = parseScenario(JSON.parse(source));

test("retry saves the same failed boundary and advances the generator once", async () => {
  const initial = await createBrowserSession(scenario, source, 809, "fac_cao");
  const attempted = [];
  const run = createBrowserCommandRun(initial, { type: "endTurn" }, {}, async (candidate) => {
    attempted.push(candidate);
    if (attempted.length === 2) return { status: "failed", reason: "test write failure", lastSaved: null };
    return { status: "saved", record: { revision: candidate.persistence.revision + 1 } };
  });
  const first = await run.commitNext();
  assert.equal(first.kind, "saved");
  assert.equal(first.current.persistence.revision, 1);
  const failed = await run.commitNext();
  assert.equal(failed.kind, "blocked");
  assert.equal(failed.candidate.persistence.revision, 1);
  const retry = await run.commitNext();
  assert.equal(retry.kind, "saved");
  assert.equal(retry.current.persistence.revision, 2);
  assert.equal(attempted[1], attempted[2]);
  assert.equal(retry.before, first.current.state);
  assert.equal(retry.current.replay.commands.length, 2);
});

test("a pending write rejects a second commit, and a conflict blocks further commands", async () => {
  const initial = await createBrowserSession(scenario, source, 809, "fac_cao");
  let finish;
  const write = new Promise((resolve) => { finish = resolve; });
  const run = createBrowserCommandRun(initial, { type: "endTurn" }, {}, () => write);
  const pending = run.commitNext();
  await assert.rejects(run.commitNext(), /already being saved/);
  finish({ status: "conflict", latest: null });
  assert.equal((await pending).kind, "blocked");
  assert.deepEqual(await run.commitNext(), {
    kind: "done", error: "현재 진행을 이어가기 전에 최신 저장을 다시 열어야 합니다.",
  });
});

test("audit restores the original screen and clamps replay navigation", async () => {
  const initial = await createBrowserSession(scenario, source, 809, "fac_cao");
  const play = { kind: "play", tab: "people" };
  const opened = reduceCampaignScreen(play, { type: "audit", replay: initial.replay });
  assert.equal(opened.kind, "audit");
  assert.equal(reduceCampaignScreen(opened, { type: "seek", step: 99 }).step, 0);
  assert.equal(reduceCampaignScreen(opened, { type: "leave-audit" }), play);
  const title = { kind: "title" };
  assert.equal(reduceCampaignScreen(reduceCampaignScreen(title, {
    type: "audit", replay: initial.replay,
  }), { type: "leave-audit" }), title);
});
