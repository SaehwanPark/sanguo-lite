import { useState } from "preact/hooks";
import { crossingArchetypeActive, fortressArchetypeActive } from "../../core/src/battle-map.js";
import { attritionRuleCopy, defenseRuleCopy } from "./battle-rules-copy.js";
import type { BattlefieldKind, BattleControl, GeneralId, GameCommand, GameState } from "../../core/src/model.js";

export const battlefieldLabels = { plain: "평야", mountain: "산지", crossing: "도하", fortress: "성채" } as const;

export function battlefieldArchetypeLabel(
  kind: BattlefieldKind,
  archetypesActive: boolean,
  crossingActive = false,
  fortressActive = false,
): string {
  if (archetypesActive && kind === "mountain") return "관문·협곡";
  if (crossingActive && kind === "crossing") return "수전·도하";
  if (fortressActive && kind === "plain") return "개활지";
  return battlefieldLabels[kind];
}

export function BattleDeployment({ state, apply, attritionEnabled }: { state: GameState; apply: (command: GameCommand) => void; attritionEnabled: boolean }) {
  const battle = state.battle!;
  const { kind, stronghold } = battle.formation!;
  const archetypesActive = state.campaignRules.battlefieldArchetypes !== undefined;
  const crossingActive = crossingArchetypeActive(state);
  const fortressActive = fortressArchetypeActive(state);
  const playerDefends = state.playerFactionId === battle.defenderFactionId;
  const units = Object.values(battle.units);
  const maxDefenders = Math.min(3, Math.max(1, Math.floor(battle.initialDefenderTroops / 1_000)));
  const roster = Object.values(state.generals).filter((general) => general.cityId === battle.targetCityId
    && general.factionId === battle.defenderFactionId);
  const [defenders, setDefenders] = useState<readonly GeneralId[]>(() =>
    units.filter((unit) => unit.factionId === battle.defenderFactionId).map((unit) => unit.generalId));
  const send = (control: BattleControl) => apply({
    type: "setBattleControl", control,
    ...(playerDefends && !battle.garrisonDefender ? { defenders } : {}),
  });
  const share = Math.floor(battle.initialDefenderTroops / Math.max(1, defenders.length));
  return <section className="context-content" data-testid="battle-deployment">
    <p className="eyebrow">{playerDefends ? "수비전" : "출진"} · {battlefieldArchetypeLabel(kind, archetypesActive, crossingActive, fortressActive)}</p>
    <h3>{state.cities[battle.targetCityId]?.name} 전투 편성</h3>
    <p className="panel-copy">승리 조건: 적 부대 전멸 또는 수비 측 본성 점령(1라운드 유지). 전술 거점은 엄폐·사기 효과를 제공합니다. {defenseRuleCopy} {attritionEnabled && attritionRuleCopy}</p>
    <div className="deployment-armies" aria-label="공격과 수비 병력">
      <div><strong>공격 {battle.initialAttackerTroops.toLocaleString("ko-KR")}명</strong>
        <ul>{units.filter((unit) => unit.factionId === battle.attackerFactionId).map((unit) => <li key={unit.generalId}>
          {state.generals[unit.generalId]?.name} · {unit.troops.toLocaleString("ko-KR")}명
        </li>)}</ul>
      </div>
      <div><strong>수비 {battle.initialDefenderTroops.toLocaleString("ko-KR")}명</strong>
        <ul>{playerDefends && !battle.garrisonDefender
          ? roster.map((general) => {
            const index = defenders.indexOf(general.id);
            const troops = index === 0 ? battle.initialDefenderTroops - share * (defenders.length - 1) : share;
            return <li key={general.id}><label><input type="checkbox" checked={index >= 0}
              disabled={index < 0 && defenders.length >= maxDefenders} onChange={(event) => {
                setDefenders(event.currentTarget.checked ? [...defenders, general.id] : defenders.filter((id) => id !== general.id));
              }} /> {general.name}{index >= 0 ? ` · ${troops.toLocaleString("ko-KR")}명` : ""}</label></li>;
          }) : units.filter((unit) => unit.factionId === battle.defenderFactionId).map((unit) => <li key={unit.generalId}>
            {state.generals[unit.generalId]?.name} · {unit.troops.toLocaleString("ko-KR")}명
          </li>)}</ul>
      </div>
    </div>
    <p className="muted-note">{battle.initialAttackerTroops > battle.initialDefenderTroops ? "공격군 병력 우세" : battle.initialAttackerTroops === battle.initialDefenderTroops ? "양군 병력 대등" : "수비군 병력 우세"} · {kind === "fortress" ? fortressActive ? "성벽이 배후와 측면을 막고 성문 옹성과 해자 진입로만 열려 있어 수비 방어가 견고합니다. 우세 병력·집결이나 우회로를 활용해 공략해야 합니다." : "성채는 공격 피해를 줄입니다." : kind === "crossing" ? crossingActive ? "강을 건너는 동안 이동 비용이 늘고, 강 위 부대는 원거리(+18%)·화계(+20%) 피해가 커집니다. 동쪽 교두보 거점을 돌파하거나 우회·집결을 준비해야 합니다." : "강에서는 이동 비용이 늘어납니다." : kind === "mountain" ? archetypesActive ? "능선이 전장을 가로막고 중앙 관문 거점만 열려 있어 정면 포위가 어렵습니다. 관문을 돌파하거나 우회·집결을 준비해야 합니다." : stronghold === undefined ? "산지에서는 이동이 느리고 엄폐가 유리합니다." : "산지는 통과할 수 없어 길목 확보가 중요합니다." : fortressActive ? "장애물이 적은 개활지로 기동과 양면 협공·포위 섬멸에 유리합니다." : "이동으로 거점을 선점할 수 있습니다."}</p>
    {stronghold !== undefined && <p className="muted-note">수비 주력은 수비 성에 배치됩니다. 수비군은 성에서 받는 공격 피해가 줄고 라운드마다 사기를 5 회복합니다.</p>}
    <p className="muted-note">{playerDefends ? "출전 장수에게 수비 병력을 균등 배분합니다." : "전장 전투와 주둔 병력 손실은 점령 후에도 반영됩니다."} 자동 해결 시 같은 전장 규칙으로 양측이 지휘합니다.</p>
    <div className="replace-actions">
      <button className="turn-button" type="button" disabled={defenders.length === 0} onClick={() => send("manual")} data-testid="battle-manual">직접 지휘</button>
      <button className="quiet-button" type="button" disabled={defenders.length === 0} onClick={() => send("automatic")} data-testid="battle-automatic">자동 해결</button>
    </div>
  </section>;
}
