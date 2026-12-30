import { describe, expect, it, vi } from "vitest";
import { memoryKeyValue } from "../../src/index";
import {
  ADDITIONAL_SECTION,
  followOwnTab,
  OWN_TAB_SWITCH,
  ownTabAsked,
  storedSettings,
} from "../../src/presentation/index";

function followed(on = false) {
  const { port } = storedSettings(memoryKeyValue(), vi.fn());
  port.set(OWN_TAB_SWITCH, on);
  const turn = vi.fn();
  return { port, turn, stop: followOwnTab(port, turn) };
}

describe("QuickLayer's own tab", () => {
  it("is asked by a switch of the additional features, off by default", () => {
    const field = ADDITIONAL_SECTION.fields.find((f) => f.id === OWN_TAB_SWITCH);
    expect(field).toMatchObject({ type: "toggle", default: false });
  });

  it("is asked only while the switch is on", () => {
    expect(ownTabAsked({})).toBe(false);
    expect(ownTabAsked({ [OWN_TAB_SWITCH]: false })).toBe(false);
    expect(ownTabAsked({ [OWN_TAB_SWITCH]: "true" })).toBe(false);
    expect(ownTabAsked({ [OWN_TAB_SWITCH]: true })).toBe(true);
  });

  it("tells the switch's turns, once each", () => {
    const { port, turn } = followed();
    expect(turn).not.toHaveBeenCalled();
    port.set(OWN_TAB_SWITCH, true);
    port.set(OWN_TAB_SWITCH, true);
    port.set("showCards", false);
    expect(turn.mock.calls).toEqual([[true]]);
    port.set(OWN_TAB_SWITCH, false);
    port.set("showCards", true);
    expect(turn.mock.calls).toEqual([[true], [false]]);
  });

  it("tells at once a tab already asked", () => {
    const { turn } = followed(true);
    expect(turn.mock.calls).toEqual([[true]]);
  });

  it("takes the tab away when it stops, and follows no more", () => {
    const { port, turn, stop } = followed(true);
    stop();
    expect(turn.mock.calls).toEqual([[true], [false]]);
    port.set(OWN_TAB_SWITCH, false);
    port.set(OWN_TAB_SWITCH, true);
    stop();
    expect(turn).toHaveBeenCalledTimes(2);
  });

  it("stops in silence while the tab was never asked", () => {
    const { turn, stop } = followed();
    stop();
    expect(turn).not.toHaveBeenCalled();
  });
});
