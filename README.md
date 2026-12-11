# @shelveslabs/quicklayer-core

[![CI](https://github.com/shelveslabs/quicklayer-core/actions/workflows/ci.yml/badge.svg)](https://github.com/shelveslabs/quicklayer-core/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@shelveslabs/quicklayer-core?logo=npm&color=cb3837)](https://www.npmjs.com/package/@shelveslabs/quicklayer-core)

The core of QuickLayer, a passive memory of what you have been playing: play sessions built from
app events, a bounded history kept on the device with export and import, a ranking of the games
that matter this week with the reason for each card, and the summaries of a statistics page. An
edition puts it on a platform: it binds the ports below and draws the views. The core does not
know where it runs.

- **Sessions:** starts, stops, sleeps, focus and idle time read into sessions, with a monotone
  timeline that survives clock changes, crashes and restarts.
- **History:** raw events only as long as recovery needs them, finished sessions kept for the
  retention, then folded into daily totals for two years, under a storage quota. Exports to a
  `quicklayer-history` file and imports it back; importing a file twice adds nothing.
- **Cards:** up to six games ranked by recency, repeated days, time and continuity, each with a
  reason built from its evidence, in English and Brazilian Portuguese.
- **Engine:** joins them, event-driven, with one timer only while a game runs.
- **Habits:** a game's sessions, captured time and active days over the week and 30 days,
  and its last session, for other products to read; a game never captured is unknown, not zero.

## Entries

| Entry | What it holds | Needs |
|---|---|---|
| `@shelveslabs/quicklayer-core` | the domain, the engine, the ports and their system and in-memory implementations | nothing |
| `@shelveslabs/quicklayer-core/testing` | scripted scenarios with fictional games, a manual clock, random event streams | nothing |
| `@shelveslabs/quicklayer-core/presentation` | the cards in two looks, the statistics page, the running game's block, the panel's pieces, the display options, the texts and the declared settings | `react`, `@shelveslabs/ui` |
| `@shelveslabs/quicklayer-core/deck-shelves` | the habits as Deck Shelves fields, and `registerHabits`, which offers them through its client | `@deck-shelves/api` 5 |

## Install

```bash
pnpm add @shelveslabs/quicklayer-core
# with the views:
pnpm add @shelveslabs/quicklayer-core @shelveslabs/ui react
```

ESM and CJS builds, each with its type declarations. React and the UI library are optional peer
dependencies, read only by `./presentation`; `@deck-shelves/api` is one too, read only by
`./deck-shelves`.

## Quick start

```ts
import { createEngine, explain, memoryKeyValue } from "@shelveslabs/quicklayer-core";
import {
  createSyntheticSource,
  manualTime,
  SCENARIOS,
  seedHistory,
} from "@shelveslabs/quicklayer-core/testing";

const time = manualTime();
const week = SCENARIOS["week-of-play"];
const engine = createEngine({
  kv: memoryKeyValue(),
  storage: "memory",
  source: createSyntheticSource(week, time),
  clock: time.clock,
  scheduler: time.scheduler,
  beforeCapture: (history, now) => seedHistory(history, week, now),
});

await engine.start();
engine.rankNow().cards.map((card) => explain(card.evidence, card.place));
// ["42 min so far", "Played 4 times this week · about 4.5 h in total", ...]
await engine.dispose();
```

## Deck Shelves

`./deck-shelves` gives Deck Shelves six fields per game, all for conditions and sorts:
`quicklayer.sessions30`, `quicklayer.activeDays30`, `quicklayer.capturedWeek`,
`quicklayer.captured30`, `quicklayer.averageSession` (minutes) and `quicklayer.lastSession`. A game
the history holds nothing of is unknown in every field; only captured time counts, summed over
every account on the device, imported history included.

```ts
import { registerHabits } from "@shelveslabs/quicklayer-core/deck-shelves";

// Works whichever loads first, and Deck Shelves mounts it again after each restart or update.
const cancel = registerHabits(engine);
// on unload, or when another edition takes over the capture:
cancel();
```

Register from one edition only: Deck Shelves takes one integration per name, so the edition that
holds the capture lease is the one that offers the fields.

## Ports

An edition gives the engine what it reads from the platform; every port but storage, clock and
scheduler is optional.

| Port | What it gives |
|---|---|
| `CaptureSource` | app starts and stops, sleeps, focus and idle, as `CaptureSignal`s |
| `KeyValue` | the history's storage (`memoryKeyValue` keeps it until a restart) |
| `Clock`, `Scheduler` | wall and monotonic time, the time zone, one timer (`systemClock`, `systemScheduler`) |
| `AccountSource`, `BatterySource` | the signed-in account and the battery, recorded with each session |
| `LocaleSource` | the language the texts follow (`fixedLocale`) |
| `CaptureLease` | who records play when two editions run side by side (`sharedLease` speaks the protocol over an object both can reach, `leasedSource` captures only while holding it) |
| `ArtSource`, `ClientPlaytime`, `HistoryFiles` | the games' art, the client's own playtime and the history's file, for the views |

## Development

```bash
pnpm install
pnpm check        # format, types, lint, tests with coverage
pnpm build
pnpm check:pack   # package lint, type resolution and the packed package
```

Contributing, releases and security reports follow the organization's
[defaults](https://github.com/shelveslabs/.github).

## License

[MIT](LICENSE) © [santojon](https://github.com/santojon). See [PROVENANCE.md](PROVENANCE.md).
