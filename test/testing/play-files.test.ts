import { describe, expect, it } from "vitest";
import { HISTORY_IMPORTERS } from "../../src/importers/index";
import { madeUpPlayFiles } from "../../src/testing/index";

const [first, second] = HISTORY_IMPORTERS;

describe("a made-up device's play files", () => {
  const kept = { account: "1001", size: 4096, modified: 5 };

  it("are found by program and read by account or by path", async () => {
    const files = madeUpPlayFiles({
      kept: { [first.origin]: [{ ...kept, text: "one" }] },
      chosen: { "/home/me/a.json": "two", "/home/me/b.db": { refused: "in-use" } },
    });
    expect(await files.find(first)).toEqual([kept]);
    expect(await files.find(second)).toEqual([]);
    expect(await files.readKept(first, "1001")).toEqual({ ok: true, text: "one" });
    expect(await files.readKept(second, "1001")).toEqual({ ok: false, reason: "missing" });
    expect(await files.readChosen(first, "/home/me/a.json")).toEqual({ ok: true, text: "two" });
    expect(await files.readChosen(first, "/home/me/b.db")).toEqual({ ok: false, reason: "in-use" });
  });

  it("answer that they stopped when asked to in the middle", async () => {
    const files = madeUpPlayFiles({ chosen: { "/a": "one" }, until: async () => files.stop() });
    expect(await files.readChosen(first, "/a")).toEqual({ ok: false, reason: "stopped" });
  });

  it("know the accounts and the shortcuts given, and nothing else", async () => {
    const shortcuts = [{ appId: 0x8000_0001, name: "Moss Valley" }];
    const files = madeUpPlayFiles({ accounts: { "1001": "a" }, shortcuts });
    expect([await files.account("1001"), await files.account("7")]).toEqual(["a", null]);
    expect(await files.shortcuts?.()).toEqual(shortcuts);
    expect(await madeUpPlayFiles().shortcuts?.()).toBeNull();
  });
});

describe("the made-up device's links", () => {
  it("are each program's own, and the last ones kept stay", async () => {
    const files = madeUpPlayFiles({ links: { [first.origin]: { moss: 1 } } });
    expect(await files.links?.(first)).toEqual({ moss: 1 });
    expect(await files.links?.(second)).toEqual({});
    await files.keepLinks?.(first, { road: 2 });
    expect(await files.links?.(first)).toEqual({ road: 2 });
  });
});

describe("the made-up device's time zone", () => {
  it("is its own until one is kept, which no other takes the place of", async () => {
    const files = madeUpPlayFiles({ deviceZone: "America/Recife" });
    expect(await files.timeZone()).toEqual({ timeZone: "America/Recife", kept: false });
    expect(await files.keepTimeZone("America/Recife")).toBe(true);
    expect(await files.timeZone()).toEqual({ timeZone: "America/Recife", kept: true });
    expect(await files.keepTimeZone("UTC")).toBe(false);
    expect(await files.keepTimeZone("America/Recife")).toBe(true);
  });

  it("may be one nobody can tell", async () => {
    const files = madeUpPlayFiles({ keptZone: null });
    expect(await files.timeZone()).toBeNull();
    expect(await files.keepTimeZone("UTC")).toBe(false);
    expect(await madeUpPlayFiles().timeZone()).toEqual({ timeZone: "UTC", kept: false });
  });
});
