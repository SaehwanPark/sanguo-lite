import { suppliedCitiesForFaction } from "./economy.js";
import { relationBetween } from "./relations.js";
import type { AdvisorDecisionOrder, CityId, FactionId, GameState } from "./model.js";

export type DecisionRiskKind =
  | "exposed-garrison"
  | "supply-cut"
  | "food-shortage"
  | "coalition-heat"
  | "trade-loss"
  | "opportunity-cost";

export interface DecisionRiskItem {
  readonly kind: DecisionRiskKind;
  readonly evidence: string;
  readonly impact: string;
  readonly mitigation?: string;
  readonly confidence: "high" | "medium" | "low";
}

function publicAdjacentHostileThreat(state: GameState, cityId: CityId, factionId: FactionId): {
  readonly maxEnemyTroops: number;
  readonly enemyCityName?: string;
  readonly enemyFactionName?: string;
} {
  const city = state.cities[cityId];
  if (city === undefined) return { maxEnemyTroops: 0 };
  let maxEnemyTroops = 0;
  let enemyCityName: string | undefined;
  let enemyFactionName: string | undefined;
  for (const adjId of city.adjacentCityIds) {
    const adj = state.cities[adjId];
    if (adj === undefined || adj.factionId === factionId) continue;
    if (relationBetween(state.diplomacy, factionId, adj.factionId) !== "hostile") continue;
    if (adj.troops > maxEnemyTroops) {
      maxEnemyTroops = adj.troops;
      enemyCityName = adj.name;
      enemyFactionName = state.factions[adj.factionId]?.name;
    }
  }
  return {
    maxEnemyTroops,
    ...(enemyCityName === undefined ? {} : { enemyCityName }),
    ...(enemyFactionName === undefined ? {} : { enemyFactionName }),
  };
}

function rearReinforcementCandidate(state: GameState, cityId: CityId, factionId: FactionId): string | undefined {
  const city = state.cities[cityId];
  if (city === undefined) return undefined;
  const candidate = city.adjacentCityIds
    .map((id) => state.cities[id])
    .filter((adj): adj is NonNullable<typeof adj> => adj !== undefined && adj.factionId === factionId && adj.troops >= 4_000)
    .sort((a, b) => b.troops - a.troops || a.id.localeCompare(b.id))[0];
  return candidate?.name;
}

function wouldSeverSupplyIfLost(state: GameState, cityId: CityId, factionId: FactionId): number {
  const faction = state.factions[factionId];
  if (faction?.capitalCityId == null || faction.capitalCityId === cityId) return 0;
  const owned = Object.values(state.cities).filter((c) => c.factionId === factionId);
  const currentSupplied = suppliedCitiesForFaction(state, factionId, owned).size;
  const withoutCity = owned.filter((c) => c.id !== cityId);
  const afterSupplied = suppliedCitiesForFaction(state, factionId, withoutCity).size;
  return Math.max(0, currentSupplied - 1 - afterSupplied);
}

/**
 * Computes 0..3 structured, public-evidence-only risk items for an advisor decision.
 * Returns an empty array when no meaningful risk is present so callers can omit filler text.
 */
function playerIntellect(state: GameState, factionId: FactionId): number {
  const faction = state.factions[factionId];
  if (faction === undefined) return 0;
  if (state.campaignRules.advisorCourt !== undefined) {
    return faction.activeAdvisorId == null ? 0 : state.generals[faction.activeAdvisorId]?.stats.intellect ?? 0;
  }
  const best = Object.values(state.generals)
    .filter((g) => g.factionId === factionId && g.id !== faction.rulerGeneralId && (g.status === undefined || g.status === "active"))
    .sort((a, b) => b.stats.intellect - a.stats.intellect || a.id.localeCompare(b.id))[0];
  return best?.stats.intellect ?? state.generals[faction.rulerGeneralId]?.stats.intellect ?? 0;
}

export function assessDecisionRisks(
  state: GameState,
  order: AdvisorDecisionOrder,
  _simulationModelingRules = true,
): readonly DecisionRiskItem[] {
  const factionId = state.playerFactionId;
  const faction = state.factions[factionId];
  if (faction === undefined) return [];
  const intellect = playerIntellect(state, factionId);
  const confidence: DecisionRiskItem["confidence"] = intellect >= 90 ? "high" : intellect >= 70 ? "medium" : "low";
  const risks: DecisionRiskItem[] = [];

  if (order.type === "march" || order.type === "transportTroops") {
    const source = state.cities[order.sourceCityId];
    if (source !== undefined) {
      const committedFromSource = order.type === "march"
        ? order.troops - (order.reinforcements?.reduce((sum, entry) => sum + entry.troops, 0) ?? 0)
        : order.count;
      const remaining = Math.max(0, source.troops - committedFromSource);
      const threat = publicAdjacentHostileThreat(state, source.id, factionId);
      const targetId = order.targetCityId;
      // Ignore the target city itself when checking adjacent threat if we are marching into it with overwhelming force,
      // unless another hostile neighbor or strong defender threatens the source.
      if (threat.maxEnemyTroops >= 2_500 && remaining < Math.round(threat.maxEnemyTroops * 0.75)
        && (order.type === "transportTroops" || state.cities[targetId]?.name !== threat.enemyCityName || remaining < 3_000)) {
        const rear = intellect >= 70 ? rearReinforcementCandidate(state, source.id, factionId) : undefined;
        risks.push({
          kind: "exposed-garrison",
          evidence: `${source.name} 잔류 ${remaining.toLocaleString("ko-KR")}명 대비 인접 ${threat.enemyCityName ?? "적 거점"} 공개 병력 ${threat.maxEnemyTroops.toLocaleString("ko-KR")}명`,
          impact: `${source.name} 수비가 얇아 역공에 노출될 수 있습니다.`,
          ...(rear === undefined ? {} : { mitigation: `${rear}에서 후방 증원을 검토하세요.` }),
          confidence,
        });
      }
      if (intellect >= 70 && remaining < 3_500) {
        const severed = wouldSeverSupplyIfLost(state, source.id, factionId);
        if (severed > 0) {
          risks.push({
            kind: "supply-cut",
            evidence: `${source.name} 상실 시 후속 아군 거점 ${severed}곳 보급선 단절`,
            impact: `보급이 끊기면 해당 거점 수입과 사기가 급감합니다.`,
            mitigation: `${source.name} 수비 병력을 확보한 뒤 출진하세요.`,
            confidence,
          });
        }
      }
      if (order.type === "march") {
        const foodCost = Math.ceil(order.troops / 10);
        const totalTroops = Object.values(state.cities).filter((c) => c.factionId === factionId).reduce((s, c) => s + c.troops, 0);
        const monthlyUpkeep = Math.ceil(totalTroops * 0.12);
        if (faction.food - foodCost < monthlyUpkeep * 2) {
          risks.push({
            kind: "food-shortage",
            evidence: `출진 군량 ${foodCost.toLocaleString("ko-KR")} 소모 후 잔여 군량 ${Math.max(0, faction.food - foodCost).toLocaleString("ko-KR")}`,
            impact: `2개월치 군량 유지비(${(monthlyUpkeep * 2).toLocaleString("ko-KR")}) 미만으로 병참 압박 우려`,
            mitigation: `관개·군량 확보 또는 출진 규모 축소를 검토하세요.`,
            confidence,
          });
        }
      }
    }
  } else if (order.type === "declareHostility" || order.type === "breakAlliance") {
    const targetName = state.factions[order.targetFactionId]?.name ?? "상대 세력";
    const targetTroops = Object.values(state.cities)
      .filter((c) => c.factionId === order.targetFactionId)
      .reduce((s, c) => s + c.troops, 0);
    if (targetTroops >= 6_000) {
      risks.push({
        kind: "exposed-garrison",
        evidence: `${targetName} 공개 총병력 ${targetTroops.toLocaleString("ko-KR")}명과 전선 개방`,
        impact: `전선이 열리면 접경 거점에 대한 공세가 즉시 가능해집니다.`,
        mitigation: `접경 거점 병력을 먼저 보강하세요.`,
        confidence,
      });
    }
    if (intellect >= 70 && order.type === "breakAlliance") {
      risks.push({
        kind: "trade-loss",
        evidence: `${targetName}과 동맹 해제 시 교역·지원 경로 상실`,
        impact: `월간 교역 수입 감소와 신뢰도 하락이 발생합니다.`,
        confidence,
      });
    }
  } else if (order.type === "approveStrategyPolicy" && order.policy === "muster") {
    if (faction.gold < 600 || faction.food < 2_500) {
      risks.push({
        kind: "food-shortage",
        evidence: `보유 금 ${faction.gold.toLocaleString("ko-KR")} · 군량 ${faction.food.toLocaleString("ko-KR")}`,
        impact: `집결·징병 후 내정과 차기 월 유지비 여유가 빠듯해집니다.`,
        mitigation: `내정 축적 후 집결을 검토하세요.`,
        confidence,
      });
    }
  }

  return risks.slice(0, 3);
}
