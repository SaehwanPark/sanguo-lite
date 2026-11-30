import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { loadCampaignCatalog } from "./catalog.js";

export async function readCampaignCatalog() {
  const data = new URL("../../../../packages/data/", import.meta.url);
  const directory = fileURLToPath(new URL("campaigns/", data));
  const files = (await readdir(directory)).filter((file) => file.endsWith(".json"));
  const [legacy, sources] = await Promise.all([
    readFile(new URL("scenarios/guandu-200.json", data), "utf8"),
    Promise.all(files.map(async (file) => [file, await readFile(join(directory, file), "utf8")] as const)),
  ]);
  return loadCampaignCatalog(legacy, Object.fromEntries(sources));
}
