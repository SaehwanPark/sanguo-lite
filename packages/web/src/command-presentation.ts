import { summarizeBattleEnd } from "../../core/src/battle-summary.js";
import { battlePlayback, battleReportStops, showsBattleBeat } from "./battle-watch.js";
import type { BattleId, CityId, DomainEvent, FactionId, GameState, HexCoordinate } from "../../core/src/model.js";
import { formatNumber } from "./format-number.js";
import { describeTurnBeat, extractCombatAnimation, extractDomesticTurnSteps, extractEventSfxCues,
  type PresentationSettings } from "./presentation.js";
import type { BrowserCommandBoundary, BrowserGameSession } from "./session.js";

export interface CommandFireImpact {
  readonly sessionId: string;
  readonly battleId: BattleId;
  readonly position: HexCoordinate;
  readonly casualties: number;
}

function advisorActionPulses(state: GameState, factionId: FactionId, events: readonly DomainEvent[]): ReadonlyMap<CityId, string> {
  const pulses = new Map<CityId, string>();
  for (const event of events) {
    if (!("factionId" in event) || event.factionId !== factionId) continue;
    switch (event.type) {
      case "troopsTrained": pulses.set(event.cityId, `훈련 +${event.newTraining - event.previousTraining}`); break;
      case "troopsRecruited": pulses.set(event.cityId, `징병 +${formatNumber(event.count)}`); break;
      case "cityDevelopmentImproved": if (!pulses.has(event.cityId)) pulses.set(event.cityId, (state.realmEconomyRulesVersion ?? 0) >= 2 ? "농업" : "개발"); break;
      case "cityCommerceImproved": if (!pulses.has(event.cityId)) pulses.set(event.cityId, "상업"); break;
      case "cityIrrigationImproved": if (!pulses.has(event.cityId)) pulses.set(event.cityId, "치수"); break;
      case "cityStabilized": pulses.set(event.cityId, `민심 +${event.newMorale - event.previousMorale}`); break;
    }
  }
  return pulses;
}

/** Projects a committed state transition into map, animation and audio updates. */
export function projectCommittedCommand(
  before: GameState,
  current: BrowserGameSession,
  boundary: BrowserCommandBoundary,
  settings: PresentationSettings,
  effectId: string,
) {
  const { command, events, automatic, outcome } = boundary;
  const sessionId = current.persistence.sessionId;
  const battle = before.battle;
  const silent = automatic && battle !== null && !showsBattleBeat(battlePlayback(before, battle, settings.battleWatch), events, battle);
  const fire = events.find((event) => event.type === "battleTacticResolved" && event.tactic === "fire" && event.success);
  const firePosition = fire?.type === "battleTacticResolved" && fire.targetGeneralId !== null
    && before.battle?.id === current.state.battle?.id ? before.battle?.units[fire.targetGeneralId]?.position : undefined;
  const fireImpact: CommandFireImpact | null = silent || firePosition === undefined || fire?.type !== "battleTacticResolved" ? null
    : { sessionId, battleId: fire.battleId, position: firePosition, casualties: fire.casualties };
  const summary = summarizeBattleEnd(before, current.state, events);
  const playerBattleSummary = summary !== null && battleReportStops(before, current.state, summary, settings.battleWatch) ? summary : null;
  const eventCues = extractEventSfxCues(events, before.playerFactionId);
  const closingCue = eventCues.find((cue) => cue === "city-captured" || cue === "city-lost")
    ?? eventCues.find((cue) => cue === "battle-victory" || cue === "battle-defeat");
  return {
    pulses: automatic && before.campaignRules.advisorCourt !== undefined ? advisorActionPulses(before, before.playerFactionId, events) : null,
    fireImpact, playerBattleSummary, eventCues, closingCue,
    fx: silent ? null : extractCombatAnimation(sessionId, before, events, settings.speed, settings.reducedMotion, effectId),
    domesticSteps: outcome.ok ? extractDomesticTurnSteps(command, before, current.state, events) : [],
    beat: automatic && !silent ? describeTurnBeat(command, before, events) : null,
    silent,
  };
}
