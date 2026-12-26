import { describe, expect, it } from "vitest";
import {
  createStore,
  type CurrentSession,
  type Engine,
  type LeaseState,
  NATIVE_AREAS,
  type QamAnchors,
  type QamSection,
  type QamSectionAnchor,
  type QamSectionStatus,
  type QamTab,
  type TabSectionsOptions,
  type TabSectionsPort,
  tabSections,
} from "../../src/index";

type Values = Record<string, unknown>;

/** The client's tabs, offering what the test says. */
function tabs(offered: Partial<Record<QamTab, QamSectionAnchor[]>> = {}) {
  const places = { ...offered };
  const reasons: Partial<Record<QamTab, QamAnchors["reasons"]>> = {};
  const listeners = new Set<(tab: QamTab, answer: QamAnchors) => void>();
  const shown = new Map<string, QamSection>();
  const removed: string[] = [];
  const answer = (tab: QamTab): QamAnchors => ({
    anchors: places[tab] ?? [],
    reasons: reasons[tab] ?? {},
  });
  const port: TabSectionsPort = {
    anchors: answer,
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    add(section) {
      if (!answer(section.tab).anchors.includes(section.anchor)) throw new Error("not offered");
      shown.set(section.id, section);
      return {
        update: () => true,
        remove() {
          shown.delete(section.id);
          removed.push(section.id);
        },
      };
    },
  };
  const offer = (tab: QamTab, anchors: QamSectionAnchor[], why: QamAnchors["reasons"] = {}) => {
    places[tab] = anchors;
    reasons[tab] = why;
    for (const listener of [...listeners]) listener(tab, answer(tab));
  };
  const end = (id: string, status: QamSectionStatus) => {
    const section = shown.get(id);
    shown.delete(id);
    section?.onStatus?.(status);
  };
  return { port, shown, removed, offer, end, listening: () => listeners.size };
}

const ALL_ON: Values = {
  nativeIntegrations: true,
  nativePerformance: true,
  nativeQuickSettings: true,
  nativeConsent: "performance,quick-settings",
};

function settings(initial: Values = ALL_ON) {
  let values = { ...initial };
  const listeners = new Set<(values: Values) => void>();
  return {
    get: () => values,
    subscribe(listener: (values: Values) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set(patch: Values) {
      values = { ...values, ...patch };
      for (const listener of [...listeners]) listener(values);
    },
  };
}

const RUNNING: CurrentSession = {
  appId: 7,
  name: "Example",
  start: 0,
  activeMs: 60_000,
  uncertainMs: 0,
  startUncertain: false,
};

/** The engine's read model, with the game the test runs. */
function game(running: CurrentSession | null = null) {
  const state = createStore({ revision: 0 });
  let current = running;
  const engine = {
    state,
    current: () => current,
  } as unknown as Pick<Engine, "state" | "current">;
  const set = (next: CurrentSession | null) => {
    current = next;
    state.set({ revision: state.get().revision + 1 });
  };
  return { engine, set };
}

const EVERY_TAB = {
  performance: ["top", "before-overlay-level", "after-overlay-level", "end"],
  notifications: ["top", "end"],
  "quick-settings": ["top", "end"],
} satisfies Partial<Record<QamTab, QamSectionAnchor[]>>;

function sections(more: Partial<TabSectionsOptions> & { port: TabSectionsPort }) {
  return tabSections({
    settings: settings(),
    engine: game(RUNNING).engine,
    label: () => "QuickLayer",
    content: (area) => () => area,
    ...more,
  });
}

const states = (s: ReturnType<typeof tabSections>) => NATIVE_AREAS.map((area) => s.state(area));

describe("the sections in the client's tabs", () => {
  it("stay out until the master, the area's switch and its consent are on", () => {
    const client = tabs(EVERY_TAB);
    const values = settings({ ...ALL_ON, nativeConsent: "performance" });
    const s = sections({ port: client.port, settings: values });
    expect(states(s)).toEqual(["live", "off"]);
    values.set({ nativeConsent: ALL_ON.nativeConsent });
    expect(states(s)).toEqual(["live", "live"]);
    values.set({ nativeIntegrations: false });
    expect(states(s)).toEqual(["off", "off"]);
    expect(client.shown.size).toBe(0);
    s.stop();
  });

  it("go each to its place, the Quick Settings one after those at the default order", () => {
    const client = tabs(EVERY_TAB);
    const s = sections({ port: client.port });
    const placed = [...client.shown.values()].map(({ id, tab, anchor, order, label }) => ({
      id,
      tab,
      anchor,
      order,
      label,
    }));
    expect(placed).toEqual([
      {
        id: "performance",
        tab: "performance",
        anchor: "before-overlay-level",
        order: undefined,
        label: "QuickLayer",
      },
      {
        id: "quick-settings",
        tab: "quick-settings",
        anchor: "top",
        order: 10,
        label: "QuickLayer",
      },
    ]);
    const content = client.shown.get("quick-settings")?.content as () => string;
    expect(content()).toBe("quick-settings");
    s.stop();
  });

  it("put nothing in the notifications tab, whatever an earlier version stored", () => {
    const client = tabs(EVERY_TAB);
    const stored = {
      ...ALL_ON,
      nativeNotifications: true,
      nativeConsent: "performance,notifications",
    };
    const s = sections({ port: client.port, settings: settings(stored) });
    expect(NATIVE_AREAS).toEqual(["performance", "quick-settings"]);
    expect([...client.shown.values()].map((section) => section.tab)).toEqual(["performance"]);
    s.stop();
  });

  it("show the performance one only while a game runs", () => {
    const client = tabs(EVERY_TAB);
    const play = game();
    const s = sections({ port: client.port, engine: play.engine });
    expect(s.state("performance")).toBe("idle");
    play.set(RUNNING);
    expect(s.state("performance")).toBe("live");
    play.set(null);
    expect(s.state("performance")).toBe("idle");
    expect(client.removed).toEqual(["performance"]);
    s.stop();
  });

  it("wait to know which copy records play, and stand by while another one does", () => {
    const client = tabs(EVERY_TAB);
    const lease = createStore<{ state: LeaseState | null }>({ state: null });
    const s = sections({ port: client.port, lease });
    expect(states(s)).toEqual(["deciding", "deciding"]);
    expect(client.shown.size).toBe(0);
    lease.set({ state: { held: true } });
    expect(states(s)).toEqual(["live", "live"]);
    lease.set({ state: { held: false, holder: "hub" } });
    expect(states(s)).toEqual(["standing-by", "standing-by"]);
    expect(client.shown.size).toBe(0);
    s.stop();
  });

  it("wait for a place not offered yet, following the tabs only while one is wanted", () => {
    const client = tabs({});
    const values = settings();
    const told: string[] = [];
    const s = sections({ port: client.port, settings: values });
    s.subscribe(() => told.push(states(s).join()));
    expect(states(s)).toEqual(["unavailable", "unavailable"]);
    client.offer("performance", ["top"], { "before-overlay-level": "pending" });
    client.offer("quick-settings", [], { top: "unsupported" });
    expect(states(s)).toEqual(["waiting", "unsupported"]);
    client.offer("performance", ["top", "before-overlay-level"]);
    expect(s.state("performance")).toBe("live");
    expect(told).toEqual(["waiting,unavailable", "waiting,unsupported", "live,unsupported"]);
    expect(client.listening()).toBe(1);
    values.set({ nativeIntegrations: false });
    expect(client.listening()).toBe(0);
    s.stop();
  });

  it("keep one added before its tab is read, drawn each time the tab shows", () => {
    const client = tabs({ "quick-settings": ["top", "end"] });
    let added = 0;
    const port: TabSectionsPort = {
      ...client.port,
      add(section) {
        added += 1;
        return client.port.add(section);
      },
    };
    const s = sections({ port });
    // The place stays offered while the tab is not drawn; the port tells each showing and hiding.
    const hides = () => client.offer("quick-settings", ["top", "end"]);
    const shows = () => {
      client.offer("quick-settings", ["top", "end"]);
      const content = client.shown.get("quick-settings")?.content as () => string;
      return content();
    };
    const first = shows();
    hides();
    expect([first, shows()]).toEqual(["quick-settings", "quick-settings"]);
    expect(added).toBe(1);
    expect(client.removed).toEqual([]);
    expect(s.state("quick-settings")).toBe("live");
    s.stop();
  });

  it.each([
    ["unsupported", "unsupported"],
    ["not-found", "unavailable"],
  ] as const)("add nothing to a tab that answers %s, and keep its reason", (reason, state) => {
    const client = tabs({ "quick-settings": ["top", "end"] });
    client.offer("performance", [], { "before-overlay-level": reason });
    const s = sections({ port: client.port });
    client.offer("quick-settings", ["top", "end"]);
    expect([...client.shown.keys()]).toEqual(["quick-settings"]);
    expect(s.state("performance")).toBe(state);
    s.stop();
  });

  it("leave a failed one out until its area is turned off and on, and add again one gone away", () => {
    const client = tabs(EVERY_TAB);
    const values = settings();
    const s = sections({ port: client.port, settings: values });
    client.end("performance", { kind: "failed", failure: "thrown", detail: "boom" });
    client.end("quick-settings", { kind: "unavailable" });
    expect(s.state("performance")).toBe("failed");
    expect(s.state("quick-settings")).toBe("live");
    client.offer("performance", EVERY_TAB.performance);
    expect(s.state("performance")).toBe("failed");
    values.set({ nativePerformance: false });
    values.set({ nativePerformance: true });
    expect(s.state("performance")).toBe("live");
    s.stop();
  });

  it("report a section the tab refuses", () => {
    const client = tabs(EVERY_TAB);
    const errors: string[] = [];
    const port: TabSectionsPort = {
      ...client.port,
      add: () => {
        throw new Error("refused");
      },
    };
    const s = sections({ port, onError: (where, error) => errors.push(`${where} ${error}`) });
    expect(states(s)).toEqual(["unavailable", "unavailable"]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBe("tab section Error: refused");
    s.stop();
  });

  it("take every section out on stop and hear nothing after", () => {
    const client = tabs(EVERY_TAB);
    const values = settings();
    const s = sections({ port: client.port, settings: values });
    s.stop();
    s.stop();
    expect(client.shown.size).toBe(0);
    expect(client.listening()).toBe(0);
    values.set({ nativeIntegrations: false });
    values.set({ nativeIntegrations: true });
    expect(client.shown.size).toBe(0);
  });
});
