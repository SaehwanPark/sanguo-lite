import assert from "node:assert/strict";
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assignCustomTrack,
  BGM_SLOT_DEFS,
  buildDashboardRows,
  CUSTOM_MANIFEST_FILENAME,
  describeSlotStatuses,
  listDirectoryEntries,
  loadCustomManifest,
  parseKeyInput,
  renderTuiScreen,
  restoreAllCustomSlots,
  restoreCustomSlot,
  sliceViewport,
  validateAudioFile,
} from "../../../scripts/byom-tui-core.mjs";

function makeMp3Buffer(size = 512) {
  const buf = Buffer.alloc(size);
  buf.write("ID3", 0, "ascii");
  return buf;
}

function makeOggBuffer(size = 512) {
  const buf = Buffer.alloc(size);
  buf.write("OggS", 0, "ascii");
  return buf;
}

function makeWavBuffer(size = 512) {
  const buf = Buffer.alloc(size);
  buf.write("RIFF", 0, "ascii");
  buf.write("WAVE", 8, "ascii");
  return buf;
}

test("BYOM TUI validates mp3/ogg/wav headers and filters directory audio entries", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sanguo-byom-"));
  try {
    const mp3 = path.join(root, "march.mp3");
    const ogg = path.join(root, "theme.ogg");
    const wav = path.join(root, "drum.wav");
    const fakeMp3 = path.join(root, "corrupt.mp3");
    const ignored = path.join(root, "notes.txt");
    await mkdir(path.join(root, "SubFolder"));
    await writeFile(mp3, makeMp3Buffer());
    await writeFile(ogg, makeOggBuffer());
    await writeFile(wav, makeWavBuffer());
    await writeFile(fakeMp3, Buffer.alloc(512, 0x20));
    await writeFile(ignored, "hello");

    assert.equal((await validateAudioFile(mp3)).ext, "mp3");
    assert.equal((await validateAudioFile(ogg)).ext, "ogg");
    assert.equal((await validateAudioFile(wav)).ext, "wav");
    await assert.rejects(() => validateAudioFile(fakeMp3), /MP3 헤더/);
    await assert.rejects(() => validateAudioFile(ignored), /지원하지 않는 형식/);

    const entries = await listDirectoryEntries(root);
    const names = entries.map((entry) => entry.name);
    assert.ok(names.includes("SubFolder/"));
    assert.ok(names.includes("march.mp3"));
    assert.ok(names.includes("theme.ogg"));
    assert.ok(names.includes("drum.wav"));
    assert.equal(names.includes("notes.txt"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("BYOM TUI assigns custom tracks, transcodes ogg optionally, cleans replaced files, and restores defaults", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sanguo-byom-slots-"));
  const sourceDir = path.join(root, "sources");
  const customDir = path.join(root, "custom");
  try {
    await mkdir(sourceDir, { recursive: true });
    const mp3A = path.join(sourceDir, "battle_one.mp3");
    const wavB = path.join(sourceDir, "battle_two.wav");
    const oggC = path.join(sourceDir, "peace.ogg");
    await writeFile(mp3A, makeMp3Buffer());
    await writeFile(wavB, makeWavBuffer());
    await writeFile(oggC, makeOggBuffer());

    // Initial statuses all default.
    const initialStatuses = await describeSlotStatuses(customDir);
    assert.equal(initialStatuses.length, BGM_SLOT_DEFS.length);
    assert.ok(initialStatuses.every((slot) => slot.state === "default"));

    // Assign mp3 to battle-field.
    const first = await assignCustomTrack({ slot: "battle-field", sourcePath: mp3A, customDir });
    assert.equal(first.targetFile, "battle-field--battle_one.mp3");
    await access(first.targetPath);

    // Replace battle-field with wav and confirm old file is cleaned up.
    const second = await assignCustomTrack({ slot: "battle-field", sourcePath: wavB, customDir });
    assert.equal(second.targetFile, "battle-field--battle_two.wav");
    await access(second.targetPath);
    await assert.rejects(() => access(first.targetPath));

    // Assign ogg with optional transcoder to strategy-peace.
    const transcoded = await assignCustomTrack({
      slot: "strategy-peace",
      sourcePath: oggC,
      customDir,
      convertOggToMp3: true,
      transcoder: async (_src, dst) => {
        await writeFile(dst, makeMp3Buffer());
      },
    });
    assert.equal(transcoded.targetFile, "strategy-peace--peace.mp3");
    const manifest = await loadCustomManifest(customDir);
    assert.equal(manifest.bgm["strategy-peace"]?.format, "mp3");
    assert.equal(manifest.bgm["battle-field"]?.file, "battle-field--battle_two.wav");

    const activeStatuses = await describeSlotStatuses(customDir);
    assert.equal(activeStatuses.find((s) => s.id === "battle-field")?.state, "custom");

    // Restore single slot.
    const restoredOne = await restoreCustomSlot({ slot: "battle-field", customDir });
    assert.equal(restoredOne.changed, true);
    await assert.rejects(() => access(second.targetPath));
    assert.equal((await loadCustomManifest(customDir)).bgm["battle-field"], undefined);

    // Restore all remaining slots.
    const restoredAll = await restoreAllCustomSlots({ customDir });
    assert.equal(restoredAll.removed.length, 1);
    const rawManifest = JSON.parse(await readFile(path.join(customDir, CUSTOM_MANIFEST_FILENAME), "utf8"));
    assert.deepEqual(rawManifest.bgm, {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("BYOM TUI key parser, viewport slicing, and ANSI renderer work consistently", async () => {
  assert.equal(parseKeyInput("\u001b[A"), "up");
  assert.equal(parseKeyInput("\u001b[B"), "down");
  assert.equal(parseKeyInput("\r"), "enter");
  assert.equal(parseKeyInput("\u001b"), "back");
  assert.equal(parseKeyInput("q"), "back");
  assert.equal(parseKeyInput("r"), "restore");

  const rows = buildDashboardRows(BGM_SLOT_DEFS.map((d) => ({ ...d, state: "default", badge: "[기본 CC-BY]" })));
  assert.equal(rows.length, BGM_SLOT_DEFS.length + 3);
  const vp = sliceViewport(rows, 9, 5);
  assert.equal(vp.rows.length, 5);
  assert.ok(vp.start <= 9 && vp.end > 9);

  const rendered = renderTuiScreen({
    screen: "ogg-prompt",
    statuses: [],
    cursor: 0,
    pendingOggPath: "/music/test.ogg",
    oggOptions: [{ id: "convert", label: ".mp3로 변환해 적용" }],
    oggCursor: 0,
    message: "안내",
  });
  assert.match(rendered, /Safari.*WKWebView/);
  assert.match(rendered, /\.mp3로 변환해 적용/);
});
