#!/usr/bin/env node
// Applies the subscription usage policy before and during a slice.
// Exit codes: 0 continue, 1 stop (weekly), 2 usage unknown, 75 pause until the session reset.
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const SESSION_MINIMUM = 10;
const WEEKLY_MINIMUM = 5;

export function parseDuration(text) {
  const units = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };
  const parts = [...text.matchAll(/(\d+)\s*([dhms])/g)];
  return parts.length === 0 ? undefined : parts.reduce((total, [, amount, unit]) => total + Number(amount) * units[unit], 0);
}

export function parseUsage(report) {
  const window = (label) => {
    const match = report.match(new RegExp(`${label}:\\s*(\\d+(?:\\.\\d+)?)% left[\\s\\S]*?Resets in ([^\\n]+)`, "i"));
    return match === null ? undefined : { left: Number(match[1]), resetMs: parseDuration(match[2]) };
  };
  return { session: window("Session"), weekly: window("Weekly") };
}

/** Weekly exhaustion wins over the session rule when both apply. */
export function decide({ session, weekly }) {
  if (weekly === undefined || session === undefined) return { action: "unknown" };
  if (weekly.left < WEEKLY_MINIMUM) return { action: "stop", reason: `weekly ${weekly.left}% < ${WEEKLY_MINIMUM}%` };
  if (session.left < SESSION_MINIMUM) return { action: "pause", reason: `session ${session.left}% < ${SESSION_MINIMUM}%`, waitMs: (session.resetMs ?? 0) + 60_000 };
  return { action: "continue", reason: `session ${session.left}%, weekly ${weekly.left}%` };
}

function readReport(provider) {
  const attempts = [["codexbar", ["--provider", provider]], ["uvx", ["--from", "../ai-usage-monitor", "usage", provider]]];
  const failures = [];
  for (const [command, args] of attempts) {
    try {
      const report = execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      const usage = parseUsage(report);
      if (usage.session !== undefined && usage.weekly !== undefined) return usage;
      failures.push(`${command}: missing session or weekly remaining`);
    } catch (error) {
      failures.push(`${command}: ${error.message.split("\n")[0]}`);
    }
  }
  return { failures };
}

async function main() {
  const [provider, flag] = process.argv.slice(2);
  if (!["codex", "antigravity", "cursor"].includes(provider ?? "")) {
    console.error("usage: node scripts/usage-gate.mjs <codex|antigravity|cursor> [--wait]");
    return 2;
  }
  if (provider === "cursor") {
    console.log("continue: cursor only has a monthly limit");
    return 0;
  }
  for (;;) {
    const usage = readReport(provider);
    const decision = usage.failures === undefined ? decide(usage) : { action: "unknown", reason: usage.failures.join("; ") };
    console.log(`${decision.action}: ${decision.reason ?? ""}`.trim());
    if (decision.action !== "pause" || flag !== "--wait") return { continue: 0, stop: 1, unknown: 2, pause: 75 }[decision.action];
    console.log(`Pause every goal and process, including tests, for ${Math.ceil(decision.waitMs / 60_000)} minutes.`);
    await sleep(decision.waitMs);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main();
