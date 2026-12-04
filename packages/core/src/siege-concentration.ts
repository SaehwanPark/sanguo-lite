import type { BattleState, City, CityId, FactionId, GameState, RelationStatus } from "./model.js";

/** Per-city garrison ceiling. A march may exceed this only by mustering neighboring cities. */
export const CITY_GARRISON_CAP = 30_000;
/** Largest single-city march in advisor-court campaigns. Matches the garrison cap, which is the ratio bottleneck. */
export const COURT_MARCH_CAP = 30_000;
/** Largest single-city march before advisor-court campaigns. */
export const LEGACY_MARCH_CAP = 20_000;
/**
 * Siege concentration ceiling. 2.5× the garrison cap, so a full 30,000 defender can be met at the 1.5–2.5 band.
 * City storage stays at CITY_GARRISON_CAP.
 */
export const MAX_MUSTER_TROOPS = 75_000;
const MUSTER_FLOOR_RESERVE = 2_000;
export const FORMATION_ROUND_LIMIT = 12;
export const ATTRITION_ATTACKER_RATIO = 1.15;
export const ATTRITION_DEFENDER_LOSS = 0.15;

export interface MarchCommitment {
  readonly sourceTroops: number;
  readonly reinforcements: readonly { readonly cityId: CityId; readonly troops: number }[];
}

export function singleCityMarchCap(state: GameState): number {
  return state.campaignRules.advisorCourt === undefined ? LEGACY_MARCH_CAP : COURT_MARCH_CAP;
}

/** The 30,000 garrison and march caps collide only in advisor-court campaigns. */
export function siegeConcentrationEnabled(state: GameState, siegeRules = true): boolean {
  return siegeRules && state.campaignRules.advisorCourt !== undefined;
}

export function marchTroopCeiling(state: GameState, siegeRules = true): number {
  return siegeConcentrationEnabled(state, siegeRules) ? MAX_MUSTER_TROOPS : singleCityMarchCap(state);
}

/** Largest thousand-aligned march the city can field, including neighboring surplus under siege rules version 2. */
export function availableMarchTroops(state: GameState, sourceCityId: CityId, siegeRules = true): number {
  const ceiling = marchTroopCeiling(state, siegeRules);
  let available = 0;
  for (let count = 1_000; count <= ceiling; count += 1_000) {
    if (!planMarchCommitment(state, sourceCityId, count, siegeRules).ok) break;
    available = count;
  }
  return available;
}

/**
 * Canonical split for a thousand-aligned march.
 * Totals the source city can field alone never pull neighbors, so an existing march command stays valid.
 * Larger version-2 totals keep the source reserve until neighboring surplus is exhausted.
 */
export function planMarchCommitment(
  state: GameState,
  sourceCityId: CityId,
  totalTroops: number,
  siegeRules = true,
): { readonly ok: true } & MarchCommitment | { readonly ok: false } {
  if (!Number.isInteger(totalTroops) || totalTroops < 1_000 || totalTroops % 1_000 !== 0) return { ok: false };
  const source = state.cities[sourceCityId];
  if (source === undefined) return { ok: false };
  if (totalTroops > marchTroopCeiling(state, siegeRules)) return { ok: false };
  const sourceBudget = thousandBudget(source.troops);
  if (totalTroops <= sourceBudget) return { ok: true, sourceTroops: totalTroops, reinforcements: [] };
  if (!siegeConcentrationEnabled(state, siegeRules)) return { ok: false };

  const sourceSafe = Math.max(0, sourceBudget - thousandBudget(musterReserve(state, source)));
  let sourceTroops = sourceSafe;
  let need = totalTroops - sourceTroops;
  const reinforcements: { cityId: CityId; troops: number }[] = [];
  const neighbors = source.adjacentCityIds
    .map((id) => state.cities[id])
    .filter((city): city is City => city !== undefined && city.id !== source.id && city.factionId === source.factionId)
    .sort((left, right) => left.id.localeCompare(right.id));
  for (const neighbor of neighbors) {
    if (need <= 0) break;
    const take = Math.min(need, neighborSurplus(state, neighbor));
    if (take <= 0) continue;
    reinforcements.push({ cityId: neighbor.id, troops: take });
    need -= take;
  }
  if (need > 0) {
    const extra = Math.min(need, sourceBudget - sourceTroops);
    sourceTroops += extra;
    need -= extra;
  }
  return need > 0 ? { ok: false } : { ok: true, sourceTroops, reinforcements };
}

export function sameTroopSplit(
  left: readonly { readonly cityId: CityId; readonly troops: number }[],
  right: readonly { readonly cityId: CityId; readonly troops: number }[],
): boolean {
  return left.length === right.length
    && left.every((entry, index) => entry.cityId === right[index]?.cityId && entry.troops === right[index]?.troops);
}

/**
 * Timeout capture for siege rules version 2.
 * A round-12 battle that was never fought stays a defender hold: the defender must already have lost
 * at least 15%, and the attacker must still lead by 15%. Loss fractions are not compared, because a
 * larger attacker can lose a greater share and still be the side that ground the garrison down.
 */
export function assessBattleAttrition(battle: BattleState) {
  const standing = (factionId: FactionId) => Object.values(battle.units)
    .filter((unit) => unit.factionId === factionId && unit.troops > 0 && unit.morale > 0)
    .reduce((sum, unit) => sum + unit.troops, 0);
  const attacker = standing(battle.attackerFactionId);
  const defender = standing(battle.defenderFactionId);
  const initialAttacker = battle.initialAttackerTroops;
  const initialDefender = battle.initialDefenderTroops;
  if (attacker <= 0 || defender <= 0 || initialAttacker <= 0 || initialDefender <= 0) return null;
  const defenderLoss = (initialDefender - defender) / initialDefender;
  return {
    attackerRatio: attacker / defender,
    defenderLoss,
    attackerWins: attacker >= defender * ATTRITION_ATTACKER_RATIO && defenderLoss >= ATTRITION_DEFENDER_LOSS,
  };
}

/** Splits an integer by contribution weights. Remainders go to the largest fraction, then city id. */
export function splitByContribution(
  total: number,
  contributions: readonly { readonly cityId: CityId; readonly troops: number }[],
): readonly { readonly cityId: CityId; readonly troops: number }[] {
  const basis = contributions.reduce((sum, entry) => sum + entry.troops, 0);
  if (total <= 0 || basis <= 0) return contributions.map((entry) => ({ cityId: entry.cityId, troops: 0 }));
  const parts = contributions.map((entry) => {
    const exact = total * entry.troops / basis;
    return { cityId: entry.cityId, troops: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let remainder = total - parts.reduce((sum, entry) => sum + entry.troops, 0);
  const order = [...parts].sort((left, right) => right.fraction - left.fraction || left.cityId.localeCompare(right.cityId));
  const extra = new Map<CityId, number>();
  for (const entry of order) {
    if (remainder <= 0) break;
    extra.set(entry.cityId, (extra.get(entry.cityId) ?? 0) + 1);
    remainder -= 1;
  }
  return parts.map((entry) => ({ cityId: entry.cityId, troops: entry.troops + (extra.get(entry.cityId) ?? 0) }));
}

/** Adds troops onto the listed cities without passing the garrison cap. Overflow that fits nowhere is dropped. */
export function placeReturningTroops(
  cities: GameState["cities"],
  shares: readonly { readonly cityId: CityId; readonly troops: number }[],
  cap: number,
): GameState["cities"] {
  let next = cities;
  let spill = 0;
  const give = (cityId: CityId, amount: number) => {
    if (amount <= 0) return 0;
    const city = next[cityId];
    if (city === undefined) return amount;
    const placed = Math.min(amount, Math.max(0, cap - city.troops));
    if (placed > 0) next = { ...next, [cityId]: { ...city, troops: city.troops + placed } };
    return amount - placed;
  };
  for (const share of shares) spill += give(share.cityId, share.troops);
  for (const share of [...shares].sort((left, right) => left.cityId.localeCompare(right.cityId))) {
    if (spill <= 0) break;
    spill = give(share.cityId, spill);
  }
  return next;
}

function thousandBudget(troops: number): number {
  return Math.floor(Math.max(0, troops) / 1_000) * 1_000;
}

function neighborSurplus(state: GameState, city: City): number {
  return Math.max(0, thousandBudget(city.troops) - thousandBudget(musterReserve(state, city)));
}

/**
 * Troops a contributing city keeps.
 * A city touching a hostile neighbor keeps a thousand-aligned match for that threat and donates only the surplus.
 * A quiet city keeps 2,000 so rear garrisons can reinforce the siege.
 */
export function musterReserve(state: GameState, city: City): number {
  const exposed = city.adjacentCityIds.reduce((total, id) => {
    const neighbor = state.cities[id];
    if (neighbor === undefined || neighbor.factionId === city.factionId) return total;
    return relationBetween(state.diplomacy, city.factionId, neighbor.factionId) === "hostile"
      ? total + neighbor.troops
      : total;
  }, 0);
  if (exposed <= 0) return Math.min(city.troops, MUSTER_FLOOR_RESERVE);
  return Math.min(city.troops, Math.max(MUSTER_FLOOR_RESERVE, Math.ceil(exposed / 1_000) * 1_000));
}

function relationBetween(
  relations: GameState["diplomacy"],
  factionA: FactionId,
  factionB: FactionId,
): RelationStatus {
  return relations.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(factionA, factionB))?.status ?? "neutral";
}

function pairKey(factionA: FactionId, factionB: FactionId): string {
  return factionA < factionB ? `${factionA}:${factionB}` : `${factionB}:${factionA}`;
}
