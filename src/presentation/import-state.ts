// The course of an import over the page: each stage's answer is the next step, one that something
// else took the place of is dropped, and nothing is stored before the user says so.
import type { ShConfirmProps } from "@shelveslabs/ui";
import { useEffect, useRef, useState } from "react";
import {
  checkImport,
  type HistoryImporter,
  importerFor,
  type ImportCheck,
  type ImportChoices,
  type PlayFilesPort,
  type PointOutcome,
  type RestorePoint,
  roomFor,
  storeImport,
} from "../index";
import { ownRefusal } from "./backup";
import { type ChosenPlay, type ProgramPlay, readPlay, type Unread } from "./import-source";
import {
  checkStep,
  settledChoices,
  type CheckStep,
  type DoneStep,
  type ImportsEngine,
  type ImportStep,
  type OwnStep,
  type RoomStep,
} from "./import-step";
import { failedText, notStoredText, type Said, unreadText } from "./import-text";
import { STOP } from "./open-focus";
import type { Writing } from "./stats-text";

const BODY = `.sh-page__body ${STOP}`;
/** Where the focus goes when something is said. */
const SAID = `.ql-import-said ${STOP}`;
const NEXT = `.ql-import-next ${STOP}`;

/** What the course of an import works with. */
export interface Importing {
  readonly engine: ImportsEngine;
  readonly port?: PlayFilesPort;
  readonly importers: readonly HistoryImporter[];
  readonly writing: Writing;
  /** Puts the focus on the first stop of a selector once it is drawn. */
  readonly goTo: (selector: string) => void;
  /** Asks over the page before going on. */
  readonly ask: (question: ShConfirmProps) => void;
}

const FAILED = "failed" as const;
const failed = () => FAILED;

/** The one automatic point taken since `before`; with none or several, none is sure to be it. */
async function pointAfter(engine: ImportsEngine, before: ReadonlySet<string>) {
  const points = (await engine.restorePoints()) ?? [];
  const fresh = points.filter((p) => p.made === "automatic" && !before.has(p.id));
  return fresh.length === 1 ? fresh[0] : null;
}

async function storeOwn(engine: ImportsEngine, text: string, withoutRestorePoint: boolean) {
  const before = new Set(((await engine.restorePoints()) ?? []).map((p) => p.id));
  const outcome = await engine.importText(text, { withoutRestorePoint });
  if (typeof outcome === "string") return outcome;
  return { report: outcome, point: await pointAfter(engine, before) };
}

/** Which action the page is at: the answer to one that is no longer it is dropped. What writes the
 *  history runs alone, whatever is pressed before the page is drawn again. */
function useTurns() {
  const turn = useRef(0);
  const writing = useRef(false);
  return {
    isWriting: () => writing.current,
    async alone(write: () => Promise<void>) {
      if (writing.current) return;
      writing.current = true;
      await write().finally(() => {
        writing.current = false;
      });
    },
    begin() {
      const mine = ++turn.current;
      return () => mine === turn.current;
    },
    end: () => void turn.current++,
  };
}

type Turns = ReturnType<typeof useTurns>;

/** The step on show and the ways to change it. */
interface Stage extends Importing {
  readonly turns: Turns;
  readonly set: (step: ImportStep) => void;
  /** Goes to a step and puts the focus in it. */
  readonly show: (step: ImportStep, selector?: string) => void;
  /** Takes note that the device reads no database. */
  readonly noDatabases: () => void;
}

const refuse = (stage: Stage, said: Said) => stage.show({ at: "file", said }, SAID);

async function toRoom(stage: Stage, play: ProgramPlay, choices: ImportChoices) {
  const isMine = stage.turns.begin();
  const room = await roomFor(stage.engine, play.reading, choices).catch(failed);
  if (!isMine()) return;
  if (typeof room !== "string") return stage.show({ at: "room", play, choices, room });
  refuse(stage, notStoredText(room === FAILED ? "threw" : room, stage.writing.t));
}

/** What an import would do with the user's choices, given to `then`; one with no room goes to how
 *  much of it fits, and one refused back to the files. */
async function check(
  stage: Stage,
  play: ProgramPlay,
  choices: ImportChoices,
  then: (check: ImportCheck) => void = (found) => stage.show(checkStep(play, choices, found)),
): Promise<void> {
  const isMine = stage.turns.begin();
  const found = await checkImport(stage.engine, play.reading, choices).catch(failed);
  if (!isMine()) return;
  if (found === "too-large") return toRoom(stage, play, choices);
  if (typeof found === "string") return refuse(stage, notCheckedText(found, stage));
  then(found);
}

/** Checks again after a choice, under the preview on show; what is being stored changes no more. */
function choose(stage: Stage, over: CheckStep, made: Partial<ImportChoices>) {
  if (stage.turns.isWriting()) return;
  const choices = settledChoices(over.play, { ...over.choices, ...made });
  stage.set({ ...over, choices, busy: "checking", said: undefined });
  void check(stage, over.play, choices, (found) =>
    stage.set(checkStep(over.play, choices, found, over)),
  );
}

/** Checks a file already imported, for what stayed out of it. A game linked before keeps its link:
 *  its play is under that game now. */
function again(stage: Stage, from: CheckStep) {
  if (stage.turns.isWriting()) return;
  const { play, choices } = from;
  void check(stage, play, choices, (found) =>
    stage.show({ ...checkStep(play, choices, found, from), unlinked: found.toLink }),
  );
}

function notCheckedText(reason: string, { writing: { t } }: Stage): Said {
  return reason === "not-ready" ? notStoredText(reason, t) : failedText(t);
}

/** The choices a file starts with: the links of an earlier import, and its play is the signed-in
 *  account's until the user says. */
function firstChoices({ engine }: Stage, { reading, links }: ProgramPlay): ImportChoices {
  const { account } = engine.state.get();
  return reading.account || !account ? { links } : { links, account };
}

function notRead(stage: Stage, play: Unread) {
  const { t, tag } = stage.writing;
  if (play.refused === "unsupported") stage.noDatabases();
  refuse(stage, unreadText(play, t, tag));
}

/** Goes on with what was read: to the preview, or to what has to be asked first. */
function onRead(stage: Stage, play: ProgramPlay | Unread) {
  if ("refused" in play) return notRead(stage, play);
  if (play.clocks) return stage.show({ at: "clock", play, clocks: play.clocks });
  void check(stage, play, firstChoices(stage, play));
}

/** Tells the games the history has play of. */
function playedIn({ engine }: Stage): (appId: number) => boolean {
  const view = engine.historyView()?.view;
  const games = new Set([...(view?.sessions ?? []), ...(view?.daily ?? [])].map((r) => r.appId));
  return (appId) => games.has(appId);
}

async function read(stage: Stage, port: PlayFilesPort, chosen: ChosenPlay) {
  const isMine = stage.turns.begin();
  stage.show({ at: "reading" });
  const play = await readPlay(chosen, port, stage.importers, playedIn(stage)).catch(failed);
  if (!isMine()) return;
  if (play === FAILED) return refuse(stage, failedText(stage.writing.t));
  onRead(stage, play);
}

/** What a question before storing says for want of a restore point. */
function unsaved({ t }: Writing, what: "add" | "undo", onConfirm: () => void): ShConfirmProps {
  return {
    title: t("import.unsaved.title"),
    description: t(`import.unsaved.${what}`),
    confirmLabel: t(`import.unsaved.${what}-go`),
    cancelLabel: t("import.cancel"),
    destructive: true,
    cancelFirst: true,
    onConfirm,
  };
}

/** Whether a file still does what the preview on show says. */
function isAsShown(now: ImportCheck, shown: ImportCheck): boolean {
  const told = ({ sessions, time, totals, edited }: ImportCheck) =>
    JSON.stringify([
      sessions,
      time,
      totals.map(({ appId, outcome }) => [appId, outcome]),
      edited.length,
    ]);
  return told(now) === told(shown);
}

/** Stores the check on show once it still holds: what came into the history since the preview may
 *  be the same play. Gives what was stored, the new check, or why nothing was. */
async function storeChecked({ engine }: Stage, step: CheckStep, withoutRestorePoint: boolean) {
  const { play, choices } = step;
  const found = await checkImport(engine, play.reading, choices);
  if (typeof found === "string") return found;
  if (!isAsShown(found, step.check)) return { found };
  const keepTimeZone = (zone: string) => play.port.keepTimeZone(zone);
  const done = await storeImport(engine, found, { withoutRestorePoint, keepTimeZone });
  if (typeof done !== "string") await keepLinks(step);
  return done;
}

/** Keeps the user's links with the ones of other files, less those taken back in this one. */
async function linksKept({ play, choices: { links = {} } }: CheckStep) {
  const { port, importer } = play;
  const before = Object.entries((await port.links?.(importer)) ?? {});
  const others = before.filter(([key]) => !(key in play.links));
  await port.keepLinks?.(importer, { ...Object.fromEntries(others), ...links });
}

/** One that is not kept is only asked for again. */
const keepLinks = (step: CheckStep) => linksKept(step).catch(() => {});

const store = (stage: Stage, step: CheckStep, withoutRestorePoint = false) =>
  stage.turns.alone(() => storePlay(stage, step, withoutRestorePoint));

async function storePlay(stage: Stage, step: CheckStep, withoutRestorePoint: boolean) {
  const isMine = stage.turns.begin();
  stage.set({ ...step, busy: "storing", said: undefined });
  const done = await storeChecked(stage, step, withoutRestorePoint).catch(() => "threw" as const);
  if (!isMine()) return;
  if (typeof done === "string") return notStoredPlay(stage, step, done);
  if ("found" in done) return changed(stage, step, done.found);
  const stored = { of: "program", from: step, done } as const;
  stage.show({ at: "done", stored, point: done.restorePoint }, NEXT);
}

/** Shows the preview as it is now, for the user to look at before confirming. */
function changed(stage: Stage, step: CheckStep, found: ImportCheck) {
  const { t } = stage.writing;
  const said = { title: t("import.changed.title"), body: t("import.changed.body") };
  stage.show({ ...checkStep(step.play, step.choices, found, step), said }, SAID);
}

function notStoredPlay(stage: Stage, step: CheckStep, reason: NotStored) {
  if (reason === "too-large") return toRoom(stage, step.play, step.choices);
  notStored(stage, step, reason, () => void store(stage, step, true));
}

type NotStored = Parameters<typeof notStoredText>[0];

/** Goes back to the preview: to ask whether to go on without a restore point, or to say why
 *  nothing was stored. */
function notStored(stage: Stage, step: CheckStep | OwnStep, reason: NotStored, anyway: () => void) {
  if (reason === "no-restore-point") {
    stage.set(step);
    return stage.ask(unsaved(stage.writing, "add", anyway));
  }
  stage.show({ ...step, said: notStoredText(reason, stage.writing.t) }, SAID);
}

const storeText = (stage: Stage, step: OwnStep, withoutRestorePoint = false) =>
  stage.turns.alone(() => storeFile(stage, step, withoutRestorePoint));

async function storeFile(stage: Stage, step: OwnStep, withoutRestorePoint: boolean) {
  const isMine = stage.turns.begin();
  stage.set({ ...step, busy: "storing", said: undefined });
  const done = await storeOwn(stage.engine, step.text, withoutRestorePoint).catch(
    () => "threw" as const,
  );
  if (!isMine()) return;
  if (typeof done === "string")
    return notStored(stage, step, done, () => void storeText(stage, step, true));
  const { report, point } = done;
  stage.show({ at: "done", stored: { of: "own", report }, point }, NEXT);
}

/** Checks a file of QuickLayer's own; one of a program is told by the program's name. */
async function readOwn(stage: Stage, text: string) {
  const { engine, importers, writing, port } = stage;
  const { t, tag } = writing;
  const isMine = stage.turns.begin();
  const canUndo = (await engine.restorePoints().catch(() => null)) !== null;
  if (!isMine()) return;
  const preview = engine.previewText(text);
  if (typeof preview !== "string") return stage.show({ at: "own", text, preview, canUndo });
  const other = port && preview === "unreadable" ? importerFor(text, importers) : null;
  if (other)
    return refuse(
      stage,
      unreadText({ refused: "not-this-source", importer: other, other }, t, tag),
    );
  refuse(stage, { title: t("import.refused.title"), body: ownRefusal(preview, t) });
}

function undoneStep(step: DoneStep, outcome: PointOutcome | "threw", { t }: Writing): DoneStep {
  if (outcome === "restored") return { ...step, undone: true, busy: undefined, said: undefined };
  const body = t(
    outcome === "unreadable" ? "import.undone.unreadable" : "import.refused.not-stored",
  );
  return { ...step, busy: undefined, said: { title: t("import.undone.failed"), body } };
}

const undo = (stage: Stage, step: DoneStep, point: RestorePoint, withoutRestorePoint = false) =>
  stage.turns.alone(() => goBackTo(stage, step, point, withoutRestorePoint));

async function goBackTo(
  stage: Stage,
  step: DoneStep,
  point: RestorePoint,
  withoutRestorePoint: boolean,
) {
  const isMine = stage.turns.begin();
  stage.set({ ...step, busy: "undoing", said: undefined });
  const outcome = await stage.engine
    .useRestorePoint(point.id, { withoutRestorePoint })
    .catch(() => "threw" as const);
  if (!isMine()) return;
  if (outcome === "no-restore-point") {
    stage.set(step);
    return stage.ask(unsaved(stage.writing, "undo", () => void undo(stage, step, point, true)));
  }
  const next = undoneStep(step, outcome, stage.writing);
  stage.show(next, next.undone ? NEXT : SAID);
}

/** The step an import is at and what the user can do in it. */
export function useImport(importing: Importing) {
  const [step, set] = useState<ImportStep>({ at: "file" });
  const [readsDatabases, setReadsDatabases] = useState(true);
  const turns = useTurns();
  const { port, goTo } = importing;
  const show = (next: ImportStep, selector = BODY) => {
    goTo(selector);
    set(next);
  };
  const noDatabases = () => setReadsDatabases(false);
  const stage: Stage = { ...importing, turns, set, show, noDatabases };
  const leaving = useRef(turns);
  useEffect(() => {
    const { end } = leaving.current;
    return () => {
      end();
      port?.stop();
    };
  }, [port]);
  return {
    step,
    /** False once the device said it reads no database: its ways in are no longer offered. */
    readsDatabases,
    read: (chosen: ChosenPlay) => port && void read(stage, port, chosen),
    readOwn: (text: string) => void readOwn(stage, text),
    /** Says why a picker gave no file. */
    refuse: (body: string) =>
      refuse(stage, { title: importing.writing.t("import.refused.title"), body }),
    /** The first check of a file, or one after what it asked first. */
    begin: (play: ProgramPlay) => void check(stage, play, firstChoices(stage, play)),
    /** Checks only the part there is room for. */
    part: ({ play, choices, room }: RoomStep) =>
      void check(stage, play, { ...choices, since: room.since ?? undefined }),
    choose: (over: CheckStep, made: Partial<ImportChoices>) => choose(stage, over, made),
    again: (from: CheckStep) => again(stage, from),
    store: (over: CheckStep | OwnStep) =>
      over.at === "own" ? void storeText(stage, over) : void store(stage, over),
    undo: (over: DoneStep) => over.point && void undo(stage, over, over.point),
    /** Leaves whatever is going on and goes back to the files. */
    toFiles() {
      if (turns.isWriting()) return;
      turns.end();
      port?.stop();
      set({ at: "file" });
    },
  };
}

export type ImportCourse = ReturnType<typeof useImport>;
