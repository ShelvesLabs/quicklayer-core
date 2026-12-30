// A month of play written by hand, and random changes of the kind a person makes to it.
import type { Revision, SessionChange } from "../../src/history/revisions";
import type { KeyValue } from "../../src/history/storage";
import type { HistoryStore } from "../../src/history/store";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE, SECOND } from "../../src/shared/time";
import { rng, T0 } from "../helpers";

export const HERE = "e".repeat(32);
export const THERE = "c".repeat(32);
export const ACCOUNT = "a".repeat(32);
export const OTHER = "b".repeat(32);

export const played = (id: string, start: number, over: Partial<Session> = {}): Session => ({
  id,
  appId: Number(/(\d+)@/.exec(id)?.[1]),
  name: "Moss Valley",
  account: ACCOUNT,
  start,
  end: start + HOUR,
  activeMs: 50 * MINUTE,
  idleMs: 10 * MINUTE,
  uncertainMs: 2 * MINUTE,
  interruptions: 1,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: { startUncertain: true },
  battery: { state: "discharge", from: 90, to: 70 },
  firstSeq: 1,
  lastSeq: 2,
  originSeq: 1,
  ...over,
});

/** Two sessions a day of three games, the days before `T0`, never two at once. */
export function month(seed: number, days = 25): Session[] {
  const next = rng(seed);
  return Array.from({ length: days * 2 }, (_, n) => {
    const start = T0 - days * DAY + n * 12 * HOUR + Math.floor(next() * 3 * HOUR);
    const activeMs = (5 + Math.floor(next() * 200)) * MINUTE + Math.floor(next() * 60) * SECOND;
    return played(`${1 + Math.floor(next() * 3)}@${100 + n}`, start, {
      end: start + activeMs + 20 * MINUTE,
      activeMs,
    });
  });
}

type Next = () => number;

const pick = <T>(items: readonly T[], next: Next): T => items[Math.floor(next() * items.length)];

const minutes = (next: Next, most: number) => (1 + Math.floor(next() * most)) * MINUTE;

const MAKERS: readonly ((
  sessions: readonly Session[],
  next: Next,
  made: readonly Revision[],
) => SessionChange)[] = [
  (sessions, next) => {
    const s = pick(sessions, next);
    const start = s.start + minutes(next, 30);
    const activeMs = minutes(next, 60);
    return { kind: "times", session: s.id, start, end: start + activeMs + HOUR, activeMs };
  },
  (_sessions, next) => {
    const start = T0 - Math.floor(next() * 20 * DAY) - 5 * HOUR;
    const activeMs = minutes(next, 90);
    return { kind: "add", appId: 9, account: ACCOUNT, start, end: start + activeMs, activeMs };
  },
  (sessions, next) => ({
    kind: "exclude",
    sessions: [...new Set([pick(sessions, next).id, pick(sessions, next).id])],
  }),
  (sessions, next) => {
    const s = pick(sessions, next);
    return { kind: "split", session: s.id, cut: Math.round((s.start + s.end) / 2) };
  },
  (sessions, next) => {
    const first = pick(sessions, next);
    const lane = sessions.filter((s) => s.appId === first.appId && s.account === first.account);
    const at = lane.indexOf(first);
    return { kind: "join", sessions: lane.slice(at, at + 2).map((s) => s.id) };
  },
  (sessions, next) => ({ kind: "move", sessions: [pick(sessions, next).id], appId: 7 }),
  (sessions, next) => ({ kind: "move", sessions: [pick(sessions, next).id], account: OTHER }),
  (_sessions, next, made) => ({
    kind: "undo",
    revision: made.length > 0 ? pick(made, next).id : "",
  }),
];

/** A change that may be refused, as a person's may. */
export const randomChange = (
  sessions: readonly Session[],
  next: Next,
  made: readonly Revision[] = [],
): SessionChange => pick(MAKERS, next)(sessions, next, made);

/** The six keys of a history with these sessions kept whole. */
export const holding = (sessions: readonly Session[], more: Record<string, unknown> = {}) => ({
  meta: { schema: 2, nextSeq: 900, run: 0, overflow: 0, device: HERE },
  raw: [],
  sessions,
  daily: [],
  corrections: [],
  prefs: { paused: false },
  ...more,
});

/** A store whose writes stop for good after `left` more of them, as a device losing power. */
export function cutAfter(inner: KeyValue, left: number): KeyValue {
  const refused = () => {
    if (left-- <= 0) throw new Error("storage gone");
  };
  return {
    get: (key) => inner.get(key),
    set: async (key, value) => {
      refused();
      await inner.set(key, value);
    },
    remove: async (key) => {
      refused();
      await inner.remove(key);
    },
  };
}

/** Random changes through the store; gives how many it took. */
export async function changeAtRandom(
  store: HistoryStore,
  seed: number,
  count: number,
  now = T0,
): Promise<number> {
  const next = rng(seed);
  let taken = 0;
  for (let n = 0; n < count; n++) {
    const { sessions, revised } = store.view(now);
    const outcome = await store.revise(randomChange(sessions, next, revised?.revisions), now);
    taken += Number(outcome.ok);
  }
  return taken;
}
