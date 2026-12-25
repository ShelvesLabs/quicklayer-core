// Time and timers reach the domain and the views through the clock and scheduler ports only.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..", "src");
// A platform an edition hands over has a member named `fetch`; only a call of the global counts.
const SYSTEM =
  /\b(Date\.now|performance\.now|globalThis\.setTimeout|setInterval|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket)\b|(?<![.\w])fetch\(/;

function sources(): string[] {
  return readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => join(src, file));
}

describe("system reads", () => {
  it("live only in the system clock and scheduler, and in the testing entry", () => {
    const readers = sources()
      .filter((file) => SYSTEM.test(readFileSync(file, "utf8")))
      .map((file) => relative(src, file))
      .filter((file) => !file.startsWith("testing/"));
    expect(readers).toEqual(["platform.ts"]);
  });
});
