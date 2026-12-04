import { useState } from "preact/hooks";
import { ADVISOR_BALANCE_CONFIG } from "../../core/src/advisor-balance-config.js";
import { campaignDifficulties, type CampaignDifficulty, type FactionId } from "../../core/src/model.js";
import type { CampaignAsset } from "../../data/src/catalog.js";
import { campaignCatalog, campaignChoices, campaignName, defaultCampaign, playableFactions, recommendedFaction } from "./campaigns.js";
import { manualSaveSlotIds, type ManualSaveSlotId, type ManualSaveSummary } from "./session.js";

export const difficultyLabels: Record<CampaignDifficulty, string> = { easy: "쉬움", normal: "보통", hard: "어려움" };

function describeDifficulty(difficulty: CampaignDifficulty): string {
  const { aiResourceScale } = ADVISOR_BALANCE_CONFIG;
  const resourceChange = Math.round((aiResourceScale[difficulty] - 1) * 100);
  const signedChange = `${resourceChange > 0 ? "+" : ""}${resourceChange}%`;
  const depth = difficulty === "easy" ? 1 : 2;
  return `상대 시작 자원·병력 ${signedChange} · 상대 책사 수읽기 ${depth}개월`;
}

interface CampaignTitleProps {
  readonly campaign: CampaignAsset;
  readonly factionId: FactionId;
  readonly seed: number;
  readonly difficulty: CampaignDifficulty;
  readonly onDifficulty: (difficulty: CampaignDifficulty) => void;
  readonly busy: boolean;
  readonly notice: string;
  readonly continueLabel: string | null;
  readonly completedLabel: string | null;
  readonly onReviewCompleted: () => void;
  readonly slots: readonly ManualSaveSummary[];
  readonly canSave: boolean;
  readonly onCampaign: (campaign: CampaignAsset) => void;
  readonly onFaction: (id: FactionId) => void;
  readonly onSeed: (seed: number) => void;
  readonly onStart: () => void;
  readonly onContinue: () => void;
  readonly onHelp: () => void;
  readonly onSettings: () => void;
  readonly onSave: (slot: ManualSaveSlotId, name: string, revision: number) => void;
  readonly onLoad: (slot: ManualSaveSlotId, revision: number) => void;
}

type PendingSlot =
  | { readonly kind: "load"; readonly record: ManualSaveSummary }
  | { readonly kind: "save"; readonly slot: ManualSaveSlotId; readonly record: ManualSaveSummary | undefined };

function slotDescription(record: ManualSaveSummary): string {
  const campaign = campaignCatalog.get(record.scenarioId);
  const faction = campaign?.scenario.factions.find(({ id }) => id === record.factionId);
  return `${campaign === undefined ? "이전 캠페인" : campaignName(campaign)} · ${faction?.name ?? record.factionId} · ${record.year}년 ${record.month}월`;
}

export function CampaignTitle(props: CampaignTitleProps) {
  const [pending, setPending] = useState<PendingSlot | null>(null);
  const [slotName, setSlotName] = useState("");
  const { campaign, factionId, busy } = props;
  const selectedBriefing = campaign.briefings.find((item) => item.factionId === factionId);
  const citiesById = new Map(campaign.scenario.cities.map((city) => [city.id, city]));
  const neighbors = new Set(campaign.scenario.cities.filter((city) => city.factionId === factionId)
    .flatMap((city) => city.adjacentCityIds.map((id) => citiesById.get(id)?.factionId)));
  const borderFactions = campaign.scenario.factions.filter((faction) => faction.id !== factionId && neighbors.has(faction.id));
  return <main className="campaign-title" aria-busy={busy} data-testid="campaign-title">
    <header className="title-header">
      <div><p className="eyebrow">후한 말 · 월간 턴제 전략</p><h1>삼국지 <span>라이트</span></h1></div>
      <div className="title-header-actions">
        <button className="quiet-button" type="button" onClick={props.onSettings} data-testid="open-title-settings">설정</button>
        <button className="quiet-button" type="button" onClick={props.onHelp} data-testid="open-title-help">조작 도움말</button>
      {props.continueLabel !== null && <button className="turn-button title-continue" type="button" onClick={props.onContinue} disabled={busy} data-testid="continue-game">
        <strong>이어하기</strong><small>{props.continueLabel}</small>
      </button>}
      {props.completedLabel !== null && <button className="quiet-button title-record" type="button" onClick={props.onReviewCompleted} disabled={busy} data-testid="open-completed-campaign">
        <strong>최근 완료 캠페인</strong><small>{props.completedLabel}</small>
      </button>}
      </div>
    </header>
    <div className="title-grid">
      <section className="panel title-panel" aria-labelledby="campaign-choice-title">
        <h2 id="campaign-choice-title">시나리오</h2>
        <p className="muted-note" data-testid="first-campaign-recommendation">첫 판 추천 · {campaignName(defaultCampaign)} · {defaultCampaign.scenario.factions.find(({ id }) => id === recommendedFaction(defaultCampaign))?.name} · 보통</p>
        <div className="title-campaigns">
          {campaignChoices.map((choice) => <button key={choice.scenario.id} type="button" className="title-campaign" aria-pressed={choice === campaign}
            disabled={busy} onClick={() => props.onCampaign(choice)} data-testid={`choose-${choice.scenario.id}`}>
            <CampaignPreview campaign={choice} />
            <small>{choice.scenario.startYear}년 {choice.scenario.startMonth}월 · {choice.scenario.cities.length}도시</small>
            <strong>{campaignName(choice)}</strong>
            <span>{choice.description}</span>
          </button>)}
        </div>
      </section>
      <section className="panel title-panel" aria-labelledby="ruler-choice-title">
        <h2 id="ruler-choice-title">군주</h2>
        <div className="title-rulers">
          {playableFactions(campaign).map((id) => {
            const faction = campaign.scenario.factions.find((item) => item.id === id)!;
            const cityCount = campaign.scenario.cities.filter((city) => city.factionId === id).length;
            const recommended = campaign.briefings.some((item) => item.factionId === id && item.recommended);
            return <button key={id} type="button" aria-pressed={id === factionId} disabled={busy} onClick={() => props.onFaction(id)} data-testid={`choose-${id}`}>
              <i aria-hidden="true" style={{ backgroundColor: faction.color }} />{faction.name}<small>{cityCount}도시{recommended ? " · 첫 판 추천" : ""}</small>
            </button>;
          })}
        </div>
        {selectedBriefing !== undefined && <dl className="title-briefing" data-testid="ruler-briefing">
          <dt>첫 목표</dt><dd>{selectedBriefing.goal}</dd>
          {borderFactions.length > 0 && <><dt>인접 세력</dt><dd>{borderFactions.map(({ name }) => name).join(" · ")}</dd></>}
          <dt>추천 명령</dt><dd>{selectedBriefing.suggestion}</dd>
        </dl>}
        {campaign.scenario.campaignRules.strategyBriefing === "lookahead" && <fieldset className="title-difficulty">
          <legend>난이도</legend>
          <div className="strategy-policies">
            {campaignDifficulties.map((difficulty) => <button key={difficulty} className="quiet-button" type="button"
              aria-pressed={props.difficulty === difficulty} disabled={busy} onClick={() => props.onDifficulty(difficulty)}
              data-testid={`difficulty-${difficulty}`}>{difficultyLabels[difficulty]}</button>)}
          </div>
          <p className="muted-note" data-testid="difficulty-description">{describeDifficulty(props.difficulty)}</p>
        </fieldset>}
        <div className="title-start">
          <label className="seed-field"><span>시드</span><input type="number" min={0} max={4_294_967_295} value={props.seed} disabled={busy}
            onInput={(event) => props.onSeed(event.currentTarget.valueAsNumber)} /></label>
          <button className="turn-button" type="button" disabled={busy} onClick={props.onStart} data-testid="launch-campaign">캠페인 시작</button>
        </div>
      </section>
      <section className="panel title-panel title-saves" aria-labelledby="manual-save-title">
        <h2 id="manual-save-title">수동 저장</h2>
        <div className="title-slot-grid">
          {manualSaveSlotIds.map((slot) => {
            const record = props.slots.find((item) => item.slot === slot);
            return <div className="title-slot" key={slot} data-testid={`manual-slot-${slot}`}>
              <strong>{record?.name ?? `저장 ${slot}`}</strong>
              <small>{record === undefined ? "비어 있음" : slotDescription(record)}</small>
              <div className="title-slot-actions">
                <button className="quiet-button small" type="button" disabled={busy || record === undefined} onClick={() => {
                  if (record !== undefined) setPending({ kind: "load", record });
                }}>불러오기</button>
                <button className="quiet-button small" type="button" disabled={busy || !props.canSave} onClick={() => {
                  setSlotName(record?.name ?? "");
                  setPending({ kind: "save", slot, record });
                }}>저장</button>
              </div>
            </div>;
          })}
        </div>
        {pending !== null && <div className="title-slot-confirm" data-testid="manual-slot-confirm">
          {pending.kind === "save"
            ? <><p>슬롯 {pending.slot}{pending.record === undefined ? "" : ` · ${pending.record.name}`}</p><label>저장 이름 <input aria-label="저장 이름" maxLength={35} value={slotName}
              onInput={(event) => setSlotName(event.currentTarget.value)} /></label>
              {pending.record !== undefined && <p>{slotDescription(pending.record)}의 저장을 덮어씁니다.</p>}
            </>
            : <p>{pending.record.name} · {slotDescription(pending.record)}에서 이어갑니다. 현재 자동 저장을 이 시점으로 교체합니다.</p>}
          <button className="quiet-button small" type="button" onClick={() => setPending(null)}>취소</button>
          <button className="turn-button" type="button" onClick={() => {
            if (pending.kind === "save") props.onSave(pending.slot, slotName, pending.record?.revision ?? 0);
            else props.onLoad(pending.record.slot, pending.record.revision);
            setPending(null);
          }}>{pending.kind === "save" ? "저장 확인" : "불러오기 확인"}</button>
        </div>}
        {props.notice !== "" && <p className="title-notice" role="status">{props.notice}</p>}
      </section>
    </div>
  </main>;
}

function CampaignPreview({ campaign }: { campaign: CampaignAsset }) {
  const { width, height, cities } = campaign.map;
  const byCity = new Map(campaign.scenario.cities.map((city) => [city.id as string, city]));
  const factionColor = new Map(campaign.scenario.factions.map(({ id, color }) => [id, color]));
  const mark = Math.max(width, height) * (campaign.world ? .013 : .03);
  return <svg className="title-map-preview" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
    <rect width={width} height={height} fill="#1a2526" />
    {cities.map(({ id, x, y }) => {
      const factionId = byCity.get(id)?.factionId;
      return <circle key={id} cx={x} cy={y} r={mark} fill={factionId === undefined ? "#aaa286" : factionColor.get(factionId)}
        stroke="#dbcda4" stroke-width={2.5} />;
    })}
  </svg>;
}
