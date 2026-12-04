import { useMemo, useState } from "preact/hooks";
import type { GeneralId } from "../../core/src/model.js";
import type { ReplayDocument } from "../../core/src/replay.js";
import { type CampaignChronicle, type ChronicleEntry, projectChronicle } from "./chronicle.js";
import { formatNumber } from "./format-number.js";
import { summarizeDomainEvent, type ReplayEventDate } from "./history.js";

function dateLabel(date: ReplayEventDate | undefined): string {
  return date === undefined ? "시점 미상" : `${date.year}년 ${date.month}월`;
}

function entryText(replay: ReplayDocument, entry: ChronicleEntry): string {
  const { commandIndex, event, reclaimed } = entry;
  const before = replay.snapshots[commandIndex]?.state;
  const after = replay.snapshots[commandIndex + 1]?.state;
  if (event.type === "cityCaptured" && reclaimed) {
    return `${before?.cities[event.cityId]?.name ?? event.cityId} 탈환 · ${before?.factions[event.previousFactionId]?.name ?? "상대 세력"} → ${after?.factions[event.newFactionId]?.name ?? "내 세력"}`;
  }
  if (event.type === "generalRecruited" && event.envoyId === undefined) {
    return `${after?.generals[event.generalId]?.name ?? "장수"} · ${after?.factions[event.factionId]?.name ?? "세력"}에 합류`;
  }
  if (event.type === "battleDeploymentConfirmed") {
    const target = after?.battle?.targetCityId;
    return `${target === undefined ? "전장" : after?.cities[target]?.name ?? target} · 편성 확정`;
  }
  if (event.type === "advisorChanged" && event.generalId === null) return "책사 재임 종료";
  return summarizeDomainEvent(event, after, before);
}

const pageSize = 10;

export function ChronicleView({ replay, step, onStep }: {
  replay: ReplayDocument;
  step: number;
  onStep: (step: number) => void;
}) {
  const records = useMemo(() => projectChronicle(replay), [replay]);
  const [page, setPage] = useState(0);
  const [observationPage, setObservationPage] = useState(0);
  const { entries, observations, tenures } = records;
  const newest = entries.length - page * pageSize;
  const latestObservation = observations.length - observationPage * pageSize;
  const snapshot = replay.snapshots.at(-1)?.state;
  const showFielded = observations.some(({ fielded }) => fielded > 0);
  return <section className="chronicle" aria-label="캠페인 연대기" data-testid="campaign-chronicle" data-state={entries.length === 0 ? "empty" : "recorded"}>
    <p className="panel-copy">보존된 주요 사건을 최신순으로 표시합니다. 사건을 선택하면 해당 명령의 기록을 볼 수 있습니다.</p>
    <h4>주요 사건</h4>
    {entries.length === 0 ? <p className="empty-inline">기록된 주요 사건이 없습니다.</p>
      : <ol className="chronicle-list">{entries.slice(Math.max(0, newest - pageSize), newest).reverse().map((entry) =>
        <li key={entry.sequence}>
          <button type="button" className="quiet-button chronicle-link" aria-current={step === entry.commandIndex + 1 ? "step" : undefined}
            onClick={() => onStep(entry.commandIndex + 1)} data-testid="chronicle-event" data-sequence={entry.sequence}>
            <span>{dateLabel(entry.date)}</span><span>{entryText(replay, entry)}</span>
          </button>
        </li>)}</ol>}
    {entries.length > pageSize && <div className="chronicle-pages">
      <button type="button" className="quiet-button small" disabled={page === 0} onClick={() => setPage(page - 1)}>최근 사건</button>
      <button type="button" className="quiet-button small" disabled={newest <= pageSize} onClick={() => setPage(page + 1)}>이전 사건</button>
    </div>}
    <h4>월별 영토와 병력</h4>
    <div className="chronicle-observations">
      <table>
        <thead><tr><th scope="col">시점</th><th scope="col">도시</th><th scope="col">주둔 병력</th>{showFielded && <th scope="col">출진 병력</th>}</tr></thead>
        <tbody>{observations.slice(Math.max(0, latestObservation - pageSize), latestObservation).reverse().map((point) =>
          <tr key={point.step}>
            <td><button type="button" className="quiet-button small" onClick={() => onStep(point.step)}>
              {dateLabel(point)}{point.step === 0 ? " 시작" : point === observations.at(-1) ? snapshot?.phase === "ended" ? " 종료" : " 최신" : ""}
            </button></td>
            <td>{point.cities}곳</td><td>{formatNumber(point.garrison)}명</td>
            {showFielded && <td>{formatNumber(point.fielded)}명</td>}
          </tr>)}</tbody>
      </table>
    </div>
    {observations.length > pageSize && <div className="chronicle-pages">
      <button type="button" className="quiet-button small" disabled={observationPage === 0} onClick={() => setObservationPage(observationPage - 1)}>최근 전력</button>
      <button type="button" className="quiet-button small" disabled={latestObservation <= pageSize} onClick={() => setObservationPage(observationPage + 1)}>이전 전력</button>
    </div>}
    {tenures.length > 0 && <>
      <h4>책사 재임</h4>
      <ul className="chronicle-list">{tenures.map((tenure, index) => <li key={index}>
        {snapshot?.generals[tenure.generalId]?.name ?? "책사"} · {dateLabel(tenure.start)}부터 {tenure.end === undefined ? "현재까지" : dateLabel(tenure.end) + "까지"}
      </li>)}</ul>
    </>}
  </section>;
}

export function OfficerChronicle({ replay, generalId }: { replay: ReplayDocument; generalId: GeneralId }) {
  const [open, setOpen] = useState(false);
  return <details className="officer-chronicle" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary data-testid="open-officer-chronicle">장수 열전</summary>
    {open && <OfficerRecord replay={replay} generalId={generalId} />}
  </details>;
}

function OfficerRecord({ replay, generalId }: { replay: ReplayDocument; generalId: GeneralId }) {
  const records = useMemo(() => projectChronicle(replay), [replay]);
  const record = records.officers.get(generalId);
  if (record === undefined) return <p className="empty-inline" data-testid="officer-chronicle" data-state="empty">보존된 기록에 이 장수의 활동이 없습니다.</p>;
  const { battles, milestones } = record;
  const recent = [
    ...milestones.slice(-6).map((entry) => ({ entry, qualifier: "" })),
    ...battles.slice(-6).map(({ entry, commanded, result, capturedCity }) => ({ entry,
      qualifier: `${commanded ? "지휘" : "참전"} · ${capturedCity ? "소속군의 도시 점령" : result === "ongoing" ? "진행 중" : result === "win" ? "승리한 편" : "패배한 편"} · ` })),
  ].sort((left, right) => right.entry.sequence - left.entry.sequence).slice(0, 6);
  return <div data-testid="officer-chronicle" data-state="recorded">
    <p className="panel-copy">참전 {battles.length}회 · 지휘 {battles.filter(({ commanded }) => commanded).length}회 · {battles.filter(({ result }) => result === "win").length}승 {battles.filter(({ result }) => result === "loss").length}패</p>
    <ul className="chronicle-list">{recent.map(({ entry, qualifier }) => <li key={entry.sequence}>
      <small>{dateLabel(entry.date)}</small> {qualifier}{entryText(replay, entry)}
    </li>)}</ul>
  </div>;
}

export function ChronicleHighlights({ replay, records }: { replay: ReplayDocument; records: CampaignChronicle }) {
  const highlights = [...records.entries].sort((left, right) =>
    right.significance - left.significance || right.sequence - left.sequence).slice(0, 4)
    .sort((left, right) => left.sequence - right.sequence);
  const start = records.observations[0];
  const last = records.observations.at(-1);
  const officers = Array.from(records.officers, ([id, record]) => ({
    id,
    battles: record.battles.filter(({ factionId }) => factionId === replay.activeFactionId).length,
  })).filter(({ battles }) => battles > 0)
    .sort((left, right) => right.battles - left.battles || left.id.localeCompare(right.id)).slice(0, 3);
  const latest = replay.snapshots.at(-1)?.state;
  if (highlights.length === 0 && start === undefined) return null;
  return <section className="chronicle chronicle-highlights" aria-label="캠페인 주요 기록" data-testid="chronicle-highlights">
    <h4>캠페인 주요 기록</h4>
    {start !== undefined && last !== undefined && <p>영토 {start.cities}곳 → {last.cities}곳 · 주둔 {formatNumber(start.garrison)}명 → {formatNumber(last.garrison)}명</p>}
    {highlights.length > 0 && <ol className="chronicle-list">{highlights.map((entry) => <li key={entry.sequence}>
      <small>{dateLabel(entry.date)}</small> {entryText(replay, entry)}
    </li>)}</ol>}
    {officers.length > 0 && <p>아군 참전 횟수 상위 · {officers.map(({ id, battles }) => `${latest?.generals[id]?.name ?? id} ${battles}회`).join(" · ")}</p>}
  </section>;
}
