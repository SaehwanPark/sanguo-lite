import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  .split("\n").filter((path) => path !== "" && existsSync(join(root, path)));
const sources = tracked.filter((path) => /^packages\/.*\.(ts|tsx)$/.test(path));
const version = read("VERSION").trim();

test("every project manifest carries the VERSION value", () => {
  const lock = JSON.parse(read("package-lock.json"));
  const cargoLock = read("src-tauri/Cargo.lock").match(/name = "sanguo-lite"\nversion = "([^"]+)"/)?.[1];
  assert.deepEqual({
    "package.json": JSON.parse(read("package.json")).version,
    "package-lock.json": lock.version,
    "package-lock.json packages[\"\"]": lock.packages[""].version,
    "src-tauri/Cargo.toml": read("src-tauri/Cargo.toml").match(/^version = "([^"]+)"/m)?.[1],
    "src-tauri/Cargo.lock": cargoLock,
    "src-tauri/tauri.conf.json": JSON.parse(read("src-tauri/tauri.conf.json")).version,
  }, Object.fromEntries(["package.json", "package-lock.json", "package-lock.json packages[\"\"]", "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock", "src-tauri/tauri.conf.json"].map((name) => [name, version])));
});

test("the changelog opens with Unreleased and records the current version once", () => {
  const headings = [...read("CHANGELOG.md").matchAll(/^## \[([^\]]+)\]/gm)].map(([, name]) => name);
  assert.equal(headings[0], "Unreleased");
  assert.equal(headings.filter((name) => name === version).length, 1, `CHANGELOG.md needs one "## [${version}]" section`);
  assert.equal(new Set(headings).size, headings.length, "duplicate CHANGELOG sections");
});

test("the implementation index points at a full-SHA checkpoint for the current version", () => {
  const index = read("docs/implementation/README.md");
  const rows = [...index.matchAll(/^\| ([0-9][^ |]*) \| `([^`]+)`[^|]*\| \[[^\]]+\]\(([^)]+)\) \|$/gm)];
  assert.ok(rows.length > 0);
  const [, top, sha, file] = rows[0];
  assert.match(top, new RegExp(`^${version.replaceAll(".", "\\.")}(-cp\\d+)?$`), `docs/implementation/README.md needs a ${version} checkpoint row on top`);
  assert.match(sha, /^[0-9a-f]{40}$/, "the newest checkpoint must cite a full commit SHA");
  assert.match(index, new RegExp(`현재 체크포인트는 \\[${top.replaceAll(".", "\\.")}\\]\\(${file.replaceAll(".", "\\.")}\\)`));
  for (const [, id, , path] of rows) assert.ok(existsSync(join(root, "docs/implementation", path)), `missing checkpoint document for ${id}`);
});

test("advisor records keep the append-only naming and front matter", () => {
  const records = readdirSync(join(root, "docs/advice")).filter((name) => name !== "README.md");
  assert.ok(records.length > 0);
  for (const name of records) {
    const stamp = name.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/);
    assert.ok(stamp, `${name}: expected YYYYMMDD-HHMM-<topic-slug>.md`);
    const front = read(`docs/advice/${name}`).match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
    const [, y, mo, d, h, mi] = stamp;
    assert.match(front, new RegExp(`^date: "${y}-${mo}-${d}T${h}:${mi}(:\\d{2})?Z"$`, "m"), `${name}: date must be the filename UTC minute`);
    // Records are immutable, so this pre-check entry keeps its abbreviated SHA.
    const sha = name === "20261204-0936-strategic-decisions.md" ? /^git_commit: "5b24adc"$/m : /^git_commit: "[0-9a-f]{40}"$/m;
    assert.match(front, sha, `${name}: git_commit must be a full SHA`);
    assert.match(front, /^related_files:( \[.*\]|(\n  - .+)+)$/m, `${name}: related_files must be a list`);
    assert.match(front, /^topic: ("[^"]+"|[a-z0-9-]+)$/m, `${name}: topic is required`);
  }
});

test("skills declare a matching name and a description", () => {
  const skills = tracked.filter((path) => /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(path));
  for (const path of skills) {
    const front = read(path).match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
    assert.match(front, new RegExp(`^name: ${path.split("/")[2]}$`, "m"), `${path}: name must match its directory`);
    assert.match(front, /^description: .{20,}$/m, `${path}: description is required`);
  }
});

function githubSlug(heading) {
  return heading.trim().toLowerCase().replace(/[`*_~]/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
}

test("relative Markdown links resolve to tracked files and headings", () => {
  const documents = tracked.filter((path) => path.endsWith(".md") && !path.startsWith("artifacts/"));
  const broken = [];
  for (const path of documents) {
    const text = read(path).replace(/```[\s\S]*?```/g, "");
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      const [file, anchor] = target.split("#");
      const destination = file === "" ? path : relative(root, resolve(root, dirname(path), decodeURIComponent(file)));
      if (!existsSync(join(root, destination))) {
        broken.push(`${path} -> ${target}`);
      } else if (anchor !== undefined && destination.endsWith(".md")) {
        const slugs = [...read(destination).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => githubSlug(heading));
        if (!slugs.includes(decodeURIComponent(anchor))) broken.push(`${path} -> ${target}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test("source comments are written in English", () => {
  const offenders = [];
  for (const path of sources) {
    const text = read(path);
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const seen = new Set();
    const visit = (node) => {
      for (const ranges of [ts.getLeadingCommentRanges(text, node.pos), ts.getTrailingCommentRanges(text, node.end)]) {
        for (const { pos, end } of ranges ?? []) {
          if (!seen.has(pos) && /[\u3131-\uD7A3]/.test(text.slice(pos, end))) offenders.push(`${path}:${file.getLineAndCharacterOfPosition(pos).line + 1}`);
          seen.add(pos);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  assert.deepEqual(offenders, []);
});

test("source files indent with two-space steps", () => {
  const offenders = [];
  for (const path of [...sources, ...tracked.filter((file) => /^(scripts|test)\/.*\.mjs$/.test(file))]) {
    read(path).split("\n").forEach((line, index) => {
      const indent = line.match(/^[ \t]*/)[0];
      if (indent.includes("\t") || (indent.length % 2 === 1 && !/^\s*\*/.test(line))) offenders.push(`${path}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("the domain core stays deterministic and free of application layers", () => {
  const offenders = [];
  for (const path of sources.filter((file) => file.startsWith("packages/core/src/"))) {
    const text = read(path);
    for (const [pattern, reason] of [
      [/Math\.random|Date\.now|new Date\(|performance\.now/, "ambient time or randomness"],
      [/\bfetch\(|localStorage|sessionStorage|indexedDB|\bprocess\./, "I/O or environment access"],
      [/from "node:/, "Node.js built-in"],
      [/from "\.\.\/\.\.\/(data|web|mcp)\//, "import from an outer layer"],
    ]) if (pattern.test(text)) offenders.push(`${path}: ${reason}`);
  }
  for (const [layer, forbidden] of [["data", /from "\.\.\/\.\.\/(web|mcp)\//], ["mcp", /from "\.\.\/\.\.\/web\//], ["web", /from "\.\.\/\.\.\/mcp\//]]) {
    for (const path of sources.filter((file) => file.startsWith(`packages/${layer}/src/`))) {
      if (forbidden.test(read(path))) offenders.push(`${path}: crosses into a sibling application layer`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the compiler keeps the strict flags the codebase relies on", () => {
  const { compilerOptions } = JSON.parse(read("tsconfig.json"));
  for (const flag of ["strict", "noUncheckedIndexedAccess", "exactOptionalPropertyTypes", "noUnusedLocals", "noUnusedParameters", "noFallthroughCasesInSwitch"]) {
    assert.equal(compilerOptions[flag], true, `tsconfig.json must keep ${flag}`);
  }
});

test("simulation audit artifacts avoid untracked-scale binary or JSON bloat", () => {
  const allowedLargeFixtures = new Set([
    "artifacts/simulation-audit/release/red-cliffs-conquest.json.gz",
    "artifacts/simulation-audit/city-events/guandu-2404.json.gz",
  ]);
  const offenders = tracked
    .filter((path) => path.startsWith("artifacts/simulation-audit/") && !allowedLargeFixtures.has(path))
    .filter((path) => statSync(join(root, path)).size > 512 * 1024);
  assert.deepEqual(offenders, []);
});
