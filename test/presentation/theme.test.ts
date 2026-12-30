import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OVERLAY_CSS,
  PLAYING_CSS,
  QUICKLAYER_ID,
  STATS_CSS,
  TAB_CSS,
  TITLE_CSS,
  FOOTER_CSS,
} from "../../src/presentation/index";

const SCOPE = `:where([data-sh-plugin="${QUICKLAYER_ID}"])`;

// A length other than 0 or the whole of the container, or a colour written out (not `white-space`).
const LITERAL =
  /(?<![\w.-])(?!0(?![\d.]))(?!100(?:%|cqi\b|cqb\b))\d*\.?\d+(?:px|r?em|%|v[hw]|cq[ib])|rgba?\(|hsla?\(|#[\da-f]{3,8}\b|(?<![\w-])(?:transparent|white|black)(?![\w-])/i;

/** A stylesheet's root tokens and its rules; container query conditions cannot read a custom
 *  property, so they are left out. */
function parts(css: string) {
  const [, block = "", rest = ""] = css.match(/^:where\(:root\)\{([^}]*)\}([\s\S]*)$/) ?? [];
  const tokens = block
    .split(";")
    .map((line) => line.trim())
    .filter(Boolean);
  const rules = rest
    .split("\n")
    .filter((line) => line !== "" && line !== "}" && !line.startsWith("@"));
  return { tokens, rules, rest };
}

const declarations = (rule: string) => rule.slice(rule.indexOf("{"));
const selectors = (rule: string) => rule.slice(0, rule.indexOf("{")).split(/,(?![^(]*\))/);
const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");

describe.each([
  ["the layer", OVERLAY_CSS],
  ["the statistics page", STATS_CSS],
  ["the running game's card", PLAYING_CSS],
  ["the panel's title", TITLE_CSS],
  ["the panel's footer", FOOTER_CSS],
  ["the running game's icon in the performance tab", TAB_CSS],
])("the stylesheet of %s", (_, css) => {
  const { tokens, rules, rest } = parts(css);

  it("declares only --ql-* tokens on the root", () => {
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.filter((token) => !token.startsWith("--ql-"))).toEqual([]);
  });

  it("writes every colour and size through a token", () => {
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.filter((rule) => LITERAL.test(declarations(rule)))).toEqual([]);
  });

  it("sets the corners again on QuickLayer's root, where the client theme's corner is read", () => {
    expect(rest).toContain(
      `${SCOPE}{--ql-radius-sm:var(--sh-radius-sm);--ql-radius-md:var(--sh-radius-md);--ql-radius-lg:var(--sh-radius-lg)}`,
    );
  });

  it("reaches nothing outside QuickLayer's root", () => {
    const outside = rules.flatMap(selectors).filter((selector) => !selector.startsWith(SCOPE));
    expect(outside).toEqual([]);
  });

  it("has every token and class in the README", () => {
    const names = tokens.map((token) => token.slice(0, token.indexOf(":")));
    const classes = new Set(rest.match(/\.ql-[\w-]+/g));
    const missing = [...names, ...classes].filter((name) => !readme.includes(`\`${name}\``));
    expect(missing).toEqual([]);
  });
});

describe("the corners of the cards and the statistics page's pictures", () => {
  it("follow the corners on QuickLayer's root", () => {
    expect(OVERLAY_CSS).toContain(
      `${SCOPE}{--ql-card-radius:var(--sh-look-radius-md,var(--ql-radius-md));--ql-icon-radius:var(--sh-look-radius-sm,var(--ql-radius-sm))}`,
    );
    expect(STATS_CSS).toContain(`${SCOPE}{--ql-game-art-radius:var(--ql-radius-sm)}`);
  });
});

describe("a day's lanes", () => {
  const { tokens } = parts(STATS_CSS);
  const lane = (name: string) =>
    tokens.find((token) => token.startsWith(`--ql-lane-${name}:`))?.split(":")[1];

  it("take their gap, stripe and picture size from the UI library", () => {
    expect(["gap", "session-stripe", "session-art"].map(lane)).toEqual([
      "var(--sh-gap-sm)",
      "var(--sh-gap-xs)",
      "var(--sh-icon)",
    ]);
  });

  it("follow the density on QuickLayer's root in the two sizes that change with it", () => {
    expect(STATS_CSS).toContain(
      `${SCOPE}{--ql-lane-gap:var(--sh-gap-sm);--ql-lane-session-art:var(--sh-icon)}`,
    );
  });

  it("keep their own height, narrowest width and open border", () => {
    expect(["height", "session-min", "session-open"].map(lane)).toEqual([
      "40px",
      "10px",
      "3px dotted var(--sh-text-strong)",
    ]);
  });
});
