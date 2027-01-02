// What the history's actions are asking or have told. A dialog may take the panel down while it
// is open, so it lives with the engine, and the panel drawn after goes on from it.
import { useEffect } from "react";
import {
  type BackupPreview,
  createStore,
  type RestorePoint,
  type Store,
  systemScheduler,
} from "../index";
import { useStore } from "./hooks";

/** What is left of a question or a result once no panel shows it, and how long the offer to go
 *  on without a restore point stands even when one does. */
export const TALK_MS = 60_000;

/** The user's answer an action waits for: whether to restore the backup read, to import a file
 *  that deletes sessions kept here, or to go on without a restore point. */
export type Question =
  | {
      readonly kind: "restore";
      readonly text: string;
      readonly preview: BackupPreview;
      readonly settings: boolean;
    }
  | { readonly kind: "import-removing"; readonly text: string; readonly removed: number }
  | { readonly kind: "import-anyway"; readonly text: string }
  | { readonly kind: "restore-anyway"; readonly text: string; readonly settings: boolean }
  | { readonly kind: "use-anyway"; readonly point: RestorePoint }
  | { readonly kind: "delete-anyway" };

/** The rows that tell what became of an action. */
export type Row = "file" | "backup" | "points" | "delete";

export interface Told {
  readonly row: Row;
  readonly ok: boolean;
  readonly text: string;
}

interface Said {
  readonly question: Question | null;
  readonly told: Told | null;
}

const NOTHING: Said = { question: null, told: null };

/** These act on what is here now, so they end with the panel that asked. */
const ENDS_WITH_PANEL: ReadonlySet<string | undefined> = new Set(["use-anyway", "delete-anyway"]);

/** An action's say while it is the last one begun. */
export interface Turn {
  /** Asks the user; false when another action has begun since, and nothing is asked. */
  ask(question: Question): boolean;
  /** Tells what became of the action. */
  tell(told: Told): void;
  /** Goes on with what the engine answers, or tells that it failed. */
  answer<T>(work: Promise<T>, failed: Told, then: (answer: T) => void): Promise<void>;
}

/** One question at a time, over every action of one history. */
class Talk {
  readonly said: Store<Said> = createStore(NOTHING);
  private turn = 0;
  private panels = 0;
  private timer: unknown = null;

  /** Begins an action: whatever was asked or told before it is gone. */
  begin(): Turn {
    const mine = ++this.turn;
    this.say(NOTHING);
    return {
      ask: (question) => {
        if (mine !== this.turn) return false;
        this.say({ question, told: null });
        return true;
      },
      tell: (told) => this.say({ ...this.said.get(), told }),
      answer: (work, failed, then) =>
        work.then(then, () => this.say({ ...this.said.get(), told: failed })),
    };
  }

  /** Keeps the choice made over the restore's question. */
  choose(settings: boolean): void {
    const { question } = this.said.get();
    if (question?.kind === "restore") this.said.set({ question: { ...question, settings } });
  }

  /** A panel shows it, until the function given is called. */
  show(): () => void {
    this.panels++;
    if (!this.standsAlone()) this.stop();
    return () => {
      this.panels--;
      if (this.panels === 0) this.unseen();
    };
  }

  private unseen(): void {
    if (ENDS_WITH_PANEL.has(this.said.get().question?.kind)) this.say(NOTHING);
    else if (this.timer === null) this.start();
  }

  private say(said: Said): void {
    this.stop();
    this.said.set(said);
    if (this.panels === 0 || this.standsAlone()) this.start();
  }

  /** An offer to go on without a restore point runs out before any eyes. */
  private standsAlone(): boolean {
    return this.said.get().question?.kind.endsWith("-anyway") === true;
  }

  private start(): void {
    const { question, told } = this.said.get();
    if (question || told) this.timer = systemScheduler.setTimeout(() => this.say(NOTHING), TALK_MS);
  }

  private stop(): void {
    if (this.timer !== null) systemScheduler.clearTimeout(this.timer);
    this.timer = null;
  }
}

const talks = new WeakMap<object, Talk>();

function talkOf(engine: object): Talk {
  const talk = talks.get(engine) ?? new Talk();
  talks.set(engine, talk);
  return talk;
}

/** What the actions over this engine's history are asking and have told, and the way to begin
 *  another. */
export function useTalk(engine: object) {
  const talk = talkOf(engine);
  useEffect(() => talk.show(), [talk]);
  const { question, told } = useStore(talk.said);
  return {
    question,
    toldIn: (row: Row) => (told?.row === row ? told : null),
    begin: () => talk.begin(),
    choose: (settings: boolean) => talk.choose(settings),
  };
}
