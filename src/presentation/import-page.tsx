// "Import history": the file, its preview and what was done, one step after another. B goes back a
// step, and nothing is stored before the preview's own button.
import {
  ShConfirm,
  type ShConfirmProps,
  ShPageShell,
  ShSteps,
  useSh,
  useShConfirm,
} from "@shelveslabs/ui";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import {
  type ChangedPlay,
  type Engine,
  HISTORY_IMPORTERS,
  type HistoryImporter,
  type KeptPlay,
  opensName,
  type PlayFilesPort,
} from "../index";
import { useDialogs } from "./dialogs";
import { type Picked, useFileDialog } from "./file-dialog";
import type { FileRefusal, HistoryFiles, PickedFiles } from "./files";
import { type PageArt, useGamePictures } from "./game-art";
import { ClockAsk, Reading } from "./import-asks";
import { CheckView } from "./import-check";
import { EditedDialog, LinksDialog, type LinkTarget } from "./import-dialogs";
import { DoneView } from "./import-done";
import { Sources, useFoundPlay } from "./import-files";
import { importNames } from "./import-names";
import { OwnView, removalQuestion } from "./import-own";
import { SaidBanner } from "./import-parts";
import type { ChosenPlay } from "./import-source";
import { RoomAsk } from "./import-room";
import { type ImportCourse, useImport } from "./import-state";
import {
  type CheckStep,
  type ImportsEngine,
  type ImportStep,
  type OwnStep,
  STEP_PLACE,
} from "./import-step";
import { useLevelFocus } from "./level-focus";
import type { GameNames } from "./names";
import { useOpenFocusIn } from "./open-focus";
import { Level } from "./page-level";
import type { Changing } from "./session-change";
import { knownGames } from "./session-games";

/** What the page of an import draws from. */
export interface ImportPageProps {
  readonly engine: ImportsEngine & Pick<Engine, "accounts">;
  /** The history as it reads now, and the texts. */
  readonly changing: Pick<Changing, "history" | "writing">;
  readonly files?: HistoryFiles;
  readonly playFiles?: PlayFilesPort;
  readonly art?: PageArt;
  /** The client's name for a game. */
  readonly names?: GameNames;
  readonly onBack: () => void;
  /** Leaves for the year on the page under it. */
  readonly onYear: () => void;
}

/** Stands for files on an edition that has none, where nothing asks for one. */
const NO_FILES: PickedFiles = {
  saveText: async () => ({ ok: false, reason: "cancelled", message: "" }),
  openText: async () => ({ ok: false, reason: "cancelled", message: "" }),
};

type LevelFocus = ReturnType<typeof useLevelFocus>;

/** A question over the page: on the client's modal stack, or in place of the page. */
function useQuestion(focus: LevelFocus) {
  const open = useShConfirm();
  const [held, setHeld] = useState<ShConfirmProps | null>(null);
  const close = () => {
    focus.leave();
    setHeld(null);
  };
  const ask = (question: ShConfirmProps) => {
    if (open(question)) return;
    focus.cover();
    setHeld({
      ...question,
      onConfirm() {
        close();
        question.onConfirm();
      },
      onCancel: close,
    });
  };
  return { held, close, ask };
}

const nameOf = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

type Given = Extract<Picked, { readonly ok: true }>;

/** What a picker gave, on its way into the import. */
function chosenPlay(importer: HistoryImporter, given: Given, port: PlayFilesPort): ChosenPlay {
  if ("text" in given) return { importer, text: async () => given };
  const { path } = given;
  const file = nameOf(path);
  // Some names are refused whatever they hold, and never reach the edition.
  if (!opensName(importer, file))
    return { importer, file, text: async () => ({ ok: false, reason: "unreadable" }) };
  return { importer, file, text: () => port.readChosen(importer, path) };
}

/** The pickers of the first step. */
function usePicking(props: ImportPageProps, course: ImportCourse, focus: LevelFocus) {
  const { playFiles } = props;
  const picker = useFileDialog(props.files ?? NO_FILES, props.changing.writing.t);
  /** Goes on with what a picker gives; one closed goes back to where it was opened from. */
  const picked = async <T,>(
    asked: Promise<({ readonly ok: true } & T) | FileRefusal | null>,
    then: (given: { readonly ok: true } & T) => void,
  ) => {
    focus.cover();
    const answer = await asked;
    if (!answer) return focus.leave();
    if (answer.ok) then(answer);
    else course.refuse(answer.message);
  };
  return {
    inline: picker.inline,
    own: () => void picked(picker.open(".json"), ({ text }) => course.readOwn(text)),
    program: (importer: HistoryImporter, endings: readonly string[]) =>
      void picked<Given>(
        picker.pick(endings),
        (given) => playFiles && course.read(chosenPlay(importer, given, playFiles)),
      ),
    kept(importer: HistoryImporter, { account }: KeptPlay) {
      if (!playFiles) return;
      focus.cover();
      course.read({ importer, text: () => playFiles.readKept(importer, account) });
    },
  };
}

const namesOf = (step: CheckStep, { changing: { history, writing }, names }: ImportPageProps) =>
  importNames(step, { history, names, t: writing.t });

/** This device's games a file's game can be: its shortcuts, and every game with play. */
function linkTargets(step: CheckStep, props: ImportPageProps) {
  const { history, writing } = props.changing;
  const { named } = namesOf(step, props);
  const played = knownGames(history).map((game) => ({ appId: game.appId, name: named(game) }));
  const all = new Map<number, LinkTarget>(
    [...played, ...step.play.shortcuts].map((game) => [game.appId, game]),
  );
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name, writing.tag));
}

/** Everything the views of the steps are drawn with. */
interface Drawn {
  readonly props: ImportPageProps;
  readonly course: ImportCourse;
  readonly focus: LevelFocus;
  readonly picking: ReturnType<typeof usePicking>;
  readonly dialogs: ReturnType<typeof useDialogs>;
  readonly question: ReturnType<typeof useQuestion>;
  readonly found: ReturnType<typeof useFoundPlay>;
  /** Goes back to the files, on the row the file was chosen from. */
  readonly toFiles: () => void;
}

/** Finds the game of a session of the file, by the user's links where it has no pair here. */
function gameIn({ play, choices }: CheckStep) {
  const { sessions, games } = play.reading;
  return ({ start, end }: ChangedPlay) => {
    const key = sessions.find((s) => s.start === start && s.end === end)?.game;
    const game = games.find((each) => each.key === key);
    const appId = game?.appId ?? choices.links?.[game?.key ?? ""];
    return appId ? { appId, name: game?.name } : undefined;
  };
}

function openEdited({ props, course, dialogs }: Drawn, step: CheckStep, picture: Picture) {
  const { writing } = props.changing;
  const { named } = namesOf(step, props);
  dialogs.open((close) => (
    <EditedDialog
      pairs={step.check.edited}
      chosen={step.choices.withEdited ?? []}
      named={named}
      gameOf={gameIn(step)}
      picture={picture}
      writing={writing}
      onDone={(withEdited) => course.choose(step, { withEdited })}
      close={close}
    />
  ));
}

function openLinks({ props, course, dialogs }: Drawn, step: CheckStep) {
  dialogs.open((close) => (
    <LinksDialog
      games={step.unlinked}
      targets={linkTargets(step, props)}
      links={step.choices.links ?? {}}
      writing={props.changing.writing}
      onDone={(links) => course.choose(step, { links })}
      close={close}
    />
  ));
}

type Picture = ReturnType<typeof useGamePictures>;

function CheckOf({ drawn, step }: { readonly drawn: Drawn; readonly step: CheckStep }) {
  const { props, course } = drawn;
  const { writing } = props.changing;
  const picture = useGamePictures(props.art, [
    ...step.check.games.map(({ appId }) => appId),
    ...step.totals.map(({ appId }) => appId),
  ]);
  return (
    <CheckView
      step={step}
      engine={props.engine}
      writing={writing}
      names={namesOf(step, props)}
      picture={picture}
      onChoose={(made) => course.choose(step, made)}
      onEdited={() => openEdited(drawn, step, picture)}
      onLinks={() => openLinks(drawn, step)}
      onAdd={() => course.store(step)}
      onCancel={drawn.toFiles}
    />
  );
}

function OwnOf({ drawn, step }: { readonly drawn: Drawn; readonly step: OwnStep }) {
  const { props, course, question } = drawn;
  const { history, writing } = props.changing;
  const { removed } = step.preview;
  const store = () => course.store(step);
  return (
    <OwnView
      step={step}
      history={history}
      writing={writing}
      onAdd={() => (removed ? question.ask(removalQuestion(removed, writing, store)) : store())}
      onCancel={drawn.toFiles}
    />
  );
}

/** The body of each step. */
const VIEWS: {
  readonly [At in ImportStep["at"]]: (
    drawn: Drawn,
    step: Extract<ImportStep, { readonly at: At }>,
  ) => ReactNode;
} = {
  file: ({ props, course, picking, found }, step) => (
    <>
      <SaidBanner said={step.said} />
      <Sources
        files={props.files}
        port={props.playFiles}
        importers={HISTORY_IMPORTERS}
        found={found}
        readsDatabases={course.readsDatabases}
        engine={props.engine}
        writing={props.changing.writing}
        onOwn={picking.own}
        onChoose={picking.program}
        onKept={picking.kept}
      />
    </>
  ),
  reading: ({ props, toFiles }) => <Reading writing={props.changing.writing} onStop={toFiles} />,
  clock: ({ props, course, toFiles }, { play, clocks }) => (
    <ClockAsk
      clocks={clocks}
      writing={props.changing.writing}
      onStop={toFiles}
      onGo={() => course.begin(play)}
    />
  ),
  room: ({ props, course, toFiles }, step) => (
    <RoomAsk
      step={step}
      writing={props.changing.writing}
      onStop={toFiles}
      onGo={() => course.part(step)}
    />
  ),
  check: (drawn, step) => <CheckOf drawn={drawn} step={step} />,
  own: (drawn, step) => <OwnOf drawn={drawn} step={step} />,
  done: ({ props, course, toFiles }, step) => (
    <DoneView
      step={step}
      writing={props.changing.writing}
      onUndo={() => course.undo(step)}
      onYear={props.onYear}
      onAgain={course.again}
      onAnother={toFiles}
    />
  ),
};

const viewOf = <At extends ImportStep["at"]>(
  drawn: Drawn,
  step: Extract<ImportStep, { readonly at: At }>,
) => (VIEWS[step.at as At] as (drawn: Drawn, step: ImportStep) => ReactNode)(drawn, step);

const isWriting = (step: ImportStep) =>
  "busy" in step && (step.busy === "storing" || step.busy === "undoing");

/** What B does in a step: back to the files from a preview, out of the page otherwise. What is
 *  being written goes on without the page, whole. */
function backOf(step: ImportStep, toFiles: () => void): (() => void) | undefined {
  const stays = step.at === "file" || step.at === "done" || isWriting(step);
  return stays ? undefined : toFiles;
}

/** A picker drawn in place of the page, which takes the focus as it opens. */
function Placed({ children }: { readonly children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useOpenFocusIn(root, useSh().ui);
  return <div ref={root}>{children}</div>;
}

/** What is over the step: a question, a dialog or a picker the client has no place for. */
function overStep({ question, dialogs, picking }: Drawn) {
  const over = (content: ReactNode) => <div className="ql-dialog-level">{content}</div>;
  if (question.held) return { back: question.close, view: over(<ShConfirm {...question.held} />) };
  if (dialogs.held) return { back: dialogs.close, view: over(dialogs.held) };
  // The picker answers B on its own.
  return picking.inline ? { back: undefined, view: over(<Placed>{picking.inline}</Placed>) } : null;
}

const STEPS = ["file", "check", "done"] as const;

function StepPage({ drawn, back }: { readonly drawn: Drawn; readonly back: () => void }) {
  const { props, course } = drawn;
  const { t } = props.changing.writing;
  return (
    <ShPageShell
      title={t("import.title")}
      onBack={back}
      backLabel={t("stats.back")}
      headerExtra={
        <ShSteps
          whole
          label={t("import.steps")}
          current={STEP_PLACE[course.step.at]}
          steps={STEPS.map((id) => ({ id, label: t(`import.step.${id}`) }))}
        />
      }
      centered
    >
      {viewOf(drawn, course.step)}
    </ShPageShell>
  );
}

/** Each step opens at its top, wherever the one before was scrolled to. */
function useTop(place: RefObject<Element | null>, at: ImportStep["at"]) {
  useLayoutEffect(() => {
    const page = place.current?.parentElement?.querySelector(".sh-page__header");
    page?.scrollIntoView?.({ block: "end" });
  }, [place, at]);
}

/** The import's page, over the statistics. */
export function ImportPage(props: ImportPageProps) {
  const place = useRef<HTMLSpanElement>(null);
  const focus = useLevelFocus(place, useSh().ui);
  const dialogs = useDialogs({ onCover: focus.cover, onUncover: focus.leave });
  const question = useQuestion(focus);
  const course = useImport({
    engine: props.engine,
    port: props.playFiles,
    importers: HISTORY_IMPORTERS,
    writing: props.changing.writing,
    goTo: focus.goTo,
    ask: question.ask,
  });
  useTop(place, course.step.at);
  const picking = usePicking(props, course, focus);
  const found = useFoundPlay(props.playFiles, HISTORY_IMPORTERS);
  const toFiles = () => {
    focus.leave();
    course.toFiles();
  };
  const drawn: Drawn = { props, course, focus, picking, dialogs, question, found, toFiles };
  const over = overStep(drawn);
  const stepBack = backOf(course.step, toFiles);
  const back = over ? over.back : stepBack;
  return (
    <>
      <span ref={place} hidden />
      <Level nested={back !== undefined} onBack={back ?? props.onBack}>
        {over?.view ?? <StepPage drawn={drawn} back={stepBack ?? props.onBack} />}
      </Level>
    </>
  );
}
