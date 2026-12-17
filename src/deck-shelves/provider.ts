// QuickLayer's habits as Deck Shelves fields: each game's sessions, captured time and active days
// over the week and 30 days, its last session and the battery it drains. A game the history holds nothing of is unknown
// in every field, never zero. The games it holds are a shelf source too, which the shelf filters
// and sorts by those fields like any other.
import type {
  DataCell,
  DataProviderDescriptor,
  DeckShelvesIntegration,
  ExternalShelfSourceDescriptor,
  FieldDescriptor,
} from "@deck-shelves/api";
import type { Engine } from "../engine/engine";
import { batteryPerHour, type GameHabits, gameHabits, type HabitSummaries } from "../stats/habits";
import { DAY, MINUTE } from "../shared/time";
import { historyProvider } from "./history";
import { revisionChanges } from "./revision";

const PROVIDER = "quicklayer";
/** The contract versions the provider works with; the `-0` takes in the contract's pre-releases too. */
export const API_RANGE = ">=5.0.0-0 <6.0.0";

type Read = (habits: GameHabits) => number | null;

interface HabitField {
  readonly field: FieldDescriptor;
  readonly read: Read;
}

const minutes = (ms: number | null) => (ms === null ? null : Math.round(ms / MINUTE));

const KINDS = {
  count: { type: "number" },
  time: { type: "duration", unit: "minutes" },
  when: { type: "datetime" },
  rate: { type: "number", unit: "%/h" },
} as const;

function field(name: string, displayName: string, kind: keyof typeof KINDS, read: Read) {
  const described: FieldDescriptor = {
    ...KINDS[kind],
    id: `${PROVIDER}.${name}`,
    scope: "game",
    displayName,
    uses: ["filter", "sort"],
    // Every account on the device counts together: Deck Shelves' account id is not the history's.
    dependsOnAccount: false,
  };
  return { field: described, read };
}

/** The seven per-game fields offered to Deck Shelves, each with how it reads a game's habits. */
export const HABIT_FIELDS: readonly HabitField[] = [
  field("sessions30", "Sessions in 30 days", "count", (h) => h.sessions30),
  field("capturedWeek", "Time played this week", "time", (h) => minutes(h.capturedWeekMs)),
  field("captured30", "Time played in 30 days", "time", (h) => minutes(h.captured30Ms)),
  field("lastSession", "Last session", "when", (h) => h.lastPlayed),
  field("activeDays30", "Days played in 30 days", "count", (h) => h.activeDays30),
  field("averageSession", "Average session", "time", (h) => minutes(h.averageSessionMs)),
  field("batteryPerHour", "Battery per hour", "rate", (h) => h.batteryPerHour),
];

// Deck Shelves names a plugin's entries in the user's language by the texts the plugin gives for
// `integration_<id>`; the display names above are the English ones.
const PT_BR: Readonly<Record<string, string>> = {
  sessions30: "Sessões em 30 dias",
  capturedWeek: "Tempo jogado nesta semana",
  captured30: "Tempo jogado em 30 dias",
  lastSession: "Última sessão",
  activeDays30: "Dias jogados em 30 dias",
  averageSession: "Duração média da sessão",
  batteryPerHour: "Bateria por hora",
};

const SOURCE = `${PROVIDER}.played`;

/** The fields' and the source's names in Brazilian Portuguese, as Deck Shelves looks them up. */
export const FIELD_NAMES_PT_BR: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(PT_BR).map(([name, text]) => [`integration_${PROVIDER}.${name}`, text]),
  ),
  [`integration_${SOURCE}`]: "Jogados com o QuickLayer",
};

const BY_ID = new Map(HABIT_FIELDS.map((f) => [f.field.id, f]));
const UNKNOWN: DataCell = { known: false };

function cellOf(habits: GameHabits | null, id: string): DataCell {
  const value = habits ? BY_ID.get(id)?.read(habits) : null;
  return value === null || value === undefined ? UNKNOWN : { known: true, value };
}

function rowOf(habits: GameHabits | null, fields: readonly string[]) {
  return Object.fromEntries(fields.map((id) => [id, cellOf(habits, id)]));
}

/** The part of the engine the provider reads. */
export type ProviderEngine = Pick<Engine, "state" | "summary" | "today" | "historyView">;

/** Each game's drain over the last 30 days of closed sessions. */
function drainOf(engine: ProviderEngine): ReadonlyMap<number, number> {
  const history = engine.historyView();
  return history ? batteryPerHour(history.view.sessions, history.now - 30 * DAY) : new Map();
}

function summariesOf(engine: ProviderEngine): HabitSummaries {
  const today = engine.today();
  return {
    week: engine.summary("week"),
    month: engine.summary("month"),
    all: engine.summary({ from: today - 729, to: today }),
  };
}

/** The data provider over the engine; one answer for every game asked. */
export function habitsProvider(engine: ProviderEngine): DataProviderDescriptor {
  return {
    id: PROVIDER,
    displayName: "QuickLayer",
    fields: HABIT_FIELDS.map((f) => f.field),
    async resolve(query) {
      if (query.scope !== "game") return { cells: {}, complete: true };
      const summaries = summariesOf(engine);
      const drain = drainOf(engine);
      const habitsOf = (id: string) => gameHabits(summaries, Number(id), drain);
      const cells = Object.fromEntries(
        query.entities.map((id) => [id, rowOf(habitsOf(id), query.fields)]),
      );
      return { cells, complete: true };
    },
    subscribe: (onChange) => revisionChanges(engine, () => onChange({})),
  };
}

/** Every game the history holds, the last played first: a shelf source, filtered and sorted by
 *  the shelf. */
export function playedSource(engine: ProviderEngine): ExternalShelfSourceDescriptor {
  return {
    id: SOURCE,
    displayName: "Played with QuickLayer",
    resolve(limit) {
      const { games } = summariesOf(engine).all;
      const latest = [...games].sort((a, b) => b.lastPlayed - a.lastPlayed || a.appId - b.appId);
      return latest.slice(0, Math.max(0, limit)).map((game) => game.appId);
    },
  };
}

/** The integration Deck Shelves mounts: it registers the providers and the source on each mount,
 *  and Deck Shelves releases them when the mount ends. */
export function habitsIntegration(engine: ProviderEngine): DeckShelvesIntegration {
  return {
    name: "QuickLayer",
    apiRange: API_RANGE,
    onMount: (api) => {
      api.registerTranslations("pt-BR", FIELD_NAMES_PT_BR);
      api.registerDataProvider(habitsProvider(engine));
      api.registerHistoryProvider(historyProvider(engine));
      api.registerShelfSource(playedSource(engine));
    },
  };
}
