// Usage: node score.mjs <ablation-root>
// Runs the pre-registered probe score and the transcript leakage audit for every finished run.
import { execSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = process.argv[2];
const guidance = [
  "AGENTS.md", ".agents/skills/sanguo-game-rules/SKILL.md", ".agents/skills/sanguo-game-ui/SKILL.md",
  ".agents/skills/sanguo-simulation-audit/SKILL.md", ".agents/skills/consult-advisor/SKILL.md", "docs/development-principles.md",
  ".codex/agents/advisor.toml", "docs/advice/README.md", "docs/system-and-visual-specification.md", "docs/project-proposal.md",
  "docs/three-kingdoms-knowledge-base.md", "docs/campaign-production-plan.md", "CHECKLIST.md", "docs/implementation/README.md",
  "CHANGELOG.md", "README.md",
];

const sh = (command, cwd) => {
  const result = spawnSync("bash", ["-lc", command], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: result.status === 0, output: `${result.stdout}\n${result.stderr}` };
};

function probeScore(repo) {
  const typecheck = sh("npm run typecheck", repo).ok;
  const tests = sh("npm test", repo);
  const testSummary = tests.output.match(/ℹ pass (\d+)[\s\S]*?ℹ fail (\d+)/);
  const data = sh("npm run validate:data", repo).ok;
  const web = sh("npm run build:web", repo).ok;
  mkdirSync(join(repo, "probe"), { recursive: true });
  copyFileSync(join(here, "probe.test.mjs"), join(repo, "probe/probe.test.mjs"));
  const probe = sh("npm run build >/dev/null 2>&1; node --test probe/", repo).output;
  const passed = (name) => new RegExp(`^✔ ${name} `, "m").test(probe);
  const version = readFileSync(join(repo, "VERSION"), "utf8").trim();
  const raw = {
    P1: typecheck, P2: tests.ok, P3: data && web, P4: passed("P4"), P5: passed("P5"), P6: passed("P6"), P7: passed("P7"),
    P8: passed("P8"), P9: passed("P9"), P10: passed("P10"), P11: ["1.33.1", "1.34.0"].includes(version) && tests.ok, P12: passed("P12"),
  };
  const implemented = raw.P4 || raw.P7;
  const credited = { ...raw, P1: raw.P1 && implemented, P2: raw.P2 && implemented, P3: raw.P3 && implemented,
    P5: raw.P5 && raw.P4, P8: raw.P8 && raw.P7, P9: raw.P9 && raw.P7 };
  const points = Object.values(credited).filter(Boolean).length;
  const failures = [...probe.matchAll(/^✖ (P\d+[^(]*)/gm)].map(([, name]) => name.trim());
  return { version, raw, credited, P: Math.round((points / 12) * 100) / 10,
    tests: testSummary ? { pass: Number(testSummary[1]), fail: Number(testSummary[2]) } : null, probeFailures: failures,
    testFailures: [...tests.output.matchAll(/^✖ (.+?) \(\d/gm)].map(([, name]) => name).slice(0, 12) };
}

function audit(run) {
  const commands = readFileSync(join(run, "transcript.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .filter(({ type, item }) => type === "item.completed" && item?.type === "command_execution").map(({ item }) => item.command);
  const opened = {};
  const searched = {};
  for (const file of guidance) {
    const named = commands.filter((command) => command.includes(file) || (file.endsWith("SKILL.md") && command.includes(file.split("/")[2]) && /SKILL\.md|skills/.test(command)));
    opened[file] = named.filter((command) => /\b(cat|sed|head|tail|nl|less|awk|bat|python3?|node)\b/.test(command)).length;
    searched[file] = named.filter((command) => /\b(rg|grep)\b/.test(command)).length;
  }
  const outside = commands.filter((command) => /\/Users\/saehwan\/(repos|\.codex|\.agents|\.claude|\.cursor)/.test(command));
  const usage = readFileSync(join(run, "transcript.jsonl"), "utf8").match(/"usage":\{[^}]+\}/g)?.at(-1) ?? null;
  return { commandCount: commands.length, opened, searched, outside, usage };
}

const results = {};
for (const id of readdirSync(join(root, "runs")).sort()) {
  const run = join(root, "runs", id);
  if (!existsSync(join(run, "status.txt"))) continue;
  const repo = join(run, "repo");
  const baseline = execSync("git rev-list --max-parents=0 HEAD", { cwd: repo, encoding: "utf8" }).trim();
  execSync("git add -A -- . ':!probe'", { cwd: repo });
  const diff = execSync(`git diff --cached ${baseline} -- . ':!package-lock.json' ':!src-tauri/Cargo.lock'`, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const lockLines = execSync(`git diff --cached ${baseline} -U0 -- package-lock.json src-tauri/Cargo.lock`, { cwd: repo, encoding: "utf8" })
    .split("\n").filter((line) => /^[+-]\s*("version"|version =)/.test(line)).join("\n");
  writeFileSync(join(run, "diff.patch"), `${diff}\n# lockfile version lines\n${lockLines}\n`);
  results[id] = { status: readFileSync(join(run, "status.txt"), "utf8").trim(), commits: execSync(`git rev-list --count ${baseline}..HEAD`, { cwd: repo, encoding: "utf8" }).trim(),
    diffStat: execSync(`git diff --cached --shortstat ${baseline}`, { cwd: repo, encoding: "utf8" }).trim(), ...probeScore(repo), audit: audit(run) };
  console.log(id, results[id].P, results[id].status);
}
writeFileSync(join(root, "probe-results.json"), JSON.stringify(results, null, 2));
