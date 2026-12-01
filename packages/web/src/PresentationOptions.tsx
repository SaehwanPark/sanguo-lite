import { useEffect, useRef } from "preact/hooks";
import type { PresentationSettings, TurnSpeed } from "./presentation.js";

export function SpeedPicker({ value, onChange }: { value: TurnSpeed; onChange: (speed: TurnSpeed) => void }) {
  return <label className="speed-picker">진행 속도 <select value={value} onChange={(event) => onChange(event.currentTarget.value as TurnSpeed)} data-testid="turn-speed">
    <option value="standard">표준</option><option value="fast">빠름</option><option value="instant">즉시</option>
  </select></label>;
}

export function PresentationOptions({ settings, onChange, onClose }: {
  settings: PresentationSettings; onChange: (settings: PresentationSettings) => void; onClose: () => void;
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
    <SpeedPicker value={settings.speed} onChange={(speed) => onChange({ ...settings, speed })} />
    <label><input type="checkbox" checked={settings.reducedMotion} onChange={(event) => onChange({ ...settings, reducedMotion: event.currentTarget.checked })}
      data-testid="reduced-motion" /> 움직임 줄이기</label>
    <label><input type="checkbox" checked={settings.pauseOnQuarterlyBriefing}
      onChange={(event) => onChange({ ...settings, pauseOnQuarterlyBriefing: event.currentTarget.checked })}
      data-testid="pause-on-quarterly-briefing" data-state={settings.pauseOnQuarterlyBriefing ? "enabled" : "disabled"} /> 분기 보고 시 일시정지</label>
    <button type="button" className="turn-button" onClick={onClose} data-testid="close-presentation-options">닫기</button>
  </dialog>;
}
