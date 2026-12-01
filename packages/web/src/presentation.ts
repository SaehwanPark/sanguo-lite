import type { BattleId, CityId, DomainEvent, FactionId, GameCommand, GameState, GeneralId, HexCoordinate } from "../../core/src/model.js";

export const TURN_SPEED_PRESETS = ["x1", "x2", "x4", "x8"] as const;
export type TurnSpeed = (typeof TURN_SPEED_PRESETS)[number];
export const DEFAULT_TURN_SPEED: TurnSpeed = "x2";

export const TURN_SPEED_MULTIPLIERS: Readonly<Record<TurnSpeed, number>> = {
  x1: 1,
  x2: 2,
  x4: 4,
  x8: 8,
};

export const TURN_SPEED_LABELS: Readonly<Record<TurnSpeed, string>> = {
  x1: "x1",
  x2: "x2",
  x4: "x4",
  x8: "x8",
};

/** Legacy "standard" pace maps to x4; default x2 provides twice the breathing room. */
const BASE_TURN_SPEED_MULTIPLIER = 4;

export interface PresentationSettings {
  readonly music: boolean;
  readonly effects: boolean;
  readonly musicVolume: number;
  readonly effectsVolume: number;
  readonly speed: TurnSpeed;
  readonly reducedMotion: boolean;
  readonly pauseOnQuarterlyBriefing: boolean;
}

export const automaticTurnInterval: Readonly<Record<TurnSpeed, number>> = {
  x1: 16_000,
  x2: 8_000,
  x4: 4_000,
  x8: 2_000,
};

/** Returns the delay multiplier relative to legacy standard (x4 = 1.0). */
export function turnSpeedScale(speed: TurnSpeed, reducedMotion = false): number {
  const scale = BASE_TURN_SPEED_MULTIPLIER / TURN_SPEED_MULTIPLIERS[speed];
  return reducedMotion ? Math.min(scale, 0.5) : scale;
}

/** Normalizes current and legacy persisted speed values into the x1..x8 preset set. */
export function parseTurnSpeed(value: unknown): TurnSpeed {
  if (value === "x1" || value === "x2" || value === "x4" || value === "x8") return value;
  if (value === "standard") return "x4";
  if (value === "fast" || value === "instant") return "x8";
  return DEFAULT_TURN_SPEED;
}

/** Steps the active speed preset up or down within x1..x8 bounds. */
export function stepTurnSpeed(current: TurnSpeed, delta: -1 | 1): TurnSpeed {
  const index = TURN_SPEED_PRESETS.indexOf(current);
  const nextIndex = Math.max(0, Math.min(TURN_SPEED_PRESETS.length - 1, index + delta));
  return TURN_SPEED_PRESETS[nextIndex]!;
}

const SETTINGS_KEY = "sanguo-lite:presentation";
const defaultSettings: PresentationSettings = {
  music: true, effects: true, musicVolume: 0.48, effectsVolume: 0.7, speed: DEFAULT_TURN_SPEED, reducedMotion: false, pauseOnQuarterlyBriefing: false,
};
const volume = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value)
  ? Math.max(0, Math.min(value, 1)) : fallback;

export function loadPresentationSettings(): PresentationSettings {
  const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<PresentationSettings>;
    return {
      music: typeof value.music === "boolean" ? value.music : true,
      effects: typeof value.effects === "boolean" ? value.effects : true,
      musicVolume: volume(value.musicVolume, defaultSettings.musicVolume),
      effectsVolume: volume(value.effectsVolume, defaultSettings.effectsVolume),
      speed: parseTurnSpeed(value.speed),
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

export const SFX_THROTTLE_MS: Readonly<Record<Sound, number>> = {
  select: 70,
  confirm: 90,
  reject: 120,
  event: 200,
  move: 160,
  attack: 160,
  "enemy-start": 200,
  "enemy-march": 160,
  "enemy-response": 160,
  "enemy-end": 200,
};

/** Checks whether a sound effect is outside its minimum per-sound playback cooldown. */
export function canPlaySound(sound: Sound, nowMs: number, lastPlayedAt: ReadonlyMap<Sound, number>): boolean {
  const previous = lastPlayedAt.get(sound);
  return previous === undefined || nowMs - previous >= SFX_THROTTLE_MS[sound];
}

const localMusic = typeof import.meta.glob === "function"
  ? import.meta.glob<string>("./audio-local/*.mp3", { eager: true, import: "default", query: "?url" })
  : {};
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
  private readonly lastPlayedAt = new Map<Sound, number>();
  private current: PlayingTrack | null = null;
  private loading: MusicMode | null = null;
  private ended: MusicMode | null = null;
  private mode: MusicMode = nonBattleMusic === undefined ? "title" : "strategy";
  private settings = defaultSettings;
  private gesture = 0;
  private consumedGesture = -1;

  constructor(private readonly now: () => number = () => globalThis.performance?.now() ?? Date.now()) {}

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
    const timestamp = this.now();
    if (!canPlaySound(sound, timestamp, this.lastPlayedAt)) return;
    this.lastPlayedAt.set(sound, timestamp);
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
      const scale = turnSpeedScale(speed, reducedMotion);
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

export type CombatAnimationKind = "melee" | "ranged" | "fire";

export interface CombatAnimationEffect {
  readonly id: string;
  readonly sessionId: string;
  readonly battleId: BattleId;
  readonly kind: CombatAnimationKind;
  readonly attackerGeneralId: GeneralId;
  readonly targetGeneralId: GeneralId;
  readonly from: HexCoordinate;
  readonly to: HexCoordinate;
  readonly casualties: number;
  readonly counterCasualties: number;
  readonly durationMs: number;
}

/** Scales combat attack animation duration inversely with speed (x2 ~360ms, x8 ~90ms). */
export function combatAnimationDurationMs(speed: TurnSpeed, reducedMotion = false): number {
  if (reducedMotion) return 90;
  return Math.max(70, Math.round(180 * turnSpeedScale(speed, false)));
}

/** Extracts a combat animation descriptor for melee, ranged, or fire attacks from pre-step positions. */
export function extractCombatAnimation(
  sessionId: string,
  before: GameState,
  events: readonly DomainEvent[],
  speed: TurnSpeed,
  reducedMotion: boolean,
  sequenceId: string,
): CombatAnimationEffect | null {
  const battle = before.battle;
  if (battle === null) return null;
  const durationMs = combatAnimationDurationMs(speed, reducedMotion);

  const attack = events.find((event): event is Extract<DomainEvent, { type: "battleAttackResolved" }> =>
    event.type === "battleAttackResolved");
  if (attack !== undefined) {
    const from = battle.units[attack.attackerGeneralId]?.position;
    const to = battle.units[attack.targetGeneralId]?.position;
    if (from === undefined || to === undefined) return null;
    return {
      id: sequenceId,
      sessionId,
      battleId: attack.battleId,
      kind: attack.ranged ? "ranged" : "melee",
      attackerGeneralId: attack.attackerGeneralId,
      targetGeneralId: attack.targetGeneralId,
      from,
      to,
      casualties: attack.casualties,
      counterCasualties: attack.counterCasualties ?? 0,
      durationMs,
    };
  }

  const fire = events.find((event): event is Extract<DomainEvent, { type: "battleTacticResolved" }> =>
    event.type === "battleTacticResolved" && event.tactic === "fire" && event.success && event.targetGeneralId !== null);
  if (fire !== undefined && fire.targetGeneralId !== null) {
    const from = battle.units[fire.generalId]?.position;
    const to = battle.units[fire.targetGeneralId]?.position;
    if (from === undefined || to === undefined) return null;
    return {
      id: sequenceId,
      sessionId,
      battleId: fire.battleId,
      kind: "fire",
      attackerGeneralId: fire.generalId,
      targetGeneralId: fire.targetGeneralId,
      from,
      to,
      casualties: fire.casualties,
      counterCasualties: 0,
      durationMs,
    };
  }

  return null;
}

export type ControlOwner = "advisor" | "manual";
export type TimeFlow = "running" | "paused";
export type SystemPhase = "player_turn" | "ai_turn" | "decision_wait" | "battle_summary";
export type GameControlDataMode =
  | "advisor-running"
  | "advisor-paused"
  | "manual-waiting"
  | "ai-turn"
  | "decision-wait"
  | "battle-summary";

export interface GameControlModeInput {
  readonly state: GameState | null;
  readonly advisorDelegated: boolean;
  readonly autoPlaying: boolean;
  readonly isApplying: boolean;
  readonly hasTurnBeat: boolean;
  readonly monthClosePending: boolean;
  readonly hasBattleSummary: boolean;
  readonly uiBlocked: boolean;
}

export interface GameControlMode {
  readonly owner: ControlOwner;
  readonly flow: TimeFlow;
  readonly systemPhase: SystemPhase;
  readonly blocked: boolean;
  readonly canAutoTick: boolean;
  readonly dataMode: GameControlDataMode;
  readonly badgeLabel: string;
}

/**
 * Derives the unified player control axis, time-flow axis, system phase, and strict auto-tick gate.
 * Manual mode (`owner === "manual"`) never enters `running` flow and never fires auto-ticks.
 */
export function deriveGameControlMode(input: GameControlModeInput): GameControlMode {
  const { state, advisorDelegated, autoPlaying, isApplying, hasTurnBeat, monthClosePending, hasBattleSummary, uiBlocked } = input;
  const manualBattle = state?.phase === "battle" && state.battle?.formation?.control !== "automatic";
  const owner: ControlOwner = advisorDelegated && !manualBattle ? "advisor" : "manual";
  const systemPhase: SystemPhase = hasBattleSummary
    ? "battle_summary"
    : state?.pendingDecision != null
      || state?.phase === "event"
      || (state?.phase === "battle" && state.battle?.formation?.control === "pending")
      ? "decision_wait"
      : hasTurnBeat
        || (state?.phase === "battle"
          && (state.battle?.activeFactionId !== state.playerFactionId || state.battle?.formation?.control === "automatic"))
        ? "ai_turn"
        : "player_turn";
  const flow: TimeFlow = owner === "advisor" && autoPlaying ? "running" : "paused";
  const blocked = uiBlocked || systemPhase !== "player_turn" || state?.phase !== "strategy" || monthClosePending;
  const canAutoTick = owner === "advisor" && flow === "running" && !blocked && !isApplying;

  if (systemPhase === "battle_summary") {
    return { owner, flow, systemPhase, blocked, canAutoTick, dataMode: "battle-summary", badgeLabel: "전투 결산 확인" };
  }
  if (systemPhase === "decision_wait") {
    const badgeLabel = state?.phase === "event"
      ? "결재 대기 · 사건"
      : state?.phase === "battle"
        ? "결재 대기 · 편성"
        : "결재 대기";
    return { owner, flow, systemPhase, blocked, canAutoTick, dataMode: "decision-wait", badgeLabel };
  }
  if (systemPhase === "ai_turn") {
    return { owner, flow, systemPhase, blocked, canAutoTick, dataMode: "ai-turn", badgeLabel: "타 세력 턴 진행 중" };
  }
  if (owner === "advisor") {
    return flow === "running"
      ? { owner, flow, systemPhase, blocked, canAutoTick, dataMode: "advisor-running", badgeLabel: "책사 위임 · 자동 진행 중 ▶" }
      : { owner, flow, systemPhase, blocked, canAutoTick, dataMode: "advisor-paused", badgeLabel: "책사 위임 · 일시정지 ⏸" };
  }
  return { owner, flow, systemPhase, blocked, canAutoTick, dataMode: "manual-waiting", badgeLabel: "직접 조종 · 명령 대기" };
}

export type DomesticTurnActorMode = "manual" | "advisor" | "ai";

export interface DomesticTurnStep {
  readonly actorMode: DomesticTurnActorMode;
  readonly factionId: FactionId;
  readonly factionName: string;
  readonly cityId: CityId;
  readonly cityName: string;
  readonly currentIndex: number;
  readonly totalCities: number;
  readonly actionSummary: string;
  readonly badgeSummary: string;
  readonly remainingAp: number | null;
  readonly maxAp: number;
}

const numberFormatter = new Intl.NumberFormat("ko-KR");

function describeDomesticEvent(event: DomainEvent): {
  readonly cityId: CityId;
  readonly factionId: FactionId;
  readonly actionSummary: string;
  readonly badgeSummary: string;
} | null {
  switch (event.type) {
    case "cityDevelopmentImproved": {
      const gain = event.newDevelopment - event.previousDevelopment;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `도시 개발 +${gain}`, badgeSummary: `도시 개발 +${gain}` };
    }
    case "cityCommerceImproved": {
      const gain = event.newCommerce - event.previousCommerce;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `상업 확충 +${gain}`, badgeSummary: `상업 확충 +${gain}` };
    }
    case "cityIrrigationImproved": {
      const gain = event.newIrrigation - event.previousIrrigation;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `치수 정비 +${gain}`, badgeSummary: `치수 정비 +${gain}` };
    }
    case "troopsTrained": {
      const gain = event.newTraining - event.previousTraining;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `군사 훈련 +${gain}`, badgeSummary: `군사 훈련 +${gain}` };
    }
    case "troopsRecruited": {
      const count = numberFormatter.format(event.count);
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `징병 +${count}명`, badgeSummary: `징병 +${count}` };
    }
    case "troopsTransported": {
      const count = numberFormatter.format(event.count);
      return { cityId: event.sourceCityId, factionId: event.factionId, actionSummary: `병력 수송 ${count}명`, badgeSummary: `수송 ${count}` };
    }
    case "generalMoved":
      return { cityId: event.sourceCityId, factionId: event.factionId, actionSummary: "장수 이동", badgeSummary: "장수 이동" };
    case "generalDiscovered":
    case "generalSearchFailed":
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: "인재 탐색", badgeSummary: "인재 탐색" };
    case "generalRecruited":
    case "generalRecruitmentFailed":
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: "인재 등용", badgeSummary: "인재 등용" };
    default:
      return null;
  }
}

/** Extracts ordered per-action domestic visibility steps from a committed command boundary. */
export function extractDomesticTurnSteps(
  command: GameCommand,
  before: GameState,
  after: GameState,
  events: readonly DomainEvent[],
): readonly DomesticTurnStep[] {
  const actorMode: DomesticTurnActorMode = command.type === "aiAction"
    ? "ai"
    : command.type === "approveStrategyPolicy" || command.type === "delegateRemaining" || command.type === "delegatedAction"
      ? "advisor"
      : "manual";
  const raw = events.flatMap((event) => {
    const info = describeDomesticEvent(event);
    return info === null ? [] : [info];
  });
  if (raw.length === 0) return [];

  const uniqueBatchCities: CityId[] = [];
  for (const entry of raw) {
    if (!uniqueBatchCities.includes(entry.cityId)) uniqueBatchCities.push(entry.cityId);
  }
  const factionCityCache = new Map<FactionId, readonly CityId[]>();
  const factionCitiesFor = (factionId: FactionId) => {
    const cached = factionCityCache.get(factionId);
    if (cached !== undefined) return cached;
    const sorted = Object.values(after.cities)
      .filter((city) => city.factionId === factionId)
      .map((city) => city.id)
      .sort((a, b) => a.localeCompare(b));
    factionCityCache.set(factionId, sorted);
    return sorted;
  };

  return raw.map((entry) => {
    const city = after.cities[entry.cityId] ?? before.cities[entry.cityId];
    const maxAp = city?.actionPoints === undefined ? 1 : 5;
    const remainingAp = city === undefined
      ? null
      : city.actionPoints ?? (city.actedThisTurn ? 0 : 1);
    const factionCities = factionCitiesFor(entry.factionId);
    const useBatchOrder = actorMode === "advisor" && uniqueBatchCities.length > 1;
    const totalCities = useBatchOrder ? uniqueBatchCities.length : Math.max(1, factionCities.length);
    const currentIndex = useBatchOrder
      ? uniqueBatchCities.indexOf(entry.cityId) + 1
      : Math.max(1, factionCities.indexOf(entry.cityId) + 1);
    return {
      actorMode,
      factionId: entry.factionId,
      factionName: after.factions[entry.factionId]?.name ?? before.factions[entry.factionId]?.name ?? "세력",
      cityId: entry.cityId,
      cityName: city?.name ?? entry.cityId,
      currentIndex,
      totalCities,
      actionSummary: entry.actionSummary,
      badgeSummary: entry.badgeSummary,
      remainingAp,
      maxAp,
    };
  });
}

/** Derives the manual domestic turn banner and spotlight descriptor for the currently selected owned city. */
export function deriveManualDomesticHighlight(
  state: GameState | null,
  selectedCityId: CityId | undefined,
  recentManualStep: DomesticTurnStep | null,
): DomesticTurnStep | null {
  if (state === null || state.phase !== "strategy" || selectedCityId === undefined) return null;
  const city = state.cities[selectedCityId];
  if (city === undefined || city.factionId !== state.playerFactionId) return null;
  if (recentManualStep !== null && recentManualStep.cityId === city.id) {
    return recentManualStep;
  }
  const ownedCities = Object.values(state.cities)
    .filter((candidate) => candidate.factionId === state.playerFactionId)
    .sort((a, b) => a.id.localeCompare(b.id));
  const totalCities = Math.max(1, ownedCities.length);
  const currentIndex = Math.max(1, ownedCities.findIndex((candidate) => candidate.id === city.id) + 1);
  const maxAp = city.actionPoints === undefined ? 1 : 5;
  const remainingAp = city.actionPoints ?? (city.actedThisTurn ? 0 : 1);
  const actionSummary = city.delegationPolicy !== null
    ? "위임 운영 중"
    : remainingAp > 0
      ? "명령 대기"
      : "이번 달 행동 완료";
  const badgeSummary = city.actionPoints !== undefined
    ? `AP ${remainingAp}/${maxAp}`
    : remainingAp > 0
      ? "명령 대기"
      : "행동 완료";
  return {
    actorMode: city.delegationPolicy !== null ? "advisor" : "manual",
    factionId: state.playerFactionId,
    factionName: state.factions[state.playerFactionId]?.name ?? "아군",
    cityId: city.id,
    cityName: city.name,
    currentIndex,
    totalCities,
    actionSummary,
    badgeSummary,
    remainingAp,
    maxAp,
  };
}
