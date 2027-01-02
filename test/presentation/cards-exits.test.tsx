import {
  act,
  type FocusEventHandler,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { describe, expect, it, vi } from "vitest";
import {
  type CardMode,
  createArt,
  createDisplay,
  DEFAULT_DISPLAY,
  OverlayCardRoot,
  type OverlayCardRootProps,
} from "../../src/presentation/index";
import { languages, startedEngine } from "./kit";
import { mount } from "./render";

const CODES = {
  OK: 1,
  CANCEL: 2,
  OPTIONS: 4,
  DIR_UP: 9,
  DIR_DOWN: 10,
  DIR_LEFT: 11,
  DIR_RIGHT: 12,
};

interface TargetProps {
  readonly onGamepadDirection?: (event: Event) => unknown;
  readonly onMoveUp?: () => unknown;
  readonly onMoveDown?: () => unknown;
  readonly onActivate?: () => void;
  readonly onFocus?: FocusEventHandler;
  readonly className?: string;
  readonly children?: ReactNode;
  readonly ref?: Ref<HTMLDivElement>;
}

const targets = new Map<Element, TargetProps>();

/** The client's focus target: a stop where it can be activated, a group where not. */
function FocusTarget(props: TargetProps) {
  const own = useRef<HTMLDivElement>(null);
  useImperativeHandle(props.ref, () => own.current as HTMLDivElement);
  useLayoutEffect(() => void targets.set(own.current as Element, props));
  return (
    <div
      ref={own}
      tabIndex={props.onActivate ? 0 : undefined}
      {...{ className: props.className, onFocus: props.onFocus }}
    >
      {props.children}
    </div>
  );
}

const STOP = "[tabindex='0']";
type Way = "up" | "down";
const STEP = { up: -1, down: 1 } as const;
const ASKED = { up: "onMoveUp", down: "onMoveDown" } as const;

// The client tells the press to the targets around the focus, then moves it along the column unless
// a group it would leave keeps it.
function moved(way: Way) {
  const from = document.activeElement as HTMLElement;
  const around = [...targets].filter(([element]) => element.contains(from));
  const detail = { button: way === "up" ? CODES.DIR_UP : CODES.DIR_DOWN };
  const press = new CustomEvent("vgp_ondirection", { detail });
  if (around.some(([, props]) => props.onGamepadDirection?.(press) === true)) return;
  const stops = [...document.querySelectorAll<HTMLElement>(STOP)];
  const next = stops[stops.indexOf(from) + STEP[way]];
  const left = around.filter(([element]) => !next || !element.contains(next));
  if (left.some(([, props]) => props[ASKED[way]]?.() === true)) return;
  next?.focus();
}

const press = (way: Way, is_repeat = false) =>
  act(async () => {
    const event = new CustomEvent("vgp_onbuttondown", {
      bubbles: true,
      cancelable: true,
      detail: { button: way === "up" ? CODES.DIR_UP : CODES.DIR_DOWN, is_repeat },
    });
    if (document.activeElement?.dispatchEvent(event)) moved(way);
    await new Promise((done) => setTimeout(done, 5));
  });

const other = (id: string) => (
  <FocusTarget>
    <FocusTarget onActivate={() => {}}>
      <span id={id} />
    </FocusTarget>
  </FocusTarget>
);

interface Side {
  readonly above?: ReactNode;
  readonly below?: ReactNode;
  readonly exits?: OverlayCardRootProps["exits"];
}

/** A side several plugins share, whose host holds the edges of the whole column. */
async function side(mode: CardMode, { above, below, exits = ["up", "down"] }: Side) {
  const { engine } = await startedEngine("week-of-play");
  const edge = vi.fn(() => true);
  const onLeave = vi.fn();
  const view = await mount(
    <FocusTarget onMoveUp={edge} onMoveDown={edge}>
      {above}
      <OverlayCardRoot
        engine={engine}
        display={createDisplay({ declared: { ...DEFAULT_DISPLAY, mode } })}
        art={createArt({ source: null })}
        i18n={languages().i18n}
        ui={{ focus: { FocusTarget, buttonCodes: CODES } } as OverlayCardRootProps["ui"]}
        actions={{ openDetail: () => {}, hide: () => {}, onLeave }}
        exits={exits}
      />
      {below}
    </FocusTarget>,
  );
  const cards = [...view.container.querySelectorAll<HTMLElement>(".sh-layer-card")];
  expect(cards.length).toBeGreaterThan(1);
  return {
    edge,
    onLeave,
    focus: (at: number) => act(async () => cards.at(at)?.focus()),
    /** The card with the focus, or the other plugin's stop. */
    at: () =>
      document.activeElement?.firstElementChild?.id ||
      cards.indexOf(document.activeElement as HTMLElement),
    last: cards.length - 1,
    async close() {
      await view.unmount();
      targets.clear();
      await engine.dispose();
    },
  };
}

describe("the stack on a side other plugins share", () => {
  it("let up and down go on to them, without going back to the menu", async () => {
    const shown = await side("stack", { above: other("above"), below: other("below") });
    await shown.focus(-1);
    await press("down");
    expect(shown.at()).toBe("below");
    await press("up");
    expect(shown.at()).toBe(shown.last);
    await shown.focus(0);
    await press("up");
    expect(shown.at()).toBe("above");
    expect(shown.onLeave).not.toHaveBeenCalled();
    await shown.close();
  });

  it("keep the focus where the next plugin shows nothing, or alone", async () => {
    for (const below of [<FocusTarget key="empty" />, undefined]) {
      const shown = await side("stack", { below });
      await shown.focus(-1);
      await press("down");
      expect(shown.at()).toBe(shown.last);
      await shown.focus(0);
      await press("up");
      expect(shown.at()).toBe(0);
      expect(shown.edge).toHaveBeenCalledTimes(2);
      await shown.close();
    }
  });

  it("let a way held down since another plugin cross both", async () => {
    const shown = await side("stack", { above: other("above"), below: other("below") });
    await shown.focus(0);
    await press("up");
    await press("down");
    expect(shown.at()).toBe(0);
    for (let card = 1; card <= shown.last; card++) {
      await press("down", true);
      expect(shown.at()).toBe(card);
    }
    await press("down", true);
    expect(shown.at()).toBe("below");
    await press("up");
    for (let card = shown.last - 1; card >= 0; card--) {
      await press("up", true);
      expect(shown.at()).toBe(card);
    }
    await press("up", true);
    expect(shown.at()).toBe("above");
    await shown.close();
  });

  it("take the focus back without the exits", async () => {
    const shown = await side("stack", { above: other("above"), below: other("below"), exits: [] });
    await shown.focus(-1);
    await press("down");
    expect(shown.at()).toBe(shown.last);
    await shown.focus(0);
    await press("up");
    expect(shown.at()).toBe(0);
    await shown.close();
  });
});

describe("the other layouts on a side other plugins share", () => {
  it.each(["list", "grid"] as const)("keeps up and down in the %s", async (mode) => {
    const shown = await side(mode, { above: other("above"), below: other("below") });
    await shown.focus(-1);
    await press("down");
    expect(shown.at()).toBe(shown.last);
    await shown.focus(0);
    await press("up");
    expect(shown.at()).toBe(0);
    await shown.close();
  });

  it("goes around the panel's ends", async () => {
    const shown = await side("panel", { above: other("above"), below: other("below") });
    await shown.focus(-1);
    await press("down");
    expect(shown.at()).toBe(0);
    await press("up");
    expect(shown.at()).toBe(shown.last);
    expect(shown.onLeave).not.toHaveBeenCalled();
    await shown.close();
  });
});
