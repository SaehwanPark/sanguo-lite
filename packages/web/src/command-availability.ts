import { equalJson } from "../../core/src/equal-json.js";
import type { CityId, GameCommand } from "../../core/src/model.js";

export function commandIsAvailable(commands: readonly GameCommand[], command: GameCommand): boolean {
  return commands.some((candidate) => candidate.type === command.type && equalJson(candidate, command));
}

export function cityActionCityId(command: GameCommand): CityId | null {
  switch (command.type) {
    case "developCity":
    case "trainTroops":
    case "improveCityCommerce":
    case "improveCityIrrigation":
    case "recruitTroops":
    case "searchGeneral":
    case "recruitGeneral":
      return command.cityId;
    case "march":
    case "transportTroops":
    case "moveGeneral":
      return command.sourceCityId;
    default:
      return null;
  }
}
