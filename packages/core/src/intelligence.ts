import { absoluteMonth } from "./calendar.js";
import { INTELLIGENCE_CONFIG } from "./intelligence-config.js";
import { relationBetween } from "./relations.js";
import { clamp } from "./numbers.js";
import type {
  CityId,
  DomainEvent,
  FactionId,
  GameState,
  IntelligenceEvidenceKind,
  IntelligenceReasonTag,
  IntelligenceReport,
  IntelligenceSourceEventType,
  AdvisorStyle,
} from "./model.js";

const PUBLIC_DIPLOMACY_EVENTS = new Set<DomainEvent["type"]>([
  "diplomacySucceeded", "diplomacyFailed", "hostilityDeclared", "intrigueResolved",
  "supportRequested", "supportAccepted", "supportRejected", "supportFulfilled", "supportExpired", "supportCancelled",
  "cooperationRequested", "cooperationAccepted", "cooperationRejected", "cooperationFulfilled", "cooperationExpired", "cooperationCancelled",
  "coercionOffered", "coercionAccepted", "coercionRejected", "coercionExpired", "coercionCancelled",
  "annexationOffered", "annexationRejected", "annexationExpired", "annexationCancelled", "annexationAccepted",
  "antiHegemonyInvitationSent", "antiHegemonyInvitationAccepted", "antiHegemonyInvitationRejected",
  "antiHegemonyInvitationExpired", "antiHegemonyMemberLeft", "antiHegemonyCoalitionClosed",
  "antiHegemonyRenewalProposed", "antiHegemonyRenewalAccepted", "antiHegemonyRenewalRejected", "antiHegemonyRenewalExpired",
]);

function roadDistances(state: GameState, originCityId: CityId, maximumHops: number): Map<CityId, number> {
  const distances = new Map<CityId, number>([[originCityId, 0]]);
  const queue: CityId[] = [originCityId];
  for (let index = 0; index < queue.length; index += 1) {
    const cityId = queue[index]!;
    const distance = distances.get(cityId)!;
    if (distance >= maximumHops) continue;
    for (const adjacentId of state.cities[cityId]?.adjacentCityIds ?? []) {
      if (distances.has(adjacentId) || state.cities[adjacentId] === undefined) continue;
      distances.set(adjacentId, distance + 1);
      queue.push(adjacentId);
    }
  }
  return distances;
}

function ownedCities(state: GameState, factionId: FactionId): readonly CityId[] {
  return Object.values(state.cities).filter((city) => city.factionId === factionId).map((city) => city.id).sort();
}

function distanceToFaction(state: GameState, cityId: CityId, factionId: FactionId): number | undefined {
  const distances = roadDistances(state, cityId, INTELLIGENCE_CONFIG.observationRangeHops);
  const observed = ownedCities(state, factionId).map((ownedCityId) => distances.get(ownedCityId))
    .filter((value): value is number => value !== undefined);
  return observed.length === 0 ? undefined : Math.min(...observed);
}

function visibleTargetCities(state: GameState, observerFactionId: FactionId, cityId: CityId): readonly CityId[] {
  const distances = roadDistances(state, cityId, INTELLIGENCE_CONFIG.observationRangeHops);
  return ownedCities(state, observerFactionId)
    .map((targetId) => ({ targetId, distance: distances.get(targetId) }))
    .filter((entry): entry is { readonly targetId: CityId; readonly distance: number } => entry.distance !== undefined)
    .sort((left, right) => left.distance - right.distance || left.targetId.localeCompare(right.targetId))
    .slice(0, INTELLIGENCE_CONFIG.maximumPredictedCities)
    .map(({ targetId }) => targetId);
}

function eventFactionIds(event: DomainEvent): readonly FactionId[] {
  const values = event as unknown as Record<string, unknown>;
  const keys = ["factionId", "factionA", "factionB", "targetFactionId", "proposerFactionId", "inviteeFactionId",
    "leaderFactionId", "requesterFactionId", "providerFactionId", "attackerFactionId", "defenderFactionId",
    "strategicTargetFactionId", "initiatorFactionId"];
  return [...new Set(keys.flatMap((key) => typeof values[key] === "string" ? [values[key] as FactionId] : []))].sort();
}

function sourceKey(event: DomainEvent): string {
  const values = event as unknown as Record<string, unknown>;
  for (const key of ["battleId", "requestId", "operationId", "offerId", "invitationId", "renewalId", "cityId", "targetCityId"]) {
    if (typeof values[key] === "string") return values[key] as string;
  }
  return eventFactionIds(event).join("-");
}

function intellectFor(state: GameState, factionId: FactionId): number {
  const faction = state.factions[factionId];
  const adviser = faction?.activeAdvisorId == null ? undefined : state.generals[faction.activeAdvisorId];
  const ruler = faction === undefined ? undefined : state.generals[faction.rulerGeneralId];
  return adviser?.stats.intellect ?? ruler?.stats.intellect ?? 70;
}

function adviserStyleFor(state: GameState, factionId: FactionId): AdvisorStyle | undefined {
  const adviserId = state.factions[factionId]?.activeAdvisorId;
  return adviserId == null ? undefined : state.generals[adviserId]?.advisorStyle;
}

function confidenceFromIntellect(intellect: number): number {
  const anchors = INTELLIGENCE_CONFIG.confidenceAnchors;
  if (intellect <= anchors[0]!.intellect) return anchors[0]!.confidence;
  for (let index = 1; index < anchors.length; index += 1) {
    const right = anchors[index]!;
    const left = anchors[index - 1]!;
    if (intellect <= right.intellect) {
      const fraction = (intellect - left.intellect) / (right.intellect - left.intellect);
      return Math.round(left.confidence + (right.confidence - left.confidence) * fraction);
    }
  }
  return anchors.at(-1)!.confidence;
}

function isMilitaryEvidence(evidenceKind: IntelligenceEvidenceKind): boolean {
  return evidenceKind !== "public-diplomacy" && evidenceKind !== "food-support-delivery";
}

function reportConfidence(
  state: GameState,
  observerFactionId: FactionId,
  subjectFactionId: FactionId,
  evidenceKind: IntelligenceEvidenceKind,
  adjacent: boolean,
): number {
  const relationship = relationBetween(state.diplomacy, observerFactionId, subjectFactionId);
  const adviserStyle = adviserStyleFor(state, observerFactionId);
  const military = isMilitaryEvidence(evidenceKind);
  const styleMatches = military ? adviserStyle === "offensive" || adviserStyle === "defensive" : adviserStyle === "diplomatic";
  const adjustment = (military && relationship === "hostile" ? INTELLIGENCE_CONFIG.bonuses.hostileRelationship : 0)
    + (relationship === "allied" ? INTELLIGENCE_CONFIG.bonuses.alliedRelationship : 0)
    + (adjacent ? INTELLIGENCE_CONFIG.bonuses.adjacentFrontier : 0)
    + (evidenceKind === "troop-transfer" ? INTELLIGENCE_CONFIG.bonuses.troopTransfer : 0)
    + (evidenceKind === "frontier-march" ? INTELLIGENCE_CONFIG.bonuses.directObservation : 0)
    + (styleMatches ? INTELLIGENCE_CONFIG.bonuses.styleMatch : 0);
  return clamp(confidenceFromIntellect(intellectFor(state, observerFactionId)) + adjustment,
    10, evidenceKind === "frontier-march" ? 100 : INTELLIGENCE_CONFIG.maximumForecastConfidence);
}

function report(
  state: GameState,
  observerFactionId: FactionId,
  subjectFactionId: FactionId,
  event: DomainEvent,
  evidenceKind: IntelligenceEvidenceKind,
  locationCityId: CityId | undefined,
  sourceCityId: CityId | undefined,
  targetCityId: CityId | undefined,
  troopCount: number | undefined,
  relatedFactionIds: readonly FactionId[],
  distance: number | undefined,
  foodCount?: number,
): IntelligenceReport {
  const observedAtMonth = absoluteMonth(state.year, state.month);
  const military = isMilitaryEvidence(evidenceKind);
  const directMarch = evidenceKind === "frontier-march";
  const directSupply = evidenceKind === "food-support-delivery";
  const rationale: IntelligenceReasonTag[] = [];
  if (distance !== undefined) rationale.push("within-two-hops");
  if (distance === 1) rationale.push("adjacent-frontier");
  if (military && relationBetween(state.diplomacy, observerFactionId, subjectFactionId) === "hostile") {
    rationale.push("hostile-relationship");
  }
  if (evidenceKind === "garrison-buildup") rationale.push("garrison-increase");
  if (evidenceKind === "troop-transfer") rationale.push("troop-transfer");
  if (evidenceKind === "public-diplomacy") rationale.push("public-diplomacy-event");
  if (directSupply) rationale.push("public-diplomacy-event", "food-support");
  if (directMarch) rationale.push("nearby-march");
  const adviserStyle = adviserStyleFor(state, observerFactionId);
  const styleMatches = !directMarch && !directSupply && (evidenceKind === "public-diplomacy"
    ? adviserStyle === "diplomatic" : adviserStyle === "offensive" || adviserStyle === "defensive");
  if (styleMatches) rationale.push("adviser-style-match");
  const targetCities = locationCityId === undefined || !military ? [] : visibleTargetCities(state, observerFactionId, locationCityId);
  const assessmentKind = directSupply ? "supply-transfer-observed" as const
    : evidenceKind === "garrison-buildup" || evidenceKind === "troop-transfer"
    ? "possible-march" as const
    : directMarch ? "march-observed" as const : "possible-diplomatic-pressure" as const;
  const confidence = directMarch || directSupply ? 100 : reportConfidence(state, observerFactionId, subjectFactionId, evidenceKind, distance === 1);
  const id = `intel-${observerFactionId}-${observedAtMonth}-${event.type}-${sourceKey(event)}`;
  return {
    reportId: id,
    observerFactionId,
    subjectFactionId,
    relatedFactionIds,
    observedAtMonth,
    evidenceKind,
    sourceEventType: event.type as IntelligenceSourceEventType,
    ...(locationCityId === undefined ? {} : { locationCityId }),
    ...(sourceCityId === undefined ? {} : { sourceCityId }),
    ...(targetCityId === undefined ? {} : { targetCityId }),
    ...(troopCount === undefined ? {} : { troopCount }),
    ...(foodCount === undefined ? {} : { foodCount }),
    predictedTargetCityIds: targetCities,
    assessmentKind,
    confidence,
    rationale,
    alternatives: directMarch || directSupply ? [] : alternativesFor(evidenceKind, adviserStyle),
    ...(directMarch || directSupply ? {} : { expiresAtMonth: observedAtMonth + INTELLIGENCE_CONFIG.predictionHorizonMonths }),
  };
}

function alternativesFor(evidenceKind: IntelligenceEvidenceKind, adviserStyle: AdvisorStyle | undefined): readonly string[] {
  if (evidenceKind === "public-diplomacy") {
    if (adviserStyle === "diplomatic") return ["휴전·협력 여건 탐색", "제3세력 견제를 위한 외교", "시간을 벌기 위한 조건 협상"];
    if (adviserStyle === "offensive") return ["공동 압박으로 상대 전선을 넓히려는 교섭", "출진 부담을 나누려는 협의", "관계 개선으로 접경을 안정시키려는 시도"];
    return ["조건 탐색 또는 협상", "외부 위협에 대한 대응", "공동 이익을 위한 조정"];
  }
  if (adviserStyle === "offensive") return ["선제 공세를 준비하는 집결", "적 수비를 끌어내려는 양동", "접경 방비 강화"];
  if (adviserStyle === "domestic") return ["징병·수송으로 병력을 재정비", "보급과 민심 회복 뒤 병력 재배치", "접경 수비 보강"];
  if (adviserStyle === "defensive") return ["접경 수비 보강", "예비 병력 재배치", "후방에서 전선 지원"];
  return ["접경 수비 보강", "예비 병력 재배치", "다른 전선 지원"];
}

function observeLocation(
  state: GameState,
  observerFactionId: FactionId,
  subjectFactionId: FactionId,
  event: DomainEvent,
  evidenceKind: IntelligenceEvidenceKind,
  locationCityId: CityId,
  sourceCityId?: CityId,
  targetCityId?: CityId,
  troopCount?: number,
): IntelligenceReport | undefined {
  const distance = distanceToFaction(state, locationCityId, observerFactionId);
  if (distance === undefined || distance > INTELLIGENCE_CONFIG.observationRangeHops) return undefined;
  return report(state, observerFactionId, subjectFactionId, event, evidenceKind, locationCityId,
    sourceCityId, targetCityId, troopCount, [subjectFactionId], distance);
}

function observePublicDiplomacy(
  state: GameState,
  observerFactionId: FactionId,
  actorFactionId: FactionId,
  event: DomainEvent,
): IntelligenceReport | undefined {
  if (!PUBLIC_DIPLOMACY_EVENTS.has(event.type)) return undefined;
  const related = eventFactionIds(event);
  if (related.length < 2) return undefined;
  const visible = related.includes(observerFactionId)
    ? 0
    : related.map((factionId) => ownedCities(state, factionId)
      .map((cityId) => distanceToFaction(state, cityId, observerFactionId))
      .filter((distance): distance is number => distance !== undefined))
      .flat().sort((left, right) => left - right)[0];
  if (visible === undefined || visible > INTELLIGENCE_CONFIG.observationRangeHops) return undefined;
  const subjectFactionId = related.find((factionId) => factionId !== observerFactionId && factionId === actorFactionId)
    ?? related.find((factionId) => factionId !== observerFactionId) ?? actorFactionId;
  const foodCount = event.type === "supportFulfilled" && event.food > 0 ? event.food : undefined;
  const evidenceKind = foodCount === undefined ? "public-diplomacy" : "food-support-delivery";
  return report(state, observerFactionId, subjectFactionId, event, evidenceKind, undefined,
    undefined, undefined, undefined, related, visible, foodCount);
}

export function observeAiActionForFaction(
  state: GameState,
  actorFactionId: FactionId,
  observerFactionId: FactionId,
  events: readonly DomainEvent[],
): readonly IntelligenceReport[] {
  if (state.intelligenceRulesVersion !== 1 || actorFactionId === observerFactionId
    || state.factions[actorFactionId] === undefined || state.factions[observerFactionId] === undefined) return [];
  const reports: IntelligenceReport[] = [];
  for (const event of events) {
    if (event.type === "troopsRecruited" && event.factionId === actorFactionId) {
      const observed = observeLocation(state, observerFactionId, actorFactionId, event,
        "garrison-buildup", event.cityId, undefined, event.cityId, event.count);
      if (observed !== undefined) reports.push(observed);
    } else if (event.type === "troopsTransported" && event.factionId === actorFactionId) {
      const targetDistance = distanceToFaction(state, event.targetCityId, observerFactionId);
      const sourceDistance = distanceToFaction(state, event.sourceCityId, observerFactionId);
      const location = targetDistance !== undefined && targetDistance <= INTELLIGENCE_CONFIG.observationRangeHops
        ? event.targetCityId
        : sourceDistance !== undefined && sourceDistance <= INTELLIGENCE_CONFIG.observationRangeHops ? event.sourceCityId : undefined;
      if (location !== undefined) {
        const observed = observeLocation(state, observerFactionId, actorFactionId, event,
          "troop-transfer", location, event.sourceCityId, event.targetCityId, event.count);
        if (observed !== undefined) reports.push(observed);
      }
    } else if (event.type === "battleStarted" && event.attackerFactionId === actorFactionId) {
      const observed = observeLocation(state, observerFactionId, actorFactionId, event,
        "frontier-march", event.targetCityId, event.sourceCityId, event.targetCityId, event.attackerTroops);
      if (observed !== undefined) reports.push(observed);
    } else {
      const diplomatic = observePublicDiplomacy(state, observerFactionId, actorFactionId, event);
      if (diplomatic !== undefined) reports.push(diplomatic);
    }
  }
  return reports;
}
