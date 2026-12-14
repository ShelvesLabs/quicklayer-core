// QuickLayer's sections inside the client's own Quick Access tabs: one per area while its switches
// and consent are on, this copy records play here and, for the performance tab, a game runs. Each
// is added once its place is offered, and the panel reads why one is not there.
import type { Engine } from "../engine/engine";
import type { LeaseState } from "../capture/lease";
import type { Store } from "../shared/store";
import { NATIVE_AREAS, type NativeArea, nativeAreaOn } from "./native";

/** One of the client's Quick Access tabs. */
export type QamTab =
  | "notifications"
  | "friends"
  | "quick-settings"
  | "performance"
  | "soundtrack"
  | "help";

/** A place among a tab's rows: under what the tab keeps in place, after the performance
 *  overlay's level, or after the last row. */
export type QamSectionAnchor = "top" | "after-overlay-level" | "end";

/** Why a place is not offered now. */
export type QamAnchorReason =
  | "unsupported"
  | "not-found"
  | "conflict"
  | "turned-off"
  | "paused"
  | "failed"
  | "pending";

/** What one tab offers now. */
export interface QamAnchors {
  /** The places offered, in on-screen order. */
  readonly anchors: readonly QamSectionAnchor[];
  /** Why each other place is not. */
  readonly reasons: Readonly<Partial<Record<QamSectionAnchor, QamAnchorReason>>>;
}

/** How a section ended; either way it is gone from the tab. */
export type QamSectionStatus =
  | {
      readonly kind: "failed";
      readonly failure: "thrown" | "not-found" | "other";
      readonly detail: string;
    }
  | { readonly kind: "unavailable" };

/** One section inside a client tab, under a title the place draws from `label`. */
export interface QamSection {
  /** Unique among the plugin's sections. */
  readonly id: string;
  readonly tab: QamTab;
  readonly anchor: QamSectionAnchor;
  readonly label: string;
  /** Where it goes among the plugins' sections at the same place: lowest first, 0 when left out,
   *  the earlier added first between equals. */
  readonly order?: number;
  /** A node, or a function giving one, called only while the section shows. */
  readonly content: unknown;
  /** Told when the section ends. */
  onStatus?(status: QamSectionStatus): void;
}

/** A section placed in a tab. */
export interface QamSectionHandle {
  /** Replaces the content; false once the section ended. */
  update(content: unknown): boolean;
  /** Takes the section out; later calls do nothing. */
  remove(): void;
}

/** The plugin's sections inside the client's own tabs; each edition binds its own. */
export interface TabSectionsPort {
  /** What the tab offers now; never throws. */
  anchors(tab: QamTab): QamAnchors;
  /** Hears each change of what a tab offers. */
  onChange(listener: (tab: QamTab, answer: QamAnchors) => void): () => void;
  /** Adds a section; throws when its place is not offered or it is refused. */
  add(section: QamSection): QamSectionHandle;
}

/** Where an area's section goes. */
export interface TabPlace {
  readonly tab: QamTab;
  readonly anchor: QamSectionAnchor;
  readonly order?: number;
}

/** Each area's place. The notifications and Quick Settings sections come after those left at
 *  the default order in the same place. */
export const TAB_PLACES: Readonly<Record<NativeArea, TabPlace>> = {
  performance: { tab: "performance", anchor: "after-overlay-level" },
  notifications: { tab: "notifications", anchor: "end", order: 10 },
  "quick-settings": { tab: "quick-settings", anchor: "top", order: 10 },
};

/** Where an area's section is: `live` in its tab, or why not. `idle`: the performance section
 *  waits for a game; `standing-by`: another copy records play here; `deciding`: which copy does
 *  is not known yet. */
export type TabSectionState =
  | "off"
  | "deciding"
  | "standing-by"
  | "idle"
  | "waiting"
  | "unsupported"
  | "unavailable"
  | "failed"
  | "live";

/** The settings the switches are read from. */
export interface TabSettings {
  get(): Readonly<Record<string, unknown>>;
  subscribe(listener: (values: Readonly<Record<string, unknown>>) => void): () => void;
}

/** What `tabSections` needs. */
export interface TabSectionsOptions {
  readonly port: TabSectionsPort;
  readonly settings: TabSettings;
  readonly engine: Pick<Engine, "state" | "current">;
  /** Who records play in this client; left out, this copy always does. */
  readonly lease?: Store<{ readonly state: LeaseState | null }>;
  /** The section's title in the user's language. */
  readonly label: (area: NativeArea) => string;
  /** The section's content, called by the place only while it shows. */
  readonly content: (area: NativeArea) => () => unknown;
  readonly onError?: (where: string, error: unknown) => void;
}

/** The sections and their states. */
export interface TabSections {
  /** Where the area's section is. */
  state(area: NativeArea): TabSectionState;
  /** Hears each change of any area's state. */
  subscribe(listener: () => void): () => void;
  /** Takes every section out and stops following; safe to call twice. */
  stop(): void;
}

interface Placed {
  handle?: QamSectionHandle;
  label?: string;
  failed?: boolean;
}

const REASON_STATE: Partial<Record<QamAnchorReason, TabSectionState>> = {
  pending: "waiting",
  unsupported: "unsupported",
};

// Until the lease answers, no copy shows its sections: two copies never show them at once.
function leaseState(lease: TabSectionsOptions["lease"]): TabSectionState | undefined {
  if (!lease) return undefined;
  const state = lease.get().state;
  if (state === null) return "deciding";
  return state.held ? undefined : "standing-by";
}

// Why the switches, another copy or a game not running keep the area's section out.
function blocked(o: TabSectionsOptions, area: NativeArea): TabSectionState | undefined {
  if (!nativeAreaOn(o.settings.get(), area)) return "off";
  const lease = leaseState(o.lease);
  if (lease) return lease;
  if (area === "performance" && o.engine.current() === null) return "idle";
  return undefined;
}

function placedState(placed: Placed, reason: QamAnchorReason | undefined): TabSectionState {
  if (placed.failed) return "failed";
  if (placed.handle) return "live";
  return REASON_STATE[reason ?? "failed"] ?? "unavailable";
}

// Placed under this title already, or failed and left out until the area is turned off and on.
const settled = (placed: Placed, label: string) =>
  placed.failed === true || (placed.handle !== undefined && placed.label === label);

function drop(placed: Placed): void {
  const { handle } = placed;
  placed.handle = undefined;
  placed.label = undefined;
  handle?.remove();
}

/** Adds and removes the areas' sections as the switches, the lease, the running game and the
 *  tabs' places change. A section that failed stays out until its area is turned off and on. */
export function tabSections(o: TabSectionsOptions): TabSections {
  const placed = new Map<NativeArea, Placed>(NATIVE_AREAS.map((area) => [area, {}]));
  const listeners = new Set<() => void>();
  const at = (area: NativeArea) => placed.get(area) as Placed;
  const reason = (area: NativeArea) => {
    const { tab, anchor } = TAB_PLACES[area];
    return o.port.anchors(tab).reasons[anchor];
  };
  const offered = (area: NativeArea) => {
    const { tab, anchor } = TAB_PLACES[area];
    return o.port.anchors(tab).anchors.includes(anchor);
  };
  const state = (area: NativeArea) => blocked(o, area) ?? placedState(at(area), reason(area));
  let told = "";
  let stopped = false;
  let unfollow: (() => void) | undefined;

  function tell() {
    const now = NATIVE_AREAS.map(state).join();
    if (now === told) return;
    told = now;
    for (const listener of [...listeners]) listener();
  }

  function ended(area: NativeArea, handle: QamSectionHandle, end: QamSectionStatus) {
    const shown = at(area);
    if (shown.handle !== handle) return;
    drop(shown);
    shown.failed = end.kind === "failed";
    sync();
  }

  function add(area: NativeArea, label: string) {
    let handle: QamSectionHandle | undefined;
    const onStatus = (end: QamSectionStatus) => handle && ended(area, handle, end);
    try {
      const section = { id: area, ...TAB_PLACES[area], label, content: o.content(area), onStatus };
      handle = o.port.add(section);
    } catch (error) {
      return o.onError?.("tab section", error);
    }
    Object.assign(at(area), { handle, label });
  }

  function place(area: NativeArea) {
    const shown = at(area);
    const label = o.label(area);
    if (settled(shown, label)) return;
    drop(shown);
    if (offered(area)) add(area, label);
  }

  function syncArea(area: NativeArea) {
    const off = !nativeAreaOn(o.settings.get(), area);
    if (off) at(area).failed = false;
    if (blocked(o, area) === undefined) place(area);
    else drop(at(area));
  }

  function dropAll() {
    for (const area of NATIVE_AREAS) drop(at(area));
  }

  function leave() {
    unfollow?.();
    unfollow = undefined;
  }

  // One subscription to the tabs' places while any area is wanted.
  function follow() {
    const wanted = NATIVE_AREAS.some((area) => blocked(o, area) === undefined);
    if (wanted) unfollow ??= o.port.onChange(sync);
    else leave();
  }

  function sync() {
    if (stopped) return;
    for (const area of NATIVE_AREAS) syncArea(area);
    follow();
    tell();
  }

  const heard = [
    o.settings.subscribe(sync),
    o.engine.state.subscribe(sync),
    ...(o.lease ? [o.lease.subscribe(sync)] : []),
  ];
  sync();

  return {
    state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const unheard of heard) unheard();
      dropAll();
      leave();
      listeners.clear();
    },
  };
}
