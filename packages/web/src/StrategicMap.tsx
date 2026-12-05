import { cityActionCityId } from "./command-availability.js";
import { useMemo, useState } from "preact/hooks";
import { listLegalCommands } from "../../core/src/game.js";
import type { CityId, FactionId, GameState, General } from "../../core/src/model.js";
import type { CampaignAsset } from "../../data/src/catalog.js";
import { appearedThisMonth } from "./advice.js";
import { campaignName } from "./campaigns.js";
import { formatNumber } from "./format-number.js";
import { useMapLabels } from "./map-labels.js";
import type { DomesticTurnStep, MapImpact } from "./presentation.js";

const mapImpactBadges: Record<MapImpact, { glyph: string; label: string }> = {
  event: { glyph: "!", label: "사건" },
  diplomacy: { glyph: "交", label: "교섭" },
  battle: { glyph: "戰", label: "전투" },
};

export function StrategicMap({ campaign, state, activeFactionId, selectedCityId, onSelect, highlights, recruits, advisorPulses, activeDomesticStep }: {
  activeDomesticStep: DomesticTurnStep | null;
  advisorPulses: ReadonlyMap<CityId, string> | null;
  highlights: ReadonlyMap<CityId, MapImpact>;
  recruits: readonly General[];
  campaign: CampaignAsset;
  state: GameState;
  activeFactionId: FactionId;
  selectedCityId: CityId | undefined;
  onSelect: (cityId: CityId) => void;
}) {
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState(1);
  const cities = Object.values(state.cities);
  const { width, height, cities: layout } = campaign.map;
  const positions = new Map(layout.map((city) => [city.id, city]));
  const legacyConnections = cities.flatMap((city) => city.adjacentCityIds
    .filter((neighborId) => city.id < neighborId)
    .map((neighborId) => ({ a: city.id, b: neighborId, terrain: "plain" })));
  const roads = campaign.world ? campaign.roads : legacyConnections;
  const legal = useMemo(() => listLegalCommands(state, state.playerFactionId), [state]);
  const filter = query.trim().toLocaleLowerCase("ko");
  const matches = cities.filter((city) => [
    city.name, positions.get(city.id)?.region, state.factions[city.factionId]?.name,
  ].some((label) => label?.toLocaleLowerCase("ko").includes(filter)))
    .sort((left, right) => left.name.localeCompare(right.name, "ko"));
  const nodeRadius = campaign.world ? 13 : 26;
  const focus = positions.get((state.phase === "event" ? highlights.keys().next().value ?? selectedCityId : selectedCityId) ?? "");
  const viewWidth = width / zoom;
  const viewHeight = height / zoom;
  const viewLeft = Math.max(0, Math.min(width - viewWidth, (focus?.x ?? width / 2) - viewWidth / 2));
  const viewTop = Math.max(0, Math.min(height - viewHeight, (focus?.y ?? height / 2) - viewHeight / 2));
  const viewBox = `${viewLeft} ${viewTop} ${viewWidth} ${viewHeight}`;
  const mapRef = useMapLabels(viewBox);
  return (
    <div className={`strategic-map-wrap${campaign.world ? " world-map-wrap" : ""}`} data-testid="strategic-map" data-state={state.phase}>
      {campaign.world
        ? <div className="world-map-tools">
          <input type="search" aria-label="도시 검색" placeholder="도시·권역·세력 검색" value={query}
            data-testid="city-search" onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && matches.length > 0) { event.preventDefault(); onSelect(matches[0]!.id); }
            }} />
          <select aria-label="도시 목록" data-testid="city-search-results" value={selectedCityId !== undefined && matches.some(({ id }) => id === selectedCityId) ? selectedCityId : ""}
            onChange={(event) => { if (event.currentTarget.value !== "") onSelect(event.currentTarget.value as CityId); }}>
            <option value="" disabled>{matches.length === 0 ? "검색 결과 없음" : `도시 선택 · ${matches.length}곳`}</option>
            {matches.map((city) => <option key={city.id} value={city.id}>{city.name} · {state.factions[city.factionId]?.name}</option>)}
          </select>
          <div className="map-zoom" aria-label="지도 확대">
            <button type="button" className="quiet-button small" disabled={zoom === 1} onClick={() => setZoom(1)}>전역</button>
            <button type="button" className="quiet-button small" disabled={zoom === 1.75} onClick={() => setZoom(1.75)}>선택 도시 확대</button>
          </div>
          <span>{cities.length}도시 · {roads.length}연결로</span>
        </div>
        : <div className="map-caption"><span>허창에서 관도까지</span><span>도시 {cities.length} · 연결로 {roads.length}</span></div>}
      <svg className="strategic-map" ref={mapRef} viewBox={viewBox} role="group" aria-label={`${campaignName(campaign)} 전략 지도`}>
        <defs>
          <pattern id="map-dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#8f927e" opacity="0.16" /></pattern>
          <linearGradient id="map-wash" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#c2ab80" stop-opacity="0.10" /><stop offset="1" stop-color="#283d42" stop-opacity="0.08" /></linearGradient>
        </defs>
        <rect width={width} height={height} fill="#233137" />
        <rect width={width} height={height} fill="url(#map-wash)" />
        <rect width={width} height={height} fill="url(#map-dots)" />
        {campaign.world
          ? <>
              <path d="M113 297 C208 185 329 245 401 307 S475 391 537 333 S630 251 696 267 S827 311 931 256 S1102 231 1180 249" className="river-stroke" />
              <path d="M112 618 C204 673 297 609 385 621 S484 651 547 623 S657 587 718 611 S843 692 925 631 S1090 585 1179 614" className="river-stroke" />
              <path d="M57 430 C218 367 271 460 422 440 S493 452 544 511" className="map-contour" />
              <text x="760" y="123" className="map-region">하북</text>
              <text x="127" y="166" className="map-region">서북</text>
              <text x="167" y="683" className="map-region">파촉</text>
              <text x="423" y="723" className="map-region">형주</text>
              <text x="947" y="797" className="map-region">강동</text>
            </>
          : <>
              <path d="M20 420 C180 315 210 525 370 428 S610 485 880 310" className="river-stroke" />
              <path d="M36 98 C195 160 245 34 395 96 S660 190 850 76" className="map-contour" />
              <text x="49" y="65" className="map-region">하남</text>
              <text x="740" y="540" className="map-region">기주 · 예주</text>
            </>}
        {roads.map(({ a, b, terrain }) => {
          const from = positions.get(a);
          const to = positions.get(b);
          if (from === undefined || to === undefined) return null;
          const showPassBadge = campaign.world && state.campaignRules.battlefieldArchetypes !== undefined && terrain === "mountain";
          const showCrossingBadge = campaign.world
            && (state.campaignRules.battlefieldArchetypes === "archetypes-v2" || state.campaignRules.battlefieldArchetypes === "archetypes-v3")
            && terrain === "crossing";
          const showFortressBadge = campaign.world && state.campaignRules.battlefieldArchetypes === "archetypes-v3" && terrain === "fortress";
          const midX = (from.x + to.x) / 2;
          const midY = (from.y + to.y) / 2;
          return <g key={`${a}-${b}`}>
            <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={`route-line road-${terrain}`} />
            {showPassBadge && <g className="road-chokepoint-badge road-chokepoint-mountain" transform={`translate(${midX} ${midY})`} data-testid={`road-badge-${a}-${b}`} data-terrain="mountain" aria-hidden="true">
              <title>관문·협곡 요충지 — 정면 돌파 시 수비 유리</title>
              <circle r="13" />
              <text y=".35em">關</text>
            </g>}
            {showCrossingBadge && <g className="road-chokepoint-badge road-chokepoint-crossing" transform={`translate(${midX} ${midY})`} data-testid={`road-badge-${a}-${b}`} data-terrain="crossing" aria-hidden="true">
              <title>수전·도하 요충지 — 도하 중 원거리·화계 피해 증가</title>
              <circle r="13" />
              <text y=".35em">渡</text>
            </g>}
            {showFortressBadge && <g className="road-chokepoint-badge road-chokepoint-fortress" transform={`translate(${midX} ${midY})`} data-testid={`road-badge-${a}-${b}`} data-terrain="fortress" aria-hidden="true">
              <title>성채 요충지 — 제한된 진입로와 성벽 방어 유리</title>
              <circle r="13" />
              <text y=".35em">城</text>
            </g>}
          </g>;
        })}
        {cities.map((city) => {
          const position = positions.get(city.id);
          if (position === undefined) return null;
          const faction = state.factions[city.factionId];
          const selected = city.id === selectedCityId;
          const orderPulse = advisorPulses?.get(city.id);
          const impact = highlights.get(city.id);
          const badge = impact === undefined ? undefined : mapImpactBadges[impact];
          const active = city.factionId === activeFactionId;
          const here = recruits.filter((general) => general.cityId === city.id);
          const arrivals = here.some((general) => appearedThisMonth(state, general));
          const recruitmentState = arrivals ? "new" : here.length > 0 ? "available" : undefined;
          const actionAvailable = legal.some((command) => cityActionCityId(command) === city.id);
          const status = city.actedThisTurn ? "acted" : city.delegationPolicy !== null ? "delegated" : actionAvailable ? "actionable" : "idle";
          const statusLabel = status === "acted" ? "이번 달 행동 완료" : status === "delegated" ? "위임, 월 마감 때 행동" : status === "actionable" ? "이번 달 행동 가능" : "지금 직접 행동할 수 없음";
          const capital = (state.campaignRules.strategy === "realm" ? faction?.capitalCityId : campaign.capitals[city.factionId]) === city.id;
          const radius = capital ? nodeRadius + 4 : nodeRadius;
          const isTurnActive = activeDomesticStep?.cityId === city.id;
          const floatingBadgeText = isTurnActive && activeDomesticStep !== null
            ? `${city.name} · ${activeDomesticStep.badgeSummary}`
            : null;
          const badgeScale = campaign.world ? 1.55 : 1;
          const badgeWidth = floatingBadgeText === null ? 0 : Math.max(96, floatingBadgeText.length * 10 + 20) * badgeScale;
          const badgeHeight = 22 * badgeScale;
          return <g key={city.id} className="city-node" transform={`translate(${position.x} ${position.y})`} role="button" tabindex={0} aria-pressed={selected}
            aria-label={`${city.name}, ${faction?.name ?? "중립"}, ${active ? "현재 차례, " : ""}${capital ? "본거지, " : ""}${badge === undefined ? "" : `${badge.label}, `}${here.length === 0 ? "" : `재야 인재 ${here.length}명, `}${statusLabel}, 병력 ${formatNumber(city.troops)}`}
            data-testid={`city-node-${city.id}`} data-state={status} data-turn-active={isTurnActive ? "true" : undefined} data-emphasis={isTurnActive || selected || impact !== undefined || arrivals || orderPulse !== undefined ? "highlighted" : active ? "active" : "dimmed"}
            data-impact={impact} data-recruitment={recruitmentState} onClick={() => onSelect(city.id)}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(city.id); } }}>
              <circle r={radius + 9} className="selected-ring" />
              {isTurnActive && <circle r={radius + 14} className="turn-spotlight-ring" />}
              <circle r={radius + 7} className="city-halo" fill={faction?.color ?? "#68746e"} />
              <circle r={radius} className="city-core" fill={faction?.color ?? "#68746e"} />
              <circle r={radius - 4} className="city-inner" />
              {capital && <path className="capital-mark" d="M-12 7V-7l6 4 6-6 6 6 6-4V7Z" aria-hidden="true" />}
              {city.actedThisTurn && !capital && <path d="M-7 -1 L-2 5 L9 -8" className="acted-mark" />}
              {badge !== undefined && <g className="map-impact-badge" transform={`translate(${radius + 6} ${-radius - 6})`} aria-hidden="true" data-testid={`city-impact-${city.id}`} data-state={impact}>
                <circle r="12" /><text y=".35em">{badge.glyph}</text>
              </g>}
              {recruitmentState !== undefined && <g className="map-impact-badge map-recruit-badge" transform={`translate(${-radius - 7} ${-radius - 7})`}
                aria-hidden="true" data-testid={`city-recruits-${city.id}`} data-state={recruitmentState}>
                <circle r="12" /><text y=".35em">人</text>
              </g>}
              {orderPulse !== undefined && !isTurnActive && <g className="advisor-order-pulse" data-testid={`advisor-order-${city.id}`} data-state="active">
                <circle r={radius + 5} /><text y={-radius - 10}>{orderPulse}</text>
              </g>}
              {floatingBadgeText !== null && activeDomesticStep !== null && (
                <g
                  className={`domestic-floating-badge mode-${activeDomesticStep.actorMode}`}
                  transform={`translate(0 ${-radius - 18 * badgeScale})`}
                  data-testid="domestic-floating-badge"
                  data-city-id={city.id}
                  aria-hidden="true"
                >
                  <rect
                    x={-badgeWidth / 2}
                    y={-badgeHeight / 2}
                    width={badgeWidth}
                    height={badgeHeight}
                    rx={badgeHeight / 2}
                  />
                  <text y=".35em" fontSize={12 * badgeScale}>{floatingBadgeText}</text>
                </g>
              )}
              <text y={radius + (campaign.world ? 25 : 22)} className="city-label">{city.name}</text>
              {(!campaign.world || selected) && <text y={radius + (campaign.world ? 46 : 39)} className="city-troops">{formatNumber(city.troops)}</text>}
            </g>;
        })}
      </svg>
      {!campaign.world && <div className="map-note"><span className="note-glyph">✦</span>도시를 선택하면 내정·장수·출진 명령이 열립니다.</div>}
    </div>
  );
}
