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
  retention (7, 30 or 90 days, a year, or everything), then folded into daily totals for two years
  (for good when everything is kept), under a storage quota. Each session carries the account it
  was played on, so the statistics show one account or every one. Exports to a
  `quicklayer-history` file and imports it back; importing a file twice adds nothing. Each change
  that spans several keys is one commit, so a cut one opens as before or after it.
- **Backups:** the whole history, with the settings an edition keeps, in one `.slvault` file of up
  to 8 MiB; restoring one merges as an import does. Where an edition keeps restore points, one is
  taken before an import, a restore and a reset (the five newest stay, plus every one made by hand),
  and one is offered when the history no longer reads. When one cannot be saved, nothing changes
  unless the user goes on without it (`withoutRestorePoint`).
- **Cards:** up to six games ranked by recency, repeated days, time and continuity, each with a
  reason built from its evidence, in English and Brazilian Portuguese.
- **Engine:** joins them, event-driven, with one timer only while a game runs.
- **Habits:** a game's sessions, captured time and active days over the week and 30 days, its
  last session and the battery it drains per hour, for other products to read; a game never
  captured is unknown, not zero.
- **Notices:** a session's chosen length, a low battery in a game, a session's summary and a failed
  save, each off until turned on, through a `NoticePort` the edition binds. They sit behind the
  native integrations switch and the user's consent, and only the edition holding the capture
  gives them.

## Entries

| Entry | What it holds | Needs |
|---|---|---|
| `@shelveslabs/quicklayer-core` | the domain, the engine, the ports and their system and in-memory implementations | nothing |
| `@shelveslabs/quicklayer-core/testing` | scripted scenarios with fictional games, a manual clock, random event streams | nothing |
| `@shelveslabs/quicklayer-core/presentation` | the cards in two looks, the statistics page, the running game's block, the panel's pieces, the display options, the texts and the declared settings | `react`, `@shelveslabs/ui` |
| `@shelveslabs/quicklayer-core/deck-shelves` | the habits as Deck Shelves fields, the play history over a period, and `registerHabits`, which offers both through its client | `@deck-shelves/api` 5 |

## Install

```bash
pnpm add @shelveslabs/quicklayer-core@next
# with the views:
pnpm add @shelveslabs/quicklayer-core@next @shelveslabs/ui@next react
# with the Deck Shelves binding:
pnpm add @shelveslabs/quicklayer-core@next @deck-shelves/api@next
```

ESM and CJS builds, each with its type declarations. The history is kept through
`@shelveslabs/data`, the one dependency. React and the UI library are optional peer dependencies,
read only by `./presentation`; `@deck-shelves/api` is one too, read only by `./deck-shelves`.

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

`./deck-shelves` gives Deck Shelves seven fields per game, all for conditions and sorts:
`quicklayer.sessions30`, `quicklayer.activeDays30`, `quicklayer.capturedWeek`,
`quicklayer.captured30`, `quicklayer.averageSession` (minutes), `quicklayer.lastSession` and
`quicklayer.batteryPerHour` (percent per hour played, from the last 30 days of sessions this device
played on battery; unknown under 30 minutes of them). A game the history holds nothing of is
unknown in every field; only captured time counts, summed over every account on the device,
imported history included.

It also offers one shelf source, `quicklayer.played` ("Played with QuickLayer"): the games the
history holds, the most recently played first.

It also answers Deck Shelves' history queries over any period, counted by the local days of the
query's time zone: `quicklayer.sessions`, `activeTime`, `activeDays`, `longestStreak`,
`hourOfDay`, `devices` and `topGames`, for the signed-in account or the whole device. A period the
history covers only in part is `partial`, with the covered span; one before it is `unknown`.

```ts
import { registerHabits } from "@shelveslabs/quicklayer-core/deck-shelves";

// Works whichever loads first, and Deck Shelves mounts it again after each restart or update.
const cancel = registerHabits(engine);
// on unload, or when another edition takes over the capture:
cancel();
```

Register from one edition only: Deck Shelves takes one integration per name, so the edition that
holds the capture lease is the one that offers the fields and the history.

## Ports

An edition gives the engine what it reads from the platform; every port but storage, clock and
scheduler is optional.

| Port | What it gives |
|---|---|
| `CaptureSource` | app starts and stops, sleeps, focus and idle, as `CaptureSignal`s |
| `KeyValue` | the history's storage (`memoryKeyValue` keeps it until a restart) |
| `DataPlaces` | where restore points go and the settings a backup carries (`backupSettings` over a settings port); without them there are none |
| `Clock`, `Scheduler` | wall and monotonic time, the time zone, one timer (`systemClock`, `systemScheduler`) |
| `AccountSource`, `BatterySource` | the signed-in account and the battery, recorded with each session; the account's name, when given, stays on the device only, to tell the accounts apart |
| `LocaleSource` | the language the texts follow (`fixedLocale`) |
| `CaptureLease` | who records play when two editions run side by side (`sharedLease` speaks the protocol over an object both can reach, `leasedSource` captures only while holding it) |
| `ArtSource`, `ClientPlaytime`, `HistoryFiles` | the games' art, the client's own playtime, and the folders and files the history and the backup are saved to and read from |

A picture starts from the address that last loaded and skips the ones that failed, until `renewed`
or `online` lets them be tried again. With `images`, an `ArtStore` of `@shelveslabs/data/art`, a
store image kept on the device shows from memory.

The views draw the file picker themselves, over `HistoryFiles`, and it opens in `~/Downloads`
(`FILES_START`). `ReloadCards` in the panel draws the cards anew through the `createCardsReload`
the edition also hands to `OverlayCardRoot`.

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
