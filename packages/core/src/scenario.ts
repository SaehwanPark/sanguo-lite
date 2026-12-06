import { advisorStyles, diplomaticPreferences } from "./model.js";
import type {
  Brand,
  CampaignRules,
  CityDefinition,
  DiplomacyRelation,
  EventChoice,
  EventEffect,
  FactionDefinition,
  FactionId,
  DiplomaticPreference,
  GameEvent,
  GeneralDefinition,
  ScenarioData,
  Trait,
} from "./model.js";

export interface SchemaIssue {
  readonly path: string;
  readonly message: string;
}

export type ValidationResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly issues: readonly SchemaIssue[] };

type UnknownRecord = Record<string, unknown>;

export function parseScenario(input: unknown): ValidationResult<ScenarioData> {
  const issues: SchemaIssue[] = [];
  const root = recordAt(input, "$", issues);
  const scenario: ScenarioData = {
    id: idAt<"ScenarioId">(root.id, "$.id", issues),
    title: stringAt(root.title, "$.title", issues),
    startYear: integerAt(root.startYear, "$.startYear", issues, 1, 9999),
    startMonth: integerAt(root.startMonth, "$.startMonth", issues, 1, 12),
    campaignRules: parseCampaignRules(root.campaignRules, "$.campaignRules", issues),
    factions: arrayAt(root.factions, "$.factions", issues, parseFaction),
    cities: arrayAt(root.cities, "$.cities", issues, parseCity),
    generals: arrayAt(root.generals, "$.generals", issues, parseGeneral),
    traits: arrayAt(root.traits, "$.traits", issues, parseTrait),
    diplomacy: arrayAt(root.diplomacy, "$.diplomacy", issues, parseDiplomacy),
    events: arrayAt(root.events, "$.events", issues, parseEvent),
  };

  if (scenario.factions.length === 0) {
    issues.push({ path: "$.factions", message: "At least one faction is required." });
  }
  if (scenario.cities.length === 0) {
    issues.push({ path: "$.cities", message: "At least one city is required." });
  }

  assertUnique(scenario.factions, "$.factions", issues);
  assertUnique(scenario.cities, "$.cities", issues);
  assertUnique(scenario.generals, "$.generals", issues);
  assertUnique(scenario.traits, "$.traits", issues);
  assertUnique(scenario.events, "$.events", issues);
  validateReferences(scenario, issues);

  return issues.length === 0 ? { ok: true, value: scenario } : { ok: false, issues };
}

function parseCampaignRules(input: unknown, path: string, issues: SchemaIssue[]): CampaignRules {
  const value = recordAt(input, path, issues);
  if (value.aiPressure !== undefined && value.aiPressure !== true) {
    issues.push({ path: `${path}.aiPressure`, message: "Expected true for the expansion policy." });
  }
  return {
    victoryCondition: enumAt(value.victoryCondition, `${path}.victoryCondition`, issues, ["controlAllCities"]),
    defeatCondition: enumAt(value.defeatCondition, `${path}.defeatCondition`, issues, ["noOwnedCities"]),
    ...(value.strategy === undefined ? {} : { strategy: enumAt(value.strategy, `${path}.strategy`, issues, ["realm"]) }),
    ...(value.aiPressure === true ? { aiPressure: true as const } : {}),
    ...(value.strategyBriefing === undefined ? {} : {
      strategyBriefing: enumAt(value.strategyBriefing, `${path}.strategyBriefing`, issues, ["directives", "lookahead"]),
    }),
    ...(value.advisorCourt === undefined ? {} : { advisorCourt: enumAt(value.advisorCourt, `${path}.advisorCourt`, issues, ["court-v1"]) }),
    ...(value.advisorStyles === undefined ? {} : { advisorStyles: enumAt(value.advisorStyles, `${path}.advisorStyles`, issues, ["styles-v1"]) }),
    ...(value.cityActions === undefined ? {} : { cityActions: enumAt(value.cityActions, `${path}.cityActions`, issues, ["ap5"]) }),
    ...(value.recruitment === undefined ? {} : { recruitment: enumAt(value.recruitment, `${path}.recruitment`, issues, ["envoys"]) }),
  };
}

function parseFaction(input: unknown, path: string, issues: SchemaIssue[]): FactionDefinition {
  const value = recordAt(input, path, issues);
  const preferences = value.diplomaticPreferences === undefined ? undefined : arrayAt(
    value.diplomaticPreferences,
    `${path}.diplomaticPreferences`,
    issues,
    (item, itemPath, itemIssues) => enumAt(item, itemPath, itemIssues, diplomaticPreferences),
  );
  if (preferences !== undefined && (preferences.length < 1 || preferences.length > 2)) {
    issues.push({ path: `${path}.diplomaticPreferences`, message: "Expected one or two stable diplomatic preferences." });
  }
  if (preferences !== undefined && new Set(preferences).size !== preferences.length) {
    issues.push({ path: `${path}.diplomaticPreferences`, message: "Diplomatic preferences must be unique." });
  }
  return {
    id: idAt<"FactionId">(value.id, `${path}.id`, issues),
    name: stringAt(value.name, `${path}.name`, issues),
    rulerGeneralId: idAt<"GeneralId">(value.rulerGeneralId, `${path}.rulerGeneralId`, issues),
    ...(value.capitalCityId === undefined ? {} : { capitalCityId: idAt<"CityId">(value.capitalCityId, `${path}.capitalCityId`, issues) }),
    color: colorAt(value.color, `${path}.color`, issues),
    gold: integerAt(value.gold, `${path}.gold`, issues, 0, Number.MAX_SAFE_INTEGER),
    food: integerAt(value.food, `${path}.food`, issues, 0, Number.MAX_SAFE_INTEGER),
    ...(preferences === undefined ? {} : { diplomaticPreferences: preferences as readonly DiplomaticPreference[] }),
  };
}

function parseCity(input: unknown, path: string, issues: SchemaIssue[]): CityDefinition {
  const value = recordAt(input, path, issues);
  return {
    id: idAt<"CityId">(value.id, `${path}.id`, issues),
    name: stringAt(value.name, `${path}.name`, issues),
    factionId: idAt<"FactionId">(value.factionId, `${path}.factionId`, issues),
    adjacentCityIds: arrayAt(value.adjacentCityIds, `${path}.adjacentCityIds`, issues, (item, itemPath, itemIssues) =>
      idAt<"CityId">(item, itemPath, itemIssues),
    ),
    development: integerAt(value.development, `${path}.development`, issues, 0, 100),
    commerce: integerAt(value.commerce, `${path}.commerce`, issues, 0, 100),
    irrigation: integerAt(value.irrigation, `${path}.irrigation`, issues, 0, 100),
    morale: integerAt(value.morale, `${path}.morale`, issues, 0, 100),
    troops: integerAt(value.troops, `${path}.troops`, issues, 0, Number.MAX_SAFE_INTEGER),
    ...(value.training === undefined ? {} : { training: integerAt(value.training, `${path}.training`, issues, 0, 100) }),
    isSupplied: booleanAt(value.isSupplied, `${path}.isSupplied`, issues),
  };
}

function parseGeneral(input: unknown, path: string, issues: SchemaIssue[]): GeneralDefinition {
  const value = recordAt(input, path, issues);
  const stats = recordAt(value.stats, `${path}.stats`, issues);
  const factionId = nullableIdAt<"FactionId">(value.factionId, `${path}.factionId`, issues);
  const isKnownAtStart = value.isKnownAtStart === undefined
    ? factionId !== null
    : booleanAt(value.isKnownAtStart, `${path}.isKnownAtStart`, issues);
  const appearance = value.appearance === undefined ? undefined : recordAt(value.appearance, `${path}.appearance`, issues);
  return {
    id: idAt<"GeneralId">(value.id, `${path}.id`, issues),
    name: stringAt(value.name, `${path}.name`, issues),
    stats: {
      might: integerAt(stats.might, `${path}.stats.might`, issues, 0, 100),
      intellect: integerAt(stats.intellect, `${path}.stats.intellect`, issues, 0, 100),
      charisma: integerAt(stats.charisma, `${path}.stats.charisma`, issues, 0, 100),
    },
    traitId: nullableIdAt<"TraitId">(value.traitId, `${path}.traitId`, issues),
    birthYear: integerAt(value.birthYear, `${path}.birthYear`, issues, 1, 9999),
    cityId: idAt<"CityId">(value.cityId, `${path}.cityId`, issues),
    factionId,
    loyalty: integerAt(value.loyalty, `${path}.loyalty`, issues, 0, 100),
    isKnownAtStart,
    ...(value.advisorStyle === undefined ? {} : { advisorStyle: enumAt(value.advisorStyle, `${path}.advisorStyle`, issues, advisorStyles) }),
    ...(appearance === undefined ? {} : { appearance: {
      year: integerAt(appearance.year, `${path}.appearance.year`, issues, 1, 9999),
      month: integerAt(appearance.month, `${path}.appearance.month`, issues, 1, 12),
    } }),
  };
}

function parseTrait(input: unknown, path: string, issues: SchemaIssue[]): Trait {
  const value = recordAt(input, path, issues);
  return {
    id: idAt<"TraitId">(value.id, `${path}.id`, issues),
    name: stringAt(value.name, `${path}.name`, issues),
    description: stringAt(value.description, `${path}.description`, issues),
    effect: enumAt(value.effect, `${path}.effect`, issues, ["development", "commerce", "recruitment", "mobility", "tactics"]),
    bonus: integerAt(value.bonus, `${path}.bonus`, issues, 0, 100),
  };
}

function parseDiplomacy(input: unknown, path: string, issues: SchemaIssue[]): DiplomacyRelation {
  const value = recordAt(input, path, issues);
  return {
    factionA: idAt<"FactionId">(value.factionA, `${path}.factionA`, issues),
    factionB: idAt<"FactionId">(value.factionB, `${path}.factionB`, issues),
    status: enumAt(value.status, `${path}.status`, issues, ["allied", "hostile", "neutral"]),
    expiresAtMonth: nullableIntegerAt(value.expiresAtMonth, `${path}.expiresAtMonth`, issues, 0, Number.MAX_SAFE_INTEGER),
  };
}

function parseEvent(input: unknown, path: string, issues: SchemaIssue[]): GameEvent {
  const value = recordAt(input, path, issues);
  const trigger = recordAt(value.trigger, `${path}.trigger`, issues);
  const requiredCityOwner = nullableRecordAt(trigger.requiredCityOwner, `${path}.trigger.requiredCityOwner`, issues);
  const requiredGeneralInCity = nullableRecordAt(trigger.requiredGeneralInCity, `${path}.trigger.requiredGeneralInCity`, issues);
  return {
    id: idAt<"EventId">(value.id, `${path}.id`, issues),
    title: stringAt(value.title, `${path}.title`, issues),
    trigger: {
      minYear: nullableIntegerAt(trigger.minYear, `${path}.trigger.minYear`, issues, 1, 9999),
      maxYear: nullableIntegerAt(trigger.maxYear, `${path}.trigger.maxYear`, issues, 1, 9999),
      month: nullableIntegerAt(trigger.month, `${path}.trigger.month`, issues, 1, 12),
      requiredPlayerFactionId: nullableIdAt<"FactionId">(trigger.requiredPlayerFactionId, `${path}.trigger.requiredPlayerFactionId`, issues),
      requiredCityOwner: requiredCityOwner === null ? null : {
        cityId: idAt<"CityId">(requiredCityOwner.cityId, `${path}.trigger.requiredCityOwner.cityId`, issues),
        factionId: idAt<"FactionId">(requiredCityOwner.factionId, `${path}.trigger.requiredCityOwner.factionId`, issues),
      },
      requiredGeneralInCity: requiredGeneralInCity === null ? null : {
        generalId: idAt<"GeneralId">(requiredGeneralInCity.generalId, `${path}.trigger.requiredGeneralInCity.generalId`, issues),
        cityId: idAt<"CityId">(requiredGeneralInCity.cityId, `${path}.trigger.requiredGeneralInCity.cityId`, issues),
      },
      onceOnly: booleanAt(trigger.onceOnly, `${path}.trigger.onceOnly`, issues),
    },
    narrative: stringAt(value.narrative, `${path}.narrative`, issues),
    choices: arrayAt(value.choices, `${path}.choices`, issues, parseChoice),
  };
}

function parseChoice(input: unknown, path: string, issues: SchemaIssue[]): EventChoice {
  const value = recordAt(input, path, issues);
  if (value.costsRequired !== undefined && value.costsRequired !== true) {
    issues.push({ path: `${path}.costsRequired`, message: "Expected true for a mandatory event cost." });
  }
  return {
    id: stringAt(value.id, `${path}.id`, issues),
    label: stringAt(value.label, `${path}.label`, issues),
    hint: stringAt(value.hint, `${path}.hint`, issues),
    effects: arrayAt(value.effects, `${path}.effects`, issues, parseEffect),
    ...(value.costsRequired === true ? { costsRequired: true as const } : {}),
    ...(value.resultText === undefined ? {} : { resultText: stringAt(value.resultText, `${path}.resultText`, issues) }),
  };
}

function parseEffect(input: unknown, path: string, issues: SchemaIssue[]): EventEffect {
  const value = recordAt(input, path, issues);
  const type = value.type;
  if (type === "adjustFactionGold" || type === "adjustFactionFood") {
    return {
      type,
      factionId: idAt<"FactionId">(value.factionId, `${path}.factionId`, issues),
      delta: integerAt(value.delta, `${path}.delta`, issues, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    };
  }
  if (type === "adjustCityMorale" || type === "adjustCityCommerce") {
    return { type, cityId: idAt<"CityId">(value.cityId, `${path}.cityId`, issues),
      delta: integerAt(value.delta, `${path}.delta`, issues, -100, 100) };
  }
  if (type === "adjustGeneralLoyalty") {
    return {
      type,
      generalId: idAt<"GeneralId">(value.generalId, `${path}.generalId`, issues),
      delta: integerAt(value.delta, `${path}.delta`, issues, -100, 100),
    };
  }

  issues.push({ path: `${path}.type`, message: "Expected a supported event effect." });
  return { type: "adjustFactionGold", factionId: "fac_invalid" as FactionId, delta: 0 };
}

function validateReferences(scenario: ScenarioData, issues: SchemaIssue[]): void {
  const factions = new Map(scenario.factions.map((faction) => [faction.id, faction]));
  const cities = new Map(scenario.cities.map((city) => [city.id, city]));
  const generals = new Map(scenario.generals.map((general) => [general.id, general]));
  const traits = new Map(scenario.traits.map((trait) => [trait.id, trait]));

  for (const [index, faction] of scenario.factions.entries()) {
    if (scenario.campaignRules.strategy === "realm"
      && (faction.capitalCityId == null || cities.get(faction.capitalCityId)?.factionId !== faction.id)) {
      issues.push({ path: `$.factions[${index}].capitalCityId`, message: "A realm faction must own its starting capital." });
    }
    const ruler = generals.get(faction.rulerGeneralId);
    if (ruler === undefined) {
      issues.push({ path: `$.factions[${index}].rulerGeneralId`, message: `Unknown general '${faction.rulerGeneralId}'.` });
    } else if (ruler.factionId !== faction.id) {
      issues.push({ path: `$.factions[${index}].rulerGeneralId`, message: "Ruler must belong to the faction." });
    }
  }

  for (const [index, city] of scenario.cities.entries()) {
    if (!factions.has(city.factionId)) {
      issues.push({ path: `$.cities[${index}].factionId`, message: `Unknown faction '${city.factionId}'.` });
    }
    if (city.adjacentCityIds.includes(city.id)) {
      issues.push({ path: `$.cities[${index}].adjacentCityIds`, message: "A city cannot be adjacent to itself." });
    }
    for (const adjacentCityId of city.adjacentCityIds) {
      const neighbor = cities.get(adjacentCityId);
      if (neighbor === undefined) {
        issues.push({ path: `$.cities[${index}].adjacentCityIds`, message: `Unknown city '${adjacentCityId}'.` });
      } else if (!neighbor.adjacentCityIds.includes(city.id)) {
        issues.push({ path: `$.cities[${index}].adjacentCityIds`, message: `Connection to '${adjacentCityId}' must be reciprocal.` });
      }
    }
  }

  for (const [index, general] of scenario.generals.entries()) {
    const city = cities.get(general.cityId);
    if (city === undefined) {
      issues.push({ path: `$.generals[${index}].cityId`, message: `Unknown city '${general.cityId}'.` });
    } else if (general.factionId !== null && city.factionId !== general.factionId) {
      issues.push({ path: `$.generals[${index}].cityId`, message: "A faction general must start in a city owned by that faction." });
    }
    if (general.factionId !== null && !factions.has(general.factionId)) {
      issues.push({ path: `$.generals[${index}].factionId`, message: `Unknown faction '${general.factionId}'.` });
    }
    if (general.traitId !== null && !traits.has(general.traitId)) {
      issues.push({ path: `$.generals[${index}].traitId`, message: `Unknown trait '${general.traitId}'.` });
    }
    const hiddenFree = general.factionId === null && !general.isKnownAtStart;
    if (general.appearance !== undefined && (!hiddenFree || general.appearance.year < general.birthYear + 14
      || scenario.campaignRules.recruitment !== "envoys")) {
      issues.push({ path: `$.generals[${index}].appearance`, message: "An appearance needs envoy recruitment and an initially hidden eligible free general." });
    } else if (scenario.campaignRules.recruitment === "envoys" && hiddenFree && general.appearance === undefined) {
      issues.push({ path: `$.generals[${index}].appearance`, message: "A hidden free general needs an appearance month." });
    }
  }

  const relationKeys = new Set<string>();
  for (const [index, relation] of scenario.diplomacy.entries()) {
    if (!factions.has(relation.factionA)) {
      issues.push({ path: `$.diplomacy[${index}].factionA`, message: `Unknown faction '${relation.factionA}'.` });
    }
    if (!factions.has(relation.factionB)) {
      issues.push({ path: `$.diplomacy[${index}].factionB`, message: `Unknown faction '${relation.factionB}'.` });
    }
    if (relation.factionA === relation.factionB) {
      issues.push({ path: `$.diplomacy[${index}]`, message: "A faction cannot have a relation with itself." });
    }
    const pair = [relation.factionA, relation.factionB].sort().join(":");
    if (relationKeys.has(pair)) {
      issues.push({ path: `$.diplomacy[${index}]`, message: "Diplomacy pairs must be unique." });
    }
    relationKeys.add(pair);
  }

  for (const [eventIndex, event] of scenario.events.entries()) {
    if (event.trigger.minYear !== null && event.trigger.maxYear !== null && event.trigger.minYear > event.trigger.maxYear) {
      issues.push({ path: `$.events[${eventIndex}].trigger`, message: "minYear cannot be later than maxYear." });
    }
    const choiceIds = new Set<string>();
    for (const [choiceIndex, choice] of event.choices.entries()) {
      if (choice.id.length === 0) {
        issues.push({ path: `$.events[${eventIndex}].choices[${choiceIndex}].id`, message: "Choice id cannot be empty." });
      }
      if (choiceIds.has(choice.id)) {
        issues.push({ path: `$.events[${eventIndex}].choices[${choiceIndex}].id`, message: "Choice ids must be unique within an event." });
      }
      choiceIds.add(choice.id);
      for (const [effectIndex, effect] of choice.effects.entries()) {
        if ((effect.type === "adjustFactionGold" || effect.type === "adjustFactionFood") && !factions.has(effect.factionId)) {
          issues.push({ path: `$.events[${eventIndex}].choices[${choiceIndex}].effects[${effectIndex}].factionId`, message: `Unknown faction '${effect.factionId}'.` });
        }
        if ((effect.type === "adjustCityMorale" || effect.type === "adjustCityCommerce") && !cities.has(effect.cityId)) {
          issues.push({ path: `$.events[${eventIndex}].choices[${choiceIndex}].effects[${effectIndex}].cityId`, message: `Unknown city '${effect.cityId}'.` });
        }
        if (effect.type === "adjustGeneralLoyalty" && !generals.has(effect.generalId)) {
          issues.push({ path: `$.events[${eventIndex}].choices[${choiceIndex}].effects[${effectIndex}].generalId`, message: `Unknown general '${effect.generalId}'.` });
        }
      }
    }

    const ownerRequirement = event.trigger.requiredCityOwner;
    if (event.trigger.requiredPlayerFactionId !== null && !factions.has(event.trigger.requiredPlayerFactionId)) {
      issues.push({ path: `$.events[${eventIndex}].trigger.requiredPlayerFactionId`, message: `Unknown faction '${event.trigger.requiredPlayerFactionId}'.` });
    }
    if (ownerRequirement !== null) {
      if (!cities.has(ownerRequirement.cityId)) {
        issues.push({ path: `$.events[${eventIndex}].trigger.requiredCityOwner.cityId`, message: `Unknown city '${ownerRequirement.cityId}'.` });
      }
      if (!factions.has(ownerRequirement.factionId)) {
        issues.push({ path: `$.events[${eventIndex}].trigger.requiredCityOwner.factionId`, message: `Unknown faction '${ownerRequirement.factionId}'.` });
      }
    }
    const generalRequirement = event.trigger.requiredGeneralInCity;
    if (generalRequirement !== null) {
      if (!generals.has(generalRequirement.generalId)) {
        issues.push({ path: `$.events[${eventIndex}].trigger.requiredGeneralInCity.generalId`, message: `Unknown general '${generalRequirement.generalId}'.` });
      }
      if (!cities.has(generalRequirement.cityId)) {
        issues.push({ path: `$.events[${eventIndex}].trigger.requiredGeneralInCity.cityId`, message: `Unknown city '${generalRequirement.cityId}'.` });
      }
    }
  }
}

function assertUnique(items: readonly { readonly id: string }[], path: string, issues: SchemaIssue[]): void {
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    if (seen.has(item.id)) {
      issues.push({ path: `${path}[${index}].id`, message: `Duplicate id '${item.id}'.` });
    }
    seen.add(item.id);
  }
}

function recordAt(input: unknown, path: string, issues: SchemaIssue[]): UnknownRecord {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    issues.push({ path, message: "Expected an object." });
    return {};
  }
  return input as UnknownRecord;
}

function nullableRecordAt(input: unknown, path: string, issues: SchemaIssue[]): UnknownRecord | null {
  return input === null ? null : recordAt(input, path, issues);
}

function arrayAt<Value>(
  input: unknown,
  path: string,
  issues: SchemaIssue[],
  parseItem: (item: unknown, path: string, issues: SchemaIssue[]) => Value,
): Value[] {
  if (!Array.isArray(input)) {
    issues.push({ path, message: "Expected an array." });
    return [];
  }
  return input.map((item, index) => parseItem(item, `${path}[${index}]`, issues));
}

function stringAt(input: unknown, path: string, issues: SchemaIssue[]): string {
  if (typeof input !== "string" || input.trim().length === 0) {
    issues.push({ path, message: "Expected a non-empty string." });
    return "";
  }
  return input;
}

function idAt<Name extends string>(input: unknown, path: string, issues: SchemaIssue[]): Brand<string, Name> {
  const value = stringAt(input, path, issues);
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(value)) {
    issues.push({ path, message: "ID must start with a lowercase letter and contain only lowercase letters, digits, or underscores." });
  }
  return value as Brand<string, Name>;
}

function nullableIdAt<Name extends string>(input: unknown, path: string, issues: SchemaIssue[]): Brand<string, Name> | null {
  return input === null ? null : idAt<Name>(input, path, issues);
}

function integerAt(input: unknown, path: string, issues: SchemaIssue[], min: number, max: number): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < min || input > max) {
    issues.push({ path, message: `Expected an integer between ${min} and ${max}.` });
    return min;
  }
  return input;
}

function nullableIntegerAt(input: unknown, path: string, issues: SchemaIssue[], min: number, max: number): number | null {
  return input === null ? null : integerAt(input, path, issues, min, max);
}

function booleanAt(input: unknown, path: string, issues: SchemaIssue[]): boolean {
  if (typeof input !== "boolean") {
    issues.push({ path, message: "Expected a boolean." });
    return false;
  }
  return input;
}

function colorAt(input: unknown, path: string, issues: SchemaIssue[]): string {
  const value = stringAt(input, path, issues);
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
    issues.push({ path, message: "Expected a six-digit hexadecimal color." });
  }
  return value;
}

function enumAt<Value extends string>(input: unknown, path: string, issues: SchemaIssue[], options: readonly Value[]): Value {
  if (typeof input !== "string" || !options.includes(input as Value)) {
    issues.push({ path, message: `Expected one of: ${options.join(", ")}.` });
    return options[0]!;
  }
  return input as Value;
}
