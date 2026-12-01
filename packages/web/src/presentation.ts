import type { CityId, DomainEvent, FactionId, GameCommand, GameState, GeneralId } from "../../core/src/model.js";

export type TurnSpeed = "standard" | "fast" | "instant";
export interface PresentationSettings {
  readonly music: boolean;
  readonly effects: boolean;
  readonly musicVolume: number;
  readonly effectsVolume: number;
  readonly speed: TurnSpeed;
  readonly reducedMotion: boolean;
  readonly pauseOnQuarterlyBriefing: boolean;
}

export const automaticTurnInterval: Readonly<Record<TurnSpeed, number>> = { standard: 4_000, fast: 2_000, instant: 750 };

const SETTINGS_KEY = "sanguo-lite:presentation";
const defaultSettings: PresentationSettings = {
  music: true, effects: true, musicVolume: 0.48, effectsVolume: 0.7, speed: "standard", reducedMotion: false, pauseOnQuarterlyBriefing: false,
};
const volume = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value)
  ? Math.max(0, Math.min(value, 1)) : fallback;

export function loadPresentationSettings(): PresentationSettings {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<PresentationSettings>;
    return {
      music: typeof value.music === "boolean" ? value.music : true,
      effects: typeof value.effects === "boolean" ? value.effects : true,
      musicVolume: volume(value.musicVolume, defaultSettings.musicVolume),
      effectsVolume: volume(value.effectsVolume, defaultSettings.effectsVolume),
      speed: value.speed === "fast" || value.speed === "instant" ? value.speed : "standard",
      pauseOnQuarterlyBriefing: value.pauseOnQuarterlyBriefing === true,
      reducedMotion: typeof value.reducedMotion === "boolean" ? value.reducedMotion : reducedMotion,
    };
  } catch {
    return { ...defaultSettings, reducedMotion };
  }
}

export function savePresentationSettings(settings: PresentationSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Settings remain active for the session. */ }
}

export type MusicMode = "title" | "strategy" | "diplomacy" | "battle" | "victory" | "defeat";
export type Sound = "select" | "confirm" | "reject" | "event" | "move" | "attack"
  | "enemy-start" | "enemy-march" | "enemy-response" | "enemy-end";

const localMusic = import.meta.glob<string>("./audio-local/*.mp3", { eager: true, import: "default", query: "?url" });
const battleMusic = localMusic["./audio-local/echoes_of_lumen-battle-cinematic-heroic-orchestra-586988.mp3"];
const nonBattleMusic = localMusic["./audio-local/nastelbom-asian-asian-china-chinese-music-452940.mp3"];

interface PlayingTrack {
  readonly mode: MusicMode;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
}

export class CampaignAudio {
  private context: AudioContext | null = null;
  private musicOutput: GainNode | null = null;
  private effectsOutput: GainNode | null = null;
  private readonly buffers = new Map<string, Promise<AudioBuffer>>();
  private current: PlayingTrack | null = null;
  private loading: MusicMode | null = null;
  private ended: MusicMode | null = null;
  private mode: MusicMode = nonBattleMusic === undefined ? "title" : "strategy";
  private settings = defaultSettings;
  private gesture = 0;
  private consumedGesture = -1;

  private buffer(context: AudioContext, track: MusicMode | Sound): Promise<AudioBuffer> {
    const cached = this.buffers.get(track);
    if (cached !== undefined) return cached;
    const original = `${import.meta.env.BASE_URL}audio/${track}.mp3`;
    const custom = track === "battle" ? battleMusic : track === "strategy" ? nonBattleMusic : undefined;
    const decodeTrack = (url: string) => fetch(url).then((response) => {
      if (!response.ok) throw new Error(`Audio file '${track}' is unavailable.`);
      return response.arrayBuffer();
    }).then((data) => context.decodeAudioData(data));
    const request = (custom === undefined ? decodeTrack(original) : decodeTrack(custom).catch(() => decodeTrack(original)))
      .catch((error: unknown) => {
        if (this.buffers.get(track) === request) this.buffers.delete(track);
        throw error;
      });
    this.buffers.set(track, request);
    return request;
  }

  public setSettings(settings: PresentationSettings): void {
    this.settings = settings;
    if (this.effectsOutput !== null) this.effectsOutput.gain.value = settings.effects ? settings.effectsVolume : 0;
    if (this.musicOutput !== null) this.musicOutput.gain.value = settings.music ? settings.musicVolume : 0;
    this.refreshMusic();
  }

  public setMode(mode: MusicMode): void {
    if (nonBattleMusic !== undefined && (mode === "title" || mode === "diplomacy")) mode = "strategy";
    if (mode === this.mode) return;
    this.mode = mode;
    this.ended = null;
    this.refreshMusic();
  }

  public unlock(): void {
    try {
      if (this.context === null) {
        const context = new AudioContext();
        this.context = context;
        this.musicOutput = context.createGain();
        this.effectsOutput = context.createGain();
        this.musicOutput.connect(context.destination);
        this.effectsOutput.connect(context.destination);
        this.setSettings(this.settings);
      }
      const ready = this.context.state === "running" ? Promise.resolve() : this.context.resume();
      void ready.then(() => this.refreshMusic()).catch(() => undefined);
    } catch {
      // The game can continue when the operating system or browser disallows audio.
    }
  }

  public selection(): void {
    const token = ++this.gesture;
    window.setTimeout(() => {
      if (this.consumedGesture !== token) this.play("select");
    }, 0);
  }

  public consumeSelection(): void {
    this.consumedGesture = this.gesture;
  }

  public play(sound: Sound): void {
    const context = this.context;
    const output = this.effectsOutput;
    if (context === null || output === null || document.hidden || !this.settings.effects || this.settings.effectsVolume === 0) return;
    void this.buffer(context, sound).then((buffer) => {
      if (this.context !== context || context.state !== "running" || document.hidden || !this.settings.effects) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(output);
      source.start();
    }).catch(() => undefined);
  }

  public visibilityChanged(): void {
    const context = this.context;
    if (context === null || context.state === "closed") return;
    const action = document.hidden ? context.suspend() : context.resume();
    void action.then(() => this.refreshMusic()).catch(() => undefined);
  }

  private refreshMusic(): void {
    const context = this.context;
    const output = this.musicOutput;
    const mode = this.mode;
    if (context === null || output === null || context.state !== "running" || document.hidden
      || !this.settings.music || this.settings.musicVolume === 0 || this.current?.mode === mode
      || this.loading === mode || this.ended === mode) return;
    this.loading = mode;
    void this.buffer(context, mode).then((buffer) => {
      if (this.context !== context || this.mode !== mode || this.current?.mode === mode || !this.settings.music || document.hidden) return;
      const previous = this.current;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      source.loop = mode !== "victory" && mode !== "defeat";
      source.connect(gain);
      gain.connect(output);
      const now = context.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + 0.25);
      const playing = { mode, source, gain };
      this.current = playing;
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (this.current === playing) {
          this.current = null;
          this.ended = mode;
        }
      };
      source.start();
      if (previous !== null) {
        previous.gain.gain.cancelScheduledValues(now);
        previous.gain.gain.setValueAtTime(previous.gain.gain.value, now);
        previous.gain.gain.linearRampToValueAtTime(0, now + 0.25);
        previous.source.stop(now + 0.25);
      }
    }).catch(() => undefined).finally(() => {
      if (this.loading === mode) this.loading = null;
    });
  }

  public stop(): void {
    const context = this.context;
    this.context = null;
    if (context !== null && context.state !== "closed") void context.close().catch(() => undefined);
    this.buffers.clear();
    this.current = null;
    this.loading = null;
    this.ended = null;
  }
}

export class TurnPacer {
  private paused = false;
  private skipped = false;
  private wake: (() => void) | null = null;

  public start(): void { this.paused = false; this.skipped = false; }
  public pause(paused: boolean): void { this.paused = paused; this.interrupt(); }
  public skip(): void { this.skipped = true; this.paused = false; this.interrupt(); }
  public interrupt(): void { this.wake?.(); }

  public async wait(standardMs: number, settings: () => PresentationSettings): Promise<void> {
    let previous = performance.now();
    let elapsed = 0;
    while (!this.skipped) {
      if (this.paused) {
        elapsed += performance.now() - previous;
        await this.untilChange();
        previous = performance.now();
        continue;
      }
      const now = performance.now();
      elapsed += now - previous;
      previous = now;
      const { speed, reducedMotion } = settings();
      const scale = speed === "instant" ? 0 : speed === "fast" || reducedMotion ? 0.5 : 1;
      const remaining = standardMs * scale - elapsed;
      if (remaining <= 0) return;
      await this.untilChange(remaining);
    }
  }

  private untilChange(ms?: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = ms === undefined ? undefined : window.setTimeout(() => finish(), ms);
      const finish = () => {
        if (timer !== undefined) clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      this.wake = finish;
    });
  }
}

export interface TurnBeat {
  readonly factionId: FactionId | undefined;
  readonly group: string;
  readonly label: string;
  readonly sound: Sound | null;
  readonly duration: number;
  readonly cityIds: readonly CityId[];
  readonly generalIds: readonly GeneralId[];
}

export type MapImpact = "event" | "diplomacy" | "battle";

export function eventMapCity(event: GameState["events"][number] | undefined): CityId | undefined {
  return event?.randomCityId ?? event?.trigger.requiredCityOwner?.cityId ?? event?.trigger.requiredGeneralInCity?.cityId;
}

export function mapImpact(state: GameState, event: DomainEvent): readonly (readonly [CityId, MapImpact])[] {
  switch (event.type) {
    case "eventTriggered":
    case "eventChoiceResolved": {
      const cityId = event.cityId ?? eventMapCity(state.events.find(({ id }) => id === event.eventId));
      return cityId === undefined ? [] : [[cityId, "event"]];
    }
    case "diplomacyFailed":
    case "diplomacySucceeded":
    case "allianceCancelled":
    case "hostilityDeclared":
      return [state.factions[event.factionId]?.capitalCityId, state.factions[event.targetFactionId]?.capitalCityId]
        .flatMap((id) => id == null ? [] : [[id, "diplomacy"] as const]);
    case "battleStarted":
    case "battleResolved":
      return [[event.targetCityId, "battle"]];
    default:
      return [];
  }
}

export function commandSound(command: GameCommand): Sound {
  if (command.type === "moveBattleUnit") return "move";
  if (command.type === "attackBattleUnit" || command.type === "shootBattleUnit" || command.type === "useBattleTactic") return "attack";
  return "confirm";
}

export function describeTurnBeat(command: GameCommand, before: GameState, events: readonly DomainEvent[]): TurnBeat {
  if (command.type === "aiAction" || command.type === "delegatedAction") {
    const factionId = command.type === "aiAction" ? command.factionId : before.playerFactionId;
    const faction = before.factions[factionId]?.name ?? "위임 도시";
    const started = events.find((event) => event.type === "battleStarted");
    if (started !== undefined) {
      return { factionId, group: "strategy", label: `${faction} · ${before.cities[started.targetCityId]?.name ?? "적 도시"}로 출진`,
        sound: "enemy-march", duration: 350, cityIds: [started.sourceCityId, started.targetCityId], generalIds: [] };
    }
    return { factionId, group: "strategy", label: `${faction} · ${command.type === "delegatedAction" ? "위임 정책 실행" : "도시 운영"}`,
      sound: null, duration: 0, cityIds: [], generalIds: [] };
  }

  if (before.campaignRules.advisorCourt !== undefined) {
    const orders = events.filter((event) => event.type === "troopsTrained" || event.type === "troopsRecruited"
      || event.type === "cityDevelopmentImproved" || event.type === "cityCommerceImproved" || event.type === "cityIrrigationImproved");
    if (orders.length > 0) return { factionId: before.playerFactionId, group: "advisor", label: "책사 · 도시 명령 집행",
      duration: 650, cityIds: orders.map(({ cityId }) => cityId), generalIds: [], sound: null };
  }

  const active = before.battle;
  if (active !== null) {
    const factionId = active.activeFactionId;
    const faction = before.factions[factionId]?.name ?? "부대";
    const attack = events.find((event) => event.type === "battleAttackResolved" || event.type === "battleTacticResolved");
    const move = events.find((event) => event.type === "battleUnitMoved");
    const defeated = events.find((event) => event.type === "battleResolved");
    const ids = attack?.type === "battleAttackResolved" ? [attack.attackerGeneralId, attack.targetGeneralId]
      : attack?.type === "battleTacticResolved" ? [attack.generalId, ...(attack.targetGeneralId === null ? [] : [attack.targetGeneralId])]
      : move !== undefined ? [move.generalId] : [];
    const capture = events.find((event) => event.type === "cityCaptured");
    const includesPlayer = active.attackerFactionId === before.playerFactionId || active.defenderFactionId === before.playerFactionId;
    if (!includesPlayer) {
      const cityIds = [active.sourceCityId, active.targetCityId];
      return { factionId, group: "strategy", label: capture !== undefined
        ? `${before.cities[capture.cityId]?.name ?? "도시"} 주인 변경` : `${faction} · 전투 처리`,
        sound: null, duration: capture === undefined ? 0 : 300, cityIds, generalIds: [] };
    }
    const label = capture !== undefined ? `${before.cities[capture.cityId]?.name ?? "도시"} 주인 변경`
      : defeated !== undefined ? "전투 종료"
      : attack !== undefined && attack.casualties > 0 ? `피해 ${attack.casualties.toLocaleString("ko-KR")}명`
      : attack !== undefined ? "전술 반응" : move !== undefined ? "부대 이동" : "전술 차례";
    return { factionId, group: `${active.id}:${active.round}:${factionId}`, label: `${faction} · ${label}`,
      sound: attack !== undefined ? "enemy-response" : null, duration: attack !== undefined ? 240 : move !== undefined ? 140 : defeated !== undefined ? 240 : 0,
      cityIds: [active.sourceCityId, active.targetCityId], generalIds: ids };
  }
  return { factionId: undefined, group: "strategy", label: "월간 결산", sound: null, duration: 0, cityIds: [], generalIds: [] };
}

export function allottedTurnDelay(beat: TurnBeat, spent: number): number {
  return Math.max(0, Math.min(beat.duration, (beat.group === "strategy" ? 2000 : 800) - spent));
}
