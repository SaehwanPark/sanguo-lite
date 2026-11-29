import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseScenario } from "../dist/packages/core/src/scenario.js";

const scenarioDirectory = "packages/data/scenarios";
const files = (await readdir(scenarioDirectory)).filter((file) => file.endsWith(".json")).sort();
let hasErrors = false;

for (const file of files) {
  const scenarioPath = join(scenarioDirectory, file);
  const input = JSON.parse(await readFile(scenarioPath, "utf8"));
  const result = parseScenario(input);
  if (!result.ok) {
    hasErrors = true;
    console.error(`${scenarioPath}:`);
    for (const issue of result.issues) {
      console.error(`  ${issue.path}: ${issue.message}`);
    }
  } else {
    console.log(`${scenarioPath}: valid (${result.value.factions.length} factions, ${result.value.cities.length} cities, ${result.value.generals.length} generals)`);
  }
}

if (files.length === 0) {
  console.error(`${scenarioDirectory}: no scenario JSON files found`);
  hasErrors = true;
}

if (hasErrors) {
  process.exitCode = 1;
}
