import type { ReplayDocument } from "../../core/src/replay.js";

export type CampaignTab = "map" | "people" | "diplomacy" | "fronts";
type PlayScreen =
  | { readonly kind: "title" }
  | { readonly kind: "play"; readonly tab: CampaignTab };

export type CampaignScreen = PlayScreen | {
  readonly kind: "audit";
  readonly replay: ReplayDocument;
  readonly step: number;
  readonly returnTo: PlayScreen;
};

export type ScreenAction =
  | { readonly type: "title" }
  | { readonly type: "play"; readonly tab: CampaignTab }
  | { readonly type: "audit"; readonly replay: ReplayDocument }
  | { readonly type: "seek"; readonly step: number }
  | { readonly type: "leave-audit" };

export function reduceCampaignScreen(screen: CampaignScreen, action: ScreenAction): CampaignScreen {
  switch (action.type) {
    case "title": return { kind: "title" };
    case "play": return { kind: "play", tab: action.tab };
    case "audit": return {
      kind: "audit", replay: action.replay, step: action.replay.commands.length,
      returnTo: screen.kind === "audit" ? screen.returnTo : screen,
    };
    case "seek": return screen.kind === "audit" && Number.isInteger(action.step)
      ? { ...screen, step: Math.max(0, Math.min(screen.replay.commands.length, action.step)) } : screen;
    case "leave-audit": return screen.kind === "audit" ? screen.returnTo : screen;
  }
}
