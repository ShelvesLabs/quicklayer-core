import type { ShSectionMemory } from "@shelveslabs/ui";
import { describe, expect, it } from "vitest";
import { type KeyValue, memoryKeyValue } from "../../src/index";
import { panelSections, SECTIONS_KEY } from "../../src/presentation/index";
import { flush } from "../helpers";

const open = (sections: ShSectionMemory, ids: readonly string[]) =>
  ids.map((id) => sections.isOpen(id));

describe("the open sections", () => {
  it("last until a restart without a place to keep them", async () => {
    const sections = panelSections();
    sections.keep("history", true);
    await flush();
    expect(sections.isOpen("history")).toBe(true);
    expect(sections.isOpen("cards")).toBeUndefined();
  });

  it("read what was kept, leaving out what is not a state", async () => {
    const kv = memoryKeyValue({ [SECTIONS_KEY]: { cards: false, history: "open", native: true } });
    const sections = panelSections(kv);
    await flush();
    expect(open(sections, ["cards", "history", "native"])).toEqual([false, undefined, true]);
    const odd = panelSections(memoryKeyValue({ [SECTIONS_KEY]: "open" }));
    await flush();
    expect(odd.isOpen("cards")).toBeUndefined();
  });

  it("keep a change made before the stored ones arrive", async () => {
    const kv = memoryKeyValue({ [SECTIONS_KEY]: { cards: false, history: false } });
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    // The read starts at once and lands later, after the user's change.
    const slow: KeyValue = {
      ...kv,
      get: (key) => Promise.all([kv.get(key), arrived]).then(([value]) => value),
    };
    const sections = panelSections(slow);
    await flush();
    sections.keep("history", true);
    arrive();
    await flush();
    expect(open(sections, ["cards", "history"])).toEqual([false, true]);
    expect(await kv.get(SECTIONS_KEY)).toEqual({ cards: false, history: true });
  });

  it("report a place that cannot be read, and write nothing over what it holds", async () => {
    const errors: unknown[] = [];
    const writes: unknown[] = [];
    const unreadable: KeyValue = {
      get: async () => {
        throw new Error("unreadable");
      },
      set: async (_key, value) => void writes.push(value),
      remove: async () => undefined,
    };
    const sections = panelSections(unreadable, (error) => errors.push(error));
    sections.keep("cards", false);
    await flush();
    expect(sections.isOpen("cards")).toBe(false);
    expect(new Set(errors.map(String))).toEqual(new Set(["Error: unreadable"]));
    expect(writes).toEqual([]);
  });

  it("report a place that cannot be written, and go on", async () => {
    const errors: unknown[] = [];
    const full: KeyValue = {
      ...memoryKeyValue(),
      set: async () => {
        throw new Error("full");
      },
    };
    const sections = panelSections(full, (error) => errors.push(error));
    sections.keep("cards", false);
    await flush();
    expect(sections.isOpen("cards")).toBe(false);
    expect(errors.map(String)).toEqual(["Error: full"]);
  });
});
