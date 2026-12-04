import { useEffect, useRef } from "preact/hooks";
import {
  TURN_SPEED_LABELS,
  TURN_SPEED_PRESETS,
  type ActiveTrackSnapshot,
  type BgmSlot,
  type PresentationSettings,
  type TurnSpeed,
} from "./presentation.js";

const BGM_SLOT_LABELS: Readonly<Record<BgmSlot, string>> = {
  title: "타이틀",
  "strategy-peace": "전략 · 평온",
  "strategy-tension": "전략 · 전운",
  diplomacy: "외교 · 결재",
  "battle-field": "전투 · 야전",
  "battle-siege": "전투 · 공성·결전",
  victory: "승리",
  defeat: "패배",
};

function trackSourceBadge(track: ActiveTrackSnapshot): string {
  switch (track.source) {
    case "custom":
      return `[커스텀: ${track.file}]`;
    case "local":
      return `[로컬: ${track.file}]`;
    case "default":
      return track.license ? `[기본 ${track.license}]` : "[기본 CC-BY]";
    default:
      return "[기본 폴백]";
  }
}

/** Renders a 4-step snap slider and clickable preset labels (x1/x2/x4/x8). */
export function SpeedPicker({
  value,
  onChange,
  testId = "turn-speed",
  compact = false,
}: {
  value: TurnSpeed;
  onChange: (speed: TurnSpeed) => void;
  testId?: string;
  compact?: boolean;
}) {
  const index = Math.max(0, TURN_SPEED_PRESETS.indexOf(value));
  return (
    <div className={`speed-picker${compact ? " compact" : ""}`} data-testid={`${testId}-control`} data-state={value}>
      <div className="speed-picker-header">
        <span className="speed-picker-label">속도</span>
        <span className="speed-picker-value" data-testid={`${testId}-value`}>{TURN_SPEED_LABELS[value]}</span>
      </div>
      <input
        type="range"
        min={0}
        max={TURN_SPEED_PRESETS.length - 1}
        step={1}
        value={index}
        aria-label="진행 속도"
        aria-valuetext={TURN_SPEED_LABELS[value]}
        data-testid={testId}
        onInput={(event) => {
          const next = TURN_SPEED_PRESETS[event.currentTarget.valueAsNumber];
          if (next !== undefined && next !== value) onChange(next);
        }}
      />
      <div className="speed-steps" role="group" aria-label="배속 프리셋">
        {TURN_SPEED_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={preset === value ? "is-active" : ""}
            aria-pressed={preset === value}
            data-testid={`${testId}-${preset}`}
            onClick={() => onChange(preset)}
          >
            {TURN_SPEED_LABELS[preset]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PresentationOptions({ settings, activeTrack = null, onChange, onPreview, onClose }: {
  settings: PresentationSettings;
  activeTrack?: ActiveTrackSnapshot | null;
  onChange: (settings: PresentationSettings) => void;
  onPreview: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  return <dialog ref={dialog} className="event-dialog campaign-help presentation-options" aria-labelledby="presentation-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }} data-testid="presentation-options">
    <h2 id="presentation-title">음향·연출 설정</h2>
    <label><input type="checkbox" checked={settings.music} onChange={(event) => onChange({ ...settings, music: event.currentTarget.checked })}
      data-testid="music-enabled" /> 배경 음악</label>
    <label>배경 음악 음량 <input type="range" aria-label="배경 음악 음량" min="0" max="100" value={Math.round(settings.musicVolume * 100)}
      onInput={(event) => onChange({ ...settings, musicVolume: event.currentTarget.valueAsNumber / 100 })} /></label>
    <label><input type="checkbox" checked={settings.effects} onChange={(event) => onChange({ ...settings, effects: event.currentTarget.checked })}
      data-testid="effects-enabled" /> 효과음</label>
    <label>효과음 음량 <input type="range" aria-label="효과음 음량" min="0" max="100" value={Math.round(settings.effectsVolume * 100)}
      onInput={(event) => onChange({ ...settings, effectsVolume: event.currentTarget.valueAsNumber / 100 })} /></label>
    <button type="button" className="quiet-button" data-testid="audio-preview"
      disabled={settings.muted || !settings.effects || settings.effectsVolume === 0} onClick={onPreview}>효과음 시험 재생</button>
    <div className="audio-track-status" data-testid="active-audio-track" data-state={activeTrack?.source ?? "idle"}>
      <div className="audio-track-status-head">
        <span>활성 배경음</span>
        <strong>{activeTrack === null ? "대기 중" : `${BGM_SLOT_LABELS[activeTrack.slot]} · ${trackSourceBadge(activeTrack)}`}</strong>
      </div>
      {activeTrack !== null && <small className="audio-track-meta">
        {activeTrack.title}{activeTrack.author ? ` — ${activeTrack.author}` : ""}
      </small>}
    </div>
    <SpeedPicker value={settings.speed} onChange={(speed) => onChange({ ...settings, speed })} />
    <label className="compact-select"><span>자동 전투 관전</span>
      <select value={settings.battleWatch ?? "adaptive"} data-testid="battle-watch"
        onChange={(event) => onChange({ ...settings, battleWatch: event.currentTarget.value as NonNullable<typeof settings.battleWatch> })}>
        <option value="adaptive">중요도별</option>
        <option value="summary">결과 중심</option>
        <option value="full">상세 관전</option>
      </select>
    </label>
    <label><input type="checkbox" checked={settings.reducedMotion} onChange={(event) => onChange({ ...settings, reducedMotion: event.currentTarget.checked })}
      data-testid="reduced-motion" /> 움직임 줄이기</label>
    <label><input type="checkbox" checked={settings.pauseOnQuarterlyBriefing}
      onChange={(event) => onChange({ ...settings, pauseOnQuarterlyBriefing: event.currentTarget.checked })}
      data-testid="pause-on-quarterly-briefing" data-state={settings.pauseOnQuarterlyBriefing ? "enabled" : "disabled"} /> 분기 보고 시 일시정지</label>
    <button type="button" className="turn-button" onClick={onClose} data-testid="close-presentation-options">닫기</button>
  </dialog>;
}
