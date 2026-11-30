import { listLegalCommands } from "../../core/src/game.js";
import type { CityId, GameState } from "../../core/src/model.js";
import type { ReplayDocument } from "../../core/src/replay.js";

export interface VulnerableFront {
  readonly cityId: CityId;
  readonly cityName: string;
  readonly garrison: number;
  readonly movedOut: number;
  readonly threats: readonly {
    readonly cityId: CityId;
    readonly cityName: string;
    readonly troops: number;
  }[];
}

export function hasPendingMonthCloseAfterDefense(replay: ReplayDocument, playerFactionId: GameState["playerFactionId"]): boolean {
  const lastTurnAdvanceCommand = replay.domainEvents.reduce((latestIndex, entry) =>
    entry.event.type === "turnAdvanced" ? entry.commandIndex : latestIndex, -1);
  const resolution = [...replay.domainEvents].reverse().find((entry) =>
    entry.commandIndex > lastTurnAdvanceCommand && entry.event.type === "battleResolved");
  if (resolution?.event.type !== "battleResolved") return false;

  const resolvedBattleId = resolution.event.battleId;
  const start = replay.domainEvents.find((entry) =>
    entry.event.type === "battleStarted" && entry.event.battleId === resolvedBattleId);
  return start?.event.type === "battleStarted"
    && start.event.attackerFactionId !== playerFactionId
    && start.event.defenderFactionId === playerFactionId;
}

export function findVulnerableFronts(state: GameState, replay: ReplayDocument): readonly VulnerableFront[] {
  if (state.phase !== "strategy") return [];

  const lastTurnCommandIndex = replay.domainEvents.reduce((latestIndex, entry) =>
    entry.event.type === "turnAdvanced" ? entry.commandIndex : latestIndex, -1);
  const movedOutByCity = new Map<CityId, number>();
  const movedInByCity = new Map<CityId, number>();
  for (const entry of replay.commands) {
    if (entry.index <= lastTurnCommandIndex || !entry.outcome.ok || entry.command.type !== "transportTroops") continue;
    const { sourceCityId, targetCityId, count } = entry.command;
    movedOutByCity.set(sourceCityId, (movedOutByCity.get(sourceCityId) ?? 0) + count);
    movedInByCity.set(targetCityId, (movedInByCity.get(targetCityId) ?? 0) + count);
  }

  const enemyMarches = Object.keys(state.factions)
    .filter((factionId) => factionId !== state.playerFactionId)
    .flatMap((factionId) => listLegalCommands({ ...state, activeFactionId: factionId as GameState["activeFactionId"] }, factionId as GameState["playerFactionId"]))
    .filter((command): command is Extract<typeof command, { readonly type: "march" }> => command.type === "march");

  return Object.values(state.cities)
    .filter((city) => city.factionId === state.playerFactionId)
    .flatMap((city) => {
      const movedOut = Math.max(0, (movedOutByCity.get(city.id) ?? 0) - (movedInByCity.get(city.id) ?? 0));
      if (movedOut === 0) return [];

      const threats = enemyMarches
        .filter((command) => command.targetCityId === city.id && command.troops >= city.troops)
        .flatMap((command) => {
          const sourceCity = state.cities[command.sourceCityId];
          return sourceCity === undefined ? [] : [{ cityId: sourceCity.id, cityName: sourceCity.name, troops: command.troops }];
        })
        .reduce((strongestByCity, threat) => {
          const current = strongestByCity.get(threat.cityId);
          if (current === undefined || threat.troops > current.troops) strongestByCity.set(threat.cityId, threat);
          return strongestByCity;
        }, new Map<CityId, { readonly cityId: CityId; readonly cityName: string; readonly troops: number }>())
        .values();
      const uniqueThreats = [...threats].sort((left, right) => right.troops - left.troops || left.cityId.localeCompare(right.cityId));
      return uniqueThreats.length === 0 ? [] : [{
        cityId: city.id,
        cityName: city.name,
        garrison: city.troops,
        movedOut,
        threats: uniqueThreats,
      }];
    })
    .sort((left, right) => {
      const leftMargin = Math.max(...left.threats.map((threat) => threat.troops)) - left.garrison;
      const rightMargin = Math.max(...right.threats.map((threat) => threat.troops)) - right.garrison;
      return rightMargin - leftMargin || left.cityId.localeCompare(right.cityId);
    });
}
