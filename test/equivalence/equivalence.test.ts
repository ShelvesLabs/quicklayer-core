// The package against fixtures recorded from the code it was extracted from: every public function
// of the domain gives the same output for the same input, text for text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as core from "../../src/index";
import * as testing from "../../src/testing/index";
import { type Api, record } from "./cases";

const api: Api = {
  ...core,
  ...testing,
  reasons: { en: core.english, pt: core.translator(core.REASONS_PT_BR, core.REASONS_EN_US) },
  i18n: (source) => core.createI18n({ source, catalogs: core.REASON_CATALOGS }),
};

const folder = join(import.meta.dirname, "..", "fixtures", "equivalence");
let recorded: Record<string, string> = {};

beforeAll(async () => {
  recorded = await record(api);
}, 60_000);

describe("equivalence with the recorded fixtures", () => {
  it.each(["checks", "streams", "scenarios", "stores", "engine"])("matches %s.json", (name) => {
    const file = `${name}.json`;
    expect(recorded[file] === readFileSync(join(folder, file), "utf8")).toBe(true);
  });
});
