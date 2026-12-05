import { formatNumber } from "./format-number.js";
import type { StrategyAssessment } from "../../core/src/strategy.js";
import type { AdvisorStyle, City, CourtDirective, CourtObjective, GameCommand, GameState, GeneralId, StrategyPolicy } from "../../core/src/model.js";
import { coordinateKey, findBattleObjectiveMove } from "../../core/src/battle-map.js";
import {
  DEVELOPMENT_COST, estimateBattleAttackCasualties, estimateBattleTacticSuccessChance, estimateCityImprovementIncomeChange, strategyAdvisor,
} from "../../core/src/game.js";

export interface Advice {
  readonly action: string;
  readonly detail: string;
  readonly command?: GameCommand;
}

export const strategyPolicyLabels: Record<StrategyPolicy, string> = {
  stabilize: "내정 안정", arm: "군비 확충", muster: "전선 집결",
};

export const courtObjectiveLabels: Record<CourtObjective, string> = {
  discretion: "책사 재량", expand: "영토 확장", build: "국력 양성", preserve: "영토 보전", isolate: "외교적 고립",
};

export const courtRiskLabels: Record<CourtDirective["risk"], string> = {
  standard: "표준", cautious: "보수적", bold: "적극적",
};

export function describeCourtDirective(state: GameState | undefined, directive: CourtDirective | null | undefined): string {
  if (directive == null) return "책사 재량";
  return [courtObjectiveLabels[directive.objective], courtRiskLabels[directive.risk],
    ...(directive.rivalFactionId === undefined ? [] : [`${state?.factions[directive.rivalFactionId]?.name ?? directive.rivalFactionId} 견제`]),
    ...(directive.protectedFactionId === undefined ? [] : [`${state?.factions[directive.protectedFactionId]?.name ?? directive.protectedFactionId} 공격 금지`]),
  ].join(" · ");
}

export const advisorStyleLabels: Record<AdvisorStyle, string> = {
  offensive: "패도·속전", domestic: "왕도·내실", defensive: "정병·수성", diplomatic: "종횡·모략", balanced: "균형·실리",
};

export function describeStrategyForecast(state: GameState, assessment: StrategyAssessment): string {
  const { depth, cityId, troopShortage, gold, opponent } = assessment.forecast;
  const rival = opponent === null ? "" : ` · ${state.factions[opponent]!.name} 대응 반영`;
  return cityId === null
    ? `${depth}개월 뒤 접경 병력 부족 없음 · 보유 금 약 ${formatNumber(gold)}${rival}`
    : `${depth}개월 뒤 ${state.cities[cityId]!.name} 수비 병력 약 ${formatNumber(troopShortage)}명 부족 전망${rival}`;
}

export function campaignAdvisor(state: GameState) {
  return strategyAdvisor(state, state.playerFactionId);
}

export function availableFreeGenerals(state: GameState) {
  return state.campaignRules.recruitment !== "envoys" ? [] : Object.values(state.generals)
    .filter((general) => general.factionId === null && general.isKnown && state.cities[general.cityId]?.factionId === state.playerFactionId)
    .sort((left, right) => Number(appearedThisMonth(state, right)) - Number(appearedThisMonth(state, left))
      || left.cityId.localeCompare(right.cityId) || left.name.localeCompare(right.name, "ko"));
}

export function appearedThisMonth(state: GameState, general: GameState["generals"][string]): boolean {
  return general.appearance?.year === state.year && general.appearance.month === state.month;
}

function estimateRange(minimum: number, maximum: number, intellect: number, unit: string): string {
  const step = intellect >= 90 ? 1 : unit === "%" ? 10 : maximum >= 500 ? 100 : 25;
  const low = Math.floor(minimum / step) * step;
  const high = Math.ceil(maximum / step) * step;
  return low === high ? `${formatNumber(low)}${unit}` : `${formatNumber(low)}–${formatNumber(high)}${unit}`;
}

export function cityAdvice(state: GameState, city: City, legal: readonly GameCommand[], intellect: number): Advice | null {
  const agricultureRules = (state.realmEconomyRulesVersion ?? 0) >= 2;
  const options = state.factions[state.playerFactionId]?.food === 0
    ? agricultureRules ? ["development", "irrigation", "commerce"] as const : ["irrigation", "commerce", "development"] as const
    : ["commerce", "irrigation", "development"] as const;
  for (const stat of options) {
    const type = stat === "commerce" ? "improveCityCommerce" : stat === "irrigation" ? "improveCityIrrigation" : "developCity";
    const command = legal.find((candidate) => candidate.type === type && candidate.cityId === city.id);
    if (command === undefined) continue;
    const income = estimateCityImprovementIncomeChange(state, city.id, stat);
    const quantity = income.gold || income.food;
    if (quantity === 0) continue;
    const resource = income.gold > 0 ? "금" : "군량";
    const action = stat === "commerce" ? "상업 확충" : stat === "irrigation" ? "치수 정비"
      : agricultureRules ? "농업 개간" : "도시 개발";
    let detail = agricultureRules && stat === "irrigation"
      ? "치수로 수확 재해 때 군량 손실을 줄입니다."
      : `매달 들어오는 ${resource}을 늘립니다.`;
    if (intellect >= 70) detail = agricultureRules && stat !== "commerce"
      ? `금 ${DEVELOPMENT_COST} · 월 기대 군량 +${estimateRange(quantity, quantity, intellect, "")}`
      : `금 ${DEVELOPMENT_COST} · 월 ${resource} 수입 +${estimateRange(quantity, quantity, intellect, "")}`;
    if (intellect >= 90) detail += city.isSupplied ? " · 보급 연결 기준" : " · 미보급 상태 기준";
    return { action: `${city.name} ${action}`, detail, command };
  }
  return null;
}

export function preferredBattleAttack(
  state: GameState, actor: GeneralId, legal: readonly GameCommand[], preferred?: GeneralId,
) {
  const attacks = legal.flatMap((command) => {
    if ((command.type !== "attackBattleUnit" && command.type !== "shootBattleUnit")
      || command.attackerGeneralId !== actor) return [];
    const estimate = estimateBattleAttackCasualties(state, actor, command.targetGeneralId, command.type === "shootBattleUnit");
    return estimate === null ? [] : [{ command, estimate }];
  }).sort((left, right) => right.estimate.minimum + right.estimate.maximum - left.estimate.minimum - left.estimate.maximum);
  return attacks.find(({ command }) => command.targetGeneralId === preferred) ?? attacks[0];
}

export function tacticalAdvice(
  state: GameState, actor: GeneralId, target: GeneralId | undefined, legal: readonly GameCommand[], intellect: number,
): Advice | null {
  const battle = state.battle;
  const unit = battle?.units[actor];
  if (battle === null || unit === undefined) return null;
  const attack = preferredBattleAttack(state, actor, legal, target);
  if (attack !== undefined) {
    const { command, estimate } = attack;
    const ranged = command.type === "shootBattleUnit";
    const targetName = state.generals[command.targetGeneralId]?.name ?? "적 부대";
    let detail = intellect < 70 ? "현재 사거리 안에 있습니다." : `예상 피해 ${estimateRange(estimate.minimum, estimate.maximum, intellect, "명")}`;
    if (intellect >= 90) detail += ranged ? " · 원거리 사거리 2칸" : " · 인접한 적에게 근접 공격";
    return { action: `${targetName} ${ranged ? "원거리 공격" : "근접 공격"}`, detail, command };
  }
  const objective = battle.formation?.objective;
  const attacking = objective !== undefined && unit.factionId === battle.attackerFactionId;
  const objectiveHolder = attacking ? Object.values(battle.units).find((candidate) =>
    candidate.troops > 0 && candidate.morale > 0 && coordinateKey(candidate.position) === coordinateKey(objective)) : undefined;
  const holdingObjective = objectiveHolder?.generalId === actor;
  const moves = legal.filter((command): command is Extract<GameCommand, { type: "moveBattleUnit" }> =>
    command.type === "moveBattleUnit" && command.generalId === actor);
  const objectiveMove = attacking ? findBattleObjectiveMove(battle, moves) : undefined;
  if (objective !== undefined && objectiveMove !== undefined) {
    const entersObjective = coordinateKey(objectiveMove.destination) === coordinateKey(objective);
    return {
      action: entersObjective ? "점령 목표로 이동" : "점령 목표로 진격",
      detail: entersObjective ? "거점에 들어가 수비 차례가 끝날 때까지 지키세요." : "거점에 접근합니다. 이동 후 공격은 다음 라운드에 할 수 있습니다.",
      command: objectiveMove,
    };
  }
  const rally = legal.find((command) => command.type === "useBattleTactic" && command.tactic === "rally" && command.generalId === actor);
  if (rally !== undefined && unit.morale <= 40) {
    return { action: "고무로 사기 회복", command: rally, detail: intellect >= 70 ? "사기 +20 · 이 부대의 이번 행동을 사용합니다." : "사기가 낮아 전열을 유지하기 어렵습니다." };
  }
  if (target !== undefined) {
    const targetName = state.generals[target]?.name ?? "선택한 적 부대";
    const fire = legal.find((command) => command.type === "useBattleTactic" && command.tactic === "fire"
      && command.generalId === actor && command.targetGeneralId === target);
    const chance = fire !== undefined ? estimateBattleTacticSuccessChance(state, actor, target, "fire") : null;
    if (fire !== undefined && chance !== null && chance >= 50) {
      let detail = "사거리 안에 있으며 성공할 가능성이 절반 이상입니다.";
      if (intellect >= 70) detail = `성공률 ${estimateRange(chance, chance, intellect, "%")}`;
      if (intellect >= 90) detail += " · 사거리 2칸 · 실패해도 행동 소모";
      return { action: `${targetName}에게 화계`, detail, command: fire };
    }
  }
  if (moves.length > 0 && !holdingObjective) {
    return { action: "금색 칸을 선택해 이동", detail: "이동 후 공격은 다음 라운드에 할 수 있습니다." };
  }
  const wait = legal.find((command) => command.type === "waitBattleUnit" && command.generalId === actor);
  if (wait !== undefined) return holdingObjective
    ? { action: "거점에서 대기", detail: "자리를 지키면서 이번 행동을 마칩니다.", command: wait }
    : { action: "이 부대 대기", detail: "대기는 이 부대의 이번 행동을 마칩니다.", command: wait };
  return null;
}
