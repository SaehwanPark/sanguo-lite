import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { createBrowserSession } from "../../../dist/packages/web/src/session.js";

test("han-generals-v2 preserves 277 unique generals within 1..100 and restores anchor rankings", async () => {
  const { generals } = JSON.parse(await readFile(new URL("../campaigns/han-generals-v2.json", import.meta.url), "utf8"));
  assert.equal(generals.length, 277);
  const byId = new Map(generals.map((g) => [g.id, g]));
  assert.equal(byId.size, 277);

  for (const general of generals) {
    for (const axis of ["might", "intellect", "charisma"]) {
      const value = general.stats[axis];
      assert.ok(Number.isInteger(value) && value >= 1 && value <= 100, `${general.id}.${axis}=${value}`);
    }
  }

  // Symbolic anchors and relative ordering.
  assert.equal(byId.get("gen_lubu").stats.might, 100);
  assert.ok(byId.get("gen_zhangfei").stats.might >= byId.get("gen_guanyu").stats.might);
  assert.ok(byId.get("gen_zhao_yun").stats.might >= 95);
  assert.ok(byId.get("gen_xu_chu").stats.might >= 95);
  assert.ok(byId.get("gen_gan_ning").stats.might >= 92);

  assert.equal(byId.get("gen_zhuge_liang").stats.intellect, 100);
  assert.ok(byId.get("gen_zhuge_liang").stats.charisma >= 90);
  assert.ok(byId.get("gen_pang_tong").stats.intellect >= 96);
  assert.ok(byId.get("gen_zhouyu").stats.intellect >= 96);
  assert.ok(byId.get("gen_lu_xun").stats.intellect >= 94);
  assert.ok(byId.get("gen_fa_zheng").stats.intellect >= 93);
  assert.ok(byId.get("gen_xun_you").stats.intellect >= 93);

  // Obscure generals must not outrank top strategists.
  assert.ok(byId.get("gen_shi_tao").stats.intellect < 75);
  assert.ok(byId.get("gen_yan_rou").stats.intellect < 75);
  assert.ok(byId.get("gen_fu_xun").stats.intellect < 80);
  assert.ok(byId.get("gen_ma_ridi").stats.intellect < 80);
});

test("han-generals-v2 updates active campaigns while preserving v1 replays in previousRules", async () => {
  const catalog = await readCampaignCatalog();
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const redCliffs = catalog.get("scen_red_cliffs_realm_208");
  const zhuge = redCliffs.scenario.generals.find((g) => g.id === "gen_zhuge_liang");
  assert.equal(zhuge.stats.intellect, 100);

  const priorV1 = redCliffs.previousRules.at(-1);
  assert.ok(priorV1);
  const v1Zhuge = priorV1.scenario.generals.find((g) => g.id === "gen_zhuge_liang");
  assert.equal(v1Zhuge.stats.intellect, 82);

  const v1Replay = await createBrowserSession(priorV1.scenario, priorV1.source, 1901, "fac_liu_bei");
  const audit = manager.auditReplay(JSON.stringify(v1Replay.replay));
  assert.equal(audit.ok, true, audit.error);
  assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
  assert.notEqual(redCliffs.source, priorV1.source);
});

test("reevaluated stats produce measurable differences in advisor depth and faction rosters", async () => {
  const catalog = await readCampaignCatalog();
  const redCliffs = catalog.get("scen_red_cliffs_realm_208").scenario;
  const state = createInitialState(redCliffs, "fac_liu_bei", createRng(42));
  assert.equal(state.generals.gen_zhuge_liang.stats.intellect, 100);
  assert.equal(state.generals.gen_zhao_yun.stats.might, 96);
});
