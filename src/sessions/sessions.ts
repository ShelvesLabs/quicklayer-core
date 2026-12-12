import { HOUR, MINUTE } from "../shared/time";
import { normalizeTimes, DEFAULT_CLOCK_TOLERANCE_MS, type ClockReport } from "./clock";
import type { FocusState, IdleState, RawEvent } from "./events";

// Session builder: pure, the same events and `now` always give the same sessions.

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
  readonly focusInterruptMs: number;
  readonly clockToleranceMs: number;
  /** Idle time counts as active, and uncertain, up to this long after the last input; past it,
   *  idle. None by default. */
  readonly idleCountedMs: number;
}

export const DEFAULT_BUILDER_OPTIONS: BuilderOptions = {
  minSessionMs: 5 * MINUTE,
  mergeGapMs: 2 * MINUTE,
  maxSessionMs: 12 * HOUR,
  splitAfterSuspendMs: 2 * HOUR,
  recoveryGapMs: 10 * MINUTE,
  focusInterruptMs: 2 * MINUTE,
  clockToleranceMs: DEFAULT_CLOCK_TOLERANCE_MS,
  idleCountedMs: 0,
};

export type EndReason = "stop" | "suspend" | "recovered" | "open";

export interface SessionFlags {
  readonly capped?: boolean;
  readonly clockAdjusted?: boolean;
  readonly startUncertain?: boolean;
  readonly endUncertain?: boolean;
  /** A sleep not seen cleanly: a lost resume, a resume with no suspend or an uncertain signal. */
  readonly suspendUncertain?: boolean;
}

/** `charge` when the device was on external power during the session or its level rose;
 *  `discharge` otherwise. */
export interface BatteryReading {
  readonly state: "charge" | "discharge";
  readonly from: number;
  readonly to: number;
}

export interface Session {
  readonly id: string;
  readonly appId: number;
  readonly name?: string;
  /** The account signed in when the session started, as the platform's opaque id. */
  readonly account?: string;
  /** The device an imported session was played on; absent for this device's own. */
  readonly device?: string;
  readonly start: number;
  readonly end: number;
  readonly activeMs: number;
  readonly idleMs: number;
  /** Part of `activeMs` measured with unknown idle state, in the background, or across a recovery gap. */
  readonly uncertainMs: number;
  readonly interruptions: number;
  readonly restarts: number;
  readonly resumed: boolean;
  readonly endReason: EndReason;
  readonly flags: SessionFlags;
  /** Present only with two or more battery samples taken while it ran. */
  readonly battery?: BatteryReading;
  /** Set when the user corrected the active time: what was observed, and when it was corrected. */
  readonly corrected?: { readonly observedMs: number; readonly at: number };
  readonly firstSeq: number;
  readonly lastSeq: number;
  /** First event this session depends on (earlier than `firstSeq` when it continues a session split by a sleep). */
  readonly originSeq: number;
}

export interface BuildReport {
  readonly droppedShort: number;
  readonly capped: number;
  readonly recovered: number;
  readonly clock: ClockReport;
}

export interface BuildResult {
  readonly sessions: Session[];
  readonly open: Session[];
  /** `[originSeq, lastSeq]` of every session, kept or dropped (compaction never cuts inside one). */
  readonly spans: readonly (readonly [number, number])[];
  readonly report: BuildReport;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface BatterySamples {
  first: number;
  last: number;
  count: number;
  charged: boolean;
}

type Draft = Mutable<Omit<Session, "flags" | "battery">> & {
  flags: Mutable<SessionFlags>;
  lastT: number;
  suspendedAt: number | null;
  samples: BatterySamples | null;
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
  private readonly lastStop = new Map<number, { run: number; mono: number }>();
  private account: string | undefined;
  private idle: IdleState = "unknown";
  private idleSince: number | null = null;
  private focus: FocusState = "unknown";
  private backgroundSince: number | null = null;
  private run: number | null = null;
  private lastAlive = 0;
  private lastAt: number | null = null;
  private recovered = 0;

  constructor(private readonly o: BuilderOptions) {}

  feed(e: RawEvent, t: number, adjusted: boolean, slept = 0): void {
    if (this.run !== null && e.run !== this.run) this.newRun(t);
    this.run = e.run;
    this.expireOrphans(t);
    if (slept > 0) this.sleep(t - slept);
    this.accrueAll(t);
    if (adjusted) this.markAdjusted();
    this.apply(e, t);
    for (const d of this.open.values()) d.lastSeq = e.seq;
    this.lastAlive = t;
    this.lastAt = e.at;
  }

  /** `now` on the effective timeline: one more step after the last event, like any other step. */
  finish(nowWall: number, liveRun: number | null): { closed: Draft[]; open: Draft[] } {
    const now =
      this.lastAt === null ? nowWall : this.lastAlive + Math.max(0, nowWall - this.lastAt);
    const live = this.run !== null && this.run === liveRun;
    if (!live) this.newRun(now);
    this.expireOrphans(Number.POSITIVE_INFINITY);
    const end = Math.max(now, this.lastAlive);
    this.accrueAll(end);
    const open = [...this.open.values()].map((d) => ({ ...d, end, endReason: "open" as const }));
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
      default:
        this.applyState(e, t);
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
      case "account":
        this.setAccount(e.id);
        break;
      case "battery":
        this.sampleBattery(e.level, e.charging);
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
      this.orphans.set(appId, { draft, lastAlive: Math.min(this.lastAlive, t) });
    }
    this.open.clear();
    this.account = undefined;
    this.idle = "unknown";
    this.idleSince = null;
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
    const resumed = this.continueOrphan(appId, t) ?? this.mergeRestart(appId, t);
    if (resumed) {
      resumed.name ??= name;
      this.open.set(appId, resumed);
      return;
    }
    this.open.set(appId, newDraft(appId, name, seq, t, e.snapshot === true, this.account));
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
    this.open.set(appId, next);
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
    const counted = this.idle === "idle" ? this.countedIdle(from, t) : t - from;
    d.idleMs += t - from - counted;
    d.activeMs += counted;
    if (this.idle !== "active" || this.focus === "background") d.uncertainMs += counted;
  }

  /** The part of an idle stretch, from `from` to `t`, still inside the time idle counts as play. */
  private countedIdle(from: number, t: number): number {
    const until = (this.idleSince ?? from) + this.o.idleCountedMs;
    return Math.max(0, Math.min(t, until) - from);
  }

  private close(d: Draft): void {
    this.closed.push(d);
    this.lastClosed.set(d.appId, d);
  }
}

/** Input and launches need an awake device, so a sleep whose resume never came has ended. A
 *  checkpoint does not count: its timer may fire on waking, just before the real resume. */
function wakes(e: RawEvent): boolean {
  return (e.kind === "idle" && e.state === "active") || e.kind === "app.start";
}

function sample(d: Draft, level: number, charging: boolean): void {
  if (!d.samples) d.samples = { first: level, last: level, count: 0, charged: false };
  d.samples.last = level;
  d.samples.count++;
  d.samples.charged ||= charging;
}

function reading(samples: BatterySamples | null): BatteryReading | undefined {
  if (!samples || samples.count < 2) return undefined;
  const charge = samples.charged || samples.last > samples.first;
  return { state: charge ? "charge" : "discharge", from: samples.first, to: samples.last };
}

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
    uncertainMs: 0,
    interruptions: 0,
    restarts: 0,
    resumed: false,
    endReason: "open",
    flags: snapshot ? { startUncertain: true } : {},
    firstSeq: seq,
    lastSeq: seq,
    originSeq: seq,
    lastT: t,
    suspendedAt: null,
    samples: null,
  };
}

function freeze(d: Draft, maxSessionMs: number): Session {
  const { lastT, suspendedAt, samples, flags, ...rest } = d;
  void lastT;
  void suspendedAt;
  const capped = rest.activeMs > maxSessionMs;
  const activeMs = Math.min(rest.activeMs, maxSessionMs);
  const uncertainMs = Math.min(rest.uncertainMs, activeMs);
  const outFlags: SessionFlags = capped ? { ...flags, capped: true } : { ...flags };
  const battery = reading(samples);
  const session: Mutable<Session> = {
    ...rest,
    activeMs,
    uncertainMs,
    flags: outFlags,
    ...(battery ? { battery } : {}),
  };
  if (session.name === undefined) delete session.name;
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
  const kept = frozen.filter((s) => s.activeMs >= o.minSessionMs);
  return {
    sessions: kept,
    open: open.map((d) => freeze(d, o.maxSessionMs)),
    spans: [...frozen, ...open].map((d) => [d.originSeq, d.lastSeq] as const),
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

export type Span = Pick<Session, "appId" | "start" | "end" | "activeMs">;

export interface ActiveTotal {
  /** The sessions' active time, with the time two games ran at once counted once. */
  readonly activeMs: number;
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
