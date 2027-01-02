import type { PowerSample } from "../power/power";
import { DAY, HOUR, MINUTE } from "../shared/time";
import { normalizeTimes, DEFAULT_CLOCK_TOLERANCE_MS, type ClockReport } from "./clock";
import type { FocusState, IdleState, InputState, RawEvent } from "./events";
import {
  addReading,
  addSleep,
  endStretch,
  keptStretches,
  type PowerStretch,
  type StretchDraft,
} from "./stretches";

// Session builder: pure, the same events and `now` always give the same sessions.

/** What decides how events become sessions. */
export interface BuilderOptions {
  /** Closed sessions with less active time are dropped (accidental launches). */
  readonly minSessionMs: number;
  /** A stop followed by a start of the same app within this gap is one session (quick restart). */
  readonly mergeGapMs: number;
  /** Active time above this is capped and flagged (a lost stop event, a game left running). */
  readonly maxSessionMs: number;
  /** A sleep at least this long ends the session; the game continues in a new, resumed one. */
  readonly splitAfterSuspendMs: number;
  /** After a crash or restart, a session continues if its app is seen again within this gap. */
  readonly recoveryGapMs: number;
  /** A loss of focus longer than this counts as an interruption, in ms. */
  readonly focusInterruptMs: number;
  /** How far the clocks may disagree before a step is adjusted, in ms. */
  readonly clockToleranceMs: number;
  /** Idle time counts as active, and uncertain, up to this long after the last input; past it,
   *  idle. None by default. */
  readonly idleCountedMs: number;
  /**
   * The apps whose time without input is left out of their play, as idle. None by default.
   * @since 0.3.0
   */
  readonly idleLeftOut: readonly number[];
}

/**
 * Sessions under 5 minutes dropped, a 2 minute merge gap, a 12 hour cap and a 2 hour sleep split, among others.
 */
export const DEFAULT_BUILDER_OPTIONS: BuilderOptions = {
  minSessionMs: 5 * MINUTE,
  mergeGapMs: 2 * MINUTE,
  maxSessionMs: 12 * HOUR,
  splitAfterSuspendMs: 2 * HOUR,
  recoveryGapMs: 10 * MINUTE,
  focusInterruptMs: 2 * MINUTE,
  clockToleranceMs: DEFAULT_CLOCK_TOLERANCE_MS,
  idleCountedMs: 0,
  idleLeftOut: [],
};

/**
 * The most time a session holds: all of it from its start to its end.
 * @since 0.3.0
 */
export const longestTimeOf = (session: { readonly start: number; readonly end: number }): number =>
  Math.max(0, session.end - session.start);

/**
 * How a session ended: `stop`, `suspend` for a sleep, `recovered` after a crash or restart, or `open` while it runs.
 */
export type EndReason = "stop" | "suspend" | "recovered" | "open";

/** Where a session's time is an estimate. */
export interface SessionFlags {
  /** Its time hit the cap. */
  readonly capped?: boolean;
  /** The clock changed during it and was corrected. */
  readonly clockAdjusted?: boolean;
  /** The game was already running when capture began. */
  readonly startUncertain?: boolean;
  /** The source could not tell when it stopped. */
  readonly endUncertain?: boolean;
  /** A sleep not seen cleanly: a lost resume, a resume with no suspend or an uncertain signal. */
  readonly suspendUncertain?: boolean;
}

/** `charge` when the device was on external power during the session or its level rose;
 *  `discharge` otherwise. */
export interface BatteryReading {
  /** `charge` or `discharge`. */
  readonly state: "charge" | "discharge";
  /** The level at the first sample, in percent. */
  readonly from: number;
  /** The level at the last sample, in percent. */
  readonly to: number;
  /**
   * Percent used on battery, summed over the stretches between samples off external power. Set
   * only when a stretch was left out (on power, or its level rose) and some battery was used;
   * otherwise the use is `from - to`.
   */
  readonly used?: number;
  /** The play time of those stretches, in ms; set with `used`. */
  readonly usedMs?: number;
  /** Set on a `charge` whose last sample was off external power: it charged and was unplugged. */
  readonly unplugged?: true;
}

/** One play of a game, from its start to its end. */
export interface Session {
  /** Stable across rebuilds; an imported session keeps its own. */
  readonly id: string;
  /** The game's app id. */
  readonly appId: number;
  /** The game's name, when known. */
  readonly name?: string;
  /** The account signed in when the session started, as the platform's opaque id. */
  readonly account?: string;
  /** The device an imported session was played on; absent for this device's own. */
  readonly device?: string;
  /**
   * The source an import brought it from, as an opaque id; absent for recorded play.
   * @since 0.3.0
   */
  readonly origin?: string;
  /** When it started, in ms since the epoch. */
  readonly start: number;
  /** When it ended, in ms since the epoch. */
  readonly end: number;
  /** Time counted as play, in ms. */
  readonly activeMs: number;
  /** Time the player was away, in ms; never part of `activeMs`. */
  readonly idleMs: number;
  /**
   * Part of `activeMs` with no input from the player, by a reading of the input devices or, without
   * one, the idle state; absent for none.
   * @since 0.3.0
   */
  readonly noInputMs?: number;
  /** Part of `activeMs` measured with unknown idle state, in the background, or across a recovery gap. */
  readonly uncertainMs: number;
  /** Losses of focus long enough to count. */
  readonly interruptions: number;
  /** Quick restarts merged into it. */
  readonly restarts: number;
  /** True when it continues one a sleep or a restart cut. */
  readonly resumed: boolean;
  /** How it ended. */
  readonly endReason: EndReason;
  /** Where its time is an estimate. */
  readonly flags: SessionFlags;
  /** Present only with two or more battery samples taken while it ran. */
  readonly battery?: BatteryReading;
  /**
   * Its time by what fed the device, oldest first; present only when a power source was read
   * while it ran.
   * @since 0.3.0
   */
  readonly stretches?: readonly PowerStretch[];
  /** Set when the user corrected the active time: what was observed, the uncertain part of it when
   *  there was one, and when it was corrected. */
  readonly corrected?: {
    readonly observedMs: number;
    readonly at: number;
    readonly uncertainMs?: number;
  };
  /**
   * The revisions that made it what it is, oldest first; absent for a session as observed.
   * @since 0.3.0
   */
  readonly revised?: readonly string[];
  /** The number of its first event. */
  readonly firstSeq: number;
  /** The number of its last event. */
  readonly lastSeq: number;
  /** First event this session depends on (earlier than `firstSeq` when it continues a session split by a sleep). */
  readonly originSeq: number;
  /** The number of the start of the play it is a part of, where `originSeq` does not tell it.
   *  Two games a sleep split wake with sessions of one number, and this tells them apart. */
  readonly play?: number;
}

/** What building the sessions found. */
export interface BuildReport {
  /** Sessions dropped for being too short. */
  readonly droppedShort: number;
  /** Sessions whose time hit the cap. */
  readonly capped: number;
  /** Sessions continued after a crash or restart. */
  readonly recovered: number;
  /** What the clock correction did. */
  readonly clock: ClockReport;
}

/** The sessions the events make. */
export interface BuildResult {
  /** Finished sessions, oldest first. */
  readonly sessions: Session[];
  /** Sessions still running at `now`. */
  readonly open: Session[];
  /** `[originSeq, lastSeq]` of every session, kept or dropped (compaction never cuts inside one). */
  readonly spans: readonly (readonly [number, number])[];
  /** What building found. */
  readonly report: BuildReport;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface BatterySamples {
  first: number;
  last: number;
  count: number;
  charged: boolean;
  /** Whether the last sample was on external power. */
  lastOnPower: boolean;
  /** The session's play time at the last sample. */
  lastActiveMs: number;
  /** Percent dropped over the stretches between samples off power. */
  used: number;
  /** Play time of those stretches. */
  usedMs: number;
  /** Whether a stretch was left out of `used`: on power, or its level rose. */
  skipped: boolean;
}

/** Its `start` and `end` are on the timeline; `shift` takes them to the wall clock. */
type Draft = Mutable<Omit<Session, "flags" | "battery" | "stretches" | "noInputMs">> & {
  flags: Mutable<SessionFlags>;
  noInput: number;
  shift: number;
  lastT: number;
  suspendedAt: number | null;
  samples: BatterySamples | null;
  stretches: StretchDraft[];
};

interface Orphan {
  readonly draft: Draft;
  readonly lastAlive: number;
}

class Builder {
  private readonly open = new Map<number, Draft>();
  private readonly orphans = new Map<number, Orphan>();
  private readonly closed: Draft[] = [];
  private readonly lastClosed = new Map<number, Draft>();
  /** What was open when the user paused, until its game is seen again. */
  private readonly paused = new Map<number, Draft>();
  private readonly cut = new Map<string, number>();
  private readonly lastStop = new Map<number, { run: number; mono: number }>();
  private account: string | undefined;
  private idle: IdleState = "unknown";
  private idleSince: number | null = null;
  /** What the input reading last told since capture started; null before its first one. */
  private input: InputState | null = null;
  private focus: FocusState = "unknown";
  private backgroundSince: number | null = null;
  private run: number | null = null;
  private lastAlive = 0;
  private wall = 0;
  private shift = 0;
  private lastEnd = Number.NEGATIVE_INFINITY;
  private recovered = 0;

  constructor(private readonly o: BuilderOptions) {}

  feed(e: RawEvent, t: number, adjusted: boolean, slept = 0): void {
    if (this.run !== null && e.run !== this.run) this.newRun(t);
    this.run = e.run;
    this.wall = e.at;
    this.expireOrphans(t);
    if (slept > 0) this.sleep(t - slept);
    this.accrueAll(t);
    if (adjusted) this.markAdjusted();
    this.apply(e, t);
    for (const d of this.open.values()) d.lastSeq = e.seq;
    this.lastAlive = t;
  }

  /** `now` on the effective timeline: one more step after the last event, like any other step. */
  finish(nowWall: number, liveRun: number | null): { closed: Draft[]; open: Draft[] } {
    const now = this.run === null ? nowWall : this.lastAlive + Math.max(0, nowWall - this.wall);
    const live = this.run !== null && this.run === liveRun;
    if (!live) this.newRun(now);
    this.expireOrphans(Number.POSITIVE_INFINITY);
    const end = Math.max(now, this.lastAlive);
    this.accrueAll(end);
    const open = [...this.open.values()]
      .sort((a, b) => numberOf(a) - numberOf(b))
      .map((d) => ({ ...d, end, endReason: "open" as const }));
    return { closed: this.closed, open };
  }

  get recoveredCount(): number {
    return this.recovered;
  }

  private markAdjusted(): void {
    for (const d of this.open.values()) d.flags.clockAdjusted = true;
  }

  private apply(e: RawEvent, t: number): void {
    if (wakes(e)) this.wake(e.seq, t);
    switch (e.kind) {
      case "app.start":
        this.start(e, t);
        break;
      case "app.stop":
        this.lastStop.set(e.appId, { run: e.run, mono: e.mono });
        this.stop(e.appId, t, e.uncertain === true);
        break;
      case "suspend":
        this.suspend(t, e.uncertain === true);
        break;
      case "resume":
        this.resume(e.seq, t, e.uncertain === true);
        break;
      case "run.stop":
        if (e.paused) this.pause(t);
        break;
      default:
        this.applyState(e, t);
    }
  }

  /** Nothing in a pause is play, however short: the sessions end, and their games go on in new
   *  ones. */
  private pause(t: number): void {
    for (const [appId, d] of [...this.open]) {
      this.stop(appId, t, false);
      this.lastClosed.delete(appId);
      this.paused.set(appId, d);
    }
  }

  /** The signals that change the state sessions accrue in, not the sessions themselves. */
  private applyState(e: RawEvent, t: number): void {
    switch (e.kind) {
      case "focus":
        this.setFocus(e.state, t);
        break;
      case "idle":
        this.setIdle(e.state, t);
        break;
      case "input":
        this.input = e.state;
        break;
      case "account":
        this.setAccount(e.id);
        break;
      case "battery":
        this.sampleBattery(e.level, e.charging);
        break;
      case "power":
        this.samplePower(e, t);
        break;
    }
  }

  private suspend(t: number, uncertain: boolean): void {
    for (const d of this.open.values()) {
      d.suspendedAt ??= t;
      if (uncertain) d.flags.suspendUncertain = true;
    }
  }

  private setAccount(id: string | null): void {
    this.account = id ?? undefined;
    for (const d of this.open.values()) d.account ??= this.account;
  }

  private sampleBattery(level: number, charging: boolean): void {
    for (const d of this.open.values()) if (d.suspendedAt === null) sample(d, level, charging);
  }

  private samplePower(read: PowerSample & { readonly changed?: true }, t: number): void {
    for (const d of this.open.values())
      if (d.suspendedAt === null) addReading(d.stretches, read, t, d.activeMs);
  }

  /** A sleep read from the clocks, with no suspend seen: open sessions count as suspended from `at`. */
  private sleep(at: number): void {
    this.accrueAll(at);
    for (const d of this.open.values()) {
      if (d.suspendedAt !== null) continue;
      d.suspendedAt = at;
      d.flags.suspendUncertain = true;
    }
  }

  private wake(seq: number, t: number): void {
    if (![...this.open.values()].some((d) => d.suspendedAt !== null)) return;
    for (const d of this.open.values()) if (d.suspendedAt !== null) d.flags.suspendUncertain = true;
    this.resume(seq, t, false);
  }

  /** Previous run ended (crash, restart or clean stop): open sessions wait for their app to be seen again. */
  private newRun(t: number): void {
    for (const [appId, draft] of this.open) {
      if (draft.suspendedAt !== null) draft.flags.suspendUncertain = true;
      draft.suspendedAt = null;
      endStretch(draft.stretches);
      this.orphans.set(appId, { draft, lastAlive: Math.min(this.lastAlive, t) });
    }
    this.open.clear();
    this.account = undefined;
    this.idle = "unknown";
    this.idleSince = null;
    this.input = null;
    this.focus = "unknown";
    this.backgroundSince = null;
  }

  private expireOrphans(t: number): void {
    for (const [appId, orphan] of this.orphans) {
      if (t - orphan.lastAlive > this.o.recoveryGapMs) this.closeOrphan(appId, orphan);
    }
  }

  private closeOrphan(appId: number, orphan: Orphan): void {
    this.orphans.delete(appId);
    const d = orphan.draft;
    d.end = orphan.lastAlive;
    d.endReason = "recovered";
    d.flags.endUncertain = true;
    this.recovered++;
    this.close(d);
  }

  private start(e: RawEvent & { kind: "app.start" }, t: number): void {
    const { appId, name, seq } = e;
    const stopped = this.lastStop.get(appId);
    if (stopped && stopped.run === e.run && e.mono < stopped.mono) return;
    const running = this.open.get(appId);
    if (running) {
      running.name ??= name;
      return;
    }
    const before = this.pausedLately(appId, t);
    const resumed = this.continueOrphan(appId, t) ?? this.mergeRestart(appId, t);
    if (resumed) {
      resumed.name ??= name;
      this.open.set(appId, resumed);
      return;
    }
    const draft = newDraft(appId, name, seq, t, e.snapshot === true, this.account);
    draft.play = e.play;
    this.goesOn(draft, before);
    this.open.set(appId, this.dated(draft, t));
  }

  private pausedLately(appId: number, t: number): Draft | null {
    const d = this.paused.get(appId);
    this.paused.delete(appId);
    return d && t - d.end <= this.o.recoveryGapMs ? d : null;
  }

  private goesOn(next: Draft, before: Draft | null): void {
    if (!before) return;
    const first = this.firstOf(before);
    this.cut.set(before.id, first).set(next.id, first);
  }

  firstOf(s: Pick<Session, "id" | "originSeq">): number {
    return this.cut.get(s.id) ?? s.originSeq;
  }

  /** The play time of each play, by the number its sessions go back to. */
  private played(sessions: readonly Session[]): ReadonlyMap<number, number> {
    const totals = new Map<number, number>();
    for (const s of sessions) {
      const first = this.firstOf(s);
      totals.set(first, (totals.get(first) ?? 0) + s.activeMs);
    }
    return totals;
  }

  weighed(sessions: readonly Session[]): (s: Session) => number {
    const totals = this.played(sessions);
    const isCut = (s: Session) => s.activeMs > 0 && this.cut.has(s.id);
    return (s) => (isCut(s) ? totals.get(this.firstOf(s)) : undefined) ?? s.activeMs;
  }

  /** Dates a new session by the wall clock, since the timeline leaves out clock changes and the
   *  sleeps no kept event tells. One that starts beside another keeps the other's shift, so the time
   *  they share stays shared; one after a clock set back starts no earlier than the last one ended. */
  private dated(d: Draft, t: number): Draft {
    const beside = [...this.open.values()].some((other) => other.suspendedAt === null);
    const start = beside ? t + this.shift : this.wall;
    // Over a day behind it, the clock was wrong back then: what follows is not held to that end.
    if (this.lastEnd - this.wall > DAY) this.lastEnd = this.wall;
    this.shift = Math.max(start, this.lastEnd) - t;
    d.shift = this.shift;
    return d;
  }

  private continueOrphan(appId: number, t: number): Draft | null {
    const orphan = this.orphans.get(appId);
    if (!orphan) return null;
    this.orphans.delete(appId);
    const gap = Math.max(0, t - orphan.lastAlive);
    const d = orphan.draft;
    d.activeMs += gap;
    d.uncertainMs += gap;
    d.lastT = t;
    return d;
  }

  private mergeRestart(appId: number, t: number): Draft | null {
    const prev = this.lastClosed.get(appId);
    if (prev?.endReason !== "stop" || t - prev.end > this.o.mergeGapMs) return null;
    const index = this.closed.lastIndexOf(prev);
    if (index >= 0) this.closed.splice(index, 1);
    this.lastClosed.delete(appId);
    prev.restarts++;
    prev.interruptions++;
    prev.endReason = "open";
    prev.lastT = t;
    return prev;
  }

  /** An orphan still here is within the recovery gap: the game kept running until this stop. */
  private stop(appId: number, t: number, uncertain: boolean): void {
    const d = this.open.get(appId) ?? this.continueOrphan(appId, t);
    if (!d) return;
    this.open.delete(appId);
    if (d.suspendedAt !== null) d.flags.suspendUncertain = true;
    if (uncertain) d.flags.endUncertain = true;
    d.end = t;
    d.endReason = "stop";
    this.close(d);
  }

  private resume(seq: number, t: number, uncertain: boolean): void {
    for (const [appId, d] of this.open) this.resumeOne(appId, d, seq, t, uncertain);
  }

  private resumeOne(appId: number, d: Draft, seq: number, t: number, uncertain: boolean): void {
    // A resume with no suspend seen: the sleep may have been counted as play.
    if (uncertain || d.suspendedAt === null) d.flags.suspendUncertain = true;
    if (d.suspendedAt === null) return;
    if (t - d.suspendedAt < this.o.splitAfterSuspendMs) {
      d.interruptions++;
      addSleep(d.stretches, d.suspendedAt, t);
      d.suspendedAt = null;
      d.lastT = t;
      return;
    }
    this.splitAfterSleep(appId, d, d.suspendedAt, seq, t);
  }

  /** A long sleep ends the session where it began; the game goes on in a new, resumed one. */
  private splitAfterSleep(appId: number, d: Draft, sleptAt: number, seq: number, t: number): void {
    d.end = sleptAt;
    d.endReason = "suspend";
    this.close(d);
    const next = newDraft(appId, d.name, seq, t, false, d.account);
    next.resumed = true;
    next.originSeq = d.originSeq;
    next.play = d.play;
    this.goesOn(next, d);
    this.open.set(appId, this.dated(next, t));
  }

  private setIdle(state: IdleState, t: number): void {
    if (state === "idle") this.idleSince ??= t;
    else this.idleSince = null;
    this.idle = state;
  }

  private setFocus(state: FocusState, t: number): void {
    if (state === "background") this.toBackground(t);
    else this.toForeground(t);
    this.focus = state;
  }

  private toBackground(t: number): void {
    if (this.focus !== "background") this.backgroundSince = t;
  }

  private toForeground(t: number): void {
    if (this.backgroundSince === null) return;
    if (t - this.backgroundSince >= this.o.focusInterruptMs)
      for (const d of this.open.values()) d.interruptions++;
    this.backgroundSince = null;
  }

  private accrueAll(t: number): void {
    for (const d of this.open.values()) this.accrue(d, t);
  }

  private accrue(d: Draft, t: number): void {
    const from = d.lastT;
    d.lastT = Math.max(d.lastT, t);
    if (t <= from || d.suspendedAt !== null) return;
    const counted = this.withInput(d, this.idle === "idle" ? this.countedIdle(from, t) : t - from);
    d.idleMs += t - from - counted;
    d.activeMs += counted;
    if (this.idle !== "active" || this.focus === "background") d.uncertainMs += counted;
  }

  /** The play of a stretch: all of it with input; without, none for an app that leaves that time
   *  out, and all of it, kept as time without input, for any other. */
  private withInput(d: Draft, counted: number): number {
    if (!this.withoutInput()) return counted;
    if (this.o.idleLeftOut.includes(d.appId)) return 0;
    d.noInput += counted;
    return counted;
  }

  private withoutInput(): boolean {
    return this.input === null ? this.idle === "idle" : this.input === "idle";
  }

  /** The part of an idle stretch, from `from` to `t`, still inside the time idle counts as play. */
  private countedIdle(from: number, t: number): number {
    const until = (this.idleSince ?? from) + this.o.idleCountedMs;
    return Math.max(0, Math.min(t, until) - from);
  }

  private close(d: Draft): void {
    this.closed.push(d);
    this.lastEnd = Math.max(this.lastEnd, d.end + d.shift);
    this.lastClosed.set(d.appId, d);
  }
}

/** Input and launches need an awake device, so a sleep whose resume never came has ended. A
 *  checkpoint does not count: its timer may fire on waking, just before the real resume. */
function wakes(e: RawEvent): boolean {
  return (e.kind === "idle" && e.state === "active") || e.kind === "app.start";
}

// A stretch between two samples counts toward the battery used only when both were off power and
// the level did not rise: a charger plugged in between, even briefly, makes its drop unknown.
function sample(d: Draft, level: number, charging: boolean): void {
  const s = d.samples;
  if (!s) {
    d.samples = {
      first: level,
      last: level,
      count: 1,
      charged: charging,
      lastOnPower: charging,
      lastActiveMs: d.activeMs,
      used: 0,
      usedMs: 0,
      skipped: false,
    };
    return;
  }
  if (s.lastOnPower || charging || level > s.last) s.skipped = true;
  else {
    s.used += s.last - level;
    s.usedMs += d.activeMs - s.lastActiveMs;
  }
  s.last = level;
  s.count++;
  s.charged ||= charging;
  s.lastOnPower = charging;
  s.lastActiveMs = d.activeMs;
}

function reading(samples: BatterySamples | null): BatteryReading | undefined {
  if (!samples || samples.count < 2) return undefined;
  const charge = samples.charged || samples.last > samples.first;
  const state = charge ? "charge" : "discharge";
  return { state, from: samples.first, to: samples.last, ...offPower(samples, charge) };
}

/** The use off power, when a stretch was left out and some battery was used, and whether a
 *  charge ended unplugged. */
function offPower(
  samples: BatterySamples,
  charge: boolean,
): Pick<BatteryReading, "used" | "usedMs" | "unplugged"> {
  const unplugged = charge && !samples.lastOnPower ? { unplugged: true as const } : {};
  if (!samples.skipped || samples.used <= 0) return unplugged;
  return { used: samples.used, usedMs: samples.usedMs, ...unplugged };
}

/** The number of the start of a play, wherever the log has it now: open games keep that order. */
const numberOf = (d: Draft) => d.play ?? d.originSeq;

function newDraft(
  appId: number,
  name: string | undefined,
  seq: number,
  t: number,
  snapshot: boolean,
  account: string | undefined,
): Draft {
  return {
    id: `${appId}@${seq}`,
    appId,
    name,
    account,
    start: t,
    end: t,
    activeMs: 0,
    idleMs: 0,
    noInput: 0,
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "open",
    flags: snapshot ? { startUncertain: true } : {},
    firstSeq: seq,
    lastSeq: seq,
    originSeq: seq,
    shift: 0,
    lastT: t,
    suspendedAt: null,
    samples: null,
    stretches: [],
  };
}

function freeze(d: Draft, maxSessionMs: number): Session {
  const { shift, lastT, suspendedAt, samples, stretches: drafts, flags, noInput, ...rest } = d;
  void lastT;
  void suspendedAt;
  const capped = rest.activeMs > maxSessionMs;
  const activeMs = Math.min(rest.activeMs, maxSessionMs);
  const uncertainMs = Math.min(rest.uncertainMs, activeMs);
  const outFlags: SessionFlags = capped ? { ...flags, capped: true } : { ...flags };
  const battery = reading(samples);
  const stretches = keptStretches(drafts, shift);
  const session: Mutable<Session> = {
    ...rest,
    start: rest.start + shift,
    end: rest.end + shift,
    activeMs,
    uncertainMs,
    flags: outFlags,
    ...(noInput > 0 ? { noInputMs: Math.min(noInput, activeMs) } : {}),
    ...(battery ? { battery } : {}),
    ...(stretches ? { stretches } : {}),
  };
  return dropUnset(session);
}

/** Deletes the fields left undefined from `session` itself, and hands the same object back. */
function dropUnset(session: Mutable<Session>): Session {
  if (session.name === undefined) delete session.name;
  if (session.play === undefined) delete session.play;
  if (session.account === undefined) delete session.account;
  return session;
}

/**
 * Builds sessions from raw events. `liveRun` is the capture run that is running now:
 * sessions open in it stay open; sessions open in any older run are reconciled.
 */
export function buildSessions(
  events: readonly RawEvent[],
  now: number,
  options: Partial<BuilderOptions> = {},
  liveRun: number | null = null,
): BuildResult {
  const o: BuilderOptions = { ...DEFAULT_BUILDER_OPTIONS, ...options };
  const { timed, clock } = normalizeTimes(events, o.clockToleranceMs);
  const builder = new Builder(o);
  for (let i = 0; i < timed.length; i++) {
    const { e, t, slept } = timed[i];
    const adjusted =
      i > 0 && e.run === timed[i - 1].e.run && t - timed[i - 1].t !== e.at - timed[i - 1].e.at;
    builder.feed(e, t, adjusted, slept);
  }
  const { closed, open } = builder.finish(now, liveRun);
  const frozen = closed
    .map((d) => freeze(d, o.maxSessionMs))
    .sort((a, b) => a.start - b.start || a.firstSeq - b.firstSeq);
  const running = open.map((d) => freeze(d, o.maxSessionMs));
  const weight = builder.weighed([...frozen, ...running]);
  const kept = frozen.filter((s) => weight(s) >= o.minSessionMs);
  return {
    sessions: kept,
    open: running,
    spans: [...frozen, ...open].map((d) => [builder.firstOf(d), d.lastSeq] as const),
    report: {
      droppedShort: frozen.length - kept.length,
      capped: frozen.filter((s) => s.flags.capped).length,
      recovered: builder.recoveredCount,
      clock,
    },
  };
}

// Totals over several sessions: two games at once are counted once, and the time they shared is
// reported, so a total can be marked uncertain.

/** The part of a session a total reads. */
export type Span = Pick<Session, "appId" | "start" | "end" | "activeMs">;

/** A total over several sessions, counting a moment two games ran at once once. */
export interface ActiveTotal {
  /** The sessions' active time, with the time two games ran at once counted once. */
  readonly activeMs: number;
  /** The time more than one game ran at once, in ms. */
  readonly overlapMs: number;
}

/** The time the spans of different sessions cover more than once (sessions of one app never overlap). */
export function overlapMs(sessions: readonly Span[]): number {
  let covered = Number.NEGATIVE_INFINITY;
  let shared = 0;
  for (const s of [...sessions].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (s.start < covered) shared += Math.min(s.end, covered) - s.start;
    covered = Math.max(covered, s.end);
  }
  return shared;
}

/** The sum of the active times less what two games shared, never below the longest session. */
export function totalActiveMs(sessions: readonly Span[]): ActiveTotal {
  let sum = 0;
  let longest = 0;
  for (const s of sessions) {
    sum += s.activeMs;
    longest = Math.max(longest, s.activeMs);
  }
  const shared = Math.min(overlapMs(sessions), sum - longest);
  return { activeMs: sum - shared, overlapMs: shared };
}
