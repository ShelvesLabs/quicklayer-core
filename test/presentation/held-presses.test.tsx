import type { HostUiPort } from "@shelveslabs/ui";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { leaveOutHeld } from "../../src/presentation/held-presses";

const OK = 1;
const CANCEL = 2;
const UP = 9;
const DOWN = 10;
const LEFT = 11;
const RIGHT = 12;
const CODES = { OK, CANCEL, DIR_UP: UP, DIR_DOWN: DOWN, DIR_LEFT: LEFT, DIR_RIGHT: RIGHT };
const NAMES = ["vgp_onbuttondown", "vgp_ondirection"] as const;

let box: HTMLElement;
let heard: Mock<(event: Event) => void>;
let stop: () => void;
let focus: object | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "<div><button></button><button></button></div>";
  box = document.querySelector("div") as HTMLElement;
  heard = vi.fn<(event: Event) => void>();
  for (const name of NAMES) box.addEventListener(name, heard);
  focus = { buttonCodes: CODES };
  stop = leaveOutHeld(box, () => ({ focus }) as HostUiPort);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

// Told to a card with no focus coming in, as in a window without the system's focus.
function press(button: number, is_repeat = false, card = 0) {
  const told = NAMES.map((name) => {
    const detail = { button, is_repeat };
    const event = new CustomEvent(name, { bubbles: true, cancelable: true, detail });
    document.querySelectorAll("button")[card]?.dispatchEvent(event);
    return event.defaultPrevented;
  });
  const count = heard.mock.calls.length;
  heard.mockClear();
  return { count, kept: told.every(Boolean) };
}

const HEARD = { count: 2, kept: false };
const KEPT = { count: 0, kept: true };

describe("a button held since before the focus came in", () => {
  it("is heard only once pressed anew, with no focus told", () => {
    expect(press(LEFT, true)).toEqual(KEPT);
    vi.advanceTimersByTime(50);
    expect(press(LEFT, true)).toEqual(KEPT);
    expect(press(LEFT)).toEqual(HEARD);
    vi.advanceTimersByTime(400);
    expect(press(LEFT, true)).toEqual(HEARD);
  });

  it("is heard for as long as it is held, across the cards", () => {
    press(LEFT);
    vi.advanceTimersByTime(400);
    for (let repeat = 0; repeat < 40; repeat++) {
      expect(press(LEFT, true, repeat % 2)).toEqual(HEARD);
      vi.advanceTimersByTime(50);
    }
  });

  it("is kept out after another button, or after the same one of an earlier visit", () => {
    press(DOWN);
    expect(press(LEFT, true)).toEqual(KEPT);
    press(LEFT);
    vi.advanceTimersByTime(1000);
    expect(press(LEFT, true)).toEqual(KEPT);
  });

  it.each([
    ["up", UP, HEARD],
    ["down", DOWN, HEARD],
    ["left", LEFT, KEPT],
    ["right", RIGHT, KEPT],
    ["A", OK, KEPT],
    ["B", CANCEL, KEPT],
  ])("only moves the focus on when it is up or down: %s", (_name, button, answer) => {
    expect(press(button, true)).toEqual(answer);
    expect(press(button, true, 1)).toEqual(answer);
  });

  it("is told by the unconfirmed codes where the host has none, never over a known one", () => {
    focus = { buttonCodes: { OK, CANCEL }, unconfirmedCodes: { DIR_UP: UP, DIR_DOWN: OK } };
    expect(press(UP, true)).toEqual(HEARD);
    expect(press(OK, true)).toEqual(KEPT);
    focus = undefined;
    expect(press(DOWN, true)).toEqual(KEPT);
  });

  it("is heard after the end", () => {
    stop();
    expect(press(LEFT, true)).toEqual(HEARD);
  });
});
