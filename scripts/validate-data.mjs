import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

try {
  const catalog = await readCampaignCatalog();
  for (const [id, { scenario, world, roads }] of catalog) {
    const routes = world ? `, ${roads.length} roads` : "";
    console.log(`${id}: valid (${scenario.factions.length} factions, ${scenario.cities.length} cities, ${scenario.generals.length} generals${routes})`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
