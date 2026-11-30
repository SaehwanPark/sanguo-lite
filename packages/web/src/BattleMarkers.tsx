import { battleTerrainMovementCost } from "../../core/src/battle-map.js";
import type { BattleTerrain, BattleUnit } from "../../core/src/model.js";

const terrainLabels: Record<BattleTerrain, string> = { plain: "평지", forest: "숲", hill: "언덕", river: "강", fort: "성채" };
const terrainSymbols: Record<BattleTerrain, string> = {
  plain: "M-13 5h26M-9 4l-3-5M-5 4l1-9M1 4l5-6M8 4l3-4",
  forest: "M-12 5l6-10L0 5h-12m6 0v4M-2 5l8-14 8 14H-2m8 0v4",
  hill: "M-15 8L-3-10 3-1l4-6 9 15zM-7-4l4 2 4-2",
  river: "M-15-5q5-5 10 0t10 0 10 0M-15 4q5-5 10 0t10 0 10 0",
  fort: "M-13 8v-16h6v5h4v-5h6v5h4v-5h6V8zM-3 8V2h6v6",
};

export function battleTerrainName(terrain: BattleTerrain, fortified: boolean): string {
  return terrain === "hill" && fortified ? "산지" : terrainLabels[terrain];
}

export function battleTerrainDetails(terrain: BattleTerrain, fortified: boolean): string {
  const cost = battleTerrainMovementCost(terrain, fortified);
  if (!Number.isFinite(cost)) return "통과 불가";
  const movement = `이동 비용 ${cost}`;
  if (terrain === "forest") return `${movement} · 일반 피해 감소 · 화계 피해 증가`;
  if (terrain === "river") return `${movement} · 일반·화계 피해 감소`;
  if (terrain === "fort" || terrain === "hill") return `${movement} · 일반 피해 감소`;
  return movement;
}

export function battleUnitStatus(unit: BattleUnit, round: number) {
  if (unit.confusedUntilRound === round) return { state: "confused", label: "혼란", detail: "이번 라운드 행동 불가" };
  if (unit.actedThisRound) return { state: "acted", label: "완료", detail: "행동 완료" };
  return { state: "ready", label: "준비", detail: "행동 준비" };
}

export function TerrainMark({ terrain }: { terrain: BattleTerrain }) {
  return <path d={terrainSymbols[terrain]} transform="translate(0 -6)" className="hex-terrain-mark" aria-hidden="true" />;
}

export function FireMark({ center }: { center: { x: number; y: number } }) {
  return <g className="hex-fire-mark" transform={`translate(${center.x + 33} ${center.y - 29})`} data-testid="battle-fire-impact" aria-hidden="true">
    <circle r="14" />
    <path d="M-2 9C-9 8-10 1-5-4c0 4 2 4 2 4 2-4 1-8 4-11 1 5 8 8 7 14 0 3-2 5-5 6 2-4 0-5-2-7 1 3-1 4-3 7Z" />
  </g>;
}
