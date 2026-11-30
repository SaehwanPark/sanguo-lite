import type { FactionId } from "../../core/src/model.js";
import { loadCampaignCatalog, type CampaignAsset } from "../../data/src/catalog.js";
import legacy from "../../data/scenarios/guandu-200.json?raw";

const raw = import.meta.glob<string>("../../data/campaigns/*.json", { eager: true, query: "?raw", import: "default" });
const sources = Object.fromEntries(Object.entries(raw).map(([file, source]) => [file.split("/").at(-1)!, source]));
export const campaignCatalog = loadCampaignCatalog(legacy, sources);
export const campaignChoices = [...campaignCatalog.values()].sort((left, right) => Number(right.world) - Number(left.world));
export const defaultCampaign = campaignChoices[0]!;

export function campaignName(campaign: CampaignAsset): string {
  return campaign.world ? campaign.scenario.title : "관도 국지전";
}

export function playableFactions(campaign: CampaignAsset): readonly FactionId[] {
  return campaign.world ? campaign.briefings.map(({ factionId }) => factionId) : campaign.scenario.factions.map(({ id }) => id);
}

export function recommendedFaction(campaign: CampaignAsset): FactionId {
  return campaign.briefings.find(({ recommended }) => recommended)?.factionId ?? playableFactions(campaign)[0]!;
}
