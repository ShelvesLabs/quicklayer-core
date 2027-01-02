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
- **Revisions:** what was observed is never rewritten. `revise` sets a session's hours, adds one,
  excludes, splits, joins or moves sessions to another game or account, each as a revision beside
  them that an `undo` takes back; `removeForGood` leaves only a mark with the session's number on
  its device, which says nothing of the game, so no file brings the session back. The totals, the
  cards and the daily totals count the sessions as revised, and the history file carries both.
  `shortSessions` finds the accidental launches to exclude together. Versions before 0.3.0 record
  as ever in a history with revisions and leave them as they are: what such a version folds into
  daily totals counts as observed, and the revisions left with no session go at the next
  compaction (`orphanedRevisions` in the engine's state). A purge takes the revisions and the
  earlier time too; what a purge by one of those versions leaves of them goes when the history
  next opens here.
- **States and notes:** a game has one state or none (`playing`, `finished`, `paused`, `wanted`),
  given by the user alone, and a game and a closed session may each have one note of up to 500
  characters; a state and a game's note are of an account or of none. Each change is a record of
  its own beside the sessions, and the newest of each subject holds. The history file carries the
  states; the backup and the restore points carry the notes too. A session's note goes with a
  session deleted for good or folded into its day, and stays with one only excluded. Deleting the
  history deletes them all. A version before 0.3.0 leaves them as they are and keeps recording.
- **Other sources:** a reader of another file gives an `ImportPlan` (sessions, days, totals with
  no date, what it left out). `previewPlan` tells what would go in, what is there already and what
  is in doubt, writing nothing; `importPlan` adds it in one write, after a restore point. A total
  with no date is kept as `earlier` time, the newest of each source, account and game, beside the
  sessions and in no sum of them. Play of the same account and game at the same time as play already
  there is in doubt and stays out, a game with no app id waits for `linkGames`, and each entry keeps
  where it came from. A plan holds up to 50,000 items, and one that would not fit the storage quota
  is refused whole.
- **CSV:** `exportCsv` writes the sessions, or the totals by game, by day or by device, with
  instants in UTC and times in seconds; a name never becomes a formula. The sessions' table reads
  back. `readCsvPlan` reads any other table of sessions into an `ImportPlan`, told which column is
  what; a missing time unit or time zone is asked for, never guessed.
- **Backups:** the whole history, with the settings an edition keeps, in one `.slvault` file of up
  to 8 MiB; restoring one merges as an import does. Where an edition keeps restore points, one is
  taken before an import, a restore and a reset (the five newest stay, plus every one made by hand),
  and one is offered when the history no longer reads. When one cannot be saved, nothing changes
  unless the user goes on without it (`withoutRestorePoint`).
- **Cards:** up to six games ranked by recency, repeated days, time and continuity, each with a
  reason built from its evidence, in English and Brazilian Portuguese.
- **Power:** where an edition gives a `PowerSource`, a session keeps its `stretches`: its time
  under each supply (the battery, external power, a UPS, unknown) and each sleep, with the play
  time, the battery's levels and, where the readings had them, the energy used in Wh and the mean
  power in W. A stretch goes from the first reading of a supply to the last, or to the change the
  source told of, so the time between two stretches is of neither. A session keeps eight; past
  that the shortest become one that says how many it stands for and the time each supply had in
  it. The history file carries them.
  With a `BatterySource` alone a session is stored as before.
- **Energy:** `sessionEnergy` and `energyByDevice` read the stretches: the time under each supply,
  the percent a battery lost while it fed the device, and the energy in Wh and the mean power in W
  of each part that was read, each with the time it stands on. A device's percent per hour played
  and about how long its battery lasts in play, as a range, need half an hour of play on the battery
  (`RUNTIME_MIN_MS`), and leave out a session whose level rose on the battery. The range allows for
  whole percents alone: a level read wrong at the end of a session can still put the battery's true
  time outside it. A percent is never turned into Wh, and never added to another device's:
  `compareEnergy` compares two devices only in watts of the same part measured the same way, never a
  measure with an estimate, and says why when it cannot. `batteryPerHour` and `batteryUse` are
  unchanged.
- **Saves and Reentry:** where an edition reads the games' saves, the user turns the reading on
  after accepting what it reads. A game back after a break then opens its card as Reentry: how long
  it waited, its last save and, when asked, its achievements. Everything starts off.
- **Engine:** joins them, event-driven, with one timer only while a game runs.
- **Habits:** a game's sessions, captured time and active days over the week and 30 days, its
  last session and the battery it drains per hour, for other products to read; a game never
  captured is unknown, not zero.
- **Notices:** a session's chosen length, a low battery in a game, a session's summary and a failed
  save, each off until turned on under one switch, through a `NoticePort` the edition binds. Only
  the edition holding the capture gives them. `carryNotices` turns them on where the stored
  `nativeNotices` switch, with the native integrations' master and `notices` consent, says they are.
  `noticeImage` gives each notice its picture: the game's icon with the kind marked at its corner,
  or the kind's icon alone, drawn without hooks and with inline styles for any host's toast.

## Entries

| Entry | What it holds | Needs |
|---|---|---|
| `@shelveslabs/quicklayer-core` | the domain, the engine, the ports and their system and in-memory implementations | nothing |
| `@shelveslabs/quicklayer-core/testing` | scripted scenarios with fictional games, a manual clock, random event streams, a made-up device's play files | nothing |
| `@shelveslabs/quicklayer-core/presentation` | the cards in two looks, the statistics page, the panel and its pieces, the sections in the client's own tabs, the display options, the save reading and Reentry, the texts and the declared settings | `react`, `@shelveslabs/ui` |
| `@shelveslabs/quicklayer-core/deck-shelves` | the habits as Deck Shelves fields, the play history over a period, and `registerHabits`, which offers both through its client | `@deck-shelves/api` 5 |

## Install

```bash
pnpm add @shelveslabs/quicklayer-core
# with the views:
pnpm add @shelveslabs/quicklayer-core @shelveslabs/ui react
# with the Deck Shelves binding:
pnpm add @shelveslabs/quicklayer-core @deck-shelves/api
```

ESM and CJS builds, each with its type declarations. Two dependencies: the history is
kept through `@shelveslabs/data`, and `./presentation` joins the ids of one game through
`@open-gaming-tools/game-identity`. React and the UI library are optional peer dependencies, read
only by `./presentation`; so are `@open-gaming-tools/game-progress`, of which it takes only types,
and `@deck-shelves/api`, read only by `./deck-shelves`.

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

`start` reads the history through `kv`, and a read that fails or does not answer in 10 s is tried
again, up to six reads in all. Over a storage that never answers, `start` takes about 70 s and
then fails with a `StorageTimeout`, having written nothing. `dispose` stops the reads still being
tried, and `start` then ends without an error.

## Deck Shelves

`./deck-shelves` gives Deck Shelves seven fields per game, all for conditions and sorts:
`quicklayer.sessions30`, `quicklayer.activeDays30`, `quicklayer.capturedWeek`,
`quicklayer.captured30`, `quicklayer.averageSession` (minutes), `quicklayer.lastSession` and
`quicklayer.batteryPerHour` (percent per hour played, from the last 30 days of sessions this device
played on battery, where a session charged midway counts only its time off power; unknown under 30
minutes of them). A game the history holds nothing of is
unknown in every field; only captured time counts, summed over every account on the device,
imported history included.

It also offers one shelf source, `quicklayer.played` ("Played with QuickLayer"): the games the
history holds, the most recently played first.

It also answers Deck Shelves' history queries over any period, counted by the local days and
months of the query's time zone: `quicklayer.sessions`, `activeTime`, `activeDays`,
`longestStreak`, `hourOfDay`, `devices`, `topGames`, `longestSession`, `averageSession` and
`monthlyTime` (one point per local month the period touches), each with the `play.` meaning of the
same name, for the signed-in account or the whole device. A period the history covers only in part
is `partial`, with the covered span; one before it is `unknown`, and so are the longest and the
average session of a period with no session. Time
two games shared counts once, as on the statistics page, and an answer whose period holds time
measured without being sure, shared or set by hand is `estimated` rather than `observed`.

```ts
import { registerHabits } from "@shelveslabs/quicklayer-core/deck-shelves";

// Works whichever loads first, and Deck Shelves mounts it again after each restart or update.
const cancel = registerHabits(engine);
// on unload, or when another edition is the one in use:
cancel();
```

Register from one edition only: Deck Shelves takes one integration per name, so the edition in use
(`isInUse`) is the one that offers the fields and the history, as `registerWhileHeld` does.

## Reports

Pure functions over the history's view, with the time zone asked at each session's own instant:

```ts
import {
  listGames,
  periodOf,
  periodReport,
  previousPeriod,
  reportChange,
  systemClock,
} from "@shelveslabs/quicklayer-core";

const read = engine.historyView();
if (read) {
  const calendar = { now: read.now, tzOffsetMin: systemClock.tzOffsetMin, weekStart: 1 as const };
  const week = { unit: "week" } as const;
  const report = periodReport({ ...read.view, calendar, period: periodOf(week, calendar) });
  const before = periodReport({ ...read.view, calendar, period: previousPeriod(week, calendar) });
  reportChange(report, before); // { activeMs, sessions, sameStretch: true, ... } or null
  listGames(report.games, { name: "valley", order: "recent" });
}
```

A session counts whole on the day it started. Only a period cut to compare with one still going on,
as `previousPeriod` gives it, counts a session that went on past the cut up to it. What the history
does not hold is null, never zero:
`totals` for a period it does not cover, and `whole` (the median, the hours, the longest session)
where only daily totals are left. `scope` narrows the report to an account, a device or a set of
games; `listGames` narrows only the list. `dayPlay` gives one day's sessions in order, cut at
midnight.

## Revisions

```ts
import { shortSessions } from "@shelveslabs/quicklayer-core";

const read = engine.historyView();
if (read) {
  const { sessions } = shortSessions(read.view, { maxMs: 10 * 60_000, now: read.now });
  const taken = await engine.revise({ kind: "exclude", sessions: sessions.map((s) => s.id) });
  if (taken.ok) await engine.revise({ kind: "undo", revision: taken.revision });
}
```

`previewRevision` answers what `revise` would, writing nothing: the reason of a refusal
(`RevisionRefusal`), or the ids of the sessions of other games the change now crosses.
`view.revised` holds every revision, the sessions excluded and the ones as observed, and each
session names in `revised` the revisions that made it what it is. A session can be revised while the
history keeps it whole; its daily total counts it as it was then. A device gives each revision
number once: a restore point brings the history of its day back and the numbers go on from where
they were. An import and its preview count apart the changes a file brings (`revised`) and the
sessions here it deletes for good (`removed`).

## States and notes

```ts
await engine.setGameState(620, "playing"); // of the account signed in
await engine.setGameState(620, null, null); // none, of no account
await engine.setNote({ appId: 620 }, "Left at the third chamber.");
await engine.setNote({ session: session.id }, ""); // an empty text removes it

const notes = engine.historyView()?.view.notes;
notes?.states; // [{ appId: 620, account, state: "playing", at }]
```

Each answers `false` when refused: a history that is only read or not open yet, an edition in line
for the capture, a game or an account that is not one, a text over `MAX_NOTE_LENGTH`, a session the
history does not have, or states and notes past a quarter of the storage quota. `view.notes` lists
what holds (`states`, `games`, `sessions`) and every record kept, the cleared ones among them
(`records`); it is absent while none was given. An import and its preview count the states a file
brings (`states`), and a restored backup the notes too (`notes`).

A version before 0.3.0 that deletes the history leaves their key behind, as it leaves the
revisions and the earlier time: all three go when the history next opens here. A history that had
no session and no daily total when they were written cannot tell that delete, and keeps them.

## Importing from other programs

`HISTORY_IMPORTERS` lists the programs whose play history this version reads. Every import goes
through the same stages, each taking what the one before gave, and nothing is stored before the
user confirms:

```ts
import {
  checkImport,
  openImport,
  readImport,
  recognizeImport,
  storeImport,
  undoImport,
} from "@shelveslabs/quicklayer-core";

const open = openImport(text, importer); // the file's text, within the importer's size
const known = typeof open === "string" ? open : recognizeImport(open); // whose file, which version
const reading = typeof known === "string" ? known : await readImport(known, context);
if (typeof reading !== "string") {
  const check = await checkImport(engine, reading, choices); // what goes in and what stays out
  if (typeof check !== "string" && check.adds) {
    const done = await storeImport(engine, check, { keepTimeZone });
    if (typeof done !== "string") await undoImport(engine, done);
  }
}
```

A stage that refuses answers with a fixed reason, never with a text of the file. The preview
counts each game's sessions that go in, are here already or are in doubt, with their time, lists
the games to link and the totals with no date, and says why anything stays out and how much time
it held. A session that says it was played longer than it lasted goes in with its own length. What
is older than the history keeps stays out.

What may be play the history has already is in doubt and stays out until the user brings it:

- The same session from another program, or from the same one under another account, is here
  already. Another one of the same game at the same time is in doubt.
- A session edited in its program since the last import has nothing that ties it to the one brought
  before. `check.edited` shows the two, and `withEdited` brings the new one. It is in doubt near
  the one it may be, amid the play brought before, or as long to the second. One moved past all of
  that, by more than 26 hours and with another length, cannot be told from new play and goes in;
  the `gone-there` note says how much play the file no longer has, and of which games.
- The same goes for a file read in another time zone, one that does not say whose it is, and a
  game linked to another one of this device than before. A session deleted there stays here.
- A total with no date is in doubt where another program, or another account of the same one, gave
  one for the game, or where its game was linked to another one before. `withTotals` brings it.

Sessions written with a local time only are read in the import's time zone, which `keepTimeZone`
keeps for every later import.

A long file is checked in turns, so the page goes on answering. When the history has no room for
all of it, `checkImport` answers `too-large` before anything is stored; `roomFor` tells how much
fits, the newest first, and `since` among the choices brings that part. `check.canUndo` tells
whether a restore point will be there to take the import back.

An importer reads only the text it is given. For a program that keeps its history in a database,
`importer.database` names the tables and columns to take; the edition copies the database, reads
the copy and hands those tables over as JSON. `opensName` tells which file names are never read.
`PlayFilesPort` is that side of the edition: it finds the histories on the device, reads one or the
file the user picked, and keeps the time zone and the user's links.

## Ports

An edition gives the engine what it reads from the platform; every port but storage, clock and
scheduler is optional.

| Port | What it gives |
|---|---|
| `CaptureSource` | app starts and stops, sleeps, focus and idle, as `CaptureSignal`s |
| `InputSource` | whether the user touches the device and since when; where it is given, it splits a session's time into the time with input and without, in place of the activity the capture source tells (`backendInput` reads it from the backend) |
| `KeyValue` | the history's storage (`memoryKeyValue` keeps it until a restart) |
| `DataPlaces` | where restore points go and the settings a backup carries (`backupSettings` over a settings port); without them there are none |
| `Clock`, `Scheduler` | wall and monotonic time, the time zone, one timer (`systemClock`, `systemScheduler`) |
| `AccountSource`, `BatterySource` | the signed-in account and the battery, recorded with each session; the account's name, when given, stays on the device only, to tell the accounts apart |
| `PowerSource` | what feeds the device, the battery's level and, where the platform reads them, the energy in Wh and the power in W, each with what it is of and whether it is estimated; a value it lacks comes with the reason, never as zero. Given in place of `BatterySource`, and read at the same moments (`powerFromBattery` makes one of a battery source) |
| `PlayFilesPort` | the histories other programs keep on the device, and the file the user picks as text; without it, none is offered (`madeUpPlayFiles`, in `./testing`, answers with what a test gives it) |
| `LocaleSource` | the language the texts follow (`fixedLocale`) |
| `CaptureLease` | who records play when two editions run side by side (`sharedLease` speaks the protocol over an object both can reach, `leasedSource` captures only while holding it, and `leasedEngine` is the engine over both). One that leads is the one in use from the start, and takes the capture once no game is open; pausing or deleting in one reaches the others |
| `Copies` | what each of the two editions says about its own Quick Access tab, in the record of `copiesOn`, so that one tab shows |
| `CardsTurn` | which of two editions in one client draws the cards (`cardsTurn` speaks the protocol over the same object): the one that leads, which the others give a moment as the menu opens, else the first with a place for them, and the next once that one loses it, fails or leaves; the cards never change hands while they show |
| `ArtSource`, `ClientPlaytime`, `HistoryFiles` | the games' art, the client's own playtime, and the files the history and the backup are saved to and read from: the user's folders, or the host's own picker |
| `ArtCachePort` | the store's image origins and the platform to keep them with (`artPlatform` makes it from a page), or a cache the host opened |
| `TabSectionsPort` | sections inside the client's own Quick Access tabs (`tabSections`, or `nativeTabSections` with the views) |
| `GameProgressPorts` | a game's saves (`SavesFeed`) and achievements: the client of `@open-gaming-tools/game-progress` is a `SavesFeed` as it is, and an edition that reads the saves through another plugin gives one with that plugin's state in `through`; without them there is no save reading |
| `CardActions` | what a card does on A and from its options menu, and how the focus leaves the cards |
| `CardsSidePort` | the left side of the Quick Access, where the controller reaches the cards from any tab (`createCardsSide`), and, in `CardsApartFocus`, the focus the cards had before the side came; without the port the cards stay where the edition draws them |
| `UpdatesPort`, `OwnTabPort` | a newer version the edition found, and whether it can give QuickLayer a tab of its own |

A `CaptureSource` maps what its platform tells with two functions: `noticeSignal` reads an app's
start or stop, a sleep, a wake or the user's activity into the signal to send, marked uncertain when
the platform inferred it, and `runningSignal` does it for a game that was already running when
capture started.

A picture starts from the address that last loaded and skips the ones that failed, until `renewed`
or `online` lets them be tried again. With `artCache`, a store image kept on the device shows from
memory: the art reader opens the cache itself, through `@shelveslabs/data/art`, from the store's
origins and the platform, or uses the cache a host opened. `images`, a cache the edition opened, is
read only without `artCache`.

Over folders (`FolderFiles`), the views draw the file picker themselves, and it opens in
`~/Downloads` (`FILES_START`); over a host that picks the file (`PickedFiles`), they ask the host
in the press's own turn and draw no picker.

An edition that keeps the settings itself gives `storedSettings` a key-value store and the panel
its `port`. It starts from every default (`ALL_DEFAULT_SETTINGS`), `load` reads what was saved, and
a write is kept and saved once `settingRefusal` takes the value. The sections it is given besides,
as `[SAVES_SECTION]` where the edition reads saves, are kept after the others.

`PanelContent` is the whole panel: the running game's card, the capture with what is wrong with the
history, a newer version and the statistics with the account choice at the top, then sections that
fold (Cards open; Notifications, History, Saves and Advanced closed). Closed, a section counts its
switches away from their default, and History says how long it keeps sessions. Notifications and
Saves draw one row alone while they are off. Advanced gathers how sessions are counted, the native
integrations, the update check and the own tab, each only where the edition offers it. With
`version`, a last line gives the product's name and the installed version. `panelSections` keeps
which are open on a key-value of the device, outside the history, its exports and its backups, as
the UI library's section memory under `panel-sections`. The cards' section ends with `ReloadCards`,
which draws the cards anew through the `createCardsReload` the edition also hands to
`OverlayCardRoot`; the cards leave for a moment and come back. `PanelTitle` is the product's name
for the place above the panel in a tab of QuickLayer's own, as the UI library's `ShPanelTitle`.
`followOwnTab` tells the edition when the user's switch (`OWN_TAB_SWITCH`) asks for that tab and
when it stops; the edition shows the tab and takes it away.

History has the capture's switch, how long the history is kept and "Manage data", which opens the
statistics page on its `"data"` screen through `openData`: the full backup, the history's own file,
the restore points, each of which can be removed, the changes the user made, the short sessions and,
last and apart, "Delete history". An edition without that page leaves `openData` out, and the same
parts fold into the section, but for the ones that are pages. What the edition does not have, as
`files`, is left out of both. `createPanelReturn` gives the panel its `back`: asked as the page is
left with the panel open again, it takes the focus to that row once the row is drawn, and gives up a
moment later or as soon as the edition says the panel is out of sight.

An import and a restore say what they brought, each with its own count: sessions and daily totals,
changes to sessions, totals of earlier time, game states and notes, and apart the sessions kept here
that the file deleted. A history file that deletes sessions kept here says how many and is imported
only once the user says so. A line at the top of the panel counts the changes to sessions that
stopped applying because an earlier version folded their sessions (`orphanedRevisions`). "Delete
history" deletes the changes to sessions, the earlier time, the states and the notes with the
sessions, and its question says so.

`OverlayCardRoot` draws the cards on the UI library's card layer, filling the root the edition gives
them, as a stack, a list, a grid or a panel. The panel is one column as tall as that root against
the menu's side, so for it the root touches the menu and both bars; the cards that do not fit scroll
after the focus. `panel` says how it is drawn: `filled` puts the look's background behind the cards
and a header over them, and `wide` gives it more of the space. With `actions`, the layer darkens the
game behind it and each card is a focus stop: A, or Left from a card on the left
edge, opens the game's play, the options button offers the detail, the game's page, playing or going
back to it, and hiding it from the cards; B, and Right from a card on the arrangement's right edge,
call `onLeave`, and the other directions stay among the cards. The play is a column in the cards'
own layout, with the game's name and banner above its play today, this week and on this device and,
as the last item, the way to its detail; the panel adds the last sessions, and the stack and the
list the last one. B, Right or the card itself closes it. `quickAccess` folds the Quick Access menu
to its tabs before the column opens, and the column takes that room beside the cards: `fold`
answers once the cards' root is that much wider, and calls `onUnfold` when the menu takes its room
back, which closes the column. Refused with `not-ready` it is asked again for a moment; with `ended`
or `closed` nothing opens. Without it, refused otherwise, or when it fails, which `onError` hears,
the panel folds to its cards' pictures, and in the other layouts the column has **Back** for touch
and covers the cards where there is no room beside them. With `quickAccess` a tap on a card does not
take the focus from the menu, and a drag scrolls the cards. `exits` leads past the ends of the stack
alone. The game's page and play are optional, and the menu leaves out the ones the edition does not
bind, or the play where `canPlay` says it does not work now. The focus comes over from the client's
own menu: the edition draws the cards in the `Place` of `createCardsSide`, which hands them to the
side its port gives and draws them `apart` when the side does not take them; `leave` gives the focus
back, and `useInCardsSide` tells the cards
where they are. With the client's focus target in `ui`, the cards need its button codes
(`focus.buttonCodes`) as well: without the code of B no press would give the focus back, so the
cards then take none, as without `actions`. The game's name and the reason take one line each, and
move to show the rest while the card has the focus; in a grid block a recent game's card has no
heading, and its name and reason take up to two lines each. `StatsPage` opens on one game's detail
with `game`, and back from it leaves the page. The hidden games are a declared setting (`hideGame`),
listed in Cards with the way to show each again.

The save reading shows where the edition gives `PanelContent` its `saves`: one switch, alone until
the user accepts what it reads, then a section with Reentry's rows and, where the edition keeps the
list of save places, the list with its check and its credit; one whose `SavesFeed` has `clear` also
gets the button that turns the reading off and erases what it kept. Where another plugin reads the
saves, the switch says what is missing of it and cannot be turned on. `createSavesReading` runs it: a look
is taken as each session starts and ends, and the list is checked as the reading is turned on and,
at the days chosen, as sessions end; nothing is asked while it is off. `createReentry`, followed
after it, tells whether the running game is back after a break, and `OverlayCardRoot` takes it as
`reentry`. A first look that takes more than `REENTRY_LOOK_MS` does not hold the card back: it adds
the last save when it comes. The card then says how long the game waited and its last save, with the achievements
under it when asked, until the session's first new save or the user shrinks it, from the card's
options or from a button in the column the card opens, where it opens again too. In the panel it
adds the last session and all the play before this one, and that column has the rest.
The settings are `SAVES_SECTION`.

```ts
const reading = createSavesReading({ saves, settings: settings.port, engine, onError });
const reentry = createReentry({ achievements, reading, settings: settings.port, engine,
  clock: systemClock, every, onError });
const stops = [reading.follow(), reentry.follow()];
```

The engine's places come from the [Ludusavi Manifest](https://github.com/mtkennerly/ludusavi-manifest),
compiled from [PCGamingWiki](https://www.pcgamingwiki.com/) under CC BY-NC-SA 3.0: an edition that
shows them credits both, and there is no commercial use.

The native integrations are a section in two of the client's tabs: the running game in the
performance tab and the capture's switch in Quick Settings. Each has its own switch and its own consent, and shows only in
the copy that records play. Given the panel's `art`, the running game's row carries its icon; given its `openStats`,
the row opens what the panel's card opens and is the section's one focus stop. In the performance tab
the section's title and rows line up with the client's own rows; in Quick Settings the next block starts a little after
the section's last row.

## Backend

`native/` is the core's backend, the `quicklayer-backend` program both editions start beside the
plugin. It speaks the standard's backend protocol through the SDK's `shps-backend` crate: one JSON
request a line on stdin, one reply a line on stdout, with named arguments.

```text
{"id":1,"method":"quicklayer_input_status","args":null}
{"id":1,"ok":true,"result":{"state":"idle","since":1800000015000}}
```

| Method | What it does |
|---|---|
| `read_value`, `write_value`, `remove_value` | a JSON value under the plugin's settings folder, by a `folder/key` name; written whole or not at all, at most 16 MiB |
| `account_id` | 32 hex characters for a Steam account, an HMAC of its id with a secret made once on the device; the secret never leaves the backend |
| `start_folder`, `list_folder` | folders inside the home folder for the file picker, folders first, at most 500 entries |
| `save_text`, `open_text` | an export or backup saved under a free name, a `.json` or `.slvault` file opened; only inside the home folder, never a file named as a secret |
| `find_play_history`, `read_play_history` | another program's play history in the plugins' data folder: a copy of its database, only the tables and columns asked |
| `read_chosen_play`, `stop_play_reading` | a history file the user picked (an export, a database or a backup archive), and the end of the reading under way |
| `game_progress_*` | the saves of an installed game and what a session changed in them, by names, sizes and times, and the list of save places, as `@open-gaming-tools/game-progress` declares them |
| `quicklayer_input_status` | whether the user touched the device in the last 30 seconds and since when, from the system's time since the last input; never what the input was |

A reading answers `{"ok": true, "text": ...}` or `{"ok": false, "reason": ...}`, one at a time: a
second one meanwhile is `busy`, and one that takes over 25 seconds is `timed-out`. No link is
followed into another program's data, and a database still being written answers `unsettled`.

Every plugin's data and settings are taken to sit beside the plugin's own runtime and settings
folders; `QUICKLAYER_PLUGINS_DATA` and `QUICKLAYER_PLUGINS_SETTINGS` say where they are otherwise.
`THIRD_PARTY_NOTICES.md` lists the crates compiled into the program.

## The statistics page

`StatsPage` shows today, a week from Monday to Sunday, a month, a year or a range: the last 7, 30 or
90 days, or two dates. Each number has the one of the period before beside it, up to the same point
while the period runs, and none where the history does not cover both. Below come one chart (the
days, the hours or the weekdays), the games with the share of each, and the rest of the numbers. A
column opens the day or month it stands for, and back returns from it. A day shows its sessions over its
hours, in lanes where some ran at once, and in a list. A game's detail has three
totals that never add up to one: its sessions, the time an import brought with no date and the
client's own count.

A on a closed session opens "Edit session": its day, its start, its end and its time played, beside
what was observed. A field sets only what it names: the other end stays as it was, another day takes
the session whole, and a session that ends on another day says which. The hours are the ones the
clock showed, on the days it changes too. A change the history refuses shows its reason and leaves "Save" off; hours that
cross another game's only warn. The dialog goes on the client's modal stack where the edition's port
has one, and in place of the page otherwise. A notice over the sessions then says what changed and
offers "Undo", until the page shows another period or game. A change, a state or a note the
storage did not take says so where it was asked, and can be tried again. Left and right move between
the fields side by side; A starts changing the value of the one with the focus, with left and right,
until A or B ends it, and X types it.

A closed session has a menu, behind Y or the button at the end of its row. Besides editing its
hours, it splits the session in two at a time you choose, joins it with other sessions of the same
game, account and device, gives it to another game or account, and deletes it. Every one of these
can be undone from the notice that follows it or from the session's menu.

Deleting asks first. A deleted session leaves every total and can be brought back while its detail
is kept. "Delete for good" removes it from the history as well: nothing brings it back but a restore
point, and the question says that one taken before still holds the session until it is removed in
the panel. If one cannot be saved the page asks again before going on.

"Add a session" at the head of a game's sessions, or of a day's, writes a session nobody captured:
its game, day, hours and time played. It reads "Added by you" and has no battery reading. Hours that
cross another session of the same game are refused with the reason; hours that cross another game
only warn.

A game's detail starts with its state, a choice beside the accounts: "Playing", "Finished",
"Paused", "Want to play" or "No state". The games of a period show the state as a tag beside the
name. Under the choices, "Note" shows what was written on the game and the day it was written, and
opens the dialog that writes it: up to 500 characters, and an empty text removes the note. "Note" in
a session's menu writes the session's note, shown under the session's row. The parts of a split
session keep its note, and a joined one the notes of the sessions in it, until each is given its own. A text over the limit
says so and leaves "Save" off, and one the history does not take keeps the dialog open. A state and
a game's note are of the one account the page counts, of the signed-in one while it counts them
all, and of no account without one.

Once something was changed in a game, its detail has a "Changes" section: "Changes you made" opens
the list of that game's changes, the newest first. Each row has the game, what was done
("Corrected", "Deleted", "Added", "Split in two", "2 sessions joined", "Moved here from …"), the
session it was made on, what a corrected time was before, and when the change was made. "Undo" on a
row takes that change back; a change already taken back stays in the list as "Undone". A session
deleted for good is not listed, as nothing of it is kept.

"Clean up short sessions" finds the sessions shorter than a number of minutes, from 1 to 30, in one
month or in all the detail kept, of one game or of every game. Each session found is marked and can
be unmarked. The button asks first, then deletes the marked ones as one change after a restore
point, and "Undo" on the notice brings them all back. When the restore point cannot be saved the
page says so and goes on only after a confirmation.

A period before the history starts reads "No data", never zero, and a day that keeps only its totals
says so. A device or an account chosen in the filters has a history of its own: a period before its
first play reads "No data" too, and the notice says where the history starts with those filters. A
game's detail counts that game whole, so the sets of games are not offered there. On a day a session
goes on past midnight, a note under the list says the totals count all of it on that day, as the
day after says it counts there. The page reads the history once per change and per minute, and nothing while it is closed.
It takes the focus on its first row as it opens, and asks a client that was still drawing its own
screen again until it has it.

These properties are the edition's: `groups` gives sets of games to narrow the page to, such as the user's
collections, and `openRetention` opens the setting for how long sessions are kept whole. `screen`
opens the page on the history's data (`"data"`) or on one of the two, `"changes"` or
`"short-sessions"`, and back from it leaves the page; with `game`, the changes are that game's. The
screen of the history's data has a row for each of the two, and back from them goes to that row.

### Importing a history

With `screen: "import"`, `StatsPage` opens on "Import history", in three steps: the file, its preview
and the result. `files` gives QuickLayer's own file and the ones to pick for a program, and
`playFiles` (a `PlayFilesPort`) finds and reads the histories of other programs; what an edition does
not bind is not offered. "Import history", on the screen of the history's data, opens this one where
the edition gives `playFiles`; without it, it reads QuickLayer's own file at once.

The preview counts what goes in, what is here already, what is in doubt and what stays out, each
with its reason, and stores nothing. The user says there which sessions changed in their program go
in beside the ones here, which game each unknown one is, whose play it is when the file does not
say, and which totals with no date come. Play an earlier import brought and the file no longer has
is told before those choices, since a session edited there may count twice. `links` and `keepLinks`
of the port give the next import the links of the ones before. When the times are read by the first
import's time zone and the device is no longer in it, the page asks before the preview. A file of
QuickLayer's own that deletes sessions kept here says so at the top and asks again before it is
stored. A file with more play than the history has room for says how much of it fits, and the user
may bring the latest part alone.

One press stores it all, after a restore point; when that point cannot be saved, the page asks
whether to go on. The file is checked once more as it is stored: if the history changed since the
preview, the page shows the new numbers and stores nothing until confirmed again. The result says what went in and what stayed out, and "Undo the import" goes back
to that point. B goes back one step, and leaving in the middle leaves nothing half done: a reading
stops, and what was already being stored is stored whole.

## Theming

The core's stylesheets, for the cards beside the Quick Access menu, the statistics page, the
running game's card in the panel, the panel's title and the running game's icon in the performance tab,
draw every colour and size through a `--ql-*` token. The tokens
are set under `:where(:root)`, with no specificity, so a theme that sets one on `:root` wins; the
first group follows the UI library's `--sh-*` tokens. The corners (`--ql-radius-*`,
`--ql-card-radius`, `--ql-icon-radius`, `--ql-game-art-radius`) are set again on the plugin's
root, where they follow the corner of the client's theme as the library's do, so a theme changes
those on that root. A day's lanes take their gap, stripe and picture size from the library
(`--sh-gap-sm`, `--sh-gap-xs`, `--sh-icon`); `--ql-lane-gap` and `--ql-lane-session-art` change with
the density, so they are set again on the plugin's root too, and a theme changes those on that root.
The cards are the UI library's card layer
(`@shelveslabs/ui/card-layer`), and `.ql-layer` sets the layer's `--sh-layer-*` tokens from its
own, so the `--ql-*` ones below reach them. The rules are scoped to
`:where([data-sh-plugin="io.github.shelveslabs.quicklayer"])` (`QUICKLAYER_ID`), the id
`OverlayCardRoot` and `StatsPage` give their root by default and the panel's root is expected to
carry, so a theme can reach each part by its class.

| Token | Paints |
|---|---|
| `--ql-surface` | the library's surface |
| `--ql-surface-raised` | the library's raised surface |
| `--ql-surface-overlay` | the library's overlay surface, the client's popup |
| `--ql-border` | the library's border colour |
| `--ql-text` | the library's text colour |
| `--ql-text-dim` | the library's secondary text colour |
| `--ql-text-faint` | the library's faint text colour |
| `--ql-accent` | the library's accent |
| `--ql-accent-soft` | the library's soft accent |
| `--ql-danger` | the library's danger colour |
| `--ql-warning` | the library's warning colour |
| `--ql-radius-sm` | the library's small corner |
| `--ql-radius-md` | the library's medium corner |
| `--ql-radius-lg` | the library's large corner |
| `--ql-gap-xs` | the library's smallest gap |
| `--ql-gap-sm` | the library's small gap |
| `--ql-gap-md` | the library's medium gap |
| `--ql-gap-lg` | the library's large gap |
| `--ql-fs-xs` | the library's smallest font size |
| `--ql-fs-sm` | the library's small font size |
| `--ql-fs-md` | the library's medium font size |
| `--ql-fs-lg` | the library's large font size |
| `--ql-pad-x` | the library's row padding at the sides |
| `--ql-gap` | the space around the list and the grid, and between the grid's blocks (`--sh-layer-gap`) |
| `--ql-items-gap` | the space between the stack's cards |
| `--ql-stack-width` | the stack's width |
| `--ql-list-width` | the list's width |
| `--ql-quiet-width` | the quiet line's width in the list and the grid |
| `--ql-compact-width` | the cards' width in the compact layout |
| `--ql-wide-width` | the cards' width in the 1080p layout |
| `--ql-wide-gap` | the space between cards in the 1080p layout |
| `--ql-layer-bg` | the native list's block behind its cards |
| `--ql-layer-bg-clean` | that block in the clean look, none |
| `--ql-layer-pad` | that block's padding |
| `--ql-card-bg` | a card's background |
| `--ql-card-bg-stack` | a card's background in the native stack and its column |
| `--ql-card-bg-clean` | a card's background in the clean look |
| `--ql-card-radius` | a card's corner |
| `--ql-card-pad` | a card's padding |
| `--ql-card-shadow` | a card's shadow, and the native list block's |
| `--ql-card-shadow-clean` | a card's shadow in the clean look: none but the running game's |
| `--ql-card-focus-scale` | the scale of the card that has the focus |
| `--ql-name-color` | a game's name |
| `--ql-why-color` | the reason under a game's name |
| `--ql-icon` | the art's size in the stack |
| `--ql-icon-radius` | the art's corner |
| `--ql-icon-list` | the art's size in the list |
| `--ql-icon-dense` | the art's size on a crowded card |
| `--ql-icon-list-dense` | the art's size in a crowded list |
| `--ql-icon-below` | the art's size in a grid block with the text below |
| `--ql-icon-beside` | the art's size in a grid block with the text beside |
| `--ql-type-bg` | the card type's icon background, shown without art |
| `--ql-type-color` | the card type's icon |
| `--ql-list-text-shadow` | a list row's text shadow outside the native block |
| `--ql-list-divider` | the line between list rows |
| `--ql-list-divider-opened` | the color of that line around the card whose column is open |
| `--ql-block-max` | a grid block's largest size |
| `--ql-lead-accent` | the running game's title |
| `--ql-lead-bg` | the running game's ring in the stack and the grid |
| `--ql-lead-bg-list` | the running game's row in the list: none, the list's own |
| `--ql-lead-icon` | the running game's art size |
| `--ql-lead-icon-grid` | the running game's art size in the grid |
| `--ql-lead-width` | the running game's card width in the stack |
| `--ql-lead-height` | the height the grid keeps for the running game's card |
| `--ql-lead-grid-min` | the grid's smallest width with the running game's card |
| `--ql-panel-width` | the panel's width |
| `--ql-panel-width-wide` | the panel's width when the edition asks for a wide one |
| `--ql-panel-bg` | the native panel's background when the edition asks for one, the menu's colour |
| `--ql-panel-bg-clean` | that background in the clean look |
| `--ql-panel-text-shadow-clean` | the shadow behind the panel's text in the clean look |
| `--ql-panel-line` | the line at the panel's edge: none |
| `--ql-panel-line-clean` | that line in the clean look |
| `--ql-panel-card-shadow` | a card's shadow in the native panel, and the running game's in both looks |
| `--ql-play-head` | how much of the name and the banner over that column's first line shows with it |
| `--ql-play-gap` | the space between the blocks of a game's play in the grid |
| `--ql-play-card-pad` | the padding of those blocks |
| `--ql-play-banner-panel` | the height of the game's banner in the column beside the panel |
| `--ql-play-banner-list` | that height in the list |
| `--ql-play-banner-grid` | that height in the grid |
| `--ql-reentry-gap` | the space between Reentry's lines on the panel's card |
| `--ql-reentry-line-size` | the size of their text |
| `--ql-quiet-opacity` | the quiet line's opacity |
| `--ql-quiet-why-size` | the quiet line's text size |
| `--ql-game-art-size` | a game's picture beside its name in the statistics |
| `--ql-game-art-capsule-height` | that picture's height when it is the cover |
| `--ql-game-art-radius` | that picture's corner |
| `--ql-game-art-bg` | the box behind that picture |
| `--ql-lane-height` | a lane of a day's sessions, with the gap under it |
| `--ql-lane-gap` | that gap |
| `--ql-lane-line` | the lines at every third hour |
| `--ql-lane-half` | how far an hour's number goes back to sit under its line |
| `--ql-lane-session-min` | the narrowest a session gets in its lane |
| `--ql-lane-session-bg` | a session |
| `--ql-lane-session-doubt` | the other stripe of a session with uncertain time |
| `--ql-lane-session-stripe` | the width of a stripe |
| `--ql-lane-session-open` | the side where a session goes past midnight |
| `--ql-lane-session-art` | the game's picture in a session |
| `--ql-playing-pad` | the running game's card padding in the panel |
| `--ql-playing-fill` | the box behind that card's art |
| `--ql-version-pad` | the version line's padding at the end of the panel |
| `--ql-version-size` | its text size |
| `--ql-version-color` | its text colour |
| `--ql-tab-reach` | how far the performance tab's section reaches out on each side to line up with the client's rows |
| `--ql-tab-title-space` | the room above the performance tab's section title, as between two of the client's groups |
| `--ql-tab-end-space` | the space after the Quick Settings section, before the client's next block |
| `--ql-tab-icon-fit` | how the running game's icon fills its square in the performance tab |

The widths are the card layer's: in `em`, so they follow the interface's scale, and never pass the
space the edition gives the cards. The grid's columns, rows and block are worked out by the layer
from the number of cards and that space; a theme changes the block through `--ql-block-max` and
`--ql-gap`.

| Class | Is |
|---|---|
| `.ql-root` | the cards' root, the element with the plugin id |
| `.ql-layer` | the element the cards fill, the root the edition gives them; its `data-ql-*` attributes carry the look, the layout, how the panel is drawn and the state |
| `.ql-slot` | the cards' arrangement, the layer's `.sh-card-arrangement` |
| `.ql-card` | one card, the layer's `.sh-layer-card`, with its parts the layer's `.sh-layer-card__*` |
| `.ql-card--icon` | a card with its art |
| `.ql-card--current` | the running game's card, set first and apart |
| `.ql-card--reentry` | that card while it is Reentry |
| `.ql-reentry-lines` | Reentry's lines on the panel's card |
| `.ql-reentry-line` | one of them |
| `.ql-quiet` | the line shown when there is no card |
| `.ql-icon` | a card's art or type icon |
| `.ql-icon--art` | a game's art image |
| `.ql-icon--icon` | the small square art |
| `.ql-icon--type` | the type icon shown without art |
| `.ql-icon--capsule` | the tall cover art |
| `.ql-icon--header` | the wide header art |
| `.ql-play-banner` | the game's banner in the column beside the panel, the layer's `.sh-layer-flyout` |
| `.ql-play-head` | the game's name and reason at the top of that column, set in from the top by the panel's inset (`--sh-layer-panel-inset`) |
| `.ql-play-totals` | that column's lines of play time and sessions |
| `.ql-play` | a game's play in the stack, the list or the grid |
| `.ql-play-row` | a line of play time in the list: a label and its value |
| `.ql-play-value` | that value |
| `.ql-play-action` | a button at its end |
| `.ql-playing` | the running game's card in the panel |
| `.ql-version` | the product's name and version at the end of the panel, from `PanelFooter` |
| `.ql-tab-performance` | the performance tab's section |
| `.ql-tab-quick-settings` | the Quick Settings section |
| `.ql-tab-icon` | the running game's icon in the performance tab |
| `.ql-level` | a level of the statistics page below the first: a game's sessions, or a dialog drawn in place |
| `.ql-dialog-level` | a dialog drawn in place of the page, where the client has no modal stack |
| `.ql-dialog` | a dialog's content |
| `.ql-fields` | a session's start, end and time played, side by side |
| `.ql-name` | a name with a tag beside it |
| `.ql-dim` | the quiet text at the end of a row that offers nothing |
| `.ql-game-art` | a game's picture beside its name in the statistics, or its empty box |
| `.ql-game-art--icon` | that picture as the game's icon |
| `.ql-game-art--capsule` | that picture as the game's cover |
| `.ql-title-note` | the quiet text after a section's title: the session in focus, or how many games the list shows |
| `.ql-lanes` | a day's sessions over its hours |
| `.ql-lanes__plot` | the lanes |
| `.ql-lanes__line` | the line at an hour |
| `.ql-lanes__session` | a session in its lane |
| `.ql-lanes__hours` | the hours under the lanes |
| `.ql-lanes__hour` | one of them |

## Development

```bash
pnpm install
pnpm check        # format, types, lint, tests with coverage
pnpm build
pnpm check:pack   # package lint, type resolution and the packed package
```

The backend builds and tests with Cargo, from `native/`, against its `Cargo.lock`: `cargo test --locked`,
`cargo clippy --all-targets --locked`, `cargo deny check`. It links the SDK's crate from a
`plugin-sdk` folder beside this repository.

Contributing, releases and security reports follow the organization's
[defaults](https://github.com/shelveslabs/.github).

## License

[MIT](LICENSE) © [santojon](https://github.com/santojon). See [PROVENANCE.md](PROVENANCE.md).
