// A Deck Shelves that keeps the public contract as an integration sees it: the global, the shared
// queue, the ready and teardown events, one mount per accepted integration, released when the
// mount ends; plus two reference consumers, one on the global and one through the client.
import {
  type DataProviderDescriptor,
  type DeckShelvesGlobal,
  type DeckShelvesIntegration,
  type DeckShelvesPublicAPI,
  type ExternalShelfSourceDescriptor,
  type HistoryProviderDescriptor,
  register,
  type Unsubscribe,
} from "@deck-shelves/api";

const QUEUE = Symbol.for("deck-shelves/pending");

interface Entry {
  integration: DeckShelvesIntegration;
  unsub?: Unsubscribe;
  canceled?: boolean;
}

interface Mount {
  readonly integration: DeckShelvesIntegration;
  readonly releases: Unsubscribe[];
  ended: boolean;
}

const scope = globalThis as unknown as Record<symbol, Entry[] | undefined> & {
  deckShelves?: DeckShelvesGlobal;
};

const queue = (): Entry[] => {
  scope[QUEUE] ??= [];
  return scope[QUEUE];
};

const dispatch = (name: string) => globalThis.dispatchEvent(new Event(name));

/** Forgets every Deck Shelves and integration a test left behind. */
export function forgetDeckShelves(): void {
  delete scope.deckShelves;
  delete scope[QUEUE];
}

export interface StandIn {
  start(): void;
  teardown(): void;
  /** The data providers registered now, by id. */
  readonly providers: Map<string, DataProviderDescriptor>;
  /** The history providers registered now, by id. */
  readonly histories: Map<string, HistoryProviderDescriptor>;
  /** The shelf sources registered now, by id. */
  readonly sources: Map<string, ExternalShelfSourceDescriptor>;
  /** How many times each integration was mounted. */
  readonly mounts: Map<string, number>;
  /** The names refused as a second object under a standing name. */
  readonly refused: string[];
}

export function standIn(contractVersion = "5.0.0"): StandIn {
  const providers = new Map<string, DataProviderDescriptor>();
  const histories = new Map<string, HistoryProviderDescriptor>();
  const sources = new Map<string, ExternalShelfSourceDescriptor>();
  const mounts = new Map<string, number>();
  const refused: string[] = [];
  const live = new Map<DeckShelvesIntegration, Mount>();

  const end = (mount: Mount) => {
    if (mount.ended) return;
    mount.ended = true;
    live.delete(mount.integration);
    void mount.integration.onUnmount?.();
    for (const release of mount.releases) release();
  };

  const held =
    <T extends { id: string }>(map: Map<string, T>, mount: Mount) =>
    (provider: T) => {
      if (mount.ended) return () => {};
      map.set(provider.id, provider);
      const release = () => void map.delete(provider.id);
      mount.releases.push(release);
      return release;
    };

  const apiFor = (mount: Mount) =>
    ({
      version: 5,
      registerDataProvider: held(providers, mount),
      registerHistoryProvider: held(histories, mount),
      registerShelfSource: held(sources, mount),
      registerStatisticsProvider: () => () => {},
      registerTranslations: () => {},
    }) as unknown as DeckShelvesPublicAPI;

  const standing = (name: string) =>
    [...live.keys()].some((integration) => integration.name === name);

  const judge = (integration: DeckShelvesIntegration): Unsubscribe => {
    if (standing(integration.name)) {
      refused.push(integration.name);
      return () => {};
    }
    const mount: Mount = { integration, releases: [], ended: false };
    live.set(integration, mount);
    mounts.set(integration.name, (mounts.get(integration.name) ?? 0) + 1);
    void integration.onMount(apiFor(mount));
    return () => end(mount);
  };

  // What a registration's cancel does wherever it stands: the entry leaves the queue.
  const cancelOf = (entry: Entry) => () => {
    entry.canceled = true;
    const at = queue().indexOf(entry);
    if (at >= 0) queue().splice(at, 1);
    entry.unsub?.();
  };

  const registerNow = (integration: DeckShelvesIntegration) => {
    const entry: Entry = { integration, unsub: judge(integration) };
    queue().push(entry);
    return cancelOf(entry);
  };

  // An entry is judged once per start: neither a canceled one nor one already judged.
  const waiting = (entry: Entry) => !entry.canceled && !entry.unsub;
  const drain = () => {
    for (const entry of queue().filter(waiting)) entry.unsub = judge(entry.integration);
  };

  return {
    providers,
    histories,
    sources,
    mounts,
    refused,
    start() {
      scope.deckShelves = {
        version: 5,
        contractVersion,
        api: {} as DeckShelvesPublicAPI,
        register: registerNow,
      };
      drain();
      dispatch("deck-shelves:ready");
    },
    teardown() {
      for (const mount of [...live.values()]) end(mount);
      for (const entry of queue()) delete entry.unsub;
      delete scope.deckShelves;
      dispatch("deck-shelves:teardown");
    },
  };
}

const metadata = (id: string): DataProviderDescriptor => ({
  id,
  displayName: id,
  fields: [],
  resolve: async () => ({ cells: {}, complete: true }),
});

/** A plugin that registers on the global itself, now or at the first ready event. */
export function consumerOnTheGlobal(): void {
  const integration: DeckShelvesIntegration = {
    name: "reference-a",
    apiRange: ">=5.0.0-0 <6.0.0",
    onMount: (api) => void api.registerDataProvider(metadata("refalen")),
  };
  const now = scope.deckShelves;
  if (now) {
    now.register(integration);
    return;
  }
  const ready = () => {
    globalThis.removeEventListener("deck-shelves:ready", ready);
    scope.deckShelves?.register(integration);
  };
  globalThis.addEventListener("deck-shelves:ready", ready);
}

/** A plugin that registers through the package's client. */
export function consumerThroughTheClient(): Unsubscribe {
  return register({
    name: "reference-b",
    onMount(api) {
      api.registerDataProvider(metadata("refbmeta"));
      api.registerStatisticsProvider({
        id: "refb.stats",
        displayName: "Scores",
        resolve: () => [],
      });
    },
  });
}
