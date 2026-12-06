import type { BattleState, CityId, FactionId, GameState, GeneralId } from "../../core/src/model.js";
import type { ReplayDocument, ReplayEvent } from "../../core/src/replay.js";
import { replayEventDate, type ReplayEventDate } from "./history.js";

export interface ChronicleEntry extends ReplayEvent {
  readonly sequence: number;
  readonly date: ReplayEventDate | undefined;
  readonly significance: number;
  readonly reclaimed: boolean;
}

type BattleResult = "win" | "loss" | "ongoing";
interface OfficerBattle {
  readonly entry: ChronicleEntry;
  readonly commanded: boolean;
  readonly result: BattleResult;
  readonly capturedCity: boolean;
  readonly factionId: FactionId;
}

interface OfficerRecord {
  readonly battles: readonly OfficerBattle[];
  readonly milestones: readonly ChronicleEntry[];
}

interface RealmObservation extends ReplayEventDate {
  readonly step: number;
  readonly cities: number;
  readonly garrison: number;
  readonly fielded: number;
}

interface AdvisorTenure {
  readonly generalId: GeneralId;
  readonly start: ReplayEventDate;
  readonly end: ReplayEventDate | undefined;
}

function observe(state: GameState, step: number): RealmObservation {
  const player = state.playerFactionId;
  const cities = Object.values(state.cities).filter((city) => city.factionId === player);
  const fielded = Object.values(state.battle?.units ?? {}).reduce((sum, unit) =>
    unit.factionId === player && state.battle?.attackerFactionId === player ? sum + unit.troops : sum, 0);
  return { year: state.year, month: state.month, step, cities: cities.length,
    garrison: cities.reduce((sum, city) => sum + city.troops, 0), fielded };
}

/** Projects accepted replay evidence without stepping commands or retaining additional snapshots. */
export function projectChronicle(replay: ReplayDocument) {
  const player = replay.activeFactionId;
  const entries: ChronicleEntry[] = [];
  const officers = new Map<GeneralId, { battles: OfficerBattle[]; milestones: ChronicleEntry[] }>();
  const observations: RealmObservation[] = [];
  const tenures: AdvisorTenure[] = [];
  const totals = { taken: 0, lost: 0, wins: 0, losses: 0, recruits: 0 };
  const lostCities = new Set<CityId>();
  const initial = replay.snapshots[0]?.state;
  const latest = replay.snapshots.at(-1);
  const dense = replay.formatVersion === 1 && replay.snapshots.length === replay.commands.length + 1;
  const dateOf = ({ year, month }: GameState) => ({ year, month });
  let advisorId = initial?.factions[player]?.activeAdvisorId ?? null;
  let advisorStart = initial === undefined ? undefined : dateOf(initial);
  let activeBattle: { battle: BattleState; entry: ChronicleEntry } | undefined;

  function officer(id: GeneralId) {
    const current = officers.get(id);
    if (current !== undefined) return current;
    const record: { battles: OfficerBattle[]; milestones: ChronicleEntry[] } = { battles: [], milestones: [] };
    officers.set(id, record);
    return record;
  }

  function recordBattle(battle: BattleState, entry: ChronicleEntry, capturedCity: boolean) {
    for (const unit of Object.values(battle.units)) {
      const { generalId, factionId } = unit;
      if (unit.troops <= 0 || (battle.garrisonDefender && generalId === battle.defenderGeneralId)) continue;
      const commanded = generalId === battle.attackerGeneralId || generalId === battle.defenderGeneralId;
      const result = entry.event.type === "battleResolved"
        ? entry.event.winnerFactionId === factionId ? "win" : "loss"
        : "ongoing";
      officer(generalId).battles.push({ entry, commanded, result, factionId, capturedCity: capturedCity && result === "win" });
    }
  }

  if (initial !== undefined) observations.push(observe(initial, 0));
  for (let start = 0; start < replay.domainEvents.length;) {
    const commandIndex = replay.domainEvents[start]!.commandIndex;
    let end = start + 1;
    while (replay.domainEvents[end]?.commandIndex === commandIndex) end += 1;
    const before = dense ? replay.snapshots[commandIndex]?.state : undefined;
    const after = dense ? replay.snapshots[commandIndex + 1]?.state : undefined;
    const group = replay.domainEvents.slice(start, end);
    const captures = group.flatMap(({ event }) => event.type === "cityCaptured" ? [event] : []);
    const playerTaken = new Set(captures.filter(({ newFactionId }) => newFactionId === player).map(({ cityId }) => cityId));

    for (let index = start; index < end; index += 1) {
      const source = replay.domainEvents[index]!;
      const { event } = source;
      const entry = (significance: number, reclaimed = false): ChronicleEntry =>
        ({ ...source, sequence: index + 1, date: replayEventDate(replay, source, index), significance, reclaimed });
      switch (event.type) {
        case "battleStarted":
        case "battleDeploymentConfirmed":
          if (after?.battle?.id === event.battleId && after.battle.formation?.control !== "pending") {
            activeBattle = { battle: after.battle, entry: entry(1) };
          }
          break;
        case "battleResolved": {
          if (event.cause === "empty") break;
          const capturedCity = captures.some((capture) => capture.cityId === event.targetCityId
            && capture.newFactionId === event.winnerFactionId && capture.previousFactionId === event.loserFactionId);
          const majorDefense = before?.factions[player]?.capitalCityId === event.targetCityId;
          const resolution = entry(majorDefense ? 3 : 1);
          const battle = activeBattle?.battle;
          // Deployment may replace the defenders named in battleStarted.
          if (battle?.id === event.battleId) {
            recordBattle(battle, resolution, capturedCity);
            activeBattle = undefined;
          }
          if (event.winnerFactionId === player || event.loserFactionId === player) {
            if (event.winnerFactionId === player) totals.wins += 1;
            else totals.losses += 1;
            if (!capturedCity || majorDefense || event.loserFactionId === player) entries.push(resolution);
          }
          break;
        }
        case "cityCaptured":
          if (event.previousFactionId === player && event.newFactionId !== player) {
            totals.lost += 1;
            lostCities.add(event.cityId);
            entries.push(entry(before?.factions[player]?.capitalCityId === event.cityId ? 4 : 3));
          } else if (event.newFactionId === player && event.previousFactionId !== player) {
            totals.taken += 1;
            const reclaimed = lostCities.delete(event.cityId);
            entries.push(entry(reclaimed ? 4 : 2, reclaimed));
          }
          break;
        case "advisorChanged": {
          const change = entry(2);
          if (event.generalId !== null) officer(event.generalId).milestones.push(change);
          if (event.factionId !== player || advisorId === event.generalId) break;
          if (advisorId !== null && advisorStart !== undefined) {
            tenures.push({ generalId: advisorId, start: advisorStart, end: change.date });
          }
          advisorId = event.generalId;
          advisorStart = change.date;
          entries.push(change);
          break;
        }
        case "rulerSucceeded": {
          const succession = entry(3);
          officer(event.newRulerId).milestones.push(succession);
          if (event.factionId === player) entries.push(succession);
          break;
        }
        case "generalRecruited":
        case "prisonerResolved": {
          const milestone = entry(2);
          officer(event.generalId).milestones.push(milestone);
          if (event.factionId === player && (event.type === "generalRecruited" || event.disposition === "recruit" && event.success)) {
            totals.recruits += 1;
            entries.push(milestone);
          }
          break;
        }
        case "generalFateResolved":
        case "generalRewarded":
        case "keyRetainerDesignated":
          officer(event.generalId).milestones.push(entry(event.type === "generalFateResolved" ? 3 : 1));
          break;
        case "diplomacySucceeded":
        case "allianceCancelled":
        case "hostilityDeclared":
          if (event.factionId === player || event.targetFactionId === player) entries.push(entry(3));
          break;
        case "intrigueResolved":
          if (event.initiatorFactionId === player || event.factionA === player || event.factionB === player) {
            entries.push(entry(event.outcome === "alliance-weakened" ? 3 : 2));
          }
          break;
        case "infiltrationResolved":
          if (event.initiatorFactionId === player || before?.cities[event.targetCityId]?.factionId === player) {
            entries.push(entry(event.outcome === "exposed" ? 3 : 2));
          }
          break;
        case "infiltrationEffectApplied":
          if (event.attackerFactionId === player || before?.cities[event.targetCityId]?.factionId === player) {
            entries.push(entry(3));
          }
          break;
        case "supportRequested":
        case "supportAccepted":
        case "supportRejected":
        case "supportFulfilled":
        case "supportExpired":
        case "supportCancelled":
          if (event.requesterFactionId === player || event.providerFactionId === player) entries.push(entry(event.type === "supportFulfilled" ? 3 : 2));
          break;
        case "truceExpired":
          if (event.factionA === player || event.factionB === player) entries.push(entry(2));
          break;
        case "eventChoiceResolved":
        case "courtDirectiveChanged":
          entries.push(entry(2));
          break;
        case "advisorDecisionResolved":
        case "advisorAgendaResolved":
          if (event.factionId === player) entries.push(entry(1));
          break;
        case "capitalRelocated":
        case "factionEliminated":
          if (event.factionId === player || playerTaken.has(event.type === "capitalRelocated" ? event.previousCityId : event.cityId)) {
            entries.push(entry(4));
          }
          break;
        case "campaignEnded":
          entries.push(entry(5));
          break;
        case "turnAdvanced":
          if (after !== undefined) observations.push(observe(after, commandIndex + 1));
          break;
      }
    }
    start = end;
  }
  if (activeBattle !== undefined) recordBattle(activeBattle.battle, activeBattle.entry, false);
  if (advisorId !== null && advisorStart !== undefined) {
    const outcome = latest?.state.campaignOutcome;
    tenures.push({ generalId: advisorId, start: advisorStart,
      end: outcome === undefined || outcome === null ? undefined : { year: outcome.year, month: outcome.month } });
  }
  if (latest !== undefined && latest.afterCommandCount !== observations.at(-1)?.step) {
    observations.push(observe(latest.state, latest.afterCommandCount));
  }
  return { entries, officers: officers as ReadonlyMap<GeneralId, OfficerRecord>, observations, tenures, totals };
}

export type CampaignChronicle = ReturnType<typeof projectChronicle>;
