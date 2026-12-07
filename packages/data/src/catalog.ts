import { z } from "zod/v4";
import { battlefieldHasPassableRoute } from "../../core/src/battle-map.js";
import { listLegalCommands } from "../../core/src/game.js";
import { advisorStyles, diplomaticPreferences, type BattlefieldLayout, type BattleTile, type CityEventTable, type CityId, type EventId, type FactionId, type ScenarioData } from "../../core/src/model.js";
import { parseScenario } from "../../core/src/scenario.js";
import { createInitialState } from "../../core/src/state.js";

const id = z.string().min(1);
const number = z.number().int().nonnegative();
const fileName = z.string().regex(/^[a-z0-9-]+\.json$/);
const indexSchema = z.object({
  formatVersion: z.literal(1),
  worlds: z.array(z.object({
    placement: fileName,
    map: fileName,
    generals: fileName,
    legacyGenerals: fileName.optional(),
    battlefields: fileName.optional(),
    battlefieldGeopolitics: fileName.optional(),
    battlefieldCrossing: fileName.optional(),
    battlefieldFortress: fileName.optional(),
    cityEvents: fileName.optional(),
    cityActions: z.literal("ap5").optional(),
    advisorStyles: z.literal("styles-v1").optional(),
    advisorCourt: z.literal("court-v1").optional(),
    diplomaticPreferences: fileName.optional(),
  })).min(1),
});
const diplomaticPreferenceData = z.object({
  version: z.literal(1),
  scenarios: z.record(id, z.record(id, z.array(z.enum(diplomaticPreferences)).min(1).max(2))),
}).superRefine(({ scenarios }, context) => {
  for (const [scenarioId, preferencesByFaction] of Object.entries(scenarios)) {
    for (const [factionId, preferences] of Object.entries(preferencesByFaction)) {
      if (new Set(preferences).size !== preferences.length) {
        context.addIssue({ code: "custom", path: ["scenarios", scenarioId, factionId], message: "Preferences must be unique." });
      }
    }
  }
});
const mapCity = z.object({ id, name: id, region: id, x: number, y: number });
const mapLayout = z.object({ width: number.positive(), height: number.positive(), cities: z.array(mapCity) });
const battlefieldKind = z.enum(["plain", "mountain", "crossing", "fortress"]);
const road = z.object({ a: id, b: id, terrain: battlefieldKind });
const position = z.object({ q: number.max(6), r: number.max(6) });
const battlefieldObjective = position.extend({
  kind: z.enum(["castle", "outpost"]),
  isVictoryObjective: z.boolean(),
});
const battlefieldSchema = z.object({
  version: z.literal(1),
  layouts: z.array(z.object({
    kind: battlefieldKind,
    objectives: z.array(battlefieldObjective).min(1),
    stronghold: position,
    attacker: z.array(position).length(3),
    defender: z.array(position).length(3),
    terrain: z.array(position.extend({ terrain: z.enum(["plain", "forest", "hill", "river", "fort"]) })),
  })).length(4),
});
const worldMap = mapLayout.extend({ version: z.literal(1), roads: z.array(road).min(1) });
const year = number.min(1).max(9999);
const month = number.min(1).max(12);
const cityEventEffect = z.strictObject({
  type: z.enum(["adjustFactionGold", "adjustFactionFood", "adjustCityMorale", "adjustCityCommerce"]),
  delta: z.number().int().min(-100_000).max(100_000).refine((value) => value !== 0),
});
const cityEventChoices = z.array(z.strictObject({
  id, label: id, hint: id, resultText: id, costsRequired: z.literal(true).optional(),
  effects: z.array(cityEventEffect).min(1).max(4),
})).min(2).max(3);
const cityEventTable = z.strictObject({
  version: z.literal(1),
  quietWeight: number.min(1).max(10_000),
  templates: z.array(z.strictObject({
    id, title: id, narrative: id, weight: number.min(1).max(1_000),
    trigger: z.strictObject({ months: z.array(month).min(1).max(12).optional(), minYear: year.optional(), maxYear: year.optional(),
      maxMorale: number.max(100).optional(), minRealmEconomyRulesVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
      frontier: z.boolean().optional(), supplied: z.boolean().optional() }),
    choices: cityEventChoices,
  })).min(1).max(100),
}).superRefine(({ templates }, context) => {
  for (const [index, template] of templates.entries()) {
    const path = ["templates", index];
    const { minYear, maxYear, months } = template.trigger;
    if (minYear !== undefined && maxYear !== undefined && minYear > maxYear) {
      context.addIssue({ code: "custom", path: [...path, "trigger", "maxYear"], message: "Must be at or after minYear." });
    }
    if (months !== undefined && new Set(months).size !== months.length) {
      context.addIssue({ code: "custom", path: [...path, "trigger", "months"], message: "Months must be unique." });
    }
    if (new Set(template.choices.map((choice) => choice.id)).size !== template.choices.length || template.choices.every((choice) => choice.costsRequired)) {
      context.addIssue({ code: "custom", path: [...path, "choices"], message: "Choice ids must be unique and at least one choice must be free." });
    }
    for (const [choiceIndex, choice] of template.choices.entries()) {
      for (const [effectIndex, effect] of choice.effects.entries()) {
        const cityEffect = effect.type === "adjustCityMorale" || effect.type === "adjustCityCommerce";
        if (cityEffect ? Math.abs(effect.delta) > 100 : effect.delta < 0 && !choice.costsRequired) {
          context.addIssue({ code: "custom", path: [...path, "choices", choiceIndex, "effects", effectIndex, "delta"],
            message: "City deltas must be within ±100 and resource costs must be marked required." });
        }
      }
    }
  }
});
const personnel = z.object({
  version: z.literal(1),
  traits: z.array(z.object({ id }).passthrough()),
  generals: z.array(z.object({
    id, hanzi: id, birthYear: number, advisorStyle: z.enum(advisorStyles), lastYear: number.nullable().optional(), reference: id.optional(),
    freeAppearances: z.record(id, z.object({ year: number.min(1).max(9999), month: number.min(1).max(12), homeCityId: id })).optional(),
  }).passthrough()),
});
const briefing = z.object({ factionId: id, recommended: z.boolean(), goal: id, threat: id, suggestion: id });
const placement = z.object({
  contentVersion: z.literal(1),
  id,
  description: id,
  startYear: number,
  factions: z.array(z.object({ id, capitalCityId: id }).passthrough()).min(1),
  cities: z.array(z.object({ id, factionId: id }).passthrough()),
  generals: z.array(z.object({ id, cityId: id, factionId: id.nullable() }).passthrough()),
  briefings: z.array(briefing).min(5),
  epilogue: z.object({ victory: id, defeat: id }).optional(),
}).passthrough();

export interface CampaignAsset {
  readonly scenario: ScenarioData;
  readonly source: string;
  readonly previousRules?: readonly { readonly scenario: ScenarioData; readonly source: string }[];
  readonly world: boolean;
  readonly description: string;
  readonly epilogue: { readonly victory: string; readonly defeat: string } | null;
  readonly map: z.infer<typeof mapLayout>;
  readonly roads: readonly z.infer<typeof road>[];
  readonly briefings: readonly (z.infer<typeof briefing> & { factionId: FactionId })[];
  readonly capitals: Readonly<Record<string, CityId>>;
}

export function loadCampaignCatalog(legacySource: string, sources: Readonly<Record<string, string>>): ReadonlyMap<string, CampaignAsset> {
  const legacyScenario = parseScenarioFile("guandu-200.json", readJson("guandu-200.json", legacySource));
  const legacy: CampaignAsset = {
    scenario: legacyScenario,
    source: legacySource,
    world: false,
    description: "중원 8도시에서 조조와 원소가 맞서는 국지전입니다.",
    epilogue: null,
    map: decode(sources, "guandu-local-map.json", mapLayout),
    roads: [],
    briefings: [],
    capitals: {},
  };
  verifyCities(legacy.map, legacyScenario.cities.map(({ id }) => id), "guandu-local-map.json");
  const catalog = new Map<string, CampaignAsset>([[legacyScenario.id, legacy]]);
  for (const files of decode(sources, "index.json", indexSchema).worlds) {
    const asset = buildWorld(sources, files);
    if (catalog.has(asset.scenario.id)) throw new Error(`${files.placement}: $.id is already in the campaign index.`);
    catalog.set(asset.scenario.id, asset);
  }
  return catalog;
}

function buildWorld(
  sources: Readonly<Record<string, string>>,
  files: z.infer<typeof indexSchema>["worlds"][number],
): CampaignAsset {
  const legacyAsset = files.legacyGenerals === undefined
    ? undefined
    : buildWorld(sources, { ...files, generals: files.legacyGenerals, legacyGenerals: undefined });
  const map = decode(sources, files.map, worldMap);
  const figures = decode(sources, files.generals, personnel);
  const start = decode(sources, files.placement, placement);
  const diplomaticPreferenceScenarios = files.diplomaticPreferences === undefined
    ? undefined
    : decode(sources, files.diplomaticPreferences, diplomaticPreferenceData).scenarios;
  const scenarioPreferences = diplomaticPreferenceScenarios?.[start.id];
  if (files.diplomaticPreferences !== undefined && scenarioPreferences === undefined) {
    throw new Error(`${files.diplomaticPreferences}: $.scenarios.${start.id} must define faction preferences.`);
  }
  if (scenarioPreferences !== undefined) {
    const factionIds = new Set(start.factions.map(({ id }) => id));
    const preferenceFactionIds = Object.keys(scenarioPreferences);
    if (preferenceFactionIds.length !== factionIds.size || preferenceFactionIds.some((id) => !factionIds.has(id))) {
      throw new Error(`${files.diplomaticPreferences}: $.scenarios.${start.id} must define exactly one preference set for each campaign faction.`);
    }
  }
  const laidOutCities = uniqueById(map.cities, files.map, "$.cities");
  if (laidOutCities.size !== 40) throw new Error(`${files.map}: $.cities must contain exactly 40 unique cities.`);
  verifyCities(map, start.cities.map(({ id }) => id), files.map);
  const adjacencies = buildRoadGraph(map, files.map);
  const definitions = uniqueById(figures.generals, files.generals, "$.generals");
  const placedIds = new Set(start.generals.map(({ id }) => id));
  for (const { id, freeAppearances } of figures.generals) {
    if (freeAppearances?.[start.id] !== undefined && !placedIds.has(id)) {
      throw new Error(`${files.generals}: $.generals (${id}).freeAppearances.${start.id} needs a campaign placement.`);
    }
  }
  const cities = start.cities.map((city, index) => {
    const design = laidOutCities.get(city.id);
    if (design === undefined) throw new Error(`${files.placement}: $.cities[${index}].id is missing from the map.`);
    return { ...city, name: design.name, adjacentCityIds: adjacencies.get(city.id) };
  });
  const generals = start.generals.map((item, index) => {
    const definition = definitions.get(item.id);
    if (definition === undefined || definition.birthYear + 14 > start.startYear
      || (definition.lastYear != null && definition.lastYear < start.startYear)) {
      throw new Error(`${files.placement}: $.generals[${index}].id needs an eligible catalog figure.`);
    }
    const appearance = definition.freeAppearances?.[start.id];
    if (appearance !== undefined && (appearance.homeCityId !== item.cityId || !laidOutCities.has(appearance.homeCityId)
      || (definition.lastYear != null && appearance.year > definition.lastYear))) {
      throw new Error(`${files.generals}: $.generals (${item.id}).freeAppearances.${start.id} needs an eligible date and the neutral placement's home city.`);
    }
    const { advisorStyle, ...figure } = definition;
    return { ...figure, ...item, ...(appearance === undefined ? {} : { appearance }) };
  });
  const parsed = parseScenarioFile(files.placement, { ...start, cities, generals, traits: figures.traits });
  const rawLayouts = files.battlefields === undefined ? null : readBattlefieldLayouts(sources, files.battlefields, false);
  const geopoliticsRawLayouts = files.battlefieldGeopolitics === undefined
    ? null
    : readBattlefieldLayouts(sources, files.battlefieldGeopolitics, true);
  const crossingRawLayouts = files.battlefieldCrossing === undefined
    ? null
    : readBattlefieldLayouts(sources, files.battlefieldCrossing, true);
  const fortressRawLayouts = files.battlefieldFortress === undefined
    ? null
    : readBattlefieldLayouts(sources, files.battlefieldFortress, true);
  const layouts = rawLayouts?.map((layout) => {
    const victory = layout.objectives.find((entry) => entry.isVictoryObjective)!;
    return { ...layout, objective: { q: victory.q, r: victory.r } };
  }) ?? null;
  const geopoliticsLayouts = geopoliticsRawLayouts?.map((layout) => {
    const victory = layout.objectives.find((entry) => entry.isVictoryObjective)!;
    return { ...layout, objective: { q: victory.q, r: victory.r } };
  }) ?? null;
  const crossingLayouts = crossingRawLayouts?.map((layout) => {
    const victory = layout.objectives.find((entry) => entry.isVictoryObjective)!;
    return { ...layout, objective: { q: victory.q, r: victory.r } };
  }) ?? null;
  const fortressLayouts = fortressRawLayouts?.map((layout) => {
    const victory = layout.objectives.find((entry) => entry.isVictoryObjective)!;
    return { ...layout, objective: { q: victory.q, r: victory.r } };
  }) ?? null;
  const legacyLayouts = rawLayouts?.map(({ objectives, ...rest }) => {
    const outpost = objectives.find((entry) => !entry.isVictoryObjective);
    return { ...rest, objective: outpost === undefined ? rest.stronghold : { q: outpost.q, r: outpost.r } };
  }) ?? null;
  const roadKinds = Object.fromEntries(map.roads.map(({ a, b, terrain }) => [[a, b].sort().join(":"), terrain]));
  const attachTactics = (tacticalLayouts: readonly BattlefieldLayout[] | null): ScenarioData => tacticalLayouts === null ? parsed : {
    ...parsed,
    campaignRules: {
      ...parsed.campaignRules,
      tactics: { layouts: tacticalLayouts, roadKinds },
    },
  };
  const withTactics = attachTactics(layouts);
  const legacyWithTactics = attachTactics(legacyLayouts);
  const previousSources = files.cityEvents === undefined ? sources : {
    ...sources,
    [files.cityEvents]: preservePreOccupationCityEvents(sources[files.cityEvents]!),
  };
  const baseScenario: ScenarioData = files.cityEvents === undefined ? legacyWithTactics
    : { ...legacyWithTactics, cityEvents: readCityEvents(previousSources, files.cityEvents, parsed) };
  const apScenario: ScenarioData = files.cityActions === undefined ? baseScenario
    : { ...baseScenario, campaignRules: { ...baseScenario.campaignRules, cityActions: files.cityActions } };
  const currentBaseScenario: ScenarioData = files.cityEvents === undefined ? withTactics
    : { ...withTactics, cityEvents: readCityEvents(sources, files.cityEvents, parsed) };
  const currentApScenario: ScenarioData = files.cityActions === undefined ? currentBaseScenario
    : { ...currentBaseScenario, campaignRules: { ...currentBaseScenario.campaignRules, cityActions: files.cityActions } };
  const styledScenario: ScenarioData = files.advisorStyles === undefined ? apScenario : {
    ...apScenario, campaignRules: { ...apScenario.campaignRules, advisorStyles: files.advisorStyles },
    generals: apScenario.generals.map((general) => ({ ...general, advisorStyle: definitions.get(general.id)!.advisorStyle })),
  };
  const courtScenario: ScenarioData = files.advisorCourt === undefined ? styledScenario
    : { ...styledScenario, campaignRules: { ...styledScenario.campaignRules, advisorCourt: files.advisorCourt } };
  const geopoliticsScenario: ScenarioData = geopoliticsLayouts === null ? courtScenario : {
    ...courtScenario,
    campaignRules: {
      ...courtScenario.campaignRules,
      battlefieldArchetypes: "archetypes-v1",
      tactics: { layouts: geopoliticsLayouts, roadKinds },
    },
  };
  const crossingScenario: ScenarioData = crossingLayouts === null ? geopoliticsScenario : {
    ...geopoliticsScenario,
    campaignRules: {
      ...geopoliticsScenario.campaignRules,
      battlefieldArchetypes: "archetypes-v2",
      tactics: { layouts: crossingLayouts, roadKinds },
    },
  };
  const currentStyledScenario: ScenarioData = files.advisorStyles === undefined ? currentApScenario : {
    ...currentApScenario, campaignRules: { ...currentApScenario.campaignRules, advisorStyles: files.advisorStyles },
    generals: currentApScenario.generals.map((general) => ({ ...general, advisorStyle: definitions.get(general.id)!.advisorStyle })),
  };
  const currentCourtScenario: ScenarioData = files.advisorCourt === undefined ? currentStyledScenario
    : { ...currentStyledScenario, campaignRules: { ...currentStyledScenario.campaignRules, advisorCourt: files.advisorCourt } };
  const currentGeopoliticsScenario: ScenarioData = geopoliticsLayouts === null ? currentCourtScenario : {
    ...currentCourtScenario,
    campaignRules: {
      ...currentCourtScenario.campaignRules,
      battlefieldArchetypes: "archetypes-v1",
      tactics: { layouts: geopoliticsLayouts, roadKinds },
    },
  };
  const currentCrossingScenario: ScenarioData = crossingLayouts === null ? currentGeopoliticsScenario : {
    ...currentGeopoliticsScenario,
    campaignRules: {
      ...currentGeopoliticsScenario.campaignRules,
      battlefieldArchetypes: "archetypes-v2",
      tactics: { layouts: crossingLayouts, roadKinds },
    },
  };
  const scenario: ScenarioData = fortressLayouts === null ? currentCrossingScenario : {
    ...currentCrossingScenario,
    campaignRules: {
      ...crossingScenario.campaignRules,
      battlefieldArchetypes: "archetypes-v3",
      tactics: { layouts: fortressLayouts, roadKinds },
    },
  };
  const scenarioWithPreferences: ScenarioData = scenarioPreferences === undefined ? scenario : {
    ...scenario,
    factions: scenario.factions.map((faction) => ({
      ...faction,
      diplomaticPreferences: scenarioPreferences[faction.id]!,
    })),
  };
  const capitals: Record<string, CityId> = {};
  for (const [index, faction] of start.factions.entries()) {
    const home = scenario.cities.find((city) => city.id === faction.capitalCityId);
    if (home?.factionId !== faction.id) {
      throw new Error(`${files.placement}: $.factions[${index}].capitalCityId must belong to the faction.`);
    }
    capitals[faction.id] = home.id;
    const ownCities = new Map(scenario.cities.filter((city) => city.factionId === faction.id).map((city) => [city.id, city]));
    const supplied = new Set<CityId>();
    const pending = [home.id];
    while (pending.length > 0) {
      const cityId = pending.pop()!;
      const city = ownCities.get(cityId);
      if (city === undefined || supplied.has(cityId)) continue;
      supplied.add(cityId);
      pending.push(...city.adjacentCityIds);
    }
    for (const city of ownCities.values()) {
      if (city.isSupplied !== supplied.has(city.id)) {
        throw new Error(`${files.placement}: $.cities (${city.id}).isSupplied disagrees with the route from ${home.id}.`);
      }
    }
  }
  if (start.epilogue !== undefined && (definitions.size < 200 || scenario.generals.length < 120
    || scenario.events.filter((event) => event.choices.length >= 2).length < 4
    || scenario.events.some((event) => event.choices.length > 0 && !event.choices.some((choice) => !choice.costsRequired)))) {
    throw new Error(`${files.placement}: the full campaign needs 120 figures and four choices with free alternatives.`);
  }
  const briefings = start.briefings.map((item, index) => {
    const faction = scenario.factions.find(({ id }) => id === item.factionId);
    if (faction === undefined || start.briefings.findIndex(({ factionId }) => factionId === item.factionId) !== index) {
      throw new Error(`${files.placement}: $.briefings[${index}].factionId must refer to a unique faction.`);
    }
    const commands = listLegalCommands(createInitialState(scenario, faction.id), faction.id);
    const domestic = scenario.campaignRules.strategyBriefing === undefined ? "developCity" : "approveStrategyPolicy";
    if (!commands.some(({ type }) => type === "march") || !commands.some(({ type }) => type === domestic)) {
      throw new Error(`${files.placement}: $.briefings[${index}] needs a legal opening march and domestic action.`);
    }
    return { ...item, factionId: faction.id };
  });
  const sourceFiles = [sources[files.placement], sources[files.map], sources[files.generals]!,
    ...(files.battlefields === undefined ? [] : [sources[files.battlefields]]),
    ...(files.cityEvents === undefined ? [] : [sources[files.cityEvents]]),
  ];
  const cityEventsSource = files.cityEvents === undefined ? undefined : sources[files.cityEvents];
  const previousSourceFiles = cityEventsSource === undefined ? sourceFiles : sourceFiles.map((source) =>
    source === cityEventsSource ? preservePreOccupationCityEvents(source) : source);
  // Preserve the source bytes used by previous replay digests when catalog rules gain additive metadata.
  const legacyFiles = previousSourceFiles.map((source, index) => {
    if (index === 2) return source!.replace(/("id": "gen_[^"]+", )"advisorStyle": "[a-z]+", /g, "$1");
    if (index === 3) {
      return source!.replace(
        /"objectives": \[[^\]]*"q": (\d+), "r": (\d+), "kind": "outpost", "isVictoryObjective": false \}\s*\],/g,
        '"objective": { "q": $1, "r": $2 },',
      );
    }
    return source;
  });
  const apRules = files.cityActions === undefined ? [] : [{ cityActions: files.cityActions }];
  const styledFiles = files.advisorStyles === undefined ? [...legacyFiles, ...apRules]
    : [...previousSourceFiles, ...apRules, { advisorStyles: files.advisorStyles }];
  const courtFiles = files.advisorCourt === undefined ? styledFiles : [...styledFiles, { advisorCourt: files.advisorCourt }];
  const geopoliticsFiles = files.battlefieldGeopolitics === undefined
    ? courtFiles
    : [...courtFiles, sources[files.battlefieldGeopolitics], { battlefieldArchetypes: "archetypes-v1" }];
  const crossingFiles = files.battlefieldCrossing === undefined
    ? geopoliticsFiles
    : [...geopoliticsFiles, sources[files.battlefieldCrossing], { battlefieldArchetypes: "archetypes-v2" }];
  const fortressFiles = files.battlefieldFortress === undefined
    ? crossingFiles
    : [...crossingFiles, sources[files.battlefieldFortress], { battlefieldArchetypes: "archetypes-v3" }];
  const currentFiles = files.diplomaticPreferences === undefined
    ? fortressFiles
    : [...fortressFiles, sources[files.diplomaticPreferences]];
  return {
    scenario: scenarioWithPreferences,
    source: JSON.stringify(currentFiles),
    previousRules: legacyAsset === undefined ? [
      ...(files.cityActions === undefined ? [] : [{ scenario: baseScenario, source: JSON.stringify(legacyFiles) }]),
      ...(files.advisorStyles === undefined ? [] : [{ scenario: apScenario, source: JSON.stringify([...legacyFiles, ...apRules]) }]),
      ...(files.advisorCourt === undefined ? [] : [{ scenario: styledScenario, source: JSON.stringify(styledFiles) }]),
      ...(files.battlefieldGeopolitics === undefined ? [] : [{ scenario: courtScenario, source: JSON.stringify(courtFiles) }]),
      ...(files.battlefieldCrossing === undefined ? [] : [{ scenario: geopoliticsScenario, source: JSON.stringify(geopoliticsFiles) }]),
      ...(files.battlefieldFortress === undefined ? [] : [{ scenario: crossingScenario, source: JSON.stringify(crossingFiles) }]),
      ...(files.diplomaticPreferences === undefined ? [] : [{ scenario, source: JSON.stringify(fortressFiles) }]),
    ] : [
      ...(legacyAsset.previousRules ?? []),
      { scenario: legacyAsset.scenario, source: legacyAsset.source },
    ],
    world: true, description: start.description, epilogue: start.epilogue ?? null, map, roads: map.roads, briefings, capitals,
  };
}

function preservePreOccupationCityEvents(source: string): string {
  return source.replace(
    /,\n    \{\n      "id": "evt_city_civic_unrest",[\s\S]*?\n    \}(?=\n  \]\n\})/,
    "",
  );
}

function readBattlefieldLayouts(
  sources: Readonly<Record<string, string>>,
  file: string,
  verifyReachability: boolean,
): z.output<typeof battlefieldSchema>["layouts"] {
  const rawLayouts = decode(sources, file, battlefieldSchema).layouts;
  const key = ({ q, r }: { q: number; r: number }) => `${q},${r}`;
  if (new Set(rawLayouts.map(({ kind }) => kind)).size !== 4
    || rawLayouts.some(({ attacker, defender, objectives, stronghold, terrain }) => {
      const victories = objectives.filter((entry) => entry.isVictoryObjective);
      const outposts = objectives.filter((entry) => !entry.isVictoryObjective);
      const victory = victories[0];
      return victories.length !== 1 || victory === undefined || victory.kind !== "castle"
        || outposts.some((entry) => entry.kind !== "outpost")
        || new Set(objectives.map(key)).size !== objectives.length
        || new Set([...attacker, ...defender, ...outposts].map(key)).size !== 6 + outposts.length
        || new Set(terrain.map(key)).size !== terrain.length
        || key(victory) !== key(stronghold) || key(defender[0]!) !== key(stronghold)
        || !terrain.some((tile) => key(tile) === key(stronghold) && tile.terrain === "fort")
        || [...attacker, ...defender, ...objectives].some((slot) => terrain.some((tile) => key(tile) === key(slot) && tile.terrain === "hill"));
    })) {
    throw new Error(`${file}: $.layouts needs four battlefield kinds, exactly one castle victory objective at the lead fort, distinct passable deployment/outpost positions.`);
  }
  if (verifyReachability) {
    for (const layout of rawLayouts) {
      const overrides = new Map(layout.terrain.map((tile) => [key(tile), tile.terrain]));
      const tiles: BattleTile[] = [];
      for (let r = 0; r < 7; r += 1) {
        for (let q = 0; q < 7; q += 1) {
          tiles.push({ position: { q, r }, terrain: overrides.get(`${q},${r}`) ?? "plain" });
        }
      }
      if (new Set(tiles.map(({ terrain }) => terrain)).size !== 5) {
        throw new Error(`${file}: $.layouts (${layout.kind}) must include all five terrain types.`);
      }
      for (const spawn of [...layout.attacker, ...layout.defender]) {
        for (const objective of layout.objectives) {
          if (!battlefieldHasPassableRoute(tiles, spawn, objective, true)) {
            throw new Error(`${file}: $.layouts (${layout.kind}) has no passable route from (${spawn.q},${spawn.r}) to (${objective.q},${objective.r}).`);
          }
        }
      }
    }
  }
  return rawLayouts;
}

function readCityEvents(sources: Readonly<Record<string, string>>, file: string, scenario: ScenarioData): CityEventTable {
  const table = decode(sources, file, cityEventTable);
  uniqueById(table.templates, file, "$.templates");
  return {
    quietWeight: table.quietWeight,
    templates: table.templates.map((template, index) => {
      if (scenario.events.some(({ id }) => id === template.id)) {
        throw new Error(`${file}: $.templates[${index}].id is already used by a scenario event.`);
      }
      return { ...template, id: template.id as EventId };
    }),
  };
}

function buildRoadGraph(map: z.infer<typeof worldMap>, file: string): ReadonlyMap<string, readonly string[]> {
  const graph = new Map(map.cities.map(({ id }) => [id, [] as string[]]));
  for (const [index, { a, b }] of map.roads.entries()) {
    const left = graph.get(a);
    const right = graph.get(b);
    if (left === undefined || right === undefined || a === b || left.includes(b)) {
      throw new Error(`${file}: $.roads[${index}] needs two distinct cities and a unique connection.`);
    }
    left.push(b);
    right.push(a);
  }
  const visited = new Set<string>();
  const pending = [map.cities[0]!.id];
  while (pending.length > 0) {
    const city = pending.pop()!;
    if (visited.has(city)) continue;
    visited.add(city);
    pending.push(...graph.get(city)!);
  }
  if (visited.size !== graph.size) throw new Error(`${file}: $.roads must connect the whole map.`);
  return graph;
}

function verifyCities(layout: z.infer<typeof mapLayout>, ids: readonly string[], file: string): void {
  const definitions = uniqueById(layout.cities, file, "$.cities");
  const positions = new Set(layout.cities.map(({ x, y }) => `${x}:${y}`));
  if (definitions.size !== ids.length || positions.size !== ids.length
    || new Set(ids).size !== ids.length || !ids.every((id) => definitions.has(id))) {
    throw new Error(`${file}: $.cities must give every scenario city exactly one unique position.`);
  }
  if (layout.cities.some(({ x, y }) => x >= layout.width || y >= layout.height)) {
    throw new Error(`${file}: $.cities contains a position outside the map.`);
  }
}

function uniqueById<Item extends { id: string }>(items: readonly Item[], file: string, path: string): Map<string, Item> {
  const pairs = new Map(items.map((item) => [item.id, item]));
  if (pairs.size !== items.length) throw new Error(`${file}: ${path} contains a repeated ID.`);
  return pairs;
}

function parseScenarioFile(file: string, payload: unknown): ScenarioData {
  const result = parseScenario(payload);
  if (!result.ok) throw new Error(`${file}: ${result.issues.map(({ path, message }) => `${path}: ${message}`).join("; ")}`);
  return result.value;
}

function decode<Schema extends z.ZodType>(sources: Readonly<Record<string, string>>, file: string, schema: Schema): z.output<Schema> {
  const source = sources[file];
  if (source === undefined) throw new Error(`Missing campaign data '${file}'.`);
  const result = schema.safeParse(readJson(file, source));
  if (!result.success) throw new Error(`${file}: ${result.error.issues.map(({ path, message }) => `$.${path.join(".")}: ${message}`).join("; ")}`);
  return result.data;
}

function readJson(file: string, source: string): unknown {
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new Error(`${file}: invalid JSON`, { cause: error });
  }
}
