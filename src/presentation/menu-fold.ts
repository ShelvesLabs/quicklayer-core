import { systemScheduler } from "../index";

/** @since 0.3.0 */
export interface QuickAccessRoom {
  /** Answers once the cards' root has the menu's room; `onUnfold` is called when that ends. */
  fold(onUnfold: () => void): Promise<QuickAccessAnswer>;
  unfold(): void;
}

interface QuickAccessAnswer {
  readonly ok: boolean;
  readonly reason?: string;
}

const RETRY_MS = 250;
const LIMIT_MS = 1_500;

const wait = (ms: number) => new Promise<void>((done) => void systemScheduler.setTimeout(done, ms));

export type MenuFolding = "folded" | "refused" | "ended";

function readAnswer({ ok, reason }: QuickAccessAnswer): MenuFolding {
  if (ok) return "folded";
  return reason === "ended" || reason === "closed" ? "ended" : "refused";
}

interface Folding {
  readonly room: QuickAccessRoom;
  answer: Promise<MenuFolding>;
}

export function createMenuFold(hears: {
  readonly isWanted: () => boolean;
  readonly onUnfold: () => void;
  readonly onError: (error: unknown) => void;
}) {
  let current: Folding | null = null;
  let lastAnswer: Promise<unknown> = Promise.resolve();

  const unfold = () => {
    const room = current?.room;
    current = null;
    try {
      room?.unfold();
    } catch (error) {
      hears.onError(error);
    }
  };

  const ask = async (folding: Folding): Promise<MenuFolding> => {
    const ended = () => {
      if (current !== folding) return;
      current = null;
      hears.onUnfold();
    };
    await lastAnswer;
    while (current === folding && hears.isWanted()) {
      const asked = folding.room.fold(ended);
      lastAnswer = asked.catch(() => undefined);
      const answer = await asked;
      if (answer.reason !== "not-ready") return readAnswer(answer);
      await wait(RETRY_MS);
    }
    return "ended";
  };

  const start = async (folding: Folding) => {
    const answer = await Promise.race([
      ask(folding).catch((error): MenuFolding => {
        hears.onError(error);
        return "refused";
      }),
      wait(LIMIT_MS).then((): MenuFolding => "refused"),
    ]);
    if (answer !== "folded" && current === folding) unfold();
    return answer;
  };

  const fold = (room: QuickAccessRoom) => {
    if (current) return current.answer;
    const folding: Folding = { room, answer: Promise.resolve("ended") };
    current = folding;
    folding.answer = start(folding);
    return folding.answer;
  };

  return { fold, unfold };
}
