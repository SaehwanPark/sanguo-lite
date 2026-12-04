import {
  ATTRITION_ATTACKER_RATIO,
  ATTRITION_DEFENDER_LOSS,
  FORMATION_ROUND_LIMIT,
  type assessBattleAttrition,
} from "../../core/src/siege-concentration.js";

const ratioFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 3 });
const lossFormat = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 2 });

export const timeLimitDefenseLabel = `${FORMATION_ROUND_LIMIT}라운드 방어`;

export const attritionRuleCopy =
  `수비군이 초기 병력의 ${lossFormat.format(ATTRITION_DEFENDER_LOSS)} 이상을 잃고 공격군 잔병이 수비군의 ${ratioFormat.format(ATTRITION_ATTACKER_RATIO)}배 이상이면 소모전으로 함락됩니다.`;

export const defenseRuleCopy =
  `수비군은 본성을 지키며 ${FORMATION_ROUND_LIMIT}라운드를 버티면 도시를 유지합니다.`;

export function formatAttrition({ defenderLoss, attackerRatio }: NonNullable<ReturnType<typeof assessBattleAttrition>>): string {
  return `수비군 손실 ${lossFormat.format(defenderLoss)} · 공격군 잔병 ${ratioFormat.format(attackerRatio)}배`;
}
