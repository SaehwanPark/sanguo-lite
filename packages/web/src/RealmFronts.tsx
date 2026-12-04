import { useState } from "preact/hooks";
import type { CityId, DelegationPolicy, GameCommand, GameState } from "../../core/src/model.js";
import type { ReplayDocument } from "../../core/src/replay.js";
import { summarizeDomainEvent } from "./history.js";

type Filter = "all" | "front" | "isolated" | "delegated";

export function RealmFronts({ state, replay, selected, onCity, onApply, busy, autoPlay = false }: {
  readonly state: GameState;
  readonly replay: ReplayDocument | undefined;
  readonly selected: CityId | undefined;
  readonly onCity: (cityId: CityId) => void;
  readonly onApply: (command: GameCommand) => void;
  readonly busy: boolean;
  readonly autoPlay?: boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [checked, setChecked] = useState<readonly CityId[]>([]);
  const [policy, setPolicy] = useState<DelegationPolicy | null>("economy");
  const capital = state.factions[state.playerFactionId]?.capitalCityId;
  const enemies = new Set(state.diplomacy.flatMap(({ factionA, factionB, status }) => {
    if (status !== "hostile") return [];
    if (factionA === state.playerFactionId) return [factionB];
    return factionB === state.playerFactionId ? [factionA] : [];
  }));
  const own = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId)
    .map((city) => ({ city, front: city.adjacentCityIds.some((id) => enemies.has(state.cities[id]!.factionId)) }))
    .sort((left, right) => Number(left.city.isSupplied) - Number(right.city.isSupplied)
      || Number(right.front) - Number(left.front) || left.city.name.localeCompare(right.city.name, "ko"));
  const shown = own.filter(({ city, front }) => filter === "all" || (filter === "front" && front)
    || (filter === "isolated" && !city.isSupplied) || (filter === "delegated" && city.delegationPolicy !== null));
  const targets = shown.filter(({ city }) => checked.includes(city.id) && city.delegationPolicy !== policy).map(({ city }) => city.id);
  const canEdit = state.phase === "strategy" && !busy;
  const notable = replay?.domainEvents.filter(({ event }) => event.type === "citySupplyChanged"
    || event.type === "cityCaptured" || event.type === "capitalRelocated" || event.type === "factionEliminated")
    .slice(-6).reverse() ?? [];
  return <div className="realm-fronts" data-testid="realm-fronts">
    <div className="front-controls">
      <label>도시 상태 <select value={filter} onChange={(event) => setFilter(event.currentTarget.value as Filter)} data-testid="front-filter">
        <option value="all">전체</option><option value="front">적 접경</option><option value="isolated">보급 끊김</option><option value="delegated">위임</option>
      </select></label>
      {!autoPlay && <>
        <button className="quiet-button small" type="button" disabled={!canEdit || shown.length === 0} onClick={() => setChecked(shown.map(({ city }) => city.id))}>표시 도시 선택</button>
        <button className="quiet-button small" type="button" disabled={checked.length === 0} onClick={() => setChecked([])}>선택 해제</button>
        <label>위임 정책 <select value={policy ?? ""} onChange={(event) => setPolicy((event.currentTarget.value || null) as DelegationPolicy | null)} data-testid="bulk-policy">
          <option value="">직접 조종</option><option value="economy">경제 우선</option><option value="military">군사 우선</option><option value="balanced">균형</option>
        </select></label>
        <button className="turn-button" type="button" disabled={!canEdit || targets.length === 0} data-testid="bulk-delegate"
          onClick={() => onApply({ type: "setCitiesDelegation", cityIds: targets, policy })}>{targets.length}곳 적용</button>
      </>}
    </div>
    <p className="muted-note">본거지 {capital == null ? "—" : state.cities[capital]?.name} · 표시 {shown.length} / 보유 {own.length}곳</p>
    <div className="front-rows">
      {shown.map(({ city, front }) => <div className="front-row" data-state={autoPlay ? "delegated" : "manual"} key={city.id} data-testid={`front-${city.id}`}>
        {!autoPlay && <input type="checkbox" aria-label={`${city.name} 선택`} checked={checked.includes(city.id)} disabled={!canEdit} onChange={(event) => {
          setChecked(event.currentTarget.checked ? [...checked, city.id] : checked.filter((id) => id !== city.id));
        }} />}
        <button className="quiet-button small" type="button" aria-pressed={selected === city.id} onClick={() => onCity(city.id)}>{city.name}</button>
        <span>{front ? "적 접경" : "후방"} · {city.isSupplied ? "보급 연결" : "보급 끊김"}</span>
        <span>{city.troops.toLocaleString("ko-KR")}명 · {city.delegationPolicy === null ? "직접 조종" : "책사 위임"}</span>
      </div>)}
    </div>
    {notable.length > 0 && <section className="front-reports"><h3>최근 영토와 보급</h3>
      {notable.map((item) => {
        const event = item.event;
        const city = "cityId" in event ? state.cities[event.cityId] : undefined;
        return <button type="button" key={`${item.commandIndex}-${event.type}-${city?.id}`} className="quiet-button"
          onClick={() => { if (city !== undefined) onCity(city.id); }} disabled={city === undefined}>
          {summarizeDomainEvent(event, state)}
        </button>;
      })}
    </section>}
  </div>;
}
