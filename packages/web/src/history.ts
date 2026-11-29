import type { DomainEvent, GameState } from "../../core/src/model.js";
import type { ReplayDocument, ReplayEvent } from "../../core/src/replay.js";

export interface ReplayEventDate {
  readonly year: number;
  readonly month: number;
}

export interface MonthOutcomeSummary {
  readonly year: number;
  readonly month: number;
  readonly factionName: string;
  readonly goldIncome: number;
  readonly foodChange: number;
  readonly foodIncome: number;
  readonly maintenance: number;
  readonly outcome: string;
}

export function replayEventDate(replay: ReplayDocument, entry: ReplayEvent): ReplayEventDate | undefined {
  if (entry.event.type === "turnAdvanced") {
    return { year: entry.event.year, month: entry.event.month };
  }
  const eventIndex = replay.domainEvents.indexOf(entry);
  const sameCommandAdvance = replay.domainEvents.findIndex((candidate) =>
    candidate.commandIndex === entry.commandIndex && candidate.event.type === "turnAdvanced");
  if (sameCommandAdvance >= 0 && eventIndex >= 0 && eventIndex < sameCommandAdvance) {
    const advance = replay.domainEvents[sameCommandAdvance]!.event;
    if (advance.type === "turnAdvanced") return { year: advance.previousYear, month: advance.previousMonth };
  }
  const state = replay.snapshots[entry.commandIndex + 1]?.state;
  return state === undefined ? undefined : { year: state.year, month: state.month };
}

export function summarizeDomainEvent(
  event: DomainEvent,
  stateAfter?: GameState,
  stateBefore?: GameState,
): string {
  const factionName = (factionId: string | undefined) => factionId === undefined
    ? "세력"
    : stateBefore?.factions[factionId]?.name ?? stateAfter?.factions[factionId]?.name ?? "세력";
  const cityName = (cityId: string | undefined) => cityId === undefined
    ? "도시"
    : stateBefore?.cities[cityId]?.name ?? stateAfter?.cities[cityId]?.name ?? cityId;
  const generalName = (generalId: string | undefined) => generalId === undefined
    ? "장수"
    : stateBefore?.generals[generalId]?.name ?? stateAfter?.generals[generalId]?.name ?? "장수";

  if (event.type === "turnAdvanced") return `${event.year}년 ${event.month}월로 진행`;
  if (event.type === "monthlySettlement") {
    const factionBefore = stateBefore?.factions[event.factionId];
    const factionAfter = stateAfter?.factions[event.factionId];
    const foodChange = factionBefore === undefined || factionAfter === undefined
      ? event.foodIncome - event.maintenance
      : factionAfter.food - factionBefore.food;
    return `${factionName(event.factionId)} · 金 ${signed(event.goldIncome)} · 糧 순증 ${signed(foodChange)} (수입 ${signed(event.foodIncome)} · 유지비 ${signed(-event.maintenance)})`;
  }
  if (event.type === "battleStarted") {
    return `${factionName(event.attackerFactionId)} · ${cityName(event.sourceCityId)} → ${cityName(event.targetCityId)} · ${formatNumber(event.attackerTroops)} vs ${formatNumber(event.defenderTroops)}명`;
  }
  if (event.type === "battleRetreated") {
    const battle = stateBefore?.battle?.id === event.battleId ? stateBefore.battle : undefined;
    const returnRoute = battle === undefined ? "" : ` · ${cityName(battle.sourceCityId)} 귀환`;
    return `${factionName(event.factionId)} · ${battle === undefined ? "전장" : cityName(battle.targetCityId)} 퇴각${returnRoute} · ${formatNumber(event.survivors)}명 생존 · ${formatNumber(event.casualties)}명 손실`;
  }
  if (event.type === "battleResolved") {
    const result = event.cause === "retreat" ? "퇴각으로 종료" : "패주로 종료";
    return `${factionName(event.winnerFactionId)} 승리 · ${cityName(event.targetCityId)} · ${result}`;
  }
  if (event.type === "cityCaptured") {
    return `${cityName(event.cityId)} · ${factionName(event.previousFactionId)} → ${factionName(event.newFactionId)} · 생존 병력 ${formatNumber(event.survivingTroops)}명`;
  }
  if (event.type === "battleAttackResolved") {
    return `${generalName(event.attackerGeneralId)} → ${generalName(event.targetGeneralId)} · 피해 ${formatNumber(event.casualties)}명 · 사기 -${event.moraleLoss}`;
  }
  if (event.type === "battleTacticResolved") {
    const tacticName = event.tactic === "fire" ? "화계" : event.tactic === "confuse" ? "혼란" : "고무";
    const result = event.success ? "성공" : "실패";
    const target = event.targetGeneralId === null ? "" : ` → ${generalName(event.targetGeneralId)}`;
    return `${generalName(event.generalId)}${target} ${tacticName} ${result} · 피해 ${formatNumber(event.casualties)}명 · 사기 ${signed(event.moraleChange)}`;
  }
  if (event.type === "cityDevelopmentImproved") return `${cityName(event.cityId)} · 개발 ${event.previousDevelopment} → ${event.newDevelopment}`;
  if (event.type === "cityCommerceImproved") return `${cityName(event.cityId)} · 상업 ${event.previousCommerce} → ${event.newCommerce}`;
  if (event.type === "cityIrrigationImproved") return `${cityName(event.cityId)} · 치수 ${event.previousIrrigation} → ${event.newIrrigation}`;
  if (event.type === "troopsTransported") {
    return `${cityName(event.sourceCityId)} → ${cityName(event.targetCityId)} · ${formatNumber(event.count)}명`;
  }
  if (event.type === "battleUnitMoved") return `${generalName(event.generalId)} · ${event.from.q},${event.from.r} → ${event.to.q},${event.to.r}`;
  if (event.type === "battleUnitWaited") return `${generalName(event.generalId)} · 이번 라운드 행동을 넘김`;
  if (event.type === "generalDiscovered" || event.type === "generalRecruited") return generalName(event.generalId);
  if (event.type === "eventTriggered") return event.title;
  if (event.type === "eventChoiceResolved") return `선택 ${event.choiceId}`;
  if (event.type === "citySupplyChanged") return `${cityName(event.cityId)} · ${event.isSupplied ? "보급 연결" : "보급 단절"}`;
  if (event.type === "campaignEnded") {
    const result = event.result === "victory" ? "전 도시 통일 승리" : "마지막 영토 상실로 패배";
    return `${factionName(event.playerFactionId)} · ${cityName(event.cityId)} · ${result}`;
  }
  if ("factionId" in event) return factionName(event.factionId);
  return "명령 결과가 상태에 반영되었습니다.";
}

export function latestMonthOutcome(replay: ReplayDocument): MonthOutcomeSummary | null {
  const advances = replay.domainEvents.filter((entry) => entry.event.type === "turnAdvanced");
  const currentAdvance = advances.at(-1);
  if (currentAdvance === undefined || currentAdvance.event.type !== "turnAdvanced") return null;
  const previousAdvance = advances.at(-2);
  const stateAfter = replay.snapshots[currentAdvance.commandIndex + 1]?.state;
  const stateBefore = previousAdvance === undefined
    ? replay.snapshots[0]?.state
    : replay.snapshots[previousAdvance.commandIndex + 1]?.state;
  if (stateAfter === undefined || stateBefore === undefined) return null;

  const playerFaction = stateAfter.factions[stateAfter.playerFactionId];
  if (playerFaction === undefined) return null;
  const firstCommandIndex = previousAdvance?.commandIndex ?? -1;
  const monthEvents = replay.domainEvents.filter((entry) =>
    entry.commandIndex > firstCommandIndex && entry.commandIndex <= currentAdvance.commandIndex);
  const settlement = [...monthEvents].reverse().find((entry) =>
    entry.event.type === "monthlySettlement" && entry.event.factionId === stateAfter.playerFactionId);
  if (settlement === undefined || settlement.event.type !== "monthlySettlement") return null;

  const battleOutcomes = monthEvents
    .filter((entry) => entry.event.type === "battleResolved")
    .map((entry) => battleOutcomeSummary(replay, entry, stateAfter.playerFactionId, monthEvents))
    .filter((summary): summary is string => summary !== null);
  const battleCityIds = new Set(monthEvents.flatMap((entry) =>
    entry.event.type === "battleResolved" ? [entry.event.targetCityId] : []));
  const territoryChanges = territorySummary(stateBefore, stateAfter, playerFaction.id, battleCityIds);
  const outcomeParts = [...battleOutcomes, ...territoryChanges];

  return {
    year: currentAdvance.event.previousYear,
    month: currentAdvance.event.previousMonth,
    factionName: playerFaction.name,
    goldIncome: settlement.event.goldIncome,
    foodChange: settlementFoodChange(replay, settlement, stateAfter, playerFaction.id, settlement.event),
    foodIncome: settlement.event.foodIncome,
    maintenance: settlement.event.maintenance,
    outcome: outcomeParts.length === 0 ? "전투·영토 변화 없음" : outcomeParts.slice(0, 2).join(" · "),
  };
}

export function summarizeResolvedBattle(replay: ReplayDocument, battleId: string, factionId: GameState["playerFactionId"]): string | null {
  const resolution = [...replay.domainEvents].reverse().find((entry) =>
    entry.event.type === "battleResolved" && entry.event.battleId === battleId);
  return resolution === undefined ? null : battleOutcomeSummary(replay, resolution, factionId, replay.domainEvents);
}

function battleOutcomeSummary(
  replay: ReplayDocument,
  resolution: ReplayEvent,
  playerFactionId: GameState["playerFactionId"],
  entries: readonly ReplayEvent[],
): string | null {
  return summarizePlayerBattle(replay, entries, resolution, playerFactionId);
}

function settlementFoodChange(
  replay: ReplayDocument,
  settlement: ReplayEvent,
  stateAfter: GameState,
  factionId: GameState["playerFactionId"],
  event: Extract<DomainEvent, { readonly type: "monthlySettlement" }>,
): number {
  const stateBefore = replay.snapshots[settlement.commandIndex]?.state;
  const stateAfterCommand = replay.snapshots[settlement.commandIndex + 1]?.state ?? stateAfter;
  const foodBefore = stateBefore?.factions[factionId]?.food;
  const foodAfter = stateAfterCommand.factions[factionId]?.food;
  return foodBefore === undefined || foodAfter === undefined ? event.foodIncome - event.maintenance : foodAfter - foodBefore;
}

function summarizePlayerBattle(
  replay: ReplayDocument,
  monthEvents: readonly ReplayEvent[],
  resolution: ReplayEvent,
  playerFactionId: GameState["playerFactionId"],
): string | null {
  if (resolution.event.type !== "battleResolved") return null;
  const resolved = resolution.event;
  const start = monthEvents.find((entry) =>
    entry.event.type === "battleStarted" && entry.event.battleId === resolved.battleId);
  if (start?.event.type !== "battleStarted") return null;
  const stateBefore = replay.snapshots[start.commandIndex]?.state;
  const stateAfter = replay.snapshots[resolution.commandIndex + 1]?.state;
  if (stateBefore === undefined || stateAfter === undefined) return null;
  const battle = start.event;
  if (battle.attackerFactionId !== playerFactionId && battle.defenderFactionId !== playerFactionId) return null;
  const targetCityName = stateBefore.cities[battle.targetCityId]?.name ?? battle.targetCityId;
  const playerWon = resolved.winnerFactionId === playerFactionId;
  const playerWasAttacker = battle.attackerFactionId === playerFactionId;
  const retreat = monthEvents.find((entry) =>
    entry.event.type === "battleRetreated" && entry.event.battleId === battle.battleId && entry.event.factionId === playerFactionId);
  if (retreat?.event.type === "battleRetreated") {
    return `${targetCityName}에서 퇴각 · ${formatNumber(retreat.event.survivors)}명 귀환 · ${formatNumber(retreat.event.casualties)}명 손실`;
  }

  const capture = monthEvents.find((entry) => entry.commandIndex === resolution.commandIndex
    && entry.event.type === "cityCaptured" && entry.event.cityId === battle.targetCityId);
  if (capture?.event.type === "cityCaptured" && capture.event.newFactionId === playerFactionId) {
    return `${targetCityName} 점령 · 생존 병력 ${formatNumber(capture.event.survivingTroops)}명`;
  }
  if (capture?.event.type === "cityCaptured" && capture.event.previousFactionId === playerFactionId) {
    return `${targetCityName} 함락 · 적 생존 병력 ${formatNumber(capture.event.survivingTroops)}명`;
  }

  if (playerWon && !playerWasAttacker) {
    const casualties = battleLosses(monthEvents, replay, battle.battleId, playerFactionId);
    const casualtySummary = casualties === 0 ? "병력 피해 없음" : `병력 -${formatNumber(casualties)}명`;
    return `${targetCityName} 방어 성공 · ${casualtySummary}`;
  }
  if (!playerWon && playerWasAttacker) {
    const sourceCity = stateBefore.cities[battle.sourceCityId];
    const sourceAfter = stateAfter.cities[battle.sourceCityId];
    const survivors = sourceCity === undefined || sourceAfter === undefined
      ? 0
      : Math.max(0, sourceAfter.troops - (sourceCity.troops - battle.attackerTroops));
    const casualties = Math.max(0, battle.attackerTroops - survivors);
    return `${targetCityName} 공격 실패 · ${formatNumber(survivors)}명 귀환 · ${formatNumber(casualties)}명 손실`;
  }
  return `${targetCityName} 전투 ${playerWon ? "승리" : "패배"}`;
}

function battleLosses(
  monthEvents: readonly ReplayEvent[],
  replay: ReplayDocument,
  battleId: string,
  factionId: GameState["playerFactionId"],
): number {
  return monthEvents.reduce((total, entry) => {
    const event = entry.event;
    if (event.type !== "battleAttackResolved" && event.type !== "battleTacticResolved") return total;
    if (event.battleId !== battleId || event.targetGeneralId === null) return total;
    const before = replay.snapshots[entry.commandIndex]?.state;
    const targetFactionId = before?.battle?.units[event.targetGeneralId]?.factionId
      ?? before?.generals[event.targetGeneralId]?.factionId;
    return targetFactionId === factionId ? total + event.casualties : total;
  }, 0);
}

function territorySummary(
  before: GameState,
  after: GameState,
  factionId: GameState["playerFactionId"],
  citiesExplainedByBattles: ReadonlySet<string> = new Set(),
): string[] {
  const gained = Object.values(after.cities)
    .filter((city) => city.factionId === factionId
      && before.cities[city.id]?.factionId !== factionId
      && !citiesExplainedByBattles.has(city.id))
    .map((city) => `${city.name} 확보`);
  const lost = Object.values(before.cities)
    .filter((city) => city.factionId === factionId
      && after.cities[city.id]?.factionId !== factionId
      && !citiesExplainedByBattles.has(city.id))
    .map((city) => `${city.name} 상실`);
  return [...gained, ...lost];
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("ko-KR").format(Math.abs(value));
}

function signed(value: number): string {
  return `${value < 0 ? "−" : "+"}${formatNumber(value)}`;
}
