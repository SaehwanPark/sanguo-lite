import { advisorActive, decisiveBattle } from "../../core/src/advisor-court.js";
import { isPlayerInvolvedBattleSummary, summarizeBattleEnd } from "../../core/src/battle-summary.js";
import type { BattleState, BattleSummary, DomainEvent, GameState } from "../../core/src/model.js";
import type { BrowserGameSession } from "./session.js";

export type BattleWatch = "adaptive" | "summary" | "full";
export type BattlePlayback = "summary" | "highlights" | "full";

export function battlePlayback(state: GameState, battle: BattleState, watch: BattleWatch | undefined): BattlePlayback {
  const player = state.playerFactionId;
  if (!advisorActive(state) || battle.formation?.control !== "automatic" || watch === "full") return "full";
  if (battle.attackerFactionId !== player && battle.defenderFactionId !== player) return "summary";
  if (decisiveBattle(state, battle)) return "full";
  if (watch === "summary") return "summary";
  const attacking = battle.attackerFactionId === player;
  const committed = attacking ? battle.initialAttackerTroops : battle.initialDefenderTroops;
  const garrison = Object.values(state.cities).reduce((sum, city) => sum + (city.factionId === player ? city.troops : 0), 0);
  const nationalStrength = garrison + (attacking ? committed : 0);
  return committed >= nationalStrength * 0.2 ? "highlights" : "summary";
}

export function showsBattleBeat(mode: BattlePlayback, events: readonly DomainEvent[], battle: BattleState): boolean {
  if (mode === "full") return true;
  if (mode === "summary") return false;
  const materialDamage = Math.max(400, Math.min(battle.initialAttackerTroops, battle.initialDefenderTroops) * 0.09);
  return events.some((event) => event.type === "battleResolved" || event.type === "cityCaptured"
    || event.type === "battleAttackResolved" && event.casualties >= materialDamage
    || event.type === "battleTacticResolved" && event.success && event.casualties >= materialDamage);
}

export function battleReportStops(before: GameState, after: GameState, summary: BattleSummary, watch: BattleWatch | undefined): boolean {
  const player = after.playerFactionId;
  if (!isPlayerInvolvedBattleSummary(summary, player) || after.phase === "ended") return false;
  const battle = before.battle;
  if (!advisorActive(before) || (battle !== null && battle.formation?.control !== "automatic" && summary.cause !== "empty")) return true;
  if (summary.generalFates.some(({ generalId }) => after.generals[generalId]?.capturedByFactionId === player)) return true;
  if (battle !== null && decisiveBattle(before, battle)) return true;
  if (watch === "full") return true;
  if (watch === "summary") return false;
  return summary.capturedCity && summary.loserFactionId === player
    || battle !== null && battlePlayback(before, battle, "adaptive") === "highlights";
}

export interface BattleReport {
  readonly summary: BattleSummary;
  readonly battleSnapshot: BattleState | null;
  readonly shouldResumeMonthClose: boolean;
  readonly commandIndex: number;
}

const confirmationKey = (sessionId: string) => `sanguo-lite:battle-report:${sessionId}`;
const reportIdentity = (report: BattleReport) => `${report.commandIndex}:${report.summary.battleId}`;

export function confirmBattleReport(session: BrowserGameSession, report: BattleReport): void {
  try { localStorage.setItem(confirmationKey(session.persistence.sessionId), reportIdentity(report)); } catch { /* A new browser session may show the report again. */ }
}

export function restoreBattleReport(session: BrowserGameSession, watch: BattleWatch | undefined): BattleReport | null {
  const { replay, state } = session;
  if (state.phase === "battle" || state.phase === "ended") return null;
  let commandIndex = replay.commands.length - 1;
  while (commandIndex >= 0) {
    const command = replay.commands[commandIndex]!;
    if (command.outcome.ok && command.command.type !== "resolvePrisoner") break;
    commandIndex -= 1;
  }
  const before = replay.snapshots[commandIndex]?.state;
  const after = replay.snapshots[commandIndex + 1]?.state;
  if (before === undefined || after === undefined) return null;
  const events = [];
  for (let index = replay.domainEvents.length - 1; index >= 0; index -= 1) {
    const entry = replay.domainEvents[index]!;
    if (entry.commandIndex < commandIndex) break;
    if (entry.commandIndex === commandIndex) events.push(entry.event);
  }
  const summary = summarizeBattleEnd(before, after, events.reverse());
  if (summary === null || !battleReportStops(before, after, summary, watch)) return null;
  const report: BattleReport = { summary, battleSnapshot: before.battle, shouldResumeMonthClose: session.monthProgress !== null, commandIndex };
  try {
    if (localStorage.getItem(confirmationKey(session.persistence.sessionId)) === reportIdentity(report)) return null;
  } catch { /* A missing confirmation leaves the report available. */ }
  return report;
}
