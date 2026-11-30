import { constants } from "node:fs";
import { copyFile, mkdir, open, realpath, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const tracks = [
  {
    option: "--battle",
    label: "전투 음악 · Battle Cinematic Heroic Orchestra",
    url: "https://pixabay.com/music/orchestral-battle-cinematic-heroic-orchestra-586988/",
    filename: "echoes_of_lumen-battle-cinematic-heroic-orchestra-586988.mp3",
  },
  {
    option: "--non-battle",
    label: "비전투 음악 · Asian - Asian China Chinese Music",
    url: "https://pixabay.com/music/china-asian-asian-china-chinese-music-452940/",
    filename: "nastelbom-asian-asian-china-chinese-music-452940.mp3",
  },
];

const outputDirectory = fileURLToPath(new URL("../packages/web/src/audio-local/", import.meta.url));

function parseArguments(args) {
  const result = { sources: new Map(), force: false, openPages: true, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      result.help = true;
    } else if (argument === "--force") {
      result.force = true;
    } else if (argument === "--no-open") {
      result.openPages = false;
    } else if (tracks.some((track) => track.option === argument)) {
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
  stdout.write(`Pixabay 음악을 로컬 빌드에 설치합니다. 사이트에서 직접 MP3를 내려받아야 합니다.\n\n사용법:\n  npm run music:setup\n  npm run music:setup -- --battle <파일> --non-battle <파일> [--force] [--no-open]\n\n옵션:\n  --battle <파일>      전투 트랙 MP3 경로\n  --non-battle <파일>  비전투 트랙 MP3 경로\n  --force              이미 설치한 파일 교체\n  --no-open            Pixabay 페이지를 자동으로 열지 않음\n  --help               도움말 표시\n`);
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

async function validateMp3(filePath, label) {
  const details = await stat(filePath);
  if (!details.isFile()) throw new Error(`${label}: 파일이 아닙니다 (${filePath}).`);
  if (details.size < 256) throw new Error(`${label}: 파일 크기가 너무 작습니다. MP3를 다시 내려받으세요.`);
  const file = await open(filePath, "r");
  const header = Buffer.alloc(4);
  try {
    await file.read(header, 0, header.length, 0);
  } finally {
    await file.close();
  }
  const hasId3Header = header.toString("ascii", 0, 3) === "ID3";
  const hasMpegFrame = header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
  if (!hasId3Header && !hasMpegFrame) throw new Error(`${label}: MP3 헤더를 찾지 못했습니다 (${filePath}).`);
}

async function requestSource(track, existing, options, readline) {
  const provided = existing ?? options.sources.get(track.option);
  if (provided !== undefined) return path.resolve(provided);
  if (!stdin.isTTY) throw new Error(`${track.option} 파일 경로를 지정하거나 터미널에서 대화형으로 실행하세요.`);

  stdout.write(`\n${track.label}\n${track.url}\n`);
  if (options.openPages) {
    openPage(track.url);
    stdout.write("열린 Pixabay 페이지에서 Free download를 눌러 MP3를 받은 뒤 파일 경로를 붙여 넣으세요.\n");
  }
  const value = await readline.question("내려받은 MP3 파일 경로: ");
  return parsePromptPath(value);
}

async function installTracks() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const readline = createInterface({ input: stdin, output: stdout });
  try {
    const sources = new Map();
    for (const track of tracks) {
      const sourcePath = await requestSource(track, options.sources.get(track.option), options, readline);
      await validateMp3(sourcePath, track.label);
      sources.set(track.option, sourcePath);
    }

    await mkdir(outputDirectory, { recursive: true });
    const copies = [];
    const canonicalOutputDirectory = await realpath(outputDirectory);
    for (const track of tracks) {
      const sourcePath = sources.get(track.option);
      const targetPath = path.join(outputDirectory, track.filename);
      const sourceRealPath = await realpath(sourcePath);
      const canonicalTargetPath = path.join(canonicalOutputDirectory, track.filename);
      let targetRealPath = canonicalTargetPath;
      try {
        targetRealPath = await realpath(targetPath);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      if (sourceRealPath === targetRealPath) {
        stdout.write(`이미 설치된 파일을 사용합니다: ${targetPath}\n`);
        continue;
      }

      if (!options.force) {
        try {
          await validateMp3(targetPath, `${track.label} 기존 파일`);
          stdout.write(`기존 파일을 유지합니다: ${targetPath} (교체하려면 --force)\n`);
          continue;
        } catch (error) {
          if (error?.code !== "ENOENT") {
            throw new Error(`${error.message} 기존 파일을 교체하려면 --force를 사용하세요.`);
          }
        }
      }
      copies.push({ sourcePath, targetPath });
    }

    for (const { sourcePath, targetPath } of copies) {
      await copyFile(sourcePath, targetPath, options.force ? 0 : constants.COPYFILE_EXCL);
    }
    for (const { targetPath } of copies) stdout.write(`설치했습니다: ${targetPath}\n`);
    stdout.write(`\n설치가 끝났습니다. npm run dev 또는 npm run build:web로 확인하세요.\n`);
  } finally {
    readline.close();
  }
}

installTracks().catch((error) => {
  console.error(`음악 설치 실패: ${error.message}`);
  process.exitCode = 1;
});
