// Where an import is, from the file to the result, and what each place holds.
import { gamesToLink } from "../importers/check";
import type {
  Engine,
  ImportCheck,
  ImportChoices,
  ImportDone,
  ImportEngine,
  ImportPreview,
  ImportRoom,
  MergeReport,
  RestorePoint,
  TotalCheck,
} from "../index";
import type { ClocksApart, Links, ProgramPlay } from "./import-source";
import type { Said } from "./import-text";

/** What an import reads and writes through. */
export type ImportsEngine = ImportEngine & Pick<Engine, "previewText" | "importText">;

/** The preview of another program's file. */
export interface CheckStep {
  readonly at: "check";
  readonly play: ProgramPlay;
  readonly choices: ImportChoices;
  readonly check: ImportCheck;
  /** The games to link and the totals, as first told: a game linked or a total left out is no
   *  longer in the check, and stays on show to change it back. */
  readonly unlinked: ImportCheck["toLink"];
  readonly totals: readonly TotalCheck[];
  /** What the page is at: checking again after a choice, or storing. */
  readonly busy?: "checking" | "storing";
  readonly said?: Said;
}

/** The preview of a file of QuickLayer's own. */
export interface OwnStep {
  readonly at: "own";
  readonly text: string;
  readonly preview: ImportPreview;
  /** Whether the edition keeps restore points. */
  readonly canUndo: boolean;
  readonly busy?: "storing";
  readonly said?: Said;
}

/** What was stored: another program's play, or QuickLayer's own file. */
export type Stored =
  | { readonly of: "program"; readonly from: CheckStep; readonly done: ImportDone }
  | { readonly of: "own"; readonly report: MergeReport };

export interface DoneStep {
  readonly at: "done";
  readonly stored: Stored;
  /** What takes it back; none where no point was kept. */
  readonly point: RestorePoint | null;
  readonly undone?: boolean;
  readonly busy?: "undoing";
  readonly said?: Said;
}

/** The file is known, and the user says whether its times are read where the first import did. */
interface ClockStep {
  readonly at: "clock";
  readonly play: ProgramPlay;
  readonly clocks: ClocksApart;
}

/** The history has no room for the whole file. */
export interface RoomStep {
  readonly at: "room";
  readonly play: ProgramPlay;
  readonly choices: ImportChoices;
  readonly room: ImportRoom;
}

export type ImportStep =
  | { readonly at: "file"; readonly said?: Said }
  | { readonly at: "reading" }
  | ClockStep
  | RoomStep
  | CheckStep
  | OwnStep
  | DoneStep;

/** The place of a step among the three the header names. */
export const STEP_PLACE: Readonly<Record<ImportStep["at"], number>> = {
  file: 0,
  reading: 0,
  clock: 0,
  room: 1,
  check: 1,
  own: 1,
  done: 2,
};

/** The time with no date the file has for each game of this device, by the links given. */
function totalsHere({ reading }: ProgramPlay, links: Links): ReadonlyMap<number, number> {
  const appIds = new Map(reading.games.map((game) => [game.key, game.appId ?? links[game.key]]));
  const sums = new Map<number, number>();
  for (const { game, activeMs } of reading.totals) {
    const appId = appIds.get(game);
    if (appId) sums.set(appId, (sums.get(appId) ?? 0) + activeMs);
  }
  return sums;
}

/** The choices less the ones on totals that go to no game any more: a game linked back to one
 *  starts as the first time, with its switch on show. */
export function settledChoices(play: ProgramPlay, choices: ImportChoices): ImportChoices {
  const here = totalsHere(play, choices.links ?? {});
  const still = (games: readonly number[] = []) => games.filter((appId) => here.has(appId));
  return {
    ...choices,
    withoutTotals: still(choices.withoutTotals),
    withTotals: still(choices.withTotals),
  };
}

/** The totals the user switched off, which a check leaves out, with their time by the links now. */
function switchedOff(play: ProgramPlay, choices: ImportChoices, before?: CheckStep): TotalCheck[] {
  const here = totalsHere(play, choices.links ?? {});
  return (before?.totals ?? [])
    .filter(({ appId }) => choices.withoutTotals?.includes(appId))
    .map((total) => ({ ...total, activeMs: here.get(total.appId) ?? total.activeMs }));
}

/** The preview after a check, with the switches of the one before that this one leaves out. */
export function checkStep(
  play: ProgramPlay,
  choices: ImportChoices,
  check: ImportCheck,
  before?: CheckStep,
): CheckStep {
  return {
    at: "check",
    play,
    choices,
    check,
    unlinked: before?.unlinked ?? gamesToLink(play.reading),
    totals: [...check.totals, ...switchedOff(play, choices, before)],
  };
}
