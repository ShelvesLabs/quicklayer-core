// Play the history holds from another import, which a file may bring again: the same session
// under another source's id, or under another account where a source keeps one past for every
// account of a device. The history tells neither: it knows a session by its source and account.
import type { HistoryView } from "../history/store";
import { grouped } from "./grouped";
import type { DatedPlan } from "./plan";
import { crosser, type Stretch } from "./stretches";

type Planned = DatedPlan["sessions"][number];

/**
 * Sessions of a file that the history holds from another import, which are not handed to it
 * again.
 * @since 0.3.0
 */
export interface HeldElsewhere {
  /** Sessions another source brought, or this one under another account, the same to the
   *  millisecond, and sessions this one brought by the same id under another game: they are here
   *  already. */
  readonly same: number;
  /** Sessions with no id of their own at the time of play their source brought as another
   *  account's: they are in doubt. */
  readonly doubtful: number;
}

/** A session or a folded day the history holds. */
interface Held extends Stretch {
  readonly appId: number;
  readonly account?: string;
  readonly origin?: string;
  readonly activeMs: number;
}

/**
 * A plan's sessions by what the history holds from elsewhere.
 */
export interface Apart {
  /** Sessions another import brought, the same to the millisecond: they are here already. */
  readonly same: readonly Planned[];
  /** Sessions with no id of their own at the time of play their source brought as another
   *  account's: which of the two played cannot be told. */
  readonly doubtful: readonly Planned[];
  /** The rest, which the history matches. */
  readonly rest: readonly Planned[];
}

const whatItIs = (s: Pick<Held, "appId" | "start" | "activeMs">) =>
  `${s.appId}/${s.start}/${s.activeMs}`;

/** Tells whether a session is one another import brought: of another source, or of this one
 *  under another account. */
function sameAs(held: readonly Held[], origin: string): (s: Planned) => boolean {
  const known = grouped(held, whatItIs);
  const isAnother = (s: Planned) => (h: Held) => h.origin !== origin || h.account !== s.account;
  return (s) => (known.get(whatItIs(s)) ?? []).some(isAnother(s));
}

/** Tells whether a session with no id crosses play its source brought as another account's. */
function crossesAnother(held: readonly Held[], origin: string): (s: Planned) => boolean {
  const own = held.filter((h) => h.origin === origin && h.account !== undefined);
  const byGame = grouped(own, (h) => h.appId);
  const lines = new Map<string, (s: Stretch) => boolean>();
  const lineOf = ({ appId, account }: Planned) => {
    const key = `${appId}/${account}`;
    const others = () => (byGame.get(appId) ?? []).filter((h) => h.account !== account);
    const line = lines.get(key) ?? crosser(others());
    lines.set(key, line);
    return line;
  };
  return (s) => s.id === undefined && s.account !== undefined && lineOf(s)(s);
}

/**
 * Sets apart the sessions of a plan that the history holds from another import. `moved` has
 * the ones it holds by their id under another game, which was linked otherwise then.
 */
export function elsewhere(plan: DatedPlan, view: HistoryView, moved: ReadonlySet<Planned>): Apart {
  const imported = view.sessions.filter((h) => h.origin !== undefined);
  const days = view.daily.filter((h) => h.origin !== undefined);
  const isSame = sameAs(imported, plan.origin);
  const same = new Set(plan.sessions.filter((s) => moved.has(s) || isSame(s)));
  const others = plan.sessions.filter((s) => !same.has(s));
  const doubtful = new Set(others.filter(crossesAnother([...imported, ...days], plan.origin)));
  return { same: [...same], doubtful: [...doubtful], rest: others.filter((s) => !doubtful.has(s)) };
}
