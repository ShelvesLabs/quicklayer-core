import { describe, expect, it } from "vitest";
import {
  type HistoryImporter,
  importerFor,
  opensName,
  recognizeJson,
  recognizeTables,
} from "../../src/importers/index";
import { file, notebook, play } from "./kit";

const MARK = { key: "app", format: "notebook", versionKey: "edition", versions: [2, 3] };
const good = file([play("a", 20)]);

describe("a JSON file told by its mark", () => {
  it("is the program's in a version the importer reads", () => {
    expect(recognizeJson(good, MARK)).toMatchObject({ version: 2, root: { app: "notebook" } });
    expect(recognizeJson(file([], { edition: 3 }), MARK)).toMatchObject({ version: 3 });
  });

  it("reads past a byte order mark and outer blanks", () => {
    expect(recognizeJson(`\uFEFF${good}\n`, MARK)).toMatchObject({ version: 2 });
  });

  it.each([
    ["another program's file", '{"app":"diary","edition":2}'],
    ["a file with no mark", '{"edition":2,"plays":[]}'],
    ["the mark under another key", '{"kind":"notebook","edition":2}'],
    ["a list", '[{"app":"notebook","edition":2}]'],
    ["a lone value", "2"],
    ["nothing", ""],
    ["no JSON at all", "day,game,minutes\n2026-10-01,Moss Valley,50"],
    ["a cut file of another program", '{"app":"diary","plays":[{"id":'],
  ])("refuses %s as not this source's", (_, text) => {
    expect(recognizeJson(text, MARK)).toBe("not-this-source");
  });

  it.each([
    ["a later version", { edition: 4 }],
    ["an earlier version", { edition: 1 }],
    ["a version written as text", { edition: "2" as unknown as number }],
    ["no version", { edition: undefined }],
  ])("refuses the program's file with %s as a version it does not know", (_, more) => {
    expect(recognizeJson(file([], more), MARK)).toBe("unknown-version");
  });

  it("refuses the program's file that ends too soon as damaged", () => {
    expect(recognizeJson(good.slice(0, -1), MARK)).toBe("damaged");
    expect(recognizeJson(good.slice(0, 40), MARK)).toBe("damaged");
    expect(recognizeJson(`${good}${good}`, MARK)).toBe("damaged");
  });

  it("answers a fixed reason, with nothing of the file in it", () => {
    const secret = '{"app":"notebook","edition":9,"token":"s3cr3t","plays":[';
    for (const text of [secret, `${secret}]}`, secret.replace("notebook", "diary")]) {
      const refusal = recognizeJson(text, MARK);
      expect(["not-this-source", "unknown-version", "damaged"]).toContain(refusal);
    }
  });
});

describe("the importer of a text", () => {
  const diary: HistoryImporter = {
    ...notebook,
    origin: "diary",
    name: "Diary",
    recognize: (text) =>
      text.startsWith("diary:") ? { version: 1, rows: () => "damaged" } : "not-this-source",
  };

  it("is the one whose program wrote it, whatever was chosen", () => {
    expect(importerFor(good, [diary, notebook])).toBe(notebook);
    expect(importerFor("diary: 1", [notebook, diary])).toBe(diary);
  });

  it("is still that one for a file it does not read", () => {
    expect(importerFor(file([], { edition: 7 }), [diary, notebook])).toBe(notebook);
    expect(importerFor(good.slice(0, 30), [diary, notebook])).toBe(notebook);
  });

  it("is none for a text no importer knows", () => {
    expect(importerFor('{"app":"ledger"}', [diary, notebook])).toBeNull();
    expect(importerFor(good, [])).toBeNull();
  });

  it("is told past an importer the text breaks", () => {
    const broken: HistoryImporter = {
      ...diary,
      recognize: () => {
        throw new RangeError("too deep");
      },
    };
    expect(importerFor(good, [broken, notebook])).toBe(notebook);
    expect(importerFor(good, [broken])).toBeNull();
  });
});

describe("a database's tables told by their mark", () => {
  const mark = { format: "tables", versionsTable: "steps", versionColumn: "id", versions: [3] };
  const withVersions = (ids: readonly unknown[]) =>
    JSON.stringify({ format: "tables", tables: { steps: ids.map((id) => ({ id })) } });

  it("are in the highest version listed, however long the list", () => {
    expect(recognizeTables(withVersions([1, 3, 2]), mark)).toMatchObject({ version: 3 });
    const long = withVersions(Array.from({ length: 400_000 }, (_, i) => i % 5));
    expect(recognizeTables(long, mark)).toBe("unknown-version");
  });

  it("are not the program's with no version", () => {
    expect(recognizeTables(withVersions([]), mark)).toBe("not-this-source");
    expect(recognizeTables(withVersions(["3"]), mark)).toBe("not-this-source");
  });
});

describe("a file's rows", () => {
  it("are refused as damaged when a part the importer needs is not there", () => {
    const known = notebook.recognize(file([], { plays: undefined }));
    expect(known).toMatchObject({ version: 2 });
    expect(typeof known === "string" ? known : known.rows()).toBe("damaged");
  });
});

describe("a name the importer never opens", () => {
  it("is refused before the file is read, in any case", () => {
    expect(opensName(notebook, "keys.json")).toBe(false);
    expect(opensName(notebook, "Keys.JSON")).toBe(false);
    expect(opensName(notebook, " keys.json ")).toBe(false);
  });

  it("is no other name", () => {
    expect(opensName(notebook, "notebook.json")).toBe(true);
    expect(opensName(notebook, "my-keys.json")).toBe(true);
  });
});
