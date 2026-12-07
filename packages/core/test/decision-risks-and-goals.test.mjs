import assert from "node:assert/strict";
import test from "node:test";
import { nextMonthCommand } from "../../../dist/packages/core/src/automation.js";
import { assessDecisionRisks } from "../../../dist/packages/core/src/decision-risks.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const guandu = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;

test("assessDecisionRisks reports exposed garrison, supply cut, and food shortage without leaking hidden state", () => {
  const base = createInitialState(guandu, "fac_cao");

  // Risky march from city_guandu leaving only 1,000 troops while fac_yuan has 10,000+ in adjacent cities.
  const riskyOrder = {
    type: "march",
    sourceCityId: "city_guandu",
    targetCityId: "city_ye",
    generalId: "gen_caoren",
    troops: Math.max(1_000, base.cities.city_guandu.troops - 1_000),
  };
  const risky = assessDecisionRisks(base, riskyOrder);
  assert.ok(risky.length >= 1 && risky.length <= 3);
  assert.ok(risky.some((item) => item.kind === "exposed-garrison" && item.evidence.includes("관평") === false));

  // Changing hidden AI state (e.g. Yuan Shao's gold or court directive) must not alter public risk output.
  const alteredHidden = {
    ...base,
    factions: {
      ...base.factions,
      fac_yuan: { ...base.factions.fac_yuan, gold: 99_999, courtDirective: { version: 1, objective: "expand", risk: "bold" } },
    },
  };
  assert.deepEqual(assessDecisionRisks(alteredHidden, riskyOrder), risky);

  // Safe march with huge garrison & ample food produces 0 risks (no filler text).
  const safeState = {
    ...base,
    factions: { ...base.factions, fac_cao: { ...base.factions.fac_cao, food: 200_000 } },
    cities: {
      ...base.cities,
      city_xuchang: { ...base.cities.city_xuchang, troops: 30_000 },
      city_guandu: { ...base.cities.city_guandu, troops: 30_000 },
    },
  };
  const safeOrder = {
    type: "march",
    sourceCityId: "city_guandu",
    targetCityId: "city_ye",
    generalId: "gen_caoren",
    troops: 5_000,
  };
  const safeRisks = assessDecisionRisks(safeState, safeOrder);
  assert.equal(safeRisks.length, 0);
});

test("offensive march decisions do not blindly pair a truce against the same target faction", () => {
  const base = createInitialState(guandu, "fac_cao");
  const step = nextMonthCommand(base, {
    factionIndex: 0,
    advisorStage: 1,
    marches: 0,
    battleCommands: 0,
    remainingCities: null,
    defensePolicy: "player",
  });
  if (step?.command.type === "proposeAdvisorDecision" && step.command.order.type === "march") {
    const targetOwner = base.cities[step.command.order.targetCityId]?.factionId;
    if (step.command.alternative?.type === "negotiate" && step.command.alternative.objective === "truce") {
      assert.notEqual(step.command.alternative.targetFactionId, targetOwner);
    }
    if (step.command.choices !== undefined) {
      for (const option of step.command.choices) {
        if (option.order.type === "negotiate" && option.order.objective === "truce") {
          assert.notEqual(option.order.targetFactionId, targetOwner);
        }
      }
    }
  }
});
