import { describe, expect, it } from "vitest";
import { backendInput, INPUT_METHOD, inputStatusOf } from "../../src/capture/input";
import type { InputState } from "../../src/sessions/events";
import { flush, manualTime, T0 } from "../helpers";

function backend(replies: unknown[]) {
  const asked: string[] = [];
  const ask = async (method: string) => {
    asked.push(method);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { ask, asked };
}

describe("the backend's input reading", () => {
  it("reads the state and when it set in, and nothing else", () => {
    expect(inputStatusOf({ state: "idle", since: T0 })).toEqual({ state: "idle", since: T0 });
    expect(inputStatusOf({ state: "unavailable", since: null })).toBeNull();
    expect(inputStatusOf({ state: "idle", since: 1.5 })).toBeNull();
    expect(inputStatusOf(null)).toBeNull();
  });

  it("tells each change once, dated by the backend, until unsubscribed", async () => {
    const time = manualTime(T0);
    const { ask, asked } = backend([
      { state: "active", since: T0 - 5 },
      { state: "active", since: T0 + 1 },
      new Error("gone"),
      { state: "idle", since: T0 + 50 },
    ]);
    const told: [InputState, number | undefined][] = [];
    const off = backendInput(ask, time.scheduler, 30).follow((state, at) => told.push([state, at]));
    for (let i = 0; i < 3; i++) {
      await flush();
      time.advance(30);
    }
    await flush();
    off();
    time.advance(300);
    await flush();
    expect(told).toEqual([
      ["active", T0 - 5],
      ["idle", T0 + 50],
    ]);
    expect(asked).toEqual(Array(4).fill(INPUT_METHOD));
  });

  it("tells nothing while the backend says unavailable", async () => {
    const time = manualTime(T0);
    const { ask } = backend([{ state: "unavailable", since: null }]);
    const told: InputState[] = [];
    const off = backendInput(ask, time.scheduler).follow((state) => told.push(state));
    await flush();
    off();
    expect(told).toEqual([]);
  });
});
