import type { BattleId, CityId, DomainEvent, FactionId, GameCommand, GameState, GeneralId, HexCoordinate } from "../../core/src/model.js";
import type { BattleWatch } from "./battle-watch.js";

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
  readonly muted?: boolean;
  readonly music: boolean;
  readonly effects: boolean;
  readonly musicVolume: number;
  readonly effectsVolume: number;
  readonly speed: TurnSpeed;
  readonly reducedMotion: boolean;
  readonly pauseOnQuarterlyBriefing: boolean;
  readonly battleWatch?: BattleWatch;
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
  music: true, effects: true, musicVolume: 0.48, effectsVolume: 0.7, speed: DEFAULT_TURN_SPEED, reducedMotion: false, pauseOnQuarterlyBriefing: false, battleWatch: "adaptive",
};
const volume = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value)
  ? Math.max(0, Math.min(value, 1)) : fallback;

export function loadPresentationSettings(): PresentationSettings {
  const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<PresentationSettings>;
    return {
      muted: value.muted === true,
      music: typeof value.music === "boolean" ? value.music : true,
      effects: typeof value.effects === "boolean" ? value.effects : true,
      musicVolume: volume(value.musicVolume, defaultSettings.musicVolume),
      effectsVolume: volume(value.effectsVolume, defaultSettings.effectsVolume),
      speed: parseTurnSpeed(value.speed),
      pauseOnQuarterlyBriefing: value.pauseOnQuarterlyBriefing === true,
      battleWatch: value.battleWatch === "summary" || value.battleWatch === "full" ? value.battleWatch : defaultSettings.battleWatch!,
      reducedMotion: typeof value.reducedMotion === "boolean" ? value.reducedMotion : reducedMotion,
    };
  } catch {
    return { ...defaultSettings, reducedMotion };
  }
}

export function savePresentationSettings(settings: PresentationSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Settings remain active for the session. */ }
}

export const BGM_SLOTS = [
  "title",
  "strategy-peace",
  "strategy-tension",
  "diplomacy",
  "battle-field",
  "battle-siege",
  "victory",
  "defeat",
] as const;
export type BgmSlot = (typeof BGM_SLOTS)[number];
export type MusicMode = BgmSlot | "strategy" | "battle";

export const SFX_SLOTS = [
  "select",
  "confirm",
  "reject",
  "move",
  "attack-melee",
  "attack-ranged",
  "attack-fire",
  "status-debuff",
  "status-buff",
  "event",
  "diplomacy",
  "result-positive",
  "result-negative",
  "decision-request",
  "battle-victory",
  "battle-defeat",
  "city-captured",
  "city-lost",
] as const;
export type SfxSlot = (typeof SFX_SLOTS)[number];
export type AudioCue = SfxSlot | "attack" | "enemy-start" | "enemy-march" | "enemy-response" | "enemy-end";
export type Sound = AudioCue;
export type SfxCategory = "ui" | "combat" | "strategic";

export const BGM_CROSSFADE_SECONDS = 1.2;
export const BGM_MIN_DWELL_MS = 20_000;
export const BGM_INITIAL_FADE_SECONDS = 0.4;
export const SFX_MAX_POLYPHONY = 6;
export const SFX_PITCH_VARIATION = 0.04;

export const SFX_CATEGORY_POLYPHONY: Readonly<Record<SfxCategory, number>> = {
  ui: 2,
  combat: 3,
  strategic: 2,
};

export const SFX_THROTTLE_MS: Readonly<Record<AudioCue, number>> = {
  select: 70,
  confirm: 90,
  reject: 120,
  event: 200,
  diplomacy: 200,
  move: 150,
  "attack-melee": 150,
  "attack-ranged": 150,
  "attack-fire": 180,
  "status-debuff": 180,
  "status-buff": 180,
  attack: 150,
  "enemy-start": 200,
  "enemy-march": 160,
  "enemy-response": 160,
  "enemy-end": 200,
  "result-positive": 360,
  "result-negative": 360,
  "decision-request": 360,
  "battle-victory": 360,
  "battle-defeat": 360,
  "city-captured": 360,
  "city-lost": 360,

};

const SFX_CATEGORY_COOLDOWN_MS: Readonly<Record<SfxCategory, number>> = {
  ui: 45,
  combat: 95,
  strategic: 140,
};

const BGM_LEGACY_FILES: Readonly<Record<BgmSlot, string>> = {
  title: "title.mp3",
  "strategy-peace": "strategy.mp3",
  "strategy-tension": "strategy.mp3",
  diplomacy: "diplomacy.mp3",
  "battle-field": "battle.mp3",
  "battle-siege": "battle.mp3",
  victory: "victory.mp3",
  defeat: "defeat.mp3",
};

const SFX_LEGACY_FILES: Readonly<Record<SfxSlot, string>> = {
  select: "select.mp3",
  confirm: "confirm.mp3",
  reject: "reject.mp3",
  move: "move.mp3",
  "attack-melee": "attack.mp3",
  "attack-ranged": "attack.mp3",
  "attack-fire": "attack.mp3",
  "status-debuff": "event.mp3",
  "status-buff": "confirm.mp3",
  event: "event.mp3",
  diplomacy: "confirm.mp3",
  "result-positive": "sfx/result-positive.mp3",
  "result-negative": "sfx/result-negative.mp3",
  "decision-request": "sfx/decision-request.mp3",
  "battle-victory": "sfx/battle-victory.mp3",
  "battle-defeat": "sfx/battle-defeat.mp3",
  "city-captured": "sfx/city-captured.mp3",
  "city-lost": "sfx/city-lost.mp3",

};

/** Maps legacy music mode aliases onto the canonical 8-slot BGM set. */
export function normalizeBgmSlot(mode: MusicMode): BgmSlot {
  if (mode === "strategy") return "strategy-peace";
  if (mode === "battle") return "battle-field";
  return mode;
}

/** Maps legacy or semantic audio cues onto the curated SFX slot set. */
export function resolveSfxSlot(cue: AudioCue): SfxSlot {
  switch (cue) {
    case "attack":
    case "enemy-response":
      return "attack-melee";
    case "enemy-start":
      return "event";
    case "enemy-march":
      return "move";
    case "enemy-end":
      return "confirm";
    default:
      return cue;
  }
}

/** Classifies each SFX slot for polyphony limits, speed throttling, and pitch jitter. */
export function sfxCategory(slot: SfxSlot): SfxCategory {
  if (slot === "select" || slot === "confirm" || slot === "reject") return "ui";
  if (slot === "move" || slot.startsWith("attack-") || slot.startsWith("status-")) return "combat";
  return "strategic";
}

/** Computes minimum per-cue cooldown adjusted for high-speed automatic turns (x4/x8). */
export function effectiveSfxThrottleMs(cue: AudioCue, speed: TurnSpeed = "x2"): number {
  const base = SFX_THROTTLE_MS[cue];
  const category = sfxCategory(resolveSfxSlot(cue));
  if (speed === "x8") {
    if (category === "combat") return Math.max(base, 260);
    if (category === "strategic") return Math.max(base, 260);
  } else if (speed === "x4" && category === "combat") {
    return Math.max(base, 200);
  }
  return base;
}

export interface SoundPlaybackGate {
  readonly speed?: TurnSpeed;
  readonly lastCategoryPlayedAt?: ReadonlyMap<SfxCategory, number>;
  readonly activeVoices?: number;
  readonly activeCategoryVoices?: ReadonlyMap<SfxCategory, number>;
}

/** Checks whether a sound effect passes per-slot cooldown, speed throttling, and polyphony caps. */
export function canPlaySound(
  sound: AudioCue,
  nowMs: number,
  lastPlayedAt: ReadonlyMap<AudioCue, number>,
  gate: SoundPlaybackGate = {},
): boolean {
  const slot = resolveSfxSlot(sound);
  const category = sfxCategory(slot);
  const speed = gate.speed ?? "x2";
  const previous = lastPlayedAt.get(sound) ?? (slot === sound ? undefined : lastPlayedAt.get(slot));
  if (previous !== undefined && nowMs - previous < effectiveSfxThrottleMs(sound, speed)) return false;

  if (gate.lastCategoryPlayedAt !== undefined) {
    const previousCategory = gate.lastCategoryPlayedAt.get(category);
    const categoryGap = speed === "x8" && category === "combat"
      ? 180
      : speed === "x4" && category === "combat"
        ? 135
        : SFX_CATEGORY_COOLDOWN_MS[category];
    if (previousCategory !== undefined && nowMs - previousCategory < categoryGap) return false;
  }

  if (gate.activeVoices !== undefined && gate.activeVoices >= SFX_MAX_POLYPHONY) return false;
  if (gate.activeCategoryVoices !== undefined) {
    const categoryVoices = gate.activeCategoryVoices.get(category) ?? 0;
    if (categoryVoices >= SFX_CATEGORY_POLYPHONY[category]) return false;
  }
  return true;
}

/** Applies subtle pitch jitter (±4%) to repetitive combat/movement SFX while keeping UI cues pure. */
export function nextSfxPitchRate(slot: SfxSlot, randomSample: number): number {
  if (sfxCategory(slot) !== "combat") return 1;
  const clamped = Number.isFinite(randomSample) ? Math.max(0, Math.min(1, randomSample)) : 0.5;
  return 1 + (clamped * 2 - 1) * SFX_PITCH_VARIATION;
}

export interface BgmSelectionContext {
  readonly showTitle: boolean;
  readonly pageMode: "game" | "audit";
  readonly viewMode: string;
  readonly state: GameState | null;
}

const DECISIVE_BATTLE_TROOP_THRESHOLD = 12_000;

/** Selects the contextual BGM slot modeled after SanGuo V moods. */
export function selectBgmSlot(context: BgmSelectionContext): BgmSlot {
  const { showTitle, pageMode, viewMode, state } = context;
  if (showTitle || state === null) return "title";
  if (pageMode !== "game") return "strategy-peace";
  if (state.phase === "ended") {
    return state.campaignOutcome?.result === "victory" ? "victory" : "defeat";
  }
  if (state.phase === "battle" && state.battle !== null) {
    const battle = state.battle;
    const defenderFaction = state.factions[battle.defenderFactionId];
    const isCapitalDefense = defenderFaction?.capitalCityId === battle.targetCityId;
    const isFortressMap = battle.formation?.kind === "fortress";
    const totalTroops = Object.values(battle.units).reduce((sum, unit) => sum + Math.max(0, unit.troops), 0);
    return isCapitalDefense || isFortressMap || totalTroops >= DECISIVE_BATTLE_TROOP_THRESHOLD
      ? "battle-siege"
      : "battle-field";
  }
  if (viewMode === "diplomacy") return "diplomacy";

  const playerCities = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId);
  if (playerCities.length <= 1) return "strategy-tension";
  const hasHostileFrontier = playerCities.some((city) =>
    city.adjacentCityIds.some((neighborId) => {
      const neighbor = state.cities[neighborId];
      if (neighbor === undefined || neighbor.factionId === state.playerFactionId || neighbor.factionId === null) return false;
      const relation = state.diplomacy.find((rel) =>
        (rel.factionA === state.playerFactionId && rel.factionB === neighbor.factionId)
        || (rel.factionB === state.playerFactionId && rel.factionA === neighbor.factionId),
      )?.status;
      return relation === undefined || relation === "hostile";
    }),
  );
  return hasHostileFrontier ? "strategy-tension" : "strategy-peace";
}

export interface AudioManifestEntry {
  readonly file: string;
  readonly title?: string | undefined;
  readonly author?: string | undefined;
  readonly sourceUrl?: string | undefined;
  readonly license?: string | undefined;
  readonly edited?: boolean | undefined;
  readonly editNote?: string | undefined;
}

export interface AudioManifest {
  readonly version: number;
  readonly bgm: Readonly<Partial<Record<BgmSlot, AudioManifestEntry>>>;
  readonly sfx: Readonly<Partial<Record<SfxSlot, AudioManifestEntry>>>;
}

export interface CustomBgmEntry {
  readonly file: string;
  readonly label?: string | undefined;
  readonly format?: string | undefined;
  readonly originalFile?: string | undefined;
  readonly updatedAt?: string | undefined;
}

export interface CustomAudioManifest {
  readonly version: number;
  readonly bgm: Readonly<Partial<Record<BgmSlot, CustomBgmEntry>>>;
}

export interface AudioFormatProbe {
  canPlayType(type: string): string;
}

export interface TrackCandidate {
  readonly source: "custom" | "local" | "default" | "fallback";
  readonly url: string;
  readonly slot: string;
  readonly file: string;
  readonly title: string;
  readonly author?: string | undefined;
  readonly license?: string | undefined;
  readonly sourceUrl?: string | undefined;
}

export interface ActiveTrackSnapshot {
  readonly slot: BgmSlot;
  readonly source: TrackCandidate["source"];
  readonly title: string;
  readonly file: string;
  readonly author?: string | undefined;
  readonly license?: string | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isSafeRelativeAudioFile(file: string): boolean {
  return file.length > 0 && !file.startsWith("/") && !file.includes("..") && !/^[a-z]+:/i.test(file);
}

function parseManifestEntry(raw: unknown): AudioManifestEntry | null {
  if (!isPlainRecord(raw)) return null;
  const file = readOptionalString(raw.file);
  if (file === undefined || !isSafeRelativeAudioFile(file)) return null;
  return {
    file,
    title: readOptionalString(raw.title),
    author: readOptionalString(raw.author),
    sourceUrl: readOptionalString(raw.sourceUrl),
    license: readOptionalString(raw.license),
    edited: typeof raw.edited === "boolean" ? raw.edited : undefined,
    editNote: readOptionalString(raw.editNote),
  };
}

/** Validates and parses the bundled default `audio-manifest.json` payload. */
export function parseAudioManifest(raw: unknown): AudioManifest | null {
  if (!isPlainRecord(raw)) return null;
  const bgm: Partial<Record<BgmSlot, AudioManifestEntry>> = {};
  const sfx: Partial<Record<SfxSlot, AudioManifestEntry>> = {};
  if (isPlainRecord(raw.bgm)) {
    for (const slot of BGM_SLOTS) {
      const entry = parseManifestEntry(raw.bgm[slot]);
      if (entry !== null) bgm[slot] = entry;
    }
  }
  if (isPlainRecord(raw.sfx)) {
    for (const slot of SFX_SLOTS) {
      const entry = parseManifestEntry(raw.sfx[slot]);
      if (entry !== null) sfx[slot] = entry;
    }
  }
  return {
    version: typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : 1,
    bgm,
    sfx,
  };
}

/** Validates and parses the optional BYOM `custom-audio-manifest.json` override file. */
export function parseCustomAudioManifest(raw: unknown): CustomAudioManifest | null {
  if (!isPlainRecord(raw)) return null;
  const bgm: Partial<Record<BgmSlot, CustomBgmEntry>> = {};
  if (isPlainRecord(raw.bgm)) {
    for (const slot of BGM_SLOTS) {
      const item = raw.bgm[slot];
      if (!isPlainRecord(item)) continue;
      const file = readOptionalString(item.file);
      if (file === undefined || !isSafeRelativeAudioFile(file)) continue;
      bgm[slot] = {
        file,
        label: readOptionalString(item.label),
        format: readOptionalString(item.format),
        originalFile: readOptionalString(item.originalFile),
        updatedAt: readOptionalString(item.updatedAt),
      };
    }
  }
  return {
    version: typeof raw.version === "number" && Number.isFinite(raw.version) ? raw.version : 1,
    bgm,
  };
}

const FORMAT_MIME_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  mp3: ["audio/mpeg", "audio/mp3"],
  wav: ["audio/wav", 'audio/wav; codecs="1"'],
  ogg: ['audio/ogg; codecs="vorbis"', "audio/ogg"],
  m4a: ["audio/mp4", "audio/aac"],
  aac: ["audio/aac", "audio/mp4"],
  flac: ["audio/flac"],
  webm: ['audio/webm; codecs="opus"', "audio/webm"],
};

/** Checks whether the runtime audio element/WebView reports support for a custom file format. */
export function canPlayAudioFormat(fileOrFormat: string, probe?: AudioFormatProbe | null): boolean {
  const normalized = fileOrFormat.trim().toLowerCase();
  const ext = normalized.includes(".") ? normalized.split(".").pop() ?? "" : normalized;
  const mimes = FORMAT_MIME_CANDIDATES[ext];
  if (mimes === undefined) return false;
  if (probe == null) return ext === "mp3" || ext === "wav" || ext === "ogg";
  return mimes.some((mime) => probe.canPlayType(mime) !== "");
}

function joinAudioPath(baseUrl: string, relativePath: string): string {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${normalizedBase}audio/${relativePath}`;
}

/** Builds ordered BGM track candidates: BYOM custom override -> bundled manifest -> legacy fallback. */
export function resolveBgmCandidates(
  slot: BgmSlot,
  baseUrl: string,
  defaultManifest: AudioManifest | null,
  customManifest: CustomAudioManifest | null,
  probe?: AudioFormatProbe | null,
  legacyLocalUrl?: string,
): readonly TrackCandidate[] {
  const candidates: TrackCandidate[] = [];
  const seenUrls = new Set<string>();
  const push = (candidate: TrackCandidate) => {
    if (seenUrls.has(candidate.url)) return;
    seenUrls.add(candidate.url);
    candidates.push(candidate);
  };

  const custom = customManifest?.bgm[slot];
  if (custom !== undefined && canPlayAudioFormat(custom.format ?? custom.file, probe)) {
    const relative = custom.file.startsWith("custom/") ? custom.file : `custom/${custom.file}`;
    push({
      source: "custom",
      url: joinAudioPath(baseUrl, relative),
      slot,
      file: custom.file,
      title: custom.label ?? custom.file,
      license: "사용자 지정(BYOM)",
    });
  }

  if (legacyLocalUrl !== undefined) {
    push({
      source: "local",
      url: legacyLocalUrl,
      slot,
      file: legacyLocalUrl.split("/").pop() ?? legacyLocalUrl,
      title: slot,
      license: "로컬 음원",
    });
  }

  const bundled = defaultManifest?.bgm[slot];
  if (bundled !== undefined) {
    push({
      source: "default",
      url: joinAudioPath(baseUrl, bundled.file),
      slot,
      file: bundled.file,
      title: bundled.title ?? slot,
      author: bundled.author,
      license: bundled.license,
      sourceUrl: bundled.sourceUrl,
    });
  }

  push({
    source: "fallback",
    url: joinAudioPath(baseUrl, `${slot}.mp3`),
    slot,
    file: `${slot}.mp3`,
    title: slot,
  });

  const legacyFile = BGM_LEGACY_FILES[slot];
  push({
    source: "fallback",
    url: joinAudioPath(baseUrl, legacyFile),
    slot,
    file: legacyFile,
    title: slot,
  });

  return candidates;
}

/** Builds ordered SFX track candidates: bundled manifest -> canonical slot mp3 -> legacy fallback. */
export function resolveSfxCandidates(
  cue: AudioCue,
  baseUrl: string,
  defaultManifest: AudioManifest | null,
): readonly TrackCandidate[] {
  const slot = resolveSfxSlot(cue);
  const candidates: TrackCandidate[] = [];
  const seenUrls = new Set<string>();
  const push = (candidate: TrackCandidate) => {
    if (seenUrls.has(candidate.url)) return;
    seenUrls.add(candidate.url);
    candidates.push(candidate);
  };

  const bundled = defaultManifest?.sfx[slot];
  if (bundled !== undefined) {
    push({
      source: "default",
      url: joinAudioPath(baseUrl, bundled.file),
      slot,
      file: bundled.file,
      title: bundled.title ?? slot,
      author: bundled.author,
      license: bundled.license,
      sourceUrl: bundled.sourceUrl,
    });
  }

  if (cue !== slot) {
    push({
      source: "fallback",
      url: joinAudioPath(baseUrl, `${cue}.mp3`),
      slot,
      file: `${cue}.mp3`,
      title: cue,
    });
  }

  push({
    source: "fallback",
    url: joinAudioPath(baseUrl, `${slot}.mp3`),
    slot,
    file: `${slot}.mp3`,
    title: slot,
  });

  const legacyFile = SFX_LEGACY_FILES[slot];
  push({
    source: "fallback",
    url: joinAudioPath(baseUrl, legacyFile),
    slot,
    file: legacyFile,
    title: slot,
  });

  return candidates;
}

const localMusic = typeof import.meta.glob === "function"
  ? import.meta.glob<string>("./audio-local/*.mp3", { eager: true, import: "default", query: "?url" })
  : {};
const battleMusic = localMusic["./audio-local/echoes_of_lumen-battle-cinematic-heroic-orchestra-586988.mp3"];
const nonBattleMusic = localMusic["./audio-local/nastelbom-asian-asian-china-chinese-music-452940.mp3"];

interface PlayingTrack {
  readonly startedAt: number;
  readonly offset: number;
  readonly mode: BgmSlot;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly snapshot: ActiveTrackSnapshot;
}

export class CampaignAudio {
  private context: AudioContext | null = null;
  private musicOutput: GainNode | null = null;
  private effectsOutput: GainNode | null = null;
  private readonly buffers = new Map<string, Promise<{ readonly buffer: AudioBuffer; readonly candidate: TrackCandidate }>>();
  private readonly lastPlayedAt = new Map<AudioCue, number>();
  private readonly lastCategoryPlayedAt = new Map<SfxCategory, number>();
  private readonly activeCategoryVoices = new Map<SfxCategory, number>();
  private readonly fadingTracks = new Set<PlayingTrack>();
  private readonly musicOffsets = new Map<BgmSlot, number>();
  private musicTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();
  private activeVoices = 0;
  private current: PlayingTrack | null = null;
  private loading: BgmSlot | null = null;
  private ended: BgmSlot | null = null;
  private mode: BgmSlot = nonBattleMusic === undefined ? "title" : "strategy-peace";
  private settings = defaultSettings;
  private gesture = 0;
  private consumedGesture = -1;
  private defaultManifestPromise: Promise<AudioManifest | null> | null = null;
  private customManifestPromise: Promise<CustomAudioManifest | null> | null = null;
  private activeSnapshot: ActiveTrackSnapshot | null = null;
  private formatProbe: AudioFormatProbe | null | undefined = undefined;

  constructor(
    private readonly now: () => number = () => globalThis.performance?.now() ?? Date.now(),
    private readonly random: () => number = () => Math.random(),
  ) {}

  private baseUrl(): string {
    return typeof import.meta.env?.BASE_URL === "string" ? import.meta.env.BASE_URL : "/";
  }

  private getFormatProbe(): AudioFormatProbe | null {
    if (this.formatProbe !== undefined) return this.formatProbe;
    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      this.formatProbe = null;
      return null;
    }
    try {
      this.formatProbe = document.createElement("audio");
    } catch {
      this.formatProbe = null;
    }
    return this.formatProbe;
  }

  private async fetchManifestJson(url: string): Promise<unknown> {
    if (typeof fetch !== "function") return null;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  private loadDefaultManifest(): Promise<AudioManifest | null> {
    if (this.defaultManifestPromise === null) {
      this.defaultManifestPromise = this.fetchManifestJson(joinAudioPath(this.baseUrl(), "audio-manifest.json"))
        .then((raw) => parseAudioManifest(raw))
        .catch(() => null);
    }
    return this.defaultManifestPromise;
  }

  private loadCustomManifest(): Promise<CustomAudioManifest | null> {
    if (this.customManifestPromise === null) {
      this.customManifestPromise = this.fetchManifestJson(joinAudioPath(this.baseUrl(), "custom/custom-audio-manifest.json"))
        .then((raw) => parseCustomAudioManifest(raw))
        .catch(() => null);
    }
    return this.customManifestPromise;
  }

  /** Reloads optional BYOM overrides and clears cached buffers when user files change. */
  public reloadManifests(): void {
    this.customManifestPromise = null;
    this.buffers.clear();
    this.refreshMusic();
  }

  public getTrackSnapshot(): ActiveTrackSnapshot | null {
    return this.activeSnapshot;
  }

  public subscribeTrackSnapshot(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private publishSnapshot(snapshot: ActiveTrackSnapshot | null): void {
    this.activeSnapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  private async decodeCandidates(
    context: AudioContext,
    cacheKey: string,
    loadCandidates: () => Promise<readonly TrackCandidate[]>,
  ): Promise<{ readonly buffer: AudioBuffer; readonly candidate: TrackCandidate }> {
    const cached = this.buffers.get(cacheKey);
    if (cached !== undefined) return cached;

    const request = loadCandidates().then(async (candidates) => {
      for (const candidate of candidates) {
        try {
          const response = await fetch(candidate.url);
          if (!response.ok) continue;
          const data = await response.arrayBuffer();
          const buffer = await context.decodeAudioData(data);
          return { buffer, candidate };
        } catch {
          // Try the next fallback candidate cleanly without surfacing an unhandled rejection.
        }
      }
      throw new Error(`Audio track '${cacheKey}' is unavailable.`);
    }).catch((error: unknown) => {
      if (this.buffers.get(cacheKey) === request) this.buffers.delete(cacheKey);
      throw error;
    });

    this.buffers.set(cacheKey, request);
    return request;
  }

  private bgmBuffer(context: AudioContext, slot: BgmSlot): Promise<{ readonly buffer: AudioBuffer; readonly candidate: TrackCandidate }> {
    return this.decodeCandidates(context, `bgm:${slot}`, async () => {
      const [defaultManifest, customManifest] = await Promise.all([
        this.loadDefaultManifest(),
        this.loadCustomManifest(),
      ]);
      const legacyLocalUrl = slot === "battle-field" || slot === "battle-siege"
        ? battleMusic
        : slot === "strategy-peace" || slot === "strategy-tension" || slot === "diplomacy" || slot === "title"
          ? nonBattleMusic
          : undefined;
      return resolveBgmCandidates(slot, this.baseUrl(), defaultManifest, customManifest, this.getFormatProbe(), legacyLocalUrl);
    });
  }

  private sfxBuffer(context: AudioContext, cue: AudioCue): Promise<{ readonly buffer: AudioBuffer; readonly candidate: TrackCandidate }> {
    return this.decodeCandidates(context, `sfx:${cue}`, async () => {
      const defaultManifest = await this.loadDefaultManifest();
      return resolveSfxCandidates(cue, this.baseUrl(), defaultManifest);
    });
  }

  public setSettings(settings: PresentationSettings): void {
    this.settings = settings;
    if (this.effectsOutput !== null) this.effectsOutput.gain.value = settings.effects && !settings.muted ? settings.effectsVolume : 0;
    if (this.musicOutput !== null) this.musicOutput.gain.value = settings.music && !settings.muted ? settings.musicVolume : 0;
    this.refreshMusic();
  }

  public setMode(mode: MusicMode): void {
    let slot = normalizeBgmSlot(mode);
    if (nonBattleMusic !== undefined && (slot === "title" || slot === "diplomacy")) slot = "strategy-peace";
    if (slot === this.mode) return;
    this.mode = slot;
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
        if (typeof context.createDynamicsCompressor === "function") {
          const limiter = context.createDynamicsCompressor();
          limiter.threshold.value = -12;
          limiter.knee.value = 0;
          limiter.ratio.value = 20;
          limiter.attack.value = 0.003;
          limiter.release.value = 0.15;
          this.effectsOutput.connect(limiter);
          limiter.connect(context.destination);
        } else {
          this.effectsOutput.connect(context.destination);
        }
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

  public play(sound: AudioCue): void {
    const context = this.context;
    const output = this.effectsOutput;
    if (context === null || output === null || (typeof document !== "undefined" && document.hidden)
      || this.settings.muted || !this.settings.effects || this.settings.effectsVolume === 0) return;
    const timestamp = this.now();
    if (!canPlaySound(sound, timestamp, this.lastPlayedAt, {
      speed: this.settings.speed,
      lastCategoryPlayedAt: this.lastCategoryPlayedAt,
      activeVoices: this.activeVoices,
      activeCategoryVoices: this.activeCategoryVoices,
    })) return;

    const slot = resolveSfxSlot(sound);
    const category = sfxCategory(slot);
    this.lastPlayedAt.set(sound, timestamp);
    this.lastPlayedAt.set(slot, timestamp);
    this.lastCategoryPlayedAt.set(category, timestamp);

    void this.sfxBuffer(context, sound).then(({ buffer }) => {
      if (this.context !== context || context.state !== "running" || (typeof document !== "undefined" && document.hidden)
        || this.settings.muted || !this.settings.effects) return;
      if (this.activeVoices >= SFX_MAX_POLYPHONY || (this.activeCategoryVoices.get(category) ?? 0) >= SFX_CATEGORY_POLYPHONY[category]) {
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      if (source.playbackRate !== undefined) {
        source.playbackRate.value = nextSfxPitchRate(slot, this.random());
      }
      source.connect(output);
      this.activeVoices += 1;
      this.activeCategoryVoices.set(category, (this.activeCategoryVoices.get(category) ?? 0) + 1);
      let released = false;
      const releaseVoice = () => {
        if (released) return;
        released = true;
        this.activeVoices = Math.max(0, this.activeVoices - 1);
        this.activeCategoryVoices.set(category, Math.max(0, (this.activeCategoryVoices.get(category) ?? 1) - 1));
        source.disconnect();
      };
      source.onended = releaseVoice;
      source.start();
    }).catch(() => undefined);
  }

  public visibilityChanged(): void {
    const context = this.context;
    if (context === null || context.state === "closed") return;
    const action = document.hidden ? context.suspend() : context.resume();
    void action.then(() => this.refreshMusic()).catch(() => undefined);
  }

  private fadeOutTrack(track: PlayingTrack, now: number, fadeSeconds: number): void {
    this.fadingTracks.add(track);
    track.gain.gain.cancelScheduledValues(now);
    track.gain.gain.setValueAtTime(track.gain.gain.value, now);
    track.gain.gain.linearRampToValueAtTime(0, now + fadeSeconds);
    try {
      track.source.stop(now + fadeSeconds);
    } catch {
      this.fadingTracks.delete(track);
    }
  }

  private refreshMusic(): void {
    clearTimeout(this.musicTimer);
    this.musicTimer = undefined;
    const context = this.context;
    const output = this.musicOutput;
    const mode = this.mode;
    const hidden = typeof document !== "undefined" && document.hidden;
    if (context === null || output === null || context.state !== "running" || hidden
      || this.settings.muted || !this.settings.music || this.settings.musicVolume === 0 || this.current?.mode === mode
      || this.loading === mode || this.ended === mode) return;
    const current = this.current;
    if (current !== null && current.mode !== "title" && current.source.loop
      && mode !== "title" && mode !== "victory" && mode !== "defeat") {
      const wait = BGM_MIN_DWELL_MS - (context.currentTime - current.startedAt) * 1_000;
      if (wait > 0) {
        this.musicTimer = setTimeout(() => this.refreshMusic(), wait);
        return;
      }
    }
    this.loading = mode;
    void this.bgmBuffer(context, mode).then(({ buffer, candidate }) => {
      const stillHidden = typeof document !== "undefined" && document.hidden;
      if (this.context !== context || this.mode !== mode || this.current?.mode === mode || !this.settings.music || this.settings.muted || stillHidden) return;
      const previous = this.current;
      const fadeSeconds = previous !== null ? BGM_CROSSFADE_SECONDS : BGM_INITIAL_FADE_SECONDS;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      source.loop = mode !== "victory" && mode !== "defeat";
      source.connect(gain);
      gain.connect(output);
      const now = context.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + fadeSeconds);
      const snapshot: ActiveTrackSnapshot = {
        slot: mode,
        source: candidate.source,
        title: candidate.title,
        file: candidate.file,
        author: candidate.author,
        license: candidate.license,
      };
      const offset = source.loop ? (this.musicOffsets.get(mode) ?? 0) : 0;
      const playing: PlayingTrack = { mode, source, gain, snapshot, startedAt: now, offset };
      this.current = playing;
      this.publishSnapshot(snapshot);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        this.fadingTracks.delete(playing);
        if (this.current === playing) {
          this.current = null;
          this.ended = mode;
        }
      };
      source.start(0, offset);
      if (previous !== null) {
        const duration = previous.source.buffer?.duration ?? 0;
        if (previous.source.loop && duration > 0) {
          this.musicOffsets.set(previous.mode, (previous.offset + now - previous.startedAt) % duration);
        }
        this.fadeOutTrack(previous, now, fadeSeconds);
      }
    }).catch(() => undefined).finally(() => {
      if (this.loading === mode) this.loading = null;
    });
  }

  public stop(): void {
    clearTimeout(this.musicTimer);
    this.musicTimer = undefined;
    this.musicOffsets.clear();
    const context = this.context;
    this.context = null;
    if (context !== null && context.state !== "closed") void context.close().catch(() => undefined);
    this.buffers.clear();
    this.fadingTracks.clear();
    this.activeVoices = 0;
    this.activeCategoryVoices.clear();
    this.current = null;
    this.loading = null;
    this.ended = null;
    this.publishSnapshot(null);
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
    case "supportRequested":
    case "supportAccepted":
    case "supportRejected":
    case "supportFulfilled":
    case "supportExpired":
    case "supportCancelled":
      return [state.factions[event.requesterFactionId]?.capitalCityId, state.factions[event.providerFactionId]?.capitalCityId]
        .flatMap((id) => id == null ? [] : [[id, "diplomacy"] as const]);
    case "cooperationRequested":
      return [...[state.factions[event.requesterFactionId]?.capitalCityId, state.factions[event.providerFactionId]?.capitalCityId], event.requesterTargetCityId]
        .filter((id): id is CityId => id != null).map((id) => [id, "diplomacy"] as const);
    case "cooperationAccepted":
      return [...[state.factions[event.requesterFactionId]?.capitalCityId, state.factions[event.providerFactionId]?.capitalCityId], event.providerTargetCityId]
        .filter((id): id is CityId => id != null).map((id) => [id, "diplomacy"] as const);
    case "cooperationRejected":
    case "cooperationFulfilled":
    case "cooperationExpired":
    case "cooperationCancelled":
      return [state.factions[event.requesterFactionId]?.capitalCityId, state.factions[event.providerFactionId]?.capitalCityId]
        .flatMap((id) => id == null ? [] : [[id, "diplomacy"] as const]);
    case "battleStarted":
    case "battleResolved":
      return [[event.targetCityId, "battle"]];
    default:
      return [];
  }
}

/** Maps a player command to its primary immediate sound effect slot. */
export function commandSound(command: GameCommand, events?: readonly DomainEvent[]): Sound {
  switch (command.type) {
    case "moveBattleUnit":
      return "move";
    case "attackBattleUnit": {
      const attack = events?.find((event): event is Extract<DomainEvent, { type: "battleAttackResolved" }> =>
        event.type === "battleAttackResolved");
      return attack?.ranged ? "attack-ranged" : "attack-melee";
    }
    case "useBattleTactic":
      return command.tactic === "fire"
        ? "attack-fire"
        : command.tactic === "confuse"
          ? "status-debuff"
          : "status-buff";
    case "negotiate":
    case "breakAlliance":
    case "declareHostility":
    case "requestSupport":
    case "respondSupport":
    case "fulfillSupport":
    case "cancelSupport":
    case "requestCooperation":
    case "respondCooperation":
    case "cancelCooperation":
      return "diplomacy";
    default:
      return "confirm";
  }
}

/** Derives fine-grained SFX cues from committed domain events (battle attacks, tactics, diplomacy, campaign events). */
export function extractEventSfxCues(events: readonly DomainEvent[], player?: FactionId): readonly SfxSlot[] {
  const cues: SfxSlot[] = [];
  const pushUnique = (slot: SfxSlot) => {
    if (!cues.includes(slot)) cues.push(slot);
  };
  for (const event of events) {
    switch (event.type) {
      case "battleAttackResolved":
        pushUnique(event.ranged ? "attack-ranged" : "attack-melee");
        break;
      case "battleTacticResolved":
        if (event.tactic === "fire") {
          pushUnique(event.success ? "attack-fire" : "result-negative");
        } else if (event.tactic === "confuse") {
          pushUnique(event.success ? "status-debuff" : "result-negative");
        } else {
          pushUnique(event.success ? "status-buff" : "result-negative");
        }
        break;
      case "battleUnitMoved":
        pushUnique("move");
        break;
      case "diplomacySucceeded":
      case "allianceCancelled":
      case "hostilityDeclared":
        pushUnique("diplomacy");
        break;
      case "supportRequested":
      case "supportAccepted":
      case "supportFulfilled":
      case "supportCancelled":
      case "cooperationRequested":
      case "cooperationAccepted":
      case "cooperationFulfilled":
      case "cooperationCancelled":
        pushUnique("diplomacy");
        break;
      case "cooperationRejected":
        if (player === undefined || player === event.providerFactionId) pushUnique("result-negative");
        break;
      case "cooperationExpired":
        pushUnique(player !== undefined && event.missingFactionIds.includes(player) ? "result-negative" : "diplomacy");
        break;
      case "supportRejected":
        if (player === undefined || player === event.providerFactionId) pushUnique("result-negative");
        break;
      case "supportExpired":
        pushUnique(event.reputationCost > 0 && (player === undefined || player === event.providerFactionId)
          ? "result-negative" : "diplomacy");
        break;
      case "diplomacyFailed":
        if (player === undefined || player === event.factionId) pushUnique("result-negative");
        break;
      case "advisorDecisionProposed":
        pushUnique("decision-request");
        break;
      case "battleResolved":
        if (player === event.winnerFactionId && event.cause !== "timeLimit") pushUnique("battle-victory");
        if (player === event.loserFactionId && event.cause !== "timeLimit") pushUnique("battle-defeat");
        break;
      case "cityCaptured":
        if (player === event.newFactionId) pushUnique("city-captured");
        if (player === event.previousFactionId) pushUnique("city-lost");
        break;
      case "generalFateResolved":
        if (event.fate === "captured") {
          if (player === event.winnerFactionId) pushUnique("result-positive");
          if (player === event.factionId) pushUnique("result-negative");
        }
        break;
      case "prisonerResolved":
        pushUnique(event.success ? "result-positive" : "result-negative");
        break;
      case "factionEliminated":
        pushUnique(player === event.factionId ? "result-negative" : "event");
        break;
      case "eventTriggered":
      case "quarterlyBriefed":
        pushUnique("event");
        break;
      default:
        break;
    }
  }
  return cues;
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
      || event.type === "cityDevelopmentImproved" || event.type === "cityCommerceImproved" || event.type === "cityIrrigationImproved"
      || event.type === "cityStabilized");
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
    const battleSound: AudioCue | null = attack?.type === "battleAttackResolved"
      ? (attack.ranged ? "attack-ranged" : "attack-melee")
      : attack?.type === "battleTacticResolved"
        ? (attack.tactic === "fire"
          ? (attack.success ? "attack-fire" : "reject")
          : attack.tactic === "confuse"
            ? (attack.success ? "status-debuff" : "reject")
            : (attack.success ? "status-buff" : "reject"))
        : null;
    return { factionId, group: `${active.id}:${active.round}:${factionId}`, label: `${faction} · ${label}`,
      sound: battleSound, duration: attack !== undefined ? 240 : move !== undefined ? 140 : defeated !== undefined ? 240 : 0,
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

function describeDomesticEvent(event: DomainEvent, state: GameState): {
  readonly cityId: CityId;
  readonly factionId: FactionId;
  readonly actionSummary: string;
  readonly badgeSummary: string;
} | null {
  switch (event.type) {
    case "cityDevelopmentImproved": {
      const gain = event.newDevelopment - event.previousDevelopment;
      const label = (state.realmEconomyRulesVersion ?? 0) >= 2 ? "농업" : "도시 개발";
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `${label} +${gain}`, badgeSummary: `${label} +${gain}` };
    }
    case "cityCommerceImproved": {
      const gain = event.newCommerce - event.previousCommerce;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `상업 확충 +${gain}`, badgeSummary: `상업 확충 +${gain}` };
    }
    case "cityIrrigationImproved": {
      const gain = event.newIrrigation - event.previousIrrigation;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `치수 정비 +${gain}`, badgeSummary: `치수 정비 +${gain}` };
    }
    case "cityStabilized": {
      const gain = event.newMorale - event.previousMorale;
      return { cityId: event.cityId, factionId: event.factionId, actionSummary: `민심 안정 +${gain}`, badgeSummary: `민심 +${gain}` };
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
    : command.type === "approveStrategyPolicy" || command.type === "delegateRemaining" || command.type === "delegatedAction" || command.type === "executeAdvisorOrder"
      ? "advisor"
      : "manual";
  const raw = events.flatMap((event) => {
    const info = describeDomesticEvent(event, after);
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
