import type { HostUiPort } from "@shelveslabs/ui";
import { act, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { at, session } from "../stats/plays";
import { changeField, click } from "./render";
import { changingPage } from "./stats-page";

const NOW = at("2026-12-23T21:40:00Z");

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const played = (appId: number, start: string, minutes: number, over = {}) =>
  session(appId, at(`${start}:00Z`), minutes, { name: `Game ${appId}`, ...over });

const SESSIONS = [played(1, "2026-12-23T10:00", 60), played(2, "2026-12-23T16:00", 30)];

type Page = Awaited<ReturnType<typeof changingPage>>;

const MORE = '[aria-label="Session options"]';
const items = (page: Page) => page.all('[role="menuitem"]');
const ENTRIES = [
  "Edit",
  "Note",
  "Split in two",
  "Join with another",
  "Move to another game",
  "Undo the last change",
  "Delete",
];
const UNDO = ENTRIES.indexOf("Undo the last change");
const isOff = (el: Element) => el.getAttribute("aria-disabled") === "true";

// The client's focus target: a click is its A and a context-menu event its Y.
function Target(props: Record<string, unknown>) {
  return createElement(
    "div",
    {
      className: props.className,
      role: props.role,
      "data-y": props.onOptionsActionDescription,
      "aria-label": props["aria-label"],
      onClick: props.onActivate as (() => void) | undefined,
      onContextMenu: props.onOptionsButton as (() => void) | undefined,
    },
    props.children as ReactNode,
  );
}

const CLIENT = { focus: { FocusTarget: Target } } as HostUiPort;

describe("a session's options", () => {
  it("are behind a button at the end of each closed session, the undo off while nothing changed", async () => {
    const page = await changingPage(SESSIONS);
    expect(page.all(MORE)).toHaveLength(SESSIONS.length);
    await click(page.all(MORE)[0]);
    expect(items(page).map((item) => item.textContent)).toEqual(ENTRIES);
    expect(
      items(page)
        .filter(isOff)
        .map((item) => item.textContent),
    ).toEqual([ENTRIES[UNDO]]);
    await page.unmount();
  });

  it("open on Y from the row as well, which says so", async () => {
    const page = await changingPage(SESSIONS, { ui: CLIENT });
    const row = page.all("[data-y]").find((stop) => stop.textContent?.includes("10:00 AM"));
    expect(row?.dataset.y).toBe("Options");
    await act(async () => {
      row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    });
    expect(items(page).map((item) => item.textContent)).toEqual(ENTRIES);
    await page.unmount();
  });

  it("edit the session, and then take the change back", async () => {
    const page = await changingPage(SESSIONS);
    await click(page.all(MORE)[0]);
    await click(items(page)[0]);
    expect(page.texts(".sh-modal__title")).toEqual(["Edit session"]);
    await changeField(page.all(".sh-modal .sh-stepped")[2], "ArrowLeft");
    await page.press("button", "Save");
    expect(page.c.textContent).toContain("Corrected (observed 1 h 00 min)");
    await click(page.all(MORE)[0]);
    expect(items(page).filter(isOff)).toEqual([]);
    await click(items(page)[UNDO]);
    expect(page.c.textContent).not.toContain("Corrected");
    expect(page.texts(".ql-change .sh-banner__title")).toEqual(["Change undone"]);
    expect(page.texts(".ql-change .sh-banner__body")).toEqual(["Wed, Dec 23, 10:00 AM, 55 min"]);
    await page.unmount();
  });

  it("are on a game's sessions too, and on none still going on", async () => {
    const open = played(1, "2026-12-23T21:00", 40, { endReason: "open" });
    const page = await changingPage([...SESSIONS, open], { game: 1 });
    expect(page.texts(".sh-page__title")).toEqual(["Game 1"]);
    expect(page.all(MORE)).toHaveLength(1);
    await click(page.all(MORE)[0]);
    expect(items(page)[0].textContent).toBe("Edit");
    await page.unmount();
  });
});
