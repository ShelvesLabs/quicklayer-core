// The packed package, installed in an empty folder with its peers, as a consumer gets it.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");
const folder = mkdtempSync(join(tmpdir(), "quicklayer-core-packed-"));
const modules = join(folder, "node_modules");
const ENTRIES = ["", "/testing", "/presentation", "/deck-shelves"];
// The peers and the dependencies, as an install would put them beside the package.
const BESIDE = [
  "react",
  "react-dom",
  "@shelveslabs/ui",
  "@deck-shelves/api",
  "@shelveslabs/data",
  "@open-gaming-tools/game-identity",
];

const node = (args: string[]) =>
  execFileSync("node", args, { cwd: folder, encoding: "utf8", stdio: "pipe" });

function link(name: string): void {
  mkdirSync(join(modules, name, ".."), { recursive: true });
  symlinkSync(realpathSync(join(root, "node_modules", name)), join(modules, name));
}

let packed: string[] = [];

beforeAll(() => {
  const out = execFileSync(
    "npm",
    ["pack", "--json", "--ignore-scripts", "--pack-destination", folder],
    { cwd: root, encoding: "utf8" },
  );
  const [tarball] = JSON.parse(out) as { filename: string; files: { path: string }[] }[];
  if (!tarball) throw new Error("npm pack gave nothing");
  packed = tarball.files.map((f) => f.path).sort();
  const installed = join(modules, "@shelveslabs", "quicklayer-core");
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", [
    "-xzf",
    join(folder, tarball.filename),
    "-C",
    installed,
    "--strip-components=1",
  ]);
  for (const name of BESIDE) link(name);
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }\n');
}, 60_000);

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("the packed package", () => {
  it("holds the builds, the docs, the license and the provenance, and no source or test", () => {
    expect(packed.filter((path) => !path.startsWith("dist/"))).toEqual([
      "CHANGELOG.md",
      "LICENSE",
      "PROVENANCE.md",
      "README.md",
      "package.json",
    ]);
    for (const entry of ["index", "testing", "presentation", "deck-shelves"])
      for (const end of ["js", "cjs", "d.ts", "d.cts"])
        expect(packed).toContain(`dist/${entry}.${end}`);
  });

  it("gives the same names to import and require for every entry", () => {
    const names = (load: string) =>
      `const all = []; for (const e of ${JSON.stringify(ENTRIES)}) all.push(Object.keys(${load}).sort()); console.log(JSON.stringify(all));`;
    const imported = node([
      "--input-type=module",
      "-e",
      names('await import("@shelveslabs/quicklayer-core" + e)'),
    ]);
    const required = node([
      "--input-type=commonjs",
      "-e",
      names('require("@shelveslabs/quicklayer-core" + e)'),
    ]);
    expect(JSON.parse(required)).toEqual(JSON.parse(imported));
    expect(JSON.parse(imported).map((list: string[]) => list.length)).toEqual([
      expect.toSatisfy((n: number) => n > 10),
      expect.toSatisfy((n: number) => n > 10),
      expect.toSatisfy((n: number) => n > 10),
      8,
    ]);
  });

  it("runs a synthetic week through the engine with the core alone", () => {
    const run = `
      import { createEngine, explain, memoryKeyValue } from "@shelveslabs/quicklayer-core";
      import { createSyntheticSource, manualTime, SCENARIOS, seedHistory } from "@shelveslabs/quicklayer-core/testing";
      const time = manualTime();
      const scenario = SCENARIOS["week-of-play"];
      const engine = createEngine({ kv: memoryKeyValue(), storage: "memory", source: createSyntheticSource(scenario, time),
        clock: time.clock, scheduler: time.scheduler, beforeCapture: (h, now) => seedHistory(h, scenario, now) });
      await engine.start();
      console.log(engine.rankNow().cards.map((c) => explain(c.evidence, c.place)).join("\\n"));
      await engine.dispose();`;
    expect(node(["--input-type=module", "-e", run]).split("\n")[0]).toBe("42 min so far");
  });

  it("offers the habits, the history and the played shelf to a loaded Deck Shelves through the installed client", () => {
    const run = `
      import { registerHabits } from "@shelveslabs/quicklayer-core/deck-shelves";
      const seen = [];
      const held = (p) => { seen.push(p.id); return () => {}; };
      const api = { registerDataProvider: held, registerHistoryProvider: held, registerShelfSource: held,
        registerTranslations: () => {} };
      globalThis.deckShelves = { version: 5, contractVersion: "5.0.0", api,
        register: (integration) => { integration.onMount(api); return () => {}; } };
      const engine = { state: { get: () => ({ revision: 0 }) }, summary: () => ({}), today: () => 0 };
      registerHabits(engine);
      console.log(seen.join());`;
    expect(node(["--input-type=module", "-e", run]).trim()).toBe(
      "quicklayer,quicklayer,quicklayer.played",
    );
  });
});
