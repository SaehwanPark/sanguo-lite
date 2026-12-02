import { constants } from "node:fs";
import { copyFile, mkdir, open, readdir, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

export const BGM_SLOT_DEFS = [
  { id: "title", label: "타이틀 · 캠페인 선택", mood: "장엄하고 서사적인 오프닝" },
  { id: "strategy-peace", label: "전략 · 평온 내정", mood: "평온하고 유유한 내정·봄/여름" },
  { id: "strategy-tension", label: "전략 · 전운 대치", mood: "인접 적대·전선 대치·위기" },
  { id: "diplomacy", label: "외교 · 국운 결재", mood: "차분하고 격식 있는 궁정·외교" },
  { id: "battle-field", label: "전투 · 야전", mood: "호쾌하고 박진감 있는 일반 야전" },
  { id: "battle-siege", label: "전투 · 공성·결전", mood: "비장하고 장렬한 공성·수도 방어" },
  { id: "victory", label: "결산 · 승리", mood: "짧고 여운이 명확한 승전보" },
  { id: "defeat", label: "결산 · 패배", mood: "침착하고 비장한 패배 테마" },
];

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([".mp3", ".ogg", ".wav"]);
export const CUSTOM_MANIFEST_FILENAME = "custom-audio-manifest.json";

export const PIXABAY_TRACKS = [
  {
    option: "--battle",
    slot: "battle-field",
    label: "전투 음악 · Battle Cinematic Heroic Orchestra",
    url: "https://pixabay.com/music/orchestral-battle-cinematic-heroic-orchestra-586988/",
    filename: "echoes_of_lumen-battle-cinematic-heroic-orchestra-586988.mp3",
  },
  {
    option: "--non-battle",
    slot: "strategy-peace",
    label: "비전투 음악 · Asian - Asian China Chinese Music",
    url: "https://pixabay.com/music/china-asian-asian-china-chinese-music-452940/",
    filename: "nastelbom-asian-asian-china-chinese-music-452940.mp3",
  },
];

/** Validates that a file exists and begins with a valid MP3, OGG Vorbis, or WAV header. */
export async function validateAudioFile(filePath, label = "음원 파일") {
  const details = await stat(filePath);
  if (!details.isFile()) throw new Error(`${label}: 파일이 아닙니다 (${filePath}).`);

  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
    throw new Error(`${label}: 지원하지 않는 형식입니다 (${ext || "없음"}). mp3, ogg, wav만 지원합니다.`);
  }
  if (details.size < 256) throw new Error(`${label}: 파일 크기가 너무 작습니다 (${details.size} bytes).`);

  const file = await open(filePath, "r");
  const header = Buffer.alloc(12);
  try {
    await file.read(header, 0, header.length, 0);
  } finally {
    await file.close();
  }

  if (ext === ".mp3") {
    const hasId3Header = header.toString("ascii", 0, 3) === "ID3";
    const hasMpegFrame = header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
    if (!hasId3Header && !hasMpegFrame) {
      throw new Error(`${label}: MP3 헤더(ID3 또는 MPEG 프레임)를 찾지 못했습니다 (${filePath}).`);
    }
  } else if (ext === ".ogg") {
    if (header.toString("ascii", 0, 4) !== "OggS") {
      throw new Error(`${label}: OGG(OggS) 헤더를 찾지 못했습니다 (${filePath}).`);
    }
  } else if (ext === ".wav") {
    if (header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error(`${label}: WAV(RIFF/WAVE) 헤더를 찾지 못했습니다 (${filePath}).`);
    }
  }

  return { ext: ext.slice(1), size: details.size };
}

/** Reads `custom-audio-manifest.json` safely, returning an empty manifest when absent or malformed. */
export async function loadCustomManifest(customDir) {
  const manifestPath = path.join(customDir, CUSTOM_MANIFEST_FILENAME);
  try {
    const raw = JSON.parse(await readFile(manifestPath, "utf8"));
    const bgm = {};
    if (raw && typeof raw === "object" && raw.bgm && typeof raw.bgm === "object") {
      for (const slot of BGM_SLOT_DEFS) {
        const entry = raw.bgm[slot.id];
        if (entry && typeof entry === "object" && typeof entry.file === "string" && entry.file.length > 0) {
          bgm[slot.id] = entry;
        }
      }
    }
    return { version: 1, bgm };
  } catch {
    return { version: 1, bgm: {} };
  }
}

/** Persists `custom-audio-manifest.json` cleanly inside the BYOM custom directory. */
export async function saveCustomManifest(customDir, manifest) {
  await mkdir(customDir, { recursive: true });
  const manifestPath = path.join(customDir, CUSTOM_MANIFEST_FILENAME);
  const payload = { version: 1, bgm: manifest.bgm ?? {} };
  await writeFile(manifestPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return manifestPath;
}

/** Checks whether `ffmpeg` is available on PATH for optional `.ogg` -> `.mp3` transcoding. */
export function detectFfmpeg() {
  return new Promise((resolve) => {
    const child = spawn("ffmpeg", ["-version"], { stdio: "ignore", windowsHide: true });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

function transcodeOggToMp3(sourcePath, targetPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ffmpeg",
      ["-y", "-hide_banner", "-loglevel", "error", "-i", sourcePath, "-c:a", "libmp3lame", "-b:a", "192k", targetPath],
      { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
    );
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
    });
  });
}

function sanitizeStem(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : "track";
}

async function removeUnreferencedCustomFile(customDir, manifest, filename) {
  if (!filename) return;
  const stillUsed = Object.values(manifest.bgm).some((entry) => entry?.file === filename);
  if (stillUsed) return;
  const candidate = path.join(customDir, path.basename(filename));
  try {
    await unlink(candidate);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

/**
 * Assigns a local audio file to a BYOM BGM slot, copying (or optionally transcoding `.ogg` -> `.mp3`)
 * into `customDir` and updating `custom-audio-manifest.json`.
 */
export async function assignCustomTrack({
  slot,
  sourcePath,
  customDir,
  convertOggToMp3 = false,
  transcoder = transcodeOggToMp3,
  now = () => new Date().toISOString(),
}) {
  if (!BGM_SLOT_DEFS.some((item) => item.id === slot)) {
    throw new Error(`알 수 없는 BGM 슬롯입니다: ${slot}`);
  }
  const resolvedSource = path.resolve(sourcePath);
  const { ext } = await validateAudioFile(resolvedSource, slot);
  await mkdir(customDir, { recursive: true });

  const manifest = await loadCustomManifest(customDir);
  const previousFile = manifest.bgm[slot]?.file;
  const stem = sanitizeStem(resolvedSource);
  const targetExt = ext === "ogg" && convertOggToMp3 ? "mp3" : ext;
  const targetFile = `${slot}--${stem}.${targetExt}`;
  const targetPath = path.join(customDir, targetFile);

  const sourceReal = await realpath(resolvedSource);
  let sameTarget = false;
  try {
    sameTarget = (await realpath(targetPath)) === sourceReal;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  if (!sameTarget) {
    if (ext === "ogg" && convertOggToMp3) {
      await transcoder(resolvedSource, targetPath);
    } else {
      await copyFile(resolvedSource, targetPath, 0);
    }
  }

  const nextManifest = {
    version: 1,
    bgm: {
      ...manifest.bgm,
      [slot]: {
        file: targetFile,
        label: path.basename(resolvedSource),
        format: targetExt,
        originalFile: path.basename(resolvedSource),
        updatedAt: now(),
      },
    },
  };
  await saveCustomManifest(customDir, nextManifest);
  if (previousFile && previousFile !== targetFile) {
    await removeUnreferencedCustomFile(customDir, nextManifest, previousFile);
  }
  return { slot, targetFile, targetPath, manifest: nextManifest };
}

/** Restores a single BGM slot back to the bundled CC-BY-4.0 track and removes unused custom files. */
export async function restoreCustomSlot({ slot, customDir }) {
  const manifest = await loadCustomManifest(customDir);
  const previous = manifest.bgm[slot];
  if (!previous) return { changed: false, manifest };
  const nextBgm = { ...manifest.bgm };
  delete nextBgm[slot];
  const nextManifest = { version: 1, bgm: nextBgm };
  await saveCustomManifest(customDir, nextManifest);
  await removeUnreferencedCustomFile(customDir, nextManifest, previous.file);
  return { changed: true, removedFile: previous.file, manifest: nextManifest };
}

/** Clears all BYOM custom overrides and deletes managed files under `customDir`. */
export async function restoreAllCustomSlots({ customDir }) {
  const manifest = await loadCustomManifest(customDir);
  const removed = [];
  const entries = Object.entries(manifest.bgm);
  const emptyManifest = { version: 1, bgm: {} };
  if (entries.length > 0) {
    await saveCustomManifest(customDir, emptyManifest);
    for (const [slot, entry] of entries) {
      if (entry?.file) {
        await removeUnreferencedCustomFile(customDir, emptyManifest, entry.file);
        removed.push({ slot, file: entry.file });
      }
    }
  }
  return { removed, manifest: emptyManifest };
}

/** Inspects custom manifest slots against disk so missing files are clearly surfaced. */
export async function describeSlotStatuses(customDir) {
  const manifest = await loadCustomManifest(customDir);
  const statuses = [];
  for (const def of BGM_SLOT_DEFS) {
    const custom = manifest.bgm[def.id];
    if (!custom) {
      statuses.push({ ...def, state: "default", badge: "[기본 CC-BY]", custom: null });
      continue;
    }
    const candidatePath = path.join(customDir, path.basename(custom.file));
    let exists = false;
    try {
      const info = await stat(candidatePath);
      exists = info.isFile() && info.size >= 256;
    } catch {
      exists = false;
    }
    const displayName = custom.label ?? custom.file;
    statuses.push({
      ...def,
      state: exists ? "custom" : "missing",
      badge: exists ? `[커스텀: ${displayName}]` : `[파일 누락→기본 폴백: ${displayName}]`,
      custom,
    });
  }
  return statuses;
}

/** Resolves a comfortable starting folder for the interactive file browser. */
export async function defaultBrowseDirectory(fallbackCwd = process.cwd()) {
  const home = os.homedir();
  const candidates = [
    path.join(home, "Music"),
    path.join(home, "Downloads"),
    home,
    fallbackCwd,
  ];
  for (const dir of candidates) {
    try {
      const info = await stat(dir);
      if (info.isDirectory()) return dir;
    } catch {
      // Try next directory.
    }
  }
  return fallbackCwd;
}

/** Lists subdirectories and supported audio files (`.mp3`, `.ogg`, `.wav`) in a directory. */
export async function listDirectoryEntries(dirPath) {
  const resolved = path.resolve(dirPath);
  const parent = path.dirname(resolved);
  const items = [];
  if (parent !== resolved) {
    items.push({ name: ".. (상위 폴더)", path: parent, kind: "parent", size: 0 });
  }
  const dirents = await readdir(resolved, { withFileTypes: true });
  const dirs = [];
  const files = [];
  for (const dirent of dirents) {
    if (dirent.name.startsWith(".")) continue;
    const fullPath = path.join(resolved, dirent.name);
    if (dirent.isDirectory()) {
      dirs.push({ name: `${dirent.name}/`, path: fullPath, kind: "dir", size: 0 });
    } else if (dirent.isFile() && SUPPORTED_AUDIO_EXTENSIONS.has(path.extname(dirent.name).toLowerCase())) {
      let size = 0;
      try {
        size = (await stat(fullPath)).size;
      } catch {
        size = 0;
      }
      files.push({ name: dirent.name, path: fullPath, kind: "audio", ext: path.extname(dirent.name).toLowerCase(), size });
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, "ko"));
  files.sort((a, b) => a.name.localeCompare(b.name, "ko"));
  return [...items, ...dirs, ...files];
}

/** Parses raw stdin bytes into semantic TUI navigation actions. */
export function parseKeyInput(chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
  if (text === "\u0003") return "quit";
  if (text === "\u001b[A" || text === "k") return "up";
  if (text === "\u001b[B" || text === "j") return "down";
  if (text === "\u001b[5~") return "pageUp";
  if (text === "\u001b[6~") return "pageDown";
  if (text === "\u001b[H" || text === "\u001b[1~") return "home";
  if (text === "\u001b[F" || text === "\u001b[4~") return "end";
  if (text === "\r" || text === "\n") return "enter";
  if (text === "\u001b" || text === "q" || text === "Q") return "back";
  if (text === "\u007f" || text === "\b") return "parent";
  if (text === "r" || text === "R") return "restore";
  if (text === "a" || text === "A") return "restoreAll";
  if (text === "p" || text === "P") return "pixabay";
  return null;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Builds dashboard menu rows combining the 8 BGM slots and management actions. */
export function buildDashboardRows(statuses) {
  return [
    ...statuses.map((slot) => ({ kind: "slot", ...slot })),
    { kind: "action", id: "pixabay", label: "Pixabay 추천 트랙 다운로드 보조", badge: "[외부 보조]" },
    { kind: "action", id: "restore-all", label: "모든 슬롯 기본값(CC-BY)으로 복원", badge: "[일괄 초기화]" },
    { kind: "action", id: "exit", label: "종료", badge: "[q / Esc]" },
  ];
}

/** Computes a bounded scroll viewport window around the active cursor index. */
export function sliceViewport(items, cursor, maxRows) {
  const visibleCount = Math.max(4, maxRows);
  const clampedCursor = Math.max(0, Math.min(items.length - 1, cursor));
  let start = 0;
  if (clampedCursor >= visibleCount) {
    start = clampedCursor - visibleCount + 1;
  }
  const end = Math.min(items.length, start + visibleCount);
  if (end - start < visibleCount && start > 0) {
    start = Math.max(0, end - visibleCount);
  }
  return { start, end, cursor: clampedCursor, rows: items.slice(start, end) };
}

/** Renders the active TUI screen into an ANSI terminal string. */
export function renderTuiScreen(state, rows = 24, cols = 90) {
  const lines = [];
  const rule = "─".repeat(Math.max(40, Math.min(84, cols - 2)));
  lines.push("\x1b[2J\x1b[H");
  lines.push("\x1b[1m삼국지 라이트 · BYOM 배경 음악 매니저 (Bring Your Own Music)\x1b[0m");
  lines.push(rule);

  if (state.screen === "dashboard") {
    lines.push("조작: ↑/↓ 이동 · Enter 파일 지정 · r 슬롯 기본값 복원 · a 전체 복원 · p Pixabay · q 종료");
    lines.push("");
    const items = buildDashboardRows(state.statuses);
    const vp = sliceViewport(items, state.cursor, rows - 9);
    for (let i = 0; i < vp.rows.length; i += 1) {
      const idx = vp.start + i;
      const item = vp.rows[i];
      const prefix = idx === vp.cursor ? "\x1b[36m▶\x1b[0m" : " ";
      const highlight = idx === vp.cursor ? "\x1b[1m" : "";
      const reset = idx === vp.cursor ? "\x1b[0m" : "";
      if (item.kind === "slot") {
        lines.push(`${prefix} ${highlight}${item.id.padEnd(17)} ${item.label.padEnd(18)} ${item.badge}${reset}`);
      } else {
        lines.push(`${prefix} ${highlight}${item.label} ${item.badge}${reset}`);
      }
    }
  } else if (state.screen === "browser") {
    lines.push(`대상 슬롯: \x1b[1m${state.selectedSlot.id}\x1b[0m (${state.selectedSlot.label})`);
    lines.push(`현재 경로: ${state.currentDir}`);
    lines.push("조작: ↑/↓ 이동 · Enter 선택/열기 · Backspace 상위 폴더 · Esc/q 대시보드");
    lines.push("");
    const vp = sliceViewport(state.entries, state.browserCursor, rows - 11);
    for (let i = 0; i < vp.rows.length; i += 1) {
      const idx = vp.start + i;
      const entry = vp.rows[i];
      const prefix = idx === vp.browserCursor ? "\x1b[36m▶\x1b[0m" : " ";
      const sizeText = entry.kind === "audio" ? ` (${formatBytes(entry.size)})` : "";
      lines.push(`${prefix} ${entry.name}${sizeText}`);
    }
    if (state.entries.length === 0) {
      lines.push("  (표시할 폴더나 .mp3/.ogg/.wav 파일이 없습니다)");
    }
  } else if (state.screen === "ogg-prompt") {
    lines.push("\x1b[33m⚠ .ogg 포맷 호환성 안내\x1b[0m");
    lines.push(`선택한 파일: ${path.basename(state.pendingOggPath)}`);
    lines.push("macOS Safari 및 macOS Tauri(WKWebView)에서는 .ogg 네이티브 재생이 제한될 수 있습니다.");
    lines.push("런타임에서는 재생 불가 시 기본 CC-BY 트랙으로 안전하게 자동 폴백합니다.");
    lines.push("");
    for (let i = 0; i < state.oggOptions.length; i += 1) {
      const opt = state.oggOptions[i];
      const prefix = i === state.oggCursor ? "\x1b[36m▶\x1b[0m" : " ";
      lines.push(`${prefix} ${opt.label}`);
    }
  }

  lines.push("");
  lines.push(rule);
  lines.push(state.message ? `상태: ${state.message}` : "상태: 준비됨");
  return lines.join("\n");
}
