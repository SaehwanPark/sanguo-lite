import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";

const raw = JSON.parse(readFileSync(new URL("../scenarios/guandu-200.json", import.meta.url), "utf8"));

test("Guandu 200 data passes structural and cross-reference validation", () => {
  const result = parseScenario(raw);

  assert.equal(result.ok, true);
  assert.equal(result.value.factions.length, 2);
  assert.equal(result.value.cities.length, 8);
  assert.equal(result.value.generals.length, 25);
  assert.equal(result.value.events.length, 1);
  assert.equal(result.value.events[0].trigger.requiredPlayerFactionId, "fac_cao");
  assert.equal(result.value.events[0].choices.length, 0);
  assert.doesNotMatch(result.value.events[0].narrative, /장료|전선을 지휘/);
  assert.deepEqual(result.value.campaignRules, { victoryCondition: "controlAllCities", defeatCondition: "noOwnedCities" });
});

test("campaign conditions are required scenario rules", () => {
  const invalid = structuredClone(raw);
  invalid.campaignRules.victoryCondition = "defeatAllGenerals";

  const result = parseScenario(invalid);

  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.path === "$.campaignRules.victoryCondition"));
});

test("scenario diplomatic preferences allow one or two unique supported values", () => {
  const valid = structuredClone(raw);
  valid.factions[0].diplomaticPreferences = ["statusQuo", "legitimacy"];
  assert.equal(parseScenario(valid).ok, true);

  for (const preferences of [["expansion", "expansion"], ["expansion", "statusQuo", "legitimacy"], ["neutrality"]]) {
    const invalid = structuredClone(raw);
    invalid.factions[0].diplomaticPreferences = preferences;
    const result = parseScenario(invalid);
    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.path.startsWith("$.factions[0].diplomaticPreferences")));
  }
});

test("invalid external references report the path that needs correction", () => {
  const invalid = structuredClone(raw);
  invalid.cities[0].factionId = "fac_missing";
  invalid.generals[0].traitId = "trait_missing";
  invalid.events[0].trigger.requiredPlayerFactionId = "fac_missing";

  const result = parseScenario(invalid);

  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.path === "$.cities[0].factionId"));
  assert.ok(result.issues.some((issue) => issue.path === "$.generals[0].traitId"));
  assert.ok(result.issues.some((issue) => issue.path === "$.events[0].trigger.requiredPlayerFactionId"));
});

test("malformed values are rejected at the external data boundary", () => {
  const invalid = structuredClone(raw);
  invalid.generals[0].stats.intellect = 101;
  invalid.cities[0].adjacentCityIds = ["city_not_real"];

  const result = parseScenario(invalid);

  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.path === "$.generals[0].stats.intellect"));
  assert.ok(result.issues.some((issue) => issue.message.includes("Unknown city 'city_not_real'")));
});
