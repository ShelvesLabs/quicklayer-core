import { act } from "react";
import { at, session } from "../stats/plays";
import { click } from "./render";
import type { changingPage } from "./stats-page";

export const NOW = at("2026-12-23T21:40:00Z");

export type Page = Awaited<ReturnType<typeof changingPage>>;

export const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

const MORE = '[aria-label="Session options"], [aria-label="Opções da sessão"]';

/** Picks an entry of the menu of the session in the row told. */
export async function option(page: Page, row: number, entry: string) {
  await click(page.all(MORE)[row]);
  await page.press('[role="menuitem"]', entry);
}

/** The day's sessions as their rows read. */
export const sessionRows = (page: Page) =>
  page.texts(".sh-section .sh-row").filter((row) => row?.includes(" – "));

export const isOff = (el: Element | undefined) => el?.getAttribute("aria-disabled") === "true";

/** The last button of the dialog on show: the one that makes the change. */
export const action = (page: Page) => page.all(".sh-modal__actions button").at(-1);

export const notice = (page: Page) => ({
  title: page.texts(".ql-change .sh-banner__title")[0],
  body: page.texts(".ql-change .sh-banner__body")[0],
  buttons: page.texts(".ql-change button"),
});

const turn = () => new Promise<void>((done) => setTimeout(done, 5));

function passes(check: () => void): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

/** Waits for what the engine was asked, which may take it more than one turn. */
export async function until(check: () => void) {
  for (let turns = 0; turns < 200 && !passes(check); turns++) await act(turn);
  check();
}

/** Types `text` in the dialog's box, in place of what it holds. */
export async function writeNote(page: Pick<Page, "c">, text: string) {
  const box = page.c.querySelector(".sh-modal textarea") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
