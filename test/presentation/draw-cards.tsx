import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act } from "react";
import { type ContextCard, HOUR, MINUTE } from "../../src/index";
import {
  type CardActions,
  DEFAULT_DISPLAY,
  type GamePlay,
  OverlayCards,
  type OverlayCardsProps,
} from "../../src/presentation/index";
import { mount } from "./render";

const card = (appId: number): ContextCard => ({
  kind: "context",
  type: "recent",
  appId,
  name: `G${appId}`,
  score: 0.9,
  confidence: "high",
  evidence: [{ kind: "sessions-week", count: 2 }],
});
export const RESULT = { cards: [card(1), card(2), card(3)], considered: 3, suppressed: 0 };

const PLAY: GamePlay = {
  todayMs: 80 * MINUTE,
  weekMs: 6 * HOUR + 5 * MINUTE,
  deviceMs: 48 * HOUR,
  sessions: 57,
  last: [
    { id: "a", start: Date.UTC(2026, 9, 13, 21, 10), activeMs: 80 * MINUTE, recent: true },
    { id: "b", start: Date.UTC(2026, 9, 12, 21, 10), activeMs: 20 * MINUTE, recent: true },
  ],
};

export const MODES = ["stack", "list", "grid"] as const;
export const EVERY_MODE = ["panel", ...MODES] as const;
type Mode = (typeof EVERY_MODE)[number];

export async function drawCards(
  mode: Mode,
  props: Partial<OverlayCardsProps> = {},
  ui?: HostUiPort,
  page?: Document,
) {
  const asked: string[] = [];
  const actions: CardActions = {
    openDetail: (appId) => void asked.push(`detail ${appId}`),
    hide: () => undefined,
    onLeave: () => void asked.push("leave"),
  };
  const element = (more: Partial<OverlayCardsProps>, shown: Mode) => (
    <ShProvider pluginId="cards" ui={ui}>
      <OverlayCards
        result={RESULT}
        display={{ ...DEFAULT_DISPLAY, mode: shown }}
        play={() => PLAY}
        actions={actions}
        {...props}
        {...more}
      />
    </ShProvider>
  );
  const view = await mount(element({}, mode), page);
  const c = view.container;
  const findBack = () => inside().find((shown) => shown.textContent === "Back");
  const inside = () => [...(column()?.querySelectorAll<HTMLElement>(".ql-card") ?? [])];
  const column = () => c.querySelector(".sh-layer-flyout");
  return {
    asked,
    column,
    card: (at: number) => c.querySelectorAll<HTMLElement>(".ql-card")[at],
    inside,
    findBack,
    root: () => c.querySelector<HTMLElement>(".ql-layer"),
    draw: (more: Partial<OverlayCardsProps>, shown = mode) =>
      act(async () => view.root.render(element(more, shown))),
    unmount: view.unmount,
  };
}
