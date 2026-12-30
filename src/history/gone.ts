// The raw events of sessions that are not to come back, let go of while a game open since before
// them still needs the log.
import { MAX_APP_ID, type RawEvent } from "../sessions/events";
import type { BuildResult, Session } from "../sessions/sessions";
import { againAfter, playOf } from "./ids";
import { withoutSpare } from "./retention";

/** What tells which sessions a log may lose. */
export interface Losable {
  /** Sessions that are not to come back. */
  readonly gone: ReadonlySet<string>;
  /** Sessions held as records: the log need not make them again, only not otherwise. */
  readonly recorded: ReadonlySet<string>;
  /** Builds the sessions, the shortest too: what is left of a play may never show as one. */
  readonly build: (raw: readonly RawEvent[]) => BuildResult;
}

/** One play of a game, from its start to the game's next, with the sessions its sleeps cut it in. */
interface Play {
  readonly appId: number;
  /** The number its sessions keep, wherever its start stands in the log. */
  readonly number: number;
  readonly from: number;
  readonly to: number;
  /** The first session of it the log still has to make, by its first event. */
  readonly needed: number;
}

/** The name of a play whose game is gone: no game has it, and no session of it is shown. */
const MASK = "\u0000";

const MOST_SLEEPS = 8;

const everyOne = ({ sessions, open }: BuildResult) => [...sessions, ...open];

/** A session as text, without the numbers of the events around it. */
function textOf(s: Session): string {
  const { lastSeq: _last, originSeq: _origin, play: _play, ...told } = s;
  return JSON.stringify([playOf(s), told]);
}

const isShown = (s: Session) => s.name !== MASK;

/** What was built without the plays whose game is gone. Their spans go too, so that they hold no
 *  event of their own in the log. */
export function withoutMasked(built: BuildResult): BuildResult {
  const masked = everyOne(built).filter((s) => !isShown(s));
  if (masked.length === 0) return built;
  const hidden = new Set(masked.map((s) => `${s.originSeq}-${s.lastSeq}`));
  return {
    ...built,
    sessions: built.sessions.filter(isShown),
    open: built.open.filter(isShown),
    spans: built.spans.filter(([origin, last]) => !hidden.has(`${origin}-${last}`)),
  };
}

const isActive = (e: RawEvent) => e.kind === "idle" && e.state === "active";

/** Whether the device sleeps after an event, `asleep` telling whether it did before. */
const sleepsAfter = (e: RawEvent, asleep: boolean) =>
  e.kind === "suspend" || (asleep && !["resume", "app.start"].includes(e.kind) && !isActive(e));

/** The starts told while the device slept, by their numbers: they told of its waking too. */
function wakingStarts(raw: readonly RawEvent[]): Set<number> {
  const waking = new Set<number>();
  let asleep = false;
  for (const e of raw) {
    if (asleep && e.kind === "app.start") waking.add(e.seq);
    asleep = sleepsAfter(e, asleep);
  }
  return waking;
}

const isIn = (e: RawEvent, { appId, from }: Play, to: number) =>
  "appId" in e && e.appId === appId && e.seq >= from && e.seq < to;

/** The game's starts and stops of the play, up to the first session still needed, as marks of
 *  their moments, which name no game. */
function unnamed(raw: readonly RawEvent[], play: Play): RawEvent[] {
  const waking = wakingStarts(raw);
  return raw.map((e) => {
    if (!isIn(e, play, Math.min(play.to, play.needed))) return e;
    const { seq, run, at, mono } = e;
    if (waking.has(seq)) return { kind: "resume", uncertain: true, seq, run, at, mono };
    return { kind: "checkpoint", seq, run, at, mono };
  });
}

/** The game's starts and stops of the play, up to the first session still needed, under an id no
 *  game in the log has: they still weigh on the others, and name no game. */
function masked(raw: readonly RawEvent[], play: Play): RawEvent[] {
  const used = new Set(raw.map((e) => ("appId" in e ? e.appId : 0)));
  let appId = MAX_APP_ID;
  while (used.has(appId)) appId--;
  return raw.map((e) => {
    if (!isIn(e, play, Math.min(play.to, play.needed))) return e;
    return e.kind === "app.start" ? { ...e, appId, name: MASK } : ({ ...e, appId } as RawEvent);
  });
}

/** The moment just before an event: that of a suspend, or the one a sleep began that the clocks
 *  alone tell. */
function momentBefore(e: RawEvent, last: RawEvent): Pick<RawEvent, "run" | "at" | "mono"> {
  if (e.kind === "suspend" || e.run !== last.run) return e;
  return { run: e.run, at: last.at + e.mono - last.mono, mono: e.mono };
}

/** The log with the game started again right before the event at `index`. */
function startedBefore(
  raw: readonly RawEvent[],
  { appId, number }: Play,
  index: number,
  name: string | undefined,
): RawEvent[] {
  const [last, e] = [raw[index - 1], raw[index]];
  const { run, at, mono } = momentBefore(e, last);
  const stamp = { seq: againAfter(last.seq, number), run, at, mono };
  const start: RawEvent = {
    kind: "app.start",
    appId,
    ...(name !== undefined && { name }),
    play: number,
    ...stamp,
  };
  return [...raw.filter((each) => each.seq !== start.seq), start].sort((a, b) => a.seq - b.seq);
}

/** The name the game's starts tell in a play. */
function nameIn(raw: readonly RawEvent[], play: Play): string | undefined {
  const named = raw.find((e) => isIn(e, play, play.to) && e.kind === "app.start" && e.name);
  return named?.kind === "app.start" ? named.name : undefined;
}

/** The game started again as late as it can be, so that nothing is played before the needed
 *  session: before one of the latest sleeps ahead of it, or before it. */
function restarted(raw: readonly RawEvent[], left: readonly RawEvent[], play: Play): RawEvent[][] {
  const end = left.findIndex((e) => e.seq === play.needed);
  const sleeps = left.flatMap((e, i) =>
    e.kind === "suspend" && e.seq > play.from && i < end ? [i] : [],
  );
  const name = nameIn(raw, play);
  const places = [...sleeps.slice(-MOST_SLEEPS).reverse(), end];
  return places.map((index) => startedBefore(left, play, index, name));
}

/** The log without a play, each way it can be, the plainest first. */
function rewrites(raw: readonly RawEvent[], play: Play): RawEvent[][] {
  const ways = [unnamed(raw, play), masked(raw, play)];
  if (play.needed === Number.POSITIVE_INFINITY) return ways;
  return ways.flatMap((left) => restarted(raw, left, play));
}

/** The plays with a session that is gone, each as it can go: without the recorded sessions that go
 *  on from it, or with them. */
function playsOf(all: readonly Session[], { gone, recorded }: Losable): Play[][] {
  const origins = new Map(all.filter((s) => gone.has(s.id)).map((s) => [s.originSeq, s]));
  return [...origins].map(([from, one]) => {
    const { appId } = one;
    const number = playOf(one) ?? from;
    const later = all.filter((s) => s.appId === appId && s.originSeq > from);
    const to = Math.min(...later.map((s) => s.originSeq));
    const others = all.filter((s) => s.originSeq === from && !gone.has(s.id));
    const needed = others.filter((s) => !recorded.has(s.id));
    return [needed, others]
      .map((stay) => Math.min(...stay.map((s) => s.firstSeq)))
      .filter((first) => first > from)
      .map((first) => ({ appId, number, from, to, needed: first }));
  });
}

/**
 * The raw events with nothing that tells of the sessions that are gone: the starts and stops of
 * their games become marks that name none, and a game still open starts just before the session
 * it is in. Every other session reads as it did; what cannot go without changing one stays.
 */
export function withoutGone(raw: readonly RawEvent[], losable: Losable): readonly RawEvent[] {
  const { gone, recorded } = losable;
  if (gone.size === 0) return raw;
  const read = (log: readonly RawEvent[]) => everyOne(withoutMasked(losable.build(log)));
  const all = read(raw);
  const before = new Set(all.map(textOf));
  const needed = all.filter((s) => !gone.has(s.id) && !recorded.has(s.id));
  const isSame = (log: readonly RawEvent[]) => {
    const after = new Set(read(log).map(textOf));
    return needed.every((s) => after.has(textOf(s))) && [...after].every((s) => before.has(s));
  };
  const letGo = (log: readonly RawEvent[], ways: Play[]) =>
    ways.flatMap((play) => rewrites(log, play)).find(isSame) ?? log;
  const left = playsOf(all, losable).reduce(letGo, raw);
  const goneIn = (sessions: readonly Session[]) => sessions.filter((s) => gone.has(s.id)).length;
  if (goneIn(read(left)) === goneIn(all)) return raw;
  // What one play could not leave may leave once another has.
  return withoutGone(withoutSpare(left), losable);
}
