import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { at, session } from "../stats/plays";
import { click } from "./render";
import { action, notice, option, until, writeNote } from "./session-dialogs";
import { changingPage, statsPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

const SESSIONS = [played(1, "2026-12-23T10:00", 60), played(2, "2026-12-23T16:00", 30)];

type Changing = Awaited<ReturnType<typeof changingPage>>;
type Page = Pick<Changing, "c" | "all" | "texts" | "press">;

const save = (page: Page) => page.press(".sh-modal__actions button", "Save");
const saveIsOff = (page: Page) =>
  page.all(".sh-modal__actions button")[1].getAttribute("aria-disabled") === "true";

/** The game's note as its row reads, under the name given. */
const noteRow = (page: Page, label = "Note") =>
  page.texts(".sh-row").find((row) => row?.startsWith(label));

const notes = (page: Changing) => page.engine.historyView()?.view.notes;

describe("a game's note", () => {
  it("is asked for at the top of the game's detail, and shows with its day once written", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    expect(noteRow(page)).toBe("NoteWrite where you stopped");
    await page.press(".sh-row", "Note");
    expect(page.texts(".sh-modal__title")).toEqual(["Note on Game 1"]);
    expect(page.texts(".sh-modal__desc")).toEqual([
      "Where you stopped, what to do next. Up to 500 characters.",
    ]);
    expect(page.c.textContent).toContain("Goes in the full backup, never in the history file.");
    expect(saveIsOff(page)).toBe(true);
    await writeNote(page, " Left the key with Mara ");
    await save(page);
    expect(page.all(".sh-modal")).toEqual([]);
    expect(noteRow(page)).toBe("NoteLeft the key with MaraDec 23");
    expect(notes(page)?.games).toEqual([{ appId: 1, text: "Left the key with Mara", at: NOW }]);
    await page.unmount();
  });

  it("opens with what was written, changes, and goes away with an empty text", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await act(() => page.engine.setNote({ appId: 1 }, "The chapel next"));
    await page.press(".sh-row", "Note");
    expect(page.c.querySelector<HTMLTextAreaElement>(".sh-modal textarea")?.value).toBe(
      "The chapel next",
    );
    await writeNote(page, "Bring rope");
    await save(page);
    expect(notes(page)?.games.map(({ text }) => text)).toEqual(["Bring rope"]);
    await page.press(".sh-row", "Note");
    await writeNote(page, "  ");
    await save(page);
    expect(notes(page)?.games).toEqual([]);
    expect(noteRow(page)).toBe("NoteWrite where you stopped");
    await page.unmount();
  });

  it("is not saved over 500 characters, and says how long it is", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await page.press(".sh-row", "Note");
    await writeNote(page, "x".repeat(501));
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["The note is too long"]);
    expect(page.texts(".sh-modal .sh-banner__body")).toEqual([
      "A note holds up to 500 characters; this one has 501.",
    ]);
    expect(saveIsOff(page)).toBe(true);
    await save(page);
    expect(notes(page)?.games ?? []).toEqual([]);
    await writeNote(page, "x".repeat(500));
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    await save(page);
    expect(notes(page)?.games.map(({ text }) => text.length)).toEqual([500]);
    await page.unmount();
  });

  it("keeps the dialog open and says so when the history does not take it", async () => {
    const page = await statsPage({ sessions: SESSIONS }, { game: 1 });
    Object.assign(page.engine, { setNote: vi.fn(async () => false) });
    await page.press(".sh-row", "Note");
    await writeNote(page, "Bring rope");
    await save(page);
    expect(page.engine.setNote).toHaveBeenCalledWith({ appId: 1, account: null }, "Bring rope");
    expect(page.texts(".sh-modal__title")).toEqual(["Note on Game 1"]);
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["The note was not saved"]);
    await writeNote(page, "Bring a rope");
    expect(page.all(".sh-modal .sh-banner")).toEqual([]);
    await page.unmount();
  });

  it("is of the account the page counts, in the language shown", async () => {
    const [ana, bia] = ["a".repeat(32), "b".repeat(32)];
    const both = [
      played(1, "2026-12-23T10:00", 60, { account: ana }),
      played(1, "2026-12-23T16:00", 30, { account: bia }),
    ];
    const page = await changingPage(both, { game: 1 });
    await page.choose("Accounts", "Another account 2");
    await page.language("pt-BR");
    expect(noteRow(page, "Anotação")).toBe("AnotaçãoEscreva onde você parou");
    await page.press(".sh-row", "Anotação");
    expect(page.texts(".sh-modal__title")).toEqual(["Anotação de Game 1"]);
    expect(page.texts(".sh-modal__desc")).toEqual([
      "Onde parou, o que fazer depois. Até 500 caracteres.",
    ]);
    expect(page.c.textContent).toContain("Vai no backup completo, nunca no arquivo do histórico.");
    await writeNote(page, "Levar corda");
    await page.press(".sh-modal__actions button", "Salvar");
    expect(notes(page)?.games).toEqual([{ appId: 1, account: bia, text: "Levar corda", at: NOW }]);
    expect(noteRow(page, "Anotação")).toBe("AnotaçãoLevar corda23 de dez.");
    await page.unmount();
  });
});

const MORE = '[aria-label="Session options"]';

/** Opens the note of the session whose menu is the `n`th on the page. */
async function openNote(page: Page, n = 0) {
  await click(page.all(MORE)[n]);
  await page.press('[role="menuitem"]', "Note");
}

describe("a session's note", () => {
  it("is written from the session's menu and shows in the session's row", async () => {
    const page = await changingPage(SESSIONS);
    await openNote(page);
    expect(page.texts(".sh-modal__title")).toEqual(["Note on Game 1"]);
    expect(page.texts(".sh-modal__desc")).toEqual([
      "On the session of Wed, Dec 23, 10:00 AM, 1 h 00 min. Up to 500 characters.",
    ]);
    await writeNote(page, "Beat the tide warden");
    await save(page);
    expect(page.all(".sh-modal")).toEqual([]);
    expect(page.texts(".sh-row__desc > .sh-note[data-sh-inline]")).toEqual([
      "Beat the tide warden",
    ]);
    const [written] = page.all(".sh-row__desc > .sh-note");
    expect(written?.tagName).toBe("SPAN");
    expect((written as HTMLElement).style.getPropertyValue("--sh-note-lines")).toBe("2");
    expect(written?.previousElementSibling?.tagName).toBe("BR");
    const [first] = page.engine.historyView()?.view.sessions ?? [];
    expect(notes(page)?.sessions).toEqual([
      { session: first.id, text: "Beat the tide warden", at: NOW },
    ]);
    await page.unmount();
  });

  it("changes and goes away on the game's sessions too", async () => {
    const page = await changingPage(SESSIONS, { game: 1 });
    await openNote(page);
    await writeNote(page, "First try");
    await save(page);
    expect(page.texts(".sh-row__desc > .sh-note[data-sh-inline]")).toEqual(["First try"]);
    await openNote(page);
    await writeNote(page, "Second try");
    await save(page);
    expect(page.texts(".sh-row__desc > .sh-note[data-sh-inline]")).toEqual(["Second try"]);
    await openNote(page);
    await writeNote(page, "");
    await save(page);
    expect(page.all(".sh-note[data-sh-inline]")).toEqual([]);
    expect(notes(page)?.sessions).toEqual([]);
    await page.unmount();
  });

  it("keeps the dialog open when the history does not take it, in the language shown", async () => {
    const page = await statsPage({ sessions: SESSIONS });
    Object.assign(page.engine, { setNote: vi.fn(async () => false) });
    await page.language("pt-BR");
    await click(page.all('[aria-label="Opções da sessão"]')[0]);
    await page.press('[role="menuitem"]', "Anotação");
    expect(page.texts(".sh-modal__desc")).toEqual([
      "Da sessão de qua., 23 de dez., 10:00, 1 h 00 min. Até 500 caracteres.",
    ]);
    await writeNote(page, "Derrotei o guardião");
    await page.press(".sh-modal__actions button", "Salvar");
    expect(page.engine.setNote).toHaveBeenCalledWith(
      { session: SESSIONS[0].id },
      "Derrotei o guardião",
    );
    expect(page.texts(".sh-modal .sh-banner__title")).toEqual(["A anotação não foi salva"]);
    expect(page.texts(".sh-modal .sh-banner__body")).toEqual([
      "Aqui o histórico está só para leitura, ou não tem mais espaço para anotações.",
    ]);
    await page.unmount();
  });
});

describe("the note of a session that changes shape", () => {
  const near = [played(1, "2026-12-23T10:00", 60), played(1, "2026-12-23T14:00", 45)];
  const written = (page: Page) => page.texts(".sh-note[data-sh-inline]");

  it("is on both parts once split, each to be changed alone", async () => {
    const page = await changingPage(near);
    await act(() => page.engine.setNote({ session: near[0].id }, "At the boss"));
    await option(page, 0, "Split in two");
    await act(async () => action(page)?.click());
    expect(written(page)).toEqual(["At the boss", "At the boss"]);
    await option(page, 0, "Note");
    expect(page.c.querySelector("textarea")?.value).toBe("At the boss");
    await writeNote(page, "");
    await save(page);
    expect(written(page)).toEqual(["At the boss"]);
    await page.unmount();
  });

  it("is there with the others' once joined, and alone again after an undo", async () => {
    const page = await changingPage(near);
    await act(() => page.engine.setNote({ session: near[0].id }, "At the door"));
    await act(() => page.engine.setNote({ session: near[1].id }, "At the boss"));
    await option(page, 1, "Join with another");
    await act(async () => action(page)?.click());
    await until(() => expect(notice(page).title).toBe("Sessions joined"));
    expect(written(page)).toEqual(["At the door\nAt the boss"]);
    await page.press(".ql-change button", "Undo");
    await until(() => expect(written(page)).toEqual(["At the door", "At the boss"]));
    await page.unmount();
  });
});
