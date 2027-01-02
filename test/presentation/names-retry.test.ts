import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOUR, MINUTE } from "../../src/index";
import { readGameNames } from "../../src/presentation/index";

const SECOND = 1000;
const DEADLINE = 20 * SECOND;
const always = () => true;
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

interface Asked {
  readonly appId: number;
  readonly answer: (name: string) => void;
  readonly fail: () => void;
}

/** Names 0 to `count` - 1, whose first reads failed; afterwards the `mute` ones are left open. */
async function failedNames(count: number, mute: (appId: number) => boolean) {
  const onError = vi.fn();
  const asked: Asked[] = [];
  let fails = true;
  const names = readGameNames((appId) => {
    if (fails) return Promise.reject(new Error("gone"));
    return new Promise((resolve, reject) => {
      asked.push({ appId, answer: resolve, fail: () => reject(new Error("gone again")) });
      if (!mute(appId)) resolve(`Game ${appId}`);
    });
  }, onError);
  for (let appId = 0; appId < count; appId++) names(appId);
  await settled();
  fails = false;
  onError.mockClear();
  const unread = () => Array.from({ length: count }, (_, id) => id).filter((id) => !names(id));
  return {
    names,
    onError,
    asked,
    unread,
    open: (may = always) => {
      void names.retry?.(may);
      return settled();
    },
    readsOf: (appId: number) => asked.filter((read) => read.appId === appId),
  };
}

describe("names read again from a client that leaves reads unanswered", () => {
  it("go on past one that is never answered, asked again only later", async () => {
    const shown = await failedNames(20, (appId) => appId === 19);
    await shown.open();
    expect(shown.asked).toHaveLength(20);
    expect(shown.unread()).toEqual([19]);
    await vi.advanceTimersByTimeAsync(DEADLINE);
    expect(shown.onError).toHaveBeenCalledOnce();
    for (let times = 0; times < 5; times++) await shown.open();
    expect(shown.readsOf(19)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    await shown.open();
    expect(shown.readsOf(19)).toHaveLength(2);
    expect(shown.asked).toHaveLength(21);
  });

  it("leave room for the others after four that are never answered", async () => {
    const shown = await failedNames(20, (appId) => appId >= 16);
    await shown.open();
    expect(shown.asked.map((read) => read.appId)).toEqual([19, 18, 17, 16]);
    await vi.advanceTimersByTimeAsync(DEADLINE);
    await shown.open();
    expect(shown.unread()).toEqual([16, 17, 18, 19]);
    expect(shown.asked).toHaveLength(20);
    expect(shown.onError).toHaveBeenCalledOnce();
  });

  it("are hardly asked for over an hour in which the panel opens and nothing answers", async () => {
    const shown = await failedNames(300, () => true);
    for (let at = 0; at < HOUR; at += 5 * SECOND) {
      await shown.open();
      await vi.advanceTimersByTimeAsync(5 * SECOND);
    }
    expect(shown.asked.length).toBeGreaterThan(7);
    expect(shown.asked.length).toBeLessThanOrEqual(13);
    expect(new Set(shown.asked.map((read) => read.appId)).size).toBe(shown.asked.length);
  });

  it("all come once such a client answers again", async () => {
    let isMute = true;
    const shown = await failedNames(40, () => isMute);
    await shown.open();
    await vi.advanceTimersByTimeAsync(MINUTE);
    isMute = false;
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    await shown.open();
    expect(shown.unread()).toEqual([]);
  });

  it("take an answer that comes late, and only where the name is still missing", async () => {
    const shown = await failedNames(1, () => true);
    await shown.open();
    await vi.advanceTimersByTimeAsync(11 * MINUTE);
    await shown.open();
    const [first, second] = shown.readsOf(0);
    first?.answer("Birch Hollow");
    await settled();
    expect(shown.names(0)).toBe("Birch Hollow");
    second?.answer("");
    await settled();
    expect(shown.names(0)).toBe("Birch Hollow");
    await vi.advanceTimersByTimeAsync(HOUR);
    await shown.open();
    expect(shown.asked).toHaveLength(2);
  });

  it("stay missing after a late failure, told once", async () => {
    const shown = await failedNames(1, () => true);
    await shown.open();
    await vi.advanceTimersByTimeAsync(DEADLINE);
    shown.asked[0]?.fail();
    await shown.open();
    expect(shown.unread()).toEqual([0]);
    expect(shown.onError).toHaveBeenCalledOnce();
  });

  it("start nothing after a deadline that passes over a game", async () => {
    const shown = await failedNames(20, () => true);
    let isPlaying = false;
    await shown.open(() => !isPlaying);
    isPlaying = true;
    await vi.advanceTimersByTimeAsync(HOUR);
    await shown.open(() => !isPlaying);
    expect(shown.asked).toHaveLength(4);
  });
});

describe("names read for the first time", () => {
  /** `count` names drawn at once from a client that answers each after `after`, or never. */
  async function drawn(count: number, after: (appId: number) => number | null) {
    const onError = vi.fn();
    const read = vi.fn(
      (appId: number) =>
        new Promise<string>((resolve) => {
          const ms = after(appId);
          if (ms !== null) setTimeout(() => resolve(`Game ${appId}`), ms);
        }),
    );
    const names = readGameNames(read, onError);
    const draw = () => Array.from({ length: count }, (_, appId) => names(appId));
    draw();
    const openFor = async (ms: number) => {
      for (let at = 0; at < ms; at += 5 * SECOND) {
        draw();
        void names.retry?.(always);
        await vi.advanceTimersByTimeAsync(5 * SECOND);
      }
    };
    return { onError, read, draw, openFor };
  }

  it("are not asked for twice, nor told, from a client that is only slow", async () => {
    const shown = await drawn(300, (appId) => (12 + (appId % 4)) * SECOND);
    await shown.openFor(MINUTE);
    expect(shown.draw()).toEqual(Array.from({ length: 300 }, (_, appId) => `Game ${appId}`));
    expect(shown.read).toHaveBeenCalledTimes(300);
    expect(shown.onError).not.toHaveBeenCalled();
  });

  it("come late from one slower than the deadline, with no second read and one failure told", async () => {
    const shown = await drawn(300, (appId) => (25 + (appId % 4)) * SECOND);
    await shown.openFor(DEADLINE + 5 * SECOND);
    expect(shown.draw()).not.toContain(null);
    await shown.openFor(MINUTE);
    expect(shown.draw()).toEqual(Array.from({ length: 300 }, (_, appId) => `Game ${appId}`));
    expect(shown.read).toHaveBeenCalledTimes(300);
    expect(shown.onError).toHaveBeenCalledOnce();
  });

  it("are given up when nothing answers, and hardly asked for again in an hour", async () => {
    const shown = await drawn(300, () => null);
    await vi.advanceTimersByTimeAsync(DEADLINE);
    expect(shown.draw()).toEqual(Array.from({ length: 300 }, () => undefined));
    await shown.openFor(HOUR);
    expect(shown.read.mock.calls.length).toBeGreaterThan(300);
    expect(shown.read.mock.calls.length).toBeLessThanOrEqual(306);
    expect(shown.onError.mock.calls.length).toBeLessThanOrEqual(7);
  });

  it("go on to the read made again when one alone is never answered", async () => {
    let isMute = true;
    const shown = await drawn(20, (appId) => (isMute && appId === 7 ? null : 0));
    await vi.advanceTimersByTimeAsync(DEADLINE);
    expect(shown.draw()[7]).toBeUndefined();
    isMute = false;
    await shown.openFor(11 * MINUTE);
    expect(shown.draw()[7]).toBe("Game 7");
    expect(shown.read).toHaveBeenCalledTimes(21);
    expect(shown.onError).toHaveBeenCalledOnce();
  });
});

type Answer = string | Error | null;

/** Names 0 to `count` - 1 over a client that answers each read by `how`, never for null. */
function answering(count: number, how: (appId: number) => Answer, after = 0) {
  const onError = vi.fn();
  const client = { how, open: 0 };
  const names = readGameNames((appId) => {
    client.open++;
    return new Promise((resolve, reject) => {
      const answer = client.how(appId);
      if (answer === null) return;
      setTimeout(() => {
        client.open--;
        if (answer instanceof Error) reject(answer);
        else resolve(answer);
      }, after);
    });
  }, onError);
  const draw = () => Array.from({ length: count }, (_, appId) => names(appId));
  const openFor = async (ms: number, every = 5 * SECOND) => {
    for (let at = 0; at < ms; at += every) {
      draw();
      void names.retry?.(always);
      await vi.advanceTimersByTimeAsync(every);
    }
  };
  draw();
  return { client, names, onError, draw, openFor };
}

const NAMELESS = 10 * MINUTE;
const gone = new Error("gone");

describe("a game's name", () => {
  // The first read is left open and the second made, each to be answered by the test.
  async function twoReads() {
    const answers: ((name: string) => void)[] = [];
    const names = readGameNames(() => new Promise((resolve) => answers.push(resolve)), vi.fn());
    names(0);
    await vi.advanceTimersByTimeAsync(DEADLINE + NAMELESS);
    void names.retry?.(always);
    const answer = async (at: number, name: string) => {
      answers[at]?.(name);
      await settled();
      return names(0);
    };
    return { answer };
  }

  it.each([
    [0, 1],
    [1, 0],
  ])("wins over an empty answer, with read %i answered empty first and then %i", async (a, b) => {
    const reads = await twoReads();
    expect(await reads.answer(a, "")).toBeUndefined();
    expect(await reads.answer(b, "Birch Hollow")).toBe("Birch Hollow");
  });

  it.each([
    [0, 1],
    [1, 0],
  ])("stays when read %i brings it and read %i comes empty later", async (a, b) => {
    const reads = await twoReads();
    await reads.answer(a, "Birch Hollow");
    expect(await reads.answer(b, "")).toBe("Birch Hollow");
  });

  it("that came empty is read again later, and not at every opening", async () => {
    const shown = answering(20, () => "");
    const read = vi.spyOn(shown.client, "how");
    await shown.openFor(NAMELESS - MINUTE);
    expect(read).not.toHaveBeenCalled();
    shown.client.how = (appId) => `Game ${appId}`;
    await shown.openFor(2 * MINUTE);
    expect(shown.draw()).not.toContain(undefined);
  });

  it("gives way to the app id while its read takes long, and is drawn as it comes", async () => {
    const shown = answering(1, () => "Birch Hollow", 15 * SECOND);
    const drawn = vi.fn();
    shown.names.arrived?.subscribe(drawn);
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    expect(shown.draw()).toEqual([null]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(shown.draw()).toEqual([undefined]);
    expect(drawn).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(12 * SECOND);
    expect(shown.draw()).toEqual(["Birch Hollow"]);
    expect(drawn).toHaveBeenCalledTimes(2);
    expect(shown.onError).not.toHaveBeenCalled();
  });

  it("that came late warns of no later read", async () => {
    const onError = vi.fn();
    const answers: ((name: string) => void)[] = [];
    const names = readGameNames(() => new Promise((resolve) => answers.push(resolve)), onError);
    names(0);
    await vi.advanceTimersByTimeAsync(DEADLINE + NAMELESS);
    void names.retry?.(always);
    answers[0]?.("Birch Hollow");
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(answers).toHaveLength(2);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("a list of 300 names", () => {
  // The names drawn, and how often the list was drawn again since the last call.
  function listOver(after: number) {
    const shown = answering(300, (appId) => `Game ${appId}`, after);
    const drawn = vi.fn();
    shown.names.arrived?.subscribe(drawn);
    const timesIn = async (ms: number) => {
      drawn.mockClear();
      await vi.advanceTimersByTimeAsync(ms);
      return drawn.mock.calls.length;
    };
    return { ...shown, timesIn };
  }

  it("is drawn twice at most as their app ids take over, and as the names come", async () => {
    const list = listOver(15 * SECOND);
    expect(await list.timesIn(10 * SECOND)).toBe(2);
    expect(list.draw()).not.toContain(null);
    expect(await list.timesIn(10 * SECOND)).toBe(2);
    expect(list.draw()).not.toContain(undefined);
  });

  it("is drawn twice at most as the names come late", async () => {
    const list = listOver(25 * SECOND);
    await list.timesIn(24 * SECOND);
    expect(await list.timesIn(10 * SECOND)).toBe(2);
    expect(list.draw()).not.toContain(undefined);
  });
});

describe("the names of a client that answers only some reads", () => {
  it("come four at once from its first answer on", async () => {
    const shown = answering(300, () => null, SECOND);
    await shown.openFor(30 * MINUTE);
    shown.client.how = (appId) => `Game ${appId}`;
    const before = shown.client.open;
    while (!shown.draw().some(Boolean)) await shown.openFor(SECOND, SECOND);
    await shown.openFor(75 * SECOND, SECOND);
    expect(shown.draw()).not.toContain(undefined);
    expect(shown.client.open).toBe(before);
  });

  it("do not pile up where the others are refused", async () => {
    const shown = answering(300, (appId) => (appId % 2 ? null : gone));
    await shown.openFor(6 * HOUR);
    expect(shown.client.open).toBeLessThanOrEqual(150 + 36);
  });

  it("tell a read with no answer and a refused one, each once", async () => {
    const shown = answering(8, () => "");
    await shown.openFor(MINUTE);
    shown.client.how = (appId) => (appId < 4 ? null : gone);
    await shown.openFor(NAMELESS);
    const told = shown.onError.mock.calls.map(([error]) => (error as Error).message);
    expect(told.sort()).toEqual(["gone", "the client did not answer in time"]);
  });
});
