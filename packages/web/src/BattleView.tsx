import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { coordinateKey, crossingArchetypeActive, findVictoryObjective, fortressArchetypeActive, hexDistance, isTacticalOutpost } from "../../core/src/battle-map.js";
import { estimateFormationRetreat, listBattleTargets, type BattleTargetAction } from "../../core/src/game.js";
import type { GameCommand, GameState, GeneralId, HexCoordinate } from "../../core/src/model.js";
import { FORMATION_ROUND_LIMIT, assessBattleAttrition } from "../../core/src/siege-concentration.js";
import { AdvisorAdvice } from "./AdvisorAdvice.js";
import { battlefieldArchetypeLabel } from "./BattleDeployment.js";
import { battleTerrainDetails, battleTerrainName, battleUnitStatus, CombatEffectOverlay, FireMark, TerrainMark } from "./BattleMarkers.js";
import { attritionRuleCopy, formatAttrition } from "./battle-rules-copy.js";
import { preferredBattleAttack, type Advice, type campaignAdvisor } from "./advice.js";
import { commandIsAvailable } from "./command-availability.js";
import { formatNumber } from "./format-number.js";
import { useMapLabels } from "./map-labels.js";
import type { CommandFireImpact } from "./command-presentation.js";
import type { CombatAnimationEffect } from "./presentation.js";

function axialCenter(position: HexCoordinate): { readonly x: number; readonly y: number } {
  return { x: 52 + position.q * 88 + position.r * 44, y: 52 + position.r * 76 };
}

const hexPoints = Array.from({ length: 6 }, (_, index) => {
  const angle = (Math.PI / 3) * index - Math.PI / 6;
  return `${Math.cos(angle) * 49},${Math.sin(angle) * 49}`;
}).join(" ");

export function battleSelection(state: GameState, actorId: GeneralId | null, targetId: GeneralId | null, legal: readonly GameCommand[]) {
  const units = Object.values(state.battle?.units ?? {}).filter((unit) => unit.troops > 0 && unit.morale > 0);
  const ready = legal.flatMap((command) => command.type === "waitBattleUnit"
    && state.battle?.units[command.generalId]?.factionId === state.playerFactionId ? [command.generalId] : []);
  const allies = units.filter((unit) => unit.factionId === state.playerFactionId);
  const enemies = units.filter((unit) => unit.factionId !== state.playerFactionId);
  const actor = allies.find((unit) => unit.generalId === actorId && ready.includes(unit.generalId))
    ?? allies.find((unit) => unit.generalId === ready[0]) ?? allies.find((unit) => unit.generalId === actorId) ?? allies[0];
  const attack = actor === undefined ? undefined : preferredBattleAttack(state, actor.generalId, legal);
  const target = enemies.find((unit) => unit.generalId === (targetId ?? attack?.command.targetGeneralId))
    ?? (actor === undefined ? enemies[0] : enemies.sort((left, right) =>
      hexDistance(actor.position, left.position) - hexDistance(actor.position, right.position)
      || left.generalId.localeCompare(right.generalId))[0]);
  return { units, actor, target, readyCount: ready.length };
}

const battleTargetActions: readonly { action: BattleTargetAction; label: string; testId: string; range: number }[] = [
  { action: "attackBattleUnit", label: "근접 공격", testId: "battle-attack", range: 1 },
  { action: "shootBattleUnit", label: "원거리 공격", testId: "battle-shoot", range: 2 },
  { action: "fire", label: "화계", testId: "battle-fire", range: 2 },
  { action: "confuse", label: "혼란", testId: "battle-confuse", range: 3 },
];

function battleTargetActionOf(command: GameCommand): BattleTargetAction | null {
  if (command.type === "attackBattleUnit" || command.type === "shootBattleUnit") return command.type;
  return command.type === "useBattleTactic" && command.tactic !== "rally" ? command.tactic : null;
}

export function BattleMap({ advice, state, attritionEnabled, playerColor, selectedGeneralId, selectedTargetGeneralId, onSelectActor, onSelectTarget, onSelectHex, legal, highlight, fire, combatFx, targetAction, onApplyTarget, onCancelTarget }: {
  targetAction: BattleTargetAction | null;
  onApplyTarget: (command: GameCommand) => void;
  onCancelTarget: () => void;
  advice: Advice | null;
  highlight: readonly GeneralId[];
  fire: CommandFireImpact | null;
  combatFx: CombatAnimationEffect | null;
  state: GameState;
  attritionEnabled: boolean;
  playerColor: string;
  selectedGeneralId: GeneralId | null;
  selectedTargetGeneralId: GeneralId | null;
  onSelectActor: (generalId: GeneralId) => void;
  onSelectTarget: (generalId: GeneralId) => void;
  onSelectHex: (generalId: GeneralId, destination: HexCoordinate) => void;
  legal: readonly GameCommand[];
}) {
  const [hoverTarget, setHoverTarget] = useState<GeneralId | null>(null);
  const [hoveredHex, setHoveredHex] = useState<string | null>(null);
  const [focusedHex, setFocusedHex] = useState<string | null>(null);
  const battle = state.battle;
  const viewBox = battle?.formation === undefined ? "0 0 630 408" : "0 0 892 560";
  const mapRef = useMapLabels(viewBox);
  if (battle === null) return null;
  const attrition = attritionEnabled && battle.formation !== undefined ? assessBattleAttrition(battle) : null;
  const { units, actor, target } = battleSelection(state, selectedGeneralId, selectedTargetGeneralId, legal);
  const unitsByHex = new Map(units.map((unit) => [coordinateKey(unit.position), unit]));
  const victoryObjective = findVictoryObjective(battle.formation);
  const objective = victoryObjective === undefined ? null : coordinateKey(victoryObjective);
  const stronghold = battle.formation?.stronghold === undefined ? null : coordinateKey(battle.formation.stronghold);
  const fortified = stronghold !== null;
  const objectiveUnit = objective === null ? undefined : unitsByHex.get(objective);
  const objectiveStatus = objectiveUnit === undefined ? "본성 비어 있음" : objectiveUnit.factionId === battle.attackerFactionId
    ? "공격군 본성 확보 중 · 수비 차례 종료까지 유지" : "수비군 본성 방어 중";
  const inspectedHex = hoveredHex ?? focusedHex ?? (actor === undefined ? null : coordinateKey(actor.position));
  const inspectedTile = battle.tiles.find((tile) => coordinateKey(tile.position) === inspectedHex);
  const inspectedUnit = inspectedHex === null ? undefined : unitsByHex.get(inspectedHex);
  const fireHex = fire === null ? null : coordinateKey(fire.position);
  const inspectFocusedHex = (key: string) => {
    setHoveredHex(null);
    setFocusedHex(key);
  };
  const moves = actor === undefined || targetAction !== null ? [] : legal.filter((command): command is Extract<GameCommand, { type: "moveBattleUnit" }> => command.type === "moveBattleUnit" && command.generalId === actor.generalId);
  const targets = actor === undefined || targetAction === null ? [] : listBattleTargets(state, actor.generalId, targetAction);
  const preview = targets.find(({ generalId }) => generalId === hoverTarget);
  const targetActionLabel = battleTargetActions.find(({ action }) => action === targetAction)?.label;
  const rangeText = (range: { minimum: number; maximum: number }) => range.minimum === range.maximum
    ? `${formatNumber(range.minimum)}명` : `${formatNumber(range.minimum)}–${formatNumber(range.maximum)}명`;
  const previewText = preview === undefined ? null : [
    state.generals[preview.generalId]?.name,
    `성공 ${preview.successChance}%`,
    preview.casualties === null ? "혼란 시 이번 라운드 행동 차단" : `피해 ${rangeText(preview.casualties)}`,
    ...(preview.reasonTags ?? []),
    preview.casualties !== null && actor?.training !== undefined ? `훈련 피해 +${actor.training / 4}%` : null,
    preview.casualties !== null && battle.units[preview.generalId]?.training !== undefined ? `대상 사기 손실 −${battle.units[preview.generalId]!.training! / 4}%` : null,
    `반격 피해 ${preview.counterCasualties === null ? "0명" : rangeText(preview.counterCasualties)}`,
  ].filter(Boolean).join(" · ");
  const isActivePlayer = battle.activeFactionId === state.playerFactionId;
  const actorName = actor === undefined ? "아군 부대" : state.generals[actor.generalId]?.name ?? "아군 부대";
  const guidance = battle.formation?.control === "pending" ? "오른쪽에서 편성과 지휘 방식을 선택하세요."
    : !isActivePlayer ? "상대 행동을 처리하고 있습니다."
    : targetAction !== null ? `${targetActionLabel} · 표시된 적 부대나 칸을 선택하세요`
    : advice === null ? "이번 라운드의 아군 행동을 마쳤습니다."
    : `${actorName} · ${advice.action}`;
  const chooseUnit = (generalId: GeneralId) => {
    const unit = battle.units[generalId];
    if (unit?.factionId === state.playerFactionId) onSelectActor(generalId);
    else if (targetAction === null) onSelectTarget(generalId);
    else {
      const selected = targets.find((candidate) => candidate.generalId === generalId);
      if (selected !== undefined) onApplyTarget(selected.command);
    }
  };

  return (
    <div className="battle-map-wrap" data-testid="battle-map" data-state={isActivePlayer ? "player-turn" : "opponent-turn"} onKeyDown={(event) => { if (event.key === "Escape") onCancelTarget(); }}>
      <div className="battle-map-meta"><div><span className="battle-round">{String(battle.round).padStart(2, "0")}</span><span><small>ROUND</small><strong>{battle.formation === undefined ? "전술 라운드" : `${battlefieldArchetypeLabel(battle.formation.kind, state.campaignRules.battlefieldArchetypes !== undefined, crossingArchetypeActive(state), fortressArchetypeActive(state))} · ${battle.round}/${FORMATION_ROUND_LIMIT}`}</strong></span></div><div className="battle-frontline"><span>{state.cities[battle.sourceCityId]?.name ?? "출진지"}</span><i /><span>{state.cities[battle.targetCityId]?.name ?? "전장"}</span></div><span className={`state-pill ${isActivePlayer ? "ready" : "muted"}`}>{isActivePlayer ? "아군 차례" : "상대 차례"}</span></div>
      <div className="battle-victory-bar" data-testid="battle-victory-condition">
        <strong>적 전멸 또는 본성 점령</strong>
        {attrition !== null
          ? <span data-testid="battle-attrition" data-state={attrition.attackerWins ? "capture" : "hold"} title={attritionRuleCopy}>
            {formatAttrition(attrition)} · {FORMATION_ROUND_LIMIT}라운드 종료 예상 {attrition.attackerWins ? "소모전 함락" : "방어"}
          </span>
          : <span>{battle.formation === undefined ? "전투 승리 시 즉시 결산" : `${FORMATION_ROUND_LIMIT}라운드 종료 시 방어`}</span>}
      </div>
      <div className="battle-action-guidance" role="status" aria-live="polite" data-testid="battle-action-guidance"><span>{previewText ?? guidance}</span>{targetAction !== null && <button className="quiet-button" type="button" onClick={onCancelTarget}>대상 지정 취소</button>}</div>
      <svg className="battle-svg" ref={mapRef} viewBox={viewBox} role="group" aria-label="전술 헥스 전장" data-testid="hex-map">
        {battle.tiles.map((tile) => {
          const center = axialCenter(tile.position);
          const key = coordinateKey(tile.position);
          const isMove = moves.some((move) => coordinateKey(move.destination) === key);
          const occupied = unitsByHex.has(key);
          const isObjective = objective === key;
          const isOutpost = !isObjective && isTacticalOutpost(battle.formation, tile.position);
          const isStronghold = stronghold === key;
          const isFire = fireHex === key;
          const candidate = targets.find(({ position }) => coordinateKey(position) === key);
          const isRecommended = isMove && advice?.command?.type === "moveBattleUnit" && coordinateKey(advice.command.destination) === key;
          const isFocused = isFire || isRecommended || inspectedHex === key;
          const isAvailable = isMove || candidate !== undefined || isObjective || isOutpost || isStronghold;
          const terrainName = battleTerrainName(tile.terrain, fortified);
          const crossingActive = crossingArchetypeActive(state) && battle.formation?.kind === "crossing";
          const fortressActive = fortressArchetypeActive(state) && battle.formation?.kind === "fortress";
          const terrainDetail = battleTerrainDetails(tile.terrain, fortified, crossingActive);
          const isPassGate = isOutpost && state.campaignRules.battlefieldArchetypes !== undefined && battle.formation?.kind === "mountain";
          const isBridgehead = isOutpost && crossingActive;
          const isBarbican = isOutpost && fortressActive;
          const siteName = isObjective ? "본성 · 점령 시 승리" : isPassGate ? "관문 거점 · 엄폐·사기 +3" : isBridgehead ? "교두보 거점 · 엄폐·사기 +3" : isBarbican ? "성문 거점 · 엄폐·사기 +3" : isOutpost ? "전술 거점 · 엄폐·사기 +3" : isStronghold ? "수비 성" : null;
          const tileLabel = isObjective
            ? (occupied ? `본성 · ${terrainName}` : "본성 · 점령 시 승리")
            : isPassGate
              ? "관문 거점"
              : isBridgehead
                ? "교두보 거점"
              : isBarbican
                ? "성문 거점"
              : isOutpost
                ? "전술 거점"
                : isStronghold
                  ? `수비 성 · ${terrainName}`
                  : terrainName;
          const moveLabel = [siteName, terrainName, `좌표 ${tile.position.q}, ${tile.position.r}`, terrainDetail, isFire ? "화계 피격" : null].filter(Boolean).join(" · ");
          const activateHex = () => {
            if (candidate !== undefined) chooseUnit(candidate.generalId);
            else if (isMove && actor !== undefined) onSelectHex(actor.generalId, tile.position);
          };
          return <g key={key} transform={`translate(${center.x} ${center.y})`} className={`hex-tile terrain-${tile.terrain} ${isMove ? "reachable" : ""} ${candidate !== undefined ? "target-available" : ""} ${isObjective ? "battle-objective battle-castle" : ""} ${isOutpost ? "battle-outpost" : ""} ${isStronghold ? "battle-stronghold" : ""}`}
            role={isMove ? "button" : undefined} tabindex={isMove ? 0 : undefined} aria-label={isMove ? `이동 · ${moveLabel}` : undefined}
            data-testid={`hex-${tile.position.q}-${tile.position.r}`} data-terrain={tile.terrain}
            data-objective-kind={isObjective ? "castle" : isOutpost ? "outpost" : undefined}
            data-effect={isFire ? "fire" : undefined} data-recommended={isRecommended || undefined}
            data-state={candidate !== undefined ? "target-available" : isMove ? "move-available" : occupied ? "occupied" : tile.terrain}
            data-emphasis={isFocused ? "highlighted" : isAvailable ? "active" : "dimmed"}
            onMouseEnter={() => { setHoveredHex(key); setHoverTarget(candidate?.generalId ?? null); }}
            onMouseLeave={() => { setHoveredHex(null); setHoverTarget(null); }} onFocus={() => inspectFocusedHex(key)} onBlur={() => setFocusedHex(null)}
            onClick={activateHex} onKeyDown={(event) => { if (isMove && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); activateHex(); } }}>
              <title>{moveLabel}</title>
              <polygon points={hexPoints} className="hex-ground" />
              <polygon points={hexPoints} className="hex-outline" />
              {!occupied && tile.terrain !== "plain" && <TerrainMark terrain={tile.terrain} />}
              {isObjective && (
                <g
                  className="battle-site-marker battle-castle-marker"
                  data-testid="battle-castle-marker"
                  transform={occupied ? "translate(0 -41) scale(0.55)" : "translate(0 -23)"}
                  aria-hidden="true"
                >
                  <rect x="-12" y="-9" width="24" height="17" rx="4" />
                  <path d="M-8 3 L-8 -4 L-4 -1 L0 -6 L4 -1 L8 -4 L8 3 Z" />
                </g>
              )}
              {isOutpost && (
                <g
                  className="battle-site-marker battle-outpost-marker"
                  data-testid="battle-outpost-marker"
                  transform={occupied ? "translate(0 -41) scale(0.55)" : "translate(0 -22)"}
                  aria-hidden="true"
                >
                  <polygon points="0,-10 10,0 0,10 -10,0" />
                  <path d="M0 -5 L0 5 M-3 -2 L4 -2" />
                </g>
              )}
              {isRecommended && <path className="hex-recommended" d="M-7-24l7-7 7 7M0-31v13" aria-hidden="true" />}
              {(isObjective || isOutpost || (tile.terrain !== "plain" && !occupied)) && <text className="hex-label" y={occupied ? 34 : 20}>{tileLabel}</text>}
            </g>;
        })}
        {units.map((unit) => {
          const center = axialCenter(unit.position);
          const general = state.generals[unit.generalId];
          const faction = state.factions[unit.factionId];
          const isActor = actor?.generalId === unit.generalId;
          const canTarget = targets.some(({ generalId }) => generalId === unit.generalId);
          const isTarget = target?.generalId === unit.generalId;
          const friendly = unit.factionId === state.playerFactionId;
          const allegiance = friendly ? "아군" : "적군";
          const status = battleUnitStatus(unit, battle.round);
          const lowMorale = unit.morale < 35;
          const impacted = highlight.includes(unit.generalId);
          const isLunging = combatFx !== null && combatFx.kind === "melee" && combatFx.attackerGeneralId === unit.generalId;
          const isHit = combatFx !== null && combatFx.targetGeneralId === unit.generalId;
          const lungeTarget = isLunging ? axialCenter(combatFx.to) : center;
          const lungeDx = lungeTarget.x - center.x;
          const lungeDy = lungeTarget.y - center.y;
          const lungeLen = Math.hypot(lungeDx, lungeDy) || 1;
          const motionStyle = (isLunging || isHit) && combatFx !== null ? {
            "--fx-duration": `${combatFx.durationMs}ms`,
            ...(isLunging ? {
              "--lunge-x": `${(lungeDx / lungeLen * 18).toFixed(1)}px`,
              "--lunge-y": `${(lungeDy / lungeLen * 18).toFixed(1)}px`,
            } : {}),
          } as JSX.IntrinsicElements["g"]["style"] : undefined;
          const ready = friendly && isActivePlayer && battle.formation?.control !== "pending" && status.state === "ready";
          const interaction = canTarget ? "지정 가능" : isActor ? "행동 부대" : isTarget ? "선택한 적" : "";
          const key = coordinateKey(unit.position);
          const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === key)?.terrain ?? "plain";
          return <g key={unit.generalId} className={`battle-unit ${friendly ? "friendly" : "hostile"} ${isActor ? "selected" : ""} ${isTarget ? "targeted" : ""} ${canTarget ? "target-available" : ""} ${impacted ? "turn-highlight" : ""}`}
            transform={`translate(${center.x} ${center.y})`} role="button" tabindex={0}
            aria-label={[general?.name ?? "장수", allegiance, status.label, interaction, battleTerrainName(terrain, fortified), `병력 ${formatNumber(unit.troops)}명`, `사기 ${unit.morale}`, lowMorale ? "낮은 사기" : null].filter(Boolean).join(", ")}
            data-testid={`battle-unit-${unit.generalId}`} data-unit-status={status.state} data-morale={lowMorale ? "low" : "steady"}
            data-state={canTarget ? "target-available" : isActor ? "actor" : isTarget ? "target" : status.state}
            data-emphasis={isActor || isTarget || impacted || inspectedHex === key ? "highlighted" : ready || canTarget ? "active" : "dimmed"}
            onMouseEnter={() => { setHoveredHex(key); setHoverTarget(canTarget ? unit.generalId : null); }} onMouseLeave={() => { setHoveredHex(null); setHoverTarget(null); }}
            onFocus={() => { inspectFocusedHex(key); setHoverTarget(canTarget ? unit.generalId : null); }} onBlur={() => { setFocusedHex(null); setHoverTarget(null); }}
            onClick={(event) => { event.stopPropagation(); chooseUnit(unit.generalId); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); chooseUnit(unit.generalId); } }}>
              <g className={`battle-unit-motion${isLunging ? " combat-lunge" : ""}${isHit ? " combat-hit-shake" : ""}`} style={motionStyle}>
                <rect className="unit-selection-ring" x="-35" y="-39" width="70" height="62" rx={friendly ? 11 : 4} />
                <rect className="unit-token" x="-31" y="-35" width="62" height="54" rx={friendly ? 8 : 2} />
                <path className="unit-banner" d="M-22-35h44" stroke={faction?.color ?? playerColor} />
                <text className="unit-status" y="-20">{allegiance}·{status.label}</text>
                <text className="unit-name" y="-3">{general?.name ?? "수비대"}</text>
                <text className="unit-count" y="12">{formatNumber(unit.troops)}</text>
                <rect x="-24" y="15" width="48" height="4" rx="2" className="morale-track" />
                <rect x="-24" y="15" width={48 * unit.morale / 100} height="4" rx="2" className="morale-fill" />
              </g>
            </g>;
        })}
        {fire !== null && <FireMark center={axialCenter(fire.position)} />}
        {combatFx !== null && <CombatEffectOverlay effect={combatFx} centerOf={axialCenter} />}
      </svg>
      <div className="battle-map-caption">
        <div data-testid="battle-terrain-details">
          {inspectedTile !== undefined && <><strong>{battleTerrainName(inspectedTile.terrain, fortified)}</strong> · {battleTerrainDetails(inspectedTile.terrain, fortified)}
            {objective === inspectedHex && " · 본성 (점령 시 공격 측 승리)"}
            {objective !== inspectedHex && isTacticalOutpost(battle.formation, inspectedTile.position) && " · 전술 거점 (엄폐·사기 +3)"}
            {stronghold === inspectedHex && " · 수비군 사기 +5/라운드"}
            {inspectedUnit !== undefined && ` · ${state.generals[inspectedUnit.generalId]?.name ?? "부대"} ${battleUnitStatus(inspectedUnit, battle.round).detail} · 사기 ${inspectedUnit.morale}`}
          </>}
          {fire !== null && <span className="battle-fire-readout" role="status">화계 피격 · {formatNumber(fire.casualties)}명 손실</span>}
        </div>
        <div className="battle-map-summary">
          {objective !== null && <span data-testid="battle-objective-status">본성 점령 상태 · {objectiveStatus}</span>}
          <span>{targetAction === null ? `이동 ${moves.length}칸` : `지정 가능 ${targets.length}개`}</span>
        </div>
      </div>
    </div>
  );
}

export function BattleInspector({ advice, advisor, state, selectedGeneralId, selectedTargetGeneralId, onSelectActor, onSelectTarget, legal, apply, targetAction, onTargetMode }: {
  targetAction: BattleTargetAction | null;
  onTargetMode: (actor: GeneralId, action: BattleTargetAction | null) => void;
  advice: Advice | null;
  advisor: ReturnType<typeof campaignAdvisor>;
  state: GameState;
  selectedGeneralId: GeneralId | null;
  selectedTargetGeneralId: GeneralId | null;
  onSelectActor: (generalId: GeneralId) => void;
  onSelectTarget: (generalId: GeneralId) => void;
  legal: readonly GameCommand[];
  apply: (command: GameCommand) => void;
}) {
  const [confirmRetreat, setConfirmRetreat] = useState(false);
  const battle = state.battle;
  if (battle === null) return null;
  const { actor: unit, target, readyCount } = battleSelection(state, selectedGeneralId, selectedTargetGeneralId, legal);
  const general = unit === undefined ? undefined : state.generals[unit.generalId];
  const targetGeneral = target === undefined ? undefined : state.generals[target.generalId];
  const rally = unit === undefined ? null : { type: "useBattleTactic" as const, generalId: unit.generalId, tactic: "rally" as const };
  const wait = unit === undefined ? null : { type: "waitBattleUnit" as const, generalId: unit.generalId };
  const active = battle.activeFactionId === state.playerFactionId;
  const retreatEstimate = estimateFormationRetreat(state, state.playerFactionId);
  const retreatForce = battle.units[battle.attackerGeneralId]?.troops ?? 0;
  const retreatCasualties = retreatEstimate?.casualties ?? Math.ceil(retreatForce / 10);
  const retreatSurvivors = retreatEstimate?.survivors ?? retreatForce - retreatCasualties;
  const retreatDestination = retreatEstimate === null ? "" : `${state.cities[retreatEstimate.destinationCityId]?.name ?? ""}로 `;
  const retreatPreview = `${retreatDestination}${formatNumber(retreatSurvivors)}명 귀환 · ${formatNumber(retreatCasualties)}명 손실`;
  const distance = unit === undefined || target === undefined ? null : hexDistance(unit.position, target.position);
  const selectedLegal = (command: GameCommand | null) => command !== null && commandIsAvailable(legal, command);
  const canMove = unit !== undefined && legal.some((command) => command.type === "moveBattleUnit" && command.generalId === unit.generalId);
  const canRally = selectedLegal(rally);
  const hasOtherReadyUnits = readyCount > 1;
  const advisedCommand = advice?.command;
  const availableActions = unit === undefined || !active ? [] : battleTargetActions.filter(({ action }) =>
    listBattleTargets(state, unit.generalId, action).length > 0).map(({ action }) => action);
  const selectedCommandGuidance = availableActions.length > 0 || canRally
    ? "action-available"
    : canMove ? "move-available" : "no-action";
  const disabledReason = (): string => {
    if (!active) return "상대 차례입니다.";
    if (unit === undefined) return "행동 부대를 선택하세요.";
    if (unit.confusedUntilRound === battle.round) return "혼란 상태입니다 · 다음 라운드에 행동할 수 있습니다.";
    if (unit.actedThisRound) return "이번 라운드 행동을 마쳤습니다.";
    if (unit.troops <= 0 || unit.morale <= 0) return "전투 불능 부대입니다.";
    return "현재 명령을 사용할 수 없습니다.";
  };
  const actionHint = (command: GameCommand | null, availableHint: string) => selectedLegal(command) ? availableHint : disabledReason();
  const targetTerrain = target === undefined ? "plain" : battle.tiles.find((tile) => tile.position.q === target.position.q && tile.position.r === target.position.r)?.terrain ?? "plain";
  const actorTerrain = unit === undefined ? "plain" : battle.tiles.find((tile) => tile.position.q === unit.position.q && tile.position.r === unit.position.r)?.terrain ?? "plain";
  const fortified = battle.formation?.stronghold !== undefined;
  const moraleGain = unit === undefined ? 0 : Math.min(100, unit.morale + 20) - unit.morale;
  const selectCombatant = (generalId: GeneralId) => {
    if (battle.units[generalId]?.factionId === state.playerFactionId) onSelectActor(generalId);
    else onSelectTarget(generalId);
  };

  return (
    <div className="context-content" data-testid="battle-inspector" data-state={active ? "player-turn" : "opponent-turn"}>
      <div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">戰</span><span>전술 명령</span><span className={`state-pill ${active ? "ready" : "muted"}`}>{active ? "아군 차례" : "상대 차례"}</span></div>
      {targetAction === null && <section className="battle-guidance" data-testid="battle-guidance" data-state={selectedCommandGuidance}>
        {advice === null ? (active ? "선택할 전술 명령을 확인하세요." : "상대 차례입니다.") : <AdvisorAdvice advisor={advisor} advice={advice}
          {...(advisedCommand === undefined ? {} : { onAction: () => { const action = battleTargetActionOf(advisedCommand); if (action === null || unit === undefined) apply(advisedCommand); else onTargetMode(unit.generalId, action); }, testId: "recommended-tactic" })} />}
      </section>}
      {unit === undefined ? <p className="empty-inline">선택할 부대가 없습니다.</p> : <>
        <div className="battle-unit-card"><span className="unit-portrait" style={{ backgroundColor: state.factions[unit.factionId]?.color }}>{general?.name.slice(0, 1) ?? "軍"}</span><div><h3>{general?.name ?? "장수"}</h3><p>{state.factions[unit.factionId]?.name ?? "세력"} · {battleTerrainName(actorTerrain, fortified)} · 아군 행동 부대</p></div><span className="unit-round-status">{battleUnitStatus(unit, battle.round).label}</span></div>
        <div className="battle-readouts"><div><small>병력</small><strong>{formatNumber(unit.troops)}</strong></div><div><small>사기</small><strong>{unit.morale}<em>/100</em></strong></div><div><small>무력</small><strong>{general?.stats.might ?? "—"}</strong></div></div>
        {targetAction === null && <div className="preview-card" data-testid="battle-preview"><div className="subsection-heading"><span>선택한 적 대상</span><small>{targetGeneral?.name ?? "적 부대"}</small></div>
          {target === undefined ? <p>열람할 적 부대를 선택하세요.</p> : <p>{state.factions[target.factionId]?.name ?? "적 세력"} · {formatNumber(target.troops)}명 · 사기 {target.morale} · {battleTerrainName(targetTerrain, fortified)} · {battleUnitStatus(target, battle.round).label} · 거리 {distance}</p>}
        </div>}
        {battle.formation?.control === "automatic" ? (
          <div className="advisor-delegation-card compact" data-testid="battle-auto-notice">
            <div className="subsection-heading"><span>책사 위임 · 자동 전투 진행 중</span><small>자동 해결</small></div>
            <p className="muted-note">설정한 편성으로 아군과 적군이 교전하고 있습니다.</p>
          </div>
        ) : (
          <div className="command-section"><div className="subsection-heading"><span>전술 선택</span><small>행동 부대당 라운드 1회</small></div>
            <div className="tactic-grid">
              {battleTargetActions.filter(({ action }) => action !== "shootBattleUnit" || battle.formation !== undefined)
                .map(({ action, label, testId, range }) => {
                  const enabled = availableActions.includes(action);
                  const selected = targetAction === action;
                  return <button key={action} className="tactic-button" type="button" disabled={!enabled}
                    aria-pressed={selected} data-state={selected ? "targeting" : enabled ? "ready" : "unavailable"}
                    onClick={() => onTargetMode(unit.generalId, selected ? null : action)} data-testid={testId}>
                    <strong>{label}</strong><small>{selected ? "지도에서 대상 선택" : `사거리 ${range} · ${enabled ? "대상 지정" : "지정할 적 없음"}`}</small>
                  </button>;
                })}
              <button className="tactic-button" type="button" disabled={!selectedLegal(rally)} onClick={() => rally && apply(rally)} data-testid="battle-rally"><strong>고무</strong><small>{actionHint(rally, `사기 +${moraleGain}`)}</small></button>
              <button className="tactic-button" type="button" disabled={!selectedLegal(wait)} onClick={() => wait && apply(wait)} data-testid="battle-wait"><strong>대기</strong><small>{actionHint(wait, hasOtherReadyUnits ? "이 부대만 넘기고 다른 아군 부대를 지휘합니다" : "남은 아군 행동이 없어 상대 반응을 진행합니다")}</small></button>
            </div>
            {hasOtherReadyUnits && <button className="secondary-button wide" type="button" disabled={!active || !commandIsAvailable(legal, { type: "endBattleTurn" })} onClick={() => apply({ type: "endBattleTurn" })} data-testid="battle-end-turn"><strong>전술 턴 넘기기</strong><small>나머지 아군 행동을 생략하고 상대 차례로 진행합니다</small></button>}
            {commandIsAvailable(legal, { type: "delegateBattle" }) && <button className="secondary-button wide" type="button"
              onClick={() => apply({ type: "delegateBattle" })} data-testid="battle-delegate">남은 전투 위임</button>}
          </div>
        )}
      </>}
      <div className="battle-order">전투 지휘관: <button type="button" onClick={() => selectCombatant(battle.attackerGeneralId)}>{state.generals[battle.attackerGeneralId]?.name ?? "공격군"}</button><span> · </span><button type="button" onClick={() => selectCombatant(battle.defenderGeneralId)}>{state.generals[battle.defenderGeneralId]?.name ?? "수비군"}</button></div>
      {battle.formation?.control !== "automatic" && <button className="retreat-button" type="button"
        aria-label={`전장 퇴각 · ${retreatPreview}`} disabled={!active || !commandIsAvailable(legal, { type: "retreatBattle" })}
        onClick={() => setConfirmRetreat(true)} data-testid="battle-retreat"><strong>전장 퇴각</strong><small>{retreatPreview}</small></button>}
      {confirmRetreat && <BattleRetreatDialog preview={retreatPreview} cancel={() => setConfirmRetreat(false)}
        confirm={() => { setConfirmRetreat(false); apply({ type: "retreatBattle" }); }} />}
    </div>
  );
}

function BattleRetreatDialog({ preview, cancel, confirm }: { preview: string; cancel: () => void; confirm: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    cancelRef.current?.focus();
    return () => { dialog?.close(); };
  }, []);
  return <dialog ref={dialogRef} className="event-dialog" aria-labelledby="retreat-title" aria-describedby="retreat-preview"
    data-testid="battle-retreat-dialog" onCancel={(event) => { event.preventDefault(); cancel(); }}>
    <h2 id="retreat-title">전장에서 퇴각하시겠습니까?</h2>
    <p id="retreat-preview">{preview}</p>
    <div className="replace-actions">
      <button ref={cancelRef} className="quiet-button" type="button" onClick={cancel} data-testid="battle-retreat-cancel">취소</button>
      <button className="retreat-button" type="button" onClick={confirm} data-testid="battle-retreat-confirm">퇴각 확정</button>
    </div>
  </dialog>;
}
