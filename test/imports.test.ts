// `.` and `./testing` run without React or the UI library: nothing they reach imports the views
// or the Deck Shelves binding, and the data library is the only package they name.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..", "src");
const IMPORT = /^(?:import|export)\b[^;]*?from\s+"([^"]+)"/gms;

function specifiers(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(IMPORT)].map((m) => m[1]);
}

/** What the files of a folder import from a package, statement by statement. */
function importsFrom(folder: string, name: string): string[] {
  return readdirSync(folder)
    .flatMap((file) => [...readFileSync(join(folder, file), "utf8").matchAll(IMPORT)])
    .filter((m) => m[1].startsWith(name))
    .map((m) => m[0]);
}

/** Every file an entry reaches through relative imports, and every package it names. */
function reach(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    const named = specifiers(file);
    for (const specifier of named.filter((s) => !s.startsWith("."))) packages.add(specifier);
    const code = named.filter((s) => s.startsWith(".") && !s.endsWith(".json"));
    queue.push(...code.map((s) => `${resolve(dirname(file), s)}.ts`));
  }
  return { files, packages };
}

describe("entries without views", () => {
  it.each(["index.ts", "testing/index.ts"])("%s reaches no React, UI library or view", (entry) => {
    const { files, packages } = reach(join(src, entry));
    expect([...packages]).toEqual(["@shelveslabs/data"]);
    expect([...files].filter((f) => f.includes(`${src}/presentation`))).toEqual([]);
    expect([...files].filter((f) => f.includes(`${src}/deck-shelves`))).toEqual([]);
    expect(files.size).toBeGreaterThan(5);
  });

  it("keeps the Deck Shelves binding apart from the views and from any package but its client", () => {
    const { files, packages } = reach(join(src, "deck-shelves/index.ts"));
    expect([...packages].sort()).toEqual(["@deck-shelves/api", "@shelveslabs/data"]);
    expect([...files].filter((f) => f.includes(`${src}/presentation`))).toEqual([]);
  });
});

describe("the views", () => {
  it("name the data library only to open the art cache, and no type of it", () => {
    expect(importsFrom(join(src, "presentation"), "@shelveslabs/data")).toEqual([
      'import { openArt } from "@shelveslabs/data/art"',
    ]);
  });

  it("take the types alone of a game's progress, and join a game's ids with the identity library", () => {
    const named = importsFrom(join(src, "presentation"), "@open-gaming-tools/");
    expect(named.filter((statement) => !statement.startsWith("import type"))).toEqual([
      'import { identitiesFrom, steamIdsOf, steamRef } from "@open-gaming-tools/game-identity"',
    ]);
  });
});
