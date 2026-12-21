import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { createStore } from "../../src/index";
import {
  type ArtState,
  type NoticeArt,
  NoticeImage,
  noticeIconAddress,
  noticeImage,
} from "../../src/presentation";
import { mount } from "./render";

function artWith(known: ArtState["art"], misses: readonly string[] = []): NoticeArt {
  return {
    state: createStore<ArtState>({ art: known }),
    request: vi.fn(),
    untried: (addresses) => addresses.filter((address) => !misses.includes(address)),
    held: (address) => `held:${address}`,
    missed: vi.fn(),
  };
}

const ICONS = { 7: { capsule: ["/7/cover.jpg"], icon: ["/7/a.jpg", "/7/b.jpg"] } };

const part = (c: HTMLElement, name: string) =>
  c.querySelector<HTMLElement>(`[data-ql-notice-part="${name}"]`);

describe("a notice's picture", () => {
  it("draws the kind's icon alone for a notice about no game", async () => {
    const view = await mount(<NoticeImage kind="save-failed" />);
    const c = view.container;
    expect(c.querySelector("[data-ql-notice]")?.getAttribute("data-ql-notice")).toBe("save-failed");
    expect(part(c, "alone")?.style.display).toBe("");
    expect(c.querySelector("img")).toBeNull();
    expect(part(c, "mark")).toBeNull();
    await view.unmount();
  });

  it("draws the game's icon with the kind marked at its corner", async () => {
    const art = artWith(ICONS);
    const view = await mount(<NoticeImage kind="battery" appId={7} art={art} />);
    const c = view.container;
    expect(c.querySelector("img")?.getAttribute("src")).toBe("held:/7/a.jpg");
    expect(part(c, "mark")?.querySelector("svg")).not.toBeNull();
    expect(part(c, "alone")?.style.display).toBe("none");
    await view.unmount();
  });

  it("starts from the first icon still worth trying, and never from the cover", () => {
    expect(noticeIconAddress(artWith(ICONS, ["/7/a.jpg"]), 7)).toBe("/7/b.jpg");
    expect(noticeIconAddress(artWith(ICONS, ["/7/a.jpg", "/7/b.jpg"]), 7)).toBeUndefined();
    expect(noticeIconAddress(artWith({}), 7)).toBeUndefined();
    expect(noticeIconAddress(undefined, 7)).toBeUndefined();
  });

  it("gives way to the kind's icon when the game's icon does not load", async () => {
    const art = artWith(ICONS);
    const view = await mount(<NoticeImage kind="duration" appId={7} art={art} />);
    const c = view.container;
    await act(async () => c.querySelector("img")?.dispatchEvent(new Event("error")));
    expect(part(c, "alone")?.style.display).toBe("");
    expect(c.querySelector<HTMLElement>("img")?.style.display).toBe("none");
    expect(part(c, "mark")?.style.display).toBe("none");
    expect(art.missed).toHaveBeenCalledWith(7, "/7/a.jpg");
    await view.unmount();
  });

  it("draws the kind's icon alone while the game's icon is unknown", async () => {
    const view = await mount(<NoticeImage kind="summary" appId={7} art={artWith({})} />);
    expect(view.container.querySelector("img")).toBeNull();
    expect(part(view.container, "alone")?.style.display).toBe("");
    await view.unmount();
  });

  it("asks for the game's art when a notice about a game is shown, and not otherwise", async () => {
    const art = artWith(ICONS);
    const shown = await mount(
      noticeImage({ kind: "summary", appId: 7, activeMs: 1, weekMs: 2 }, art),
    );
    expect(art.request).toHaveBeenCalledWith([7]);
    expect(shown.container.querySelector("[data-ql-notice]")?.getAttribute("data-ql-notice")).toBe(
      "summary",
    );
    await shown.unmount();
    const none = await mount(noticeImage({ kind: "save-failed" }, art));
    expect(art.request).toHaveBeenCalledOnce();
    expect(none.container.querySelector("img")).toBeNull();
    await none.unmount();
  });

  it("has an icon of its own for each kind", async () => {
    for (const kind of ["duration", "battery", "summary", "save-failed", "update"] as const) {
      const view = await mount(<NoticeImage kind={kind} />);
      expect(view.container.querySelector("svg path, svg circle, svg rect")).not.toBeNull();
      await view.unmount();
    }
  });
});
