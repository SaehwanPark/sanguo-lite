import { constants } from "node:fs";
import { copyFile, mkdir, realpath } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assignCustomTrack,
  BGM_SLOT_DEFS,
  buildDashboardRows,
  defaultBrowseDirectory,
  describeSlotStatuses,
  detectFfmpeg,
  listDirectoryEntries,
  parseKeyInput,
  PIXABAY_TRACKS,
  renderTuiScreen,
  restoreAllCustomSlots,
  restoreCustomSlot,
  validateAudioFile,
} from "./byom-tui-core.mjs";

const legacyOutputDirectory = fileURLToPath(new URL("../packages/web/src/audio-local/", import.meta.url));
const customOutputDirectory = fileURLToPath(new URL("../packages/web/public/audio/custom/", import.meta.url));

function parseArguments(args) {
  const result = { sources: new Map(), force: false, openPages: true, help: false, tui: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      result.help = true;
    } else if (argument === "--tui") {
      result.tui = true;
    } else if (argument === "--force") {
      result.force = true;
    } else if (argument === "--no-open") {
      result.openPages = false;
    } else if (PIXABAY_TRACKS.some((track) => track.option === argument)) {
      const source = args[index + 1];
      if (source === undefined || source.startsWith("--")) throw new Error(`${argument} 뒤에 MP3 파일 경로를 지정하세요.`);
      result.sources.set(argument, source);
      index += 1;
    } else {
      throw new Error(`알 수 없는 옵션입니다: ${argument}`);
    }
  }
  return result;
}

function printHelp() {
  stdout.write(`삼국지 라이트 BYOM (Bring Your Own Music) 음악 매니저

사용법:
  npm run music:tui
  npm run music:setup
  npm run music:setup -- --battle <파일> --non-battle <파일> [--force] [--no-open]

TUI 모드:
  인자 없이 실행하거나 --tui를 지정하면 커서키(↑/↓/Enter/Esc/q)로
  8개 BGM 슬롯의 로컬 .mp3/.ogg/.wav 파일을 탐색·매핑·복원할 수 있습니다.

옵션:
  --tui                커서키 기반 TUI 매니저 실행
  --battle <파일>      전투 트랙 MP3 경로 (CLI 직접 지정)
  --non-battle <파일>  비전투 트랙 MP3 경로 (CLI 직접 지정)
  --force              이미 설치한 파일 교체
  --no-open            Pixabay 페이지를 자동으로 열지 않음
  --help               도움말 표시
`);
}

function openPage(url) {
  const command = process.platform === "darwin" ? "open"
    : process.platform === "win32" ? "rundll32.exe" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => undefined);
  child.unref();
}

function parsePromptPath(value) {
  let parsed = value.trim();
  if (parsed.length >= 2 && ((parsed.startsWith('"') && parsed.endsWith('"'))
    || (parsed.startsWith("'") && parsed.endsWith("'")))) parsed = parsed.slice(1, -1);
  if (process.platform !== "win32") parsed = parsed.replace(/\\ /g, " ");
  if (parsed.length === 0) throw new Error("파일 경로를 입력하세요.");
  return path.resolve(parsed);
}

async function requestPixabaySource(track, existing, options, readline) {
  const provided = existing ?? options.sources.get(track.option);
  if (provided !== undefined) return path.resolve(provided);
  if (!stdin.isTTY) throw new Error(`${track.option} 파일 경로를 지정하거나 터미널에서 대화형으로 실행하세요.`);

  stdout.write(`\n${track.label}\n${track.url}\n`);
  if (options.openPages) {
    openPage(track.url);
    stdout.write("열린 Pixabay 페이지에서 Free download를 눌러 MP3를 받은 뒤 파일 경로를 붙여 넣으세요.\n");
  }
  const value = await readline.question("내려받은 MP3 파일 경로 (건너뛰려면 빈 엔터): ");
  if (value.trim() === "") return null;
  return parsePromptPath(value);
}

async function runPixabaySetup(options) {
  const readline = createInterface({ input: stdin, output: stdout });
  try {
    const sources = new Map();
    for (const track of PIXABAY_TRACKS) {
      const sourcePath = await requestPixabaySource(track, options.sources.get(track.option), options, readline);
      if (sourcePath === null) continue;
      await validateAudioFile(sourcePath, track.label);
      sources.set(track.option, sourcePath);
    }
    if (sources.size === 0) {
      stdout.write("선택된 파일이 없어 변경하지 않았습니다.\n");
      return "건너뜀";
    }

    await mkdir(legacyOutputDirectory, { recursive: true });
    const canonicalOutputDirectory = await realpath(legacyOutputDirectory);
    let installedCount = 0;

    for (const track of PIXABAY_TRACKS) {
      const sourcePath = sources.get(track.option);
      if (!sourcePath) continue;

      const targetPath = path.join(legacyOutputDirectory, track.filename);
      const sourceRealPath = await realpath(sourcePath);
      const canonicalTargetPath = path.join(canonicalOutputDirectory, track.filename);
      let targetRealPath = canonicalTargetPath;
      try {
        targetRealPath = await realpath(targetPath);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }

      if (sourceRealPath !== targetRealPath) {
        let keepExisting = false;
        if (!options.force) {
          try {
            await validateAudioFile(targetPath, `${track.label} 기존 파일`);
            stdout.write(`기존 파일을 유지합니다: ${targetPath} (교체하려면 --force)\n`);
            keepExisting = true;
          } catch (error) {
            if (error?.code !== "ENOENT") {
              throw new Error(`${error.message} 기존 파일을 교체하려면 --force를 사용하세요.`);
            }
          }
        }
        if (!keepExisting) {
          await copyFile(sourcePath, targetPath, options.force ? 0 : constants.COPYFILE_EXCL);
          stdout.write(`설치했습니다: ${targetPath}\n`);
        }
      }

      await assignCustomTrack({
        slot: track.slot,
        sourcePath,
        customDir: customOutputDirectory,
      });
      installedCount += 1;
    }

    stdout.write("\nPixabay 트랙 설정이 끝났습니다. npm run dev 또는 npm run build:web로 확인하세요.\n");
    return `Pixabay 트랙 ${installedCount}개를 custom/ 및 audio-local/에 적용했습니다.`;
  } finally {
    readline.close();
  }
}

async function runTui(options) {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("TUI 매니저는 대화형 터미널(TTY)이 필요합니다. CLI 직접 지정은 `npm run music:setup -- --help`를 참고하세요.");
  }

  const hasFfmpeg = await detectFfmpeg();
  const state = {
    screen: "dashboard",
    statuses: await describeSlotStatuses(customOutputDirectory),
    cursor: 0,
    selectedSlot: BGM_SLOT_DEFS[0],
    currentDir: await defaultBrowseDirectory(),
    entries: [],
    browserCursor: 0,
    pendingOggPath: "",
    oggOptions: [],
    oggCursor: 0,
    message: hasFfmpeg
      ? "방향키(↑/↓)와 Enter로 슬롯에 원하는 음원을 지정하세요. (ffmpeg 감지됨)"
      : "방향키(↑/↓)와 Enter로 슬롯에 원하는 음원을 지정하세요.",
  };

  const redraw = () => {
    const rows = stdout.rows ?? 24;
    const cols = stdout.columns ?? 90;
    stdout.write(renderTuiScreen(state, rows, cols));
  };

  const refreshDirectory = async (targetDir, statusMessage) => {
    const entries = await listDirectoryEntries(targetDir);
    state.currentDir = path.resolve(targetDir);
    state.entries = entries;
    state.browserCursor = 0;
    if (statusMessage !== undefined) state.message = statusMessage;
  };

  const applySelectedFile = async (sourcePath, convertOggToMp3 = false) => {
    const result = await assignCustomTrack({
      slot: state.selectedSlot.id,
      sourcePath,
      customDir: customOutputDirectory,
      convertOggToMp3,
    });
    state.statuses = await describeSlotStatuses(customOutputDirectory);
    state.screen = "dashboard";
    state.message = `'${state.selectedSlot.id}' 슬롯에 ${result.targetFile}을(를) 적용했습니다.`;
  };

  const waitForKey = () => new Promise((resolve) => {
    const onData = (chunk) => {
      stdin.off("data", onData);
      resolve(chunk);
    };
    stdin.on("data", onData);
  });

  stdout.write("\x1b[?25l");
  stdin.setRawMode(true);
  stdin.resume();

  try {
    let running = true;
    while (running) {
      redraw();
      const rawKey = await waitForKey();
      const action = parseKeyInput(rawKey);
      if (action === null) continue;
      if (action === "quit") break;

      try {
        if (state.screen === "dashboard") {
          const rows = buildDashboardRows(state.statuses);
          if (action === "up") state.cursor = (state.cursor - 1 + rows.length) % rows.length;
          else if (action === "down") state.cursor = (state.cursor + 1) % rows.length;
          else if (action === "home") state.cursor = 0;
          else if (action === "end") state.cursor = rows.length - 1;
          else if (action === "back") running = false;
          else if (action === "restore") {
            const current = rows[state.cursor];
            if (current?.kind === "slot") {
              const res = await restoreCustomSlot({ slot: current.id, customDir: customOutputDirectory });
              state.statuses = await describeSlotStatuses(customOutputDirectory);
              state.message = res.changed
                ? `'${current.id}' 슬롯을 기본 CC-BY 트랙으로 복원했습니다.`
                : `'${current.id}' 슬롯은 이미 기본 CC-BY 상태입니다.`;
            }
          } else if (action === "restoreAll") {
            const res = await restoreAllCustomSlots({ customDir: customOutputDirectory });
            state.statuses = await describeSlotStatuses(customOutputDirectory);
            state.message = res.removed.length > 0
              ? `${res.removed.length}개 슬롯을 모두 기본 CC-BY 트랙으로 복원했습니다.`
              : "모든 슬롯이 이미 기본 CC-BY 상태입니다.";
          } else if (action === "pixabay" || (action === "enter" && rows[state.cursor]?.id === "pixabay")) {
            stdin.setRawMode(false);
            stdout.write("\x1b[?25h\x1b[2J\x1b[H");
            try {
              state.message = await runPixabaySetup({ ...options, force: true });
            } catch (error) {
              state.message = `Pixabay 보조 실패: ${error.message}`;
            } finally {
              state.statuses = await describeSlotStatuses(customOutputDirectory);
              stdout.write("\x1b[?25l");
              stdin.setRawMode(true);
              stdin.resume();
            }
          } else if (action === "enter") {
            const current = rows[state.cursor];
            if (!current) continue;
            if (current.kind === "exit" || current.id === "exit") {
              running = false;
            } else if (current.id === "restore-all") {
              const res = await restoreAllCustomSlots({ customDir: customOutputDirectory });
              state.statuses = await describeSlotStatuses(customOutputDirectory);
              state.message = res.removed.length > 0
                ? `${res.removed.length}개 슬롯을 모두 기본 CC-BY 트랙으로 복원했습니다.`
                : "모든 슬롯이 이미 기본 CC-BY 상태입니다.";
            } else if (current.kind === "slot") {
              state.selectedSlot = current;
              state.screen = "browser";
              await refreshDirectory(state.currentDir, "원하는 .mp3 / .ogg / .wav 파일을 고르세요.");
            }
          }
        } else if (state.screen === "browser") {
          const total = state.entries.length;
          if (action === "back") {
            state.screen = "dashboard";
            state.message = "대시보드로 돌아왔습니다.";
          } else if (action === "parent") {
            const parent = path.dirname(state.currentDir);
            if (parent !== state.currentDir) await refreshDirectory(parent);
          } else if (total > 0) {
            if (action === "up") state.browserCursor = (state.browserCursor - 1 + total) % total;
            else if (action === "down") state.browserCursor = (state.browserCursor + 1) % total;
            else if (action === "pageUp") state.browserCursor = Math.max(0, state.browserCursor - 10);
            else if (action === "pageDown") state.browserCursor = Math.min(total - 1, state.browserCursor + 10);
            else if (action === "home") state.browserCursor = 0;
            else if (action === "end") state.browserCursor = total - 1;
            else if (action === "enter") {
              const chosen = state.entries[state.browserCursor];
              if (!chosen) continue;
              if (chosen.kind === "parent" || chosen.kind === "dir") {
                await refreshDirectory(chosen.path);
              } else if (chosen.kind === "audio") {
                await validateAudioFile(chosen.path, chosen.name);
                if (chosen.ext === ".ogg") {
                  state.pendingOggPath = chosen.path;
                  state.oggOptions = hasFfmpeg
                    ? [
                        { id: "convert", label: ".mp3로 변환해 적용 (권장 — Safari/Tauri WKWebView 호환)" },
                        { id: "copy", label: ".ogg 원본 그대로 적용 (지원 브라우저 전용)" },
                        { id: "cancel", label: "취소하고 파일 목록으로 돌아가기" },
                      ]
                    : [
                        { id: "copy", label: ".ogg 원본 그대로 적용 (ffmpeg 미설치 — 미지원 환경에서는 기본곡 폴백)" },
                        { id: "cancel", label: "취소하고 파일 목록으로 돌아가기" },
                      ];
                  state.oggCursor = 0;
                  state.screen = "ogg-prompt";
                  state.message = ".ogg 호환성 확인이 필요합니다.";
                } else {
                  await applySelectedFile(chosen.path, false);
                }
              }
            }
          }
        } else if (state.screen === "ogg-prompt") {
          const total = state.oggOptions.length;
          if (action === "back") {
            state.screen = "browser";
            state.message = ".ogg 선택을 취소했습니다.";
          } else if (action === "up") {
            state.oggCursor = (state.oggCursor - 1 + total) % total;
          } else if (action === "down") {
            state.oggCursor = (state.oggCursor + 1) % total;
          } else if (action === "enter") {
            const choice = state.oggOptions[state.oggCursor];
            if (choice?.id === "convert") {
              state.message = "ffmpeg로 .ogg를 .mp3로 변환 중입니다...";
              redraw();
              await applySelectedFile(state.pendingOggPath, true);
            } else if (choice?.id === "copy") {
              await applySelectedFile(state.pendingOggPath, false);
            } else {
              state.screen = "browser";
              state.message = ".ogg 선택을 취소했습니다.";
            }
          }
        }
      } catch (error) {
        state.message = `오류: ${error.message}`;
      }
    }
  } finally {
    if (stdin.isTTY && typeof stdin.setRawMode === "function") stdin.setRawMode(false);
    stdin.pause();
    stdout.write("\x1b[?25h\x1b[2J\x1b[H");
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.sources.size > 0 && !options.tui) {
    await runPixabaySetup(options);
    return;
  }
  if (options.tui || stdin.isTTY) {
    await runTui(options);
    return;
  }
  await runPixabaySetup(options);
}

main().catch((error) => {
  console.error(`음악 설정 실패: ${error.message}`);
  process.exitCode = 1;
});
