import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createI18n,
  joinCatalogs,
  type LocaleSource,
  REASON_CATALOGS,
  REASONS_EN_US,
  REASONS_PT_BR,
  type ReasonKey,
  resolveLocale,
  translator,
} from "../../src/index";
import { catalogProblems, texts } from "../catalogs";

const SHIPPED = REASON_CATALOGS.map((c) => c.tag);
const en = translator(REASONS_EN_US);
const pt = translator(REASONS_PT_BR, REASONS_EN_US);

/** A locale source the test drives by hand. */
function manualLocale(initial: string) {
  let tag = initial;
  const listeners = new Set<(tag: string) => void>();
  const source: LocaleSource = {
    current: () => tag,
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return {
    source,
    listeners,
    change(next: string) {
      tag = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

describe("catalogs", () => {
  it("resolves a tag: exact, then the language, then English", () => {
    const resolve = (tag: string | null | undefined) => resolveLocale(tag, SHIPPED, "en-US");
    expect(["pt-BR", "pt", "pt-PT", "pt_br", "pt-Latn-BR"].map(resolve)).toEqual(
      Array(5).fill("pt-BR"),
    );
    expect(["en-GB", "en", "fr-FR", "", null, undefined].map(resolve)).toEqual(
      Array(6).fill("en-US"),
    );
  });

  it("answers the plural categories of each language", () => {
    const { rules: english } = REASONS_EN_US;
    const { rules: portuguese } = REASONS_PT_BR;
    expect([0, 1, 2].map(english.cardinal)).toEqual(["other", "one", "other"]);
    expect([1, 2, 3, 4, 11, 21].map(english.ordinal)).toEqual([
      "one",
      "two",
      "few",
      "other",
      "other",
      "one",
    ]);
    expect([0, 1, 2].map(portuguese.cardinal)).toEqual(["one", "one", "other"]);
    expect([1, 2, 3, 4, 11, 21].map(portuguese.ordinal)).toEqual(Array(6).fill("other"));
  });

  it("picks the exact form first, then the category, in both catalogs", () => {
    const counts = (t: typeof en, key: ReasonKey, list: number[]) =>
      list.map((count) => t(key, { count }));
    expect(counts(en, "explanation.sessions-week", [1, 2, 3])).toEqual([
      "Played once this week",
      "Played twice this week",
      "Played 3 times this week",
    ]);
    expect(counts(en, "explanation.last-played", [0, 1, 2])).toEqual([
      "Played today",
      "Played yesterday",
      "Played 2 days ago",
    ]);
    expect(en("explanation.current.place", { count: 21 })).toBe("21st session this week");
    expect(counts(pt, "explanation.sessions-week", [1, 2, 3])).toEqual([
      "Jogou uma vez esta semana",
      "Jogou duas vezes esta semana",
      "Jogou 3 vezes esta semana",
    ]);
    expect(counts(pt, "explanation.last-played", [0, 1, 2])).toEqual([
      "Jogou hoje",
      "Jogou ontem",
      "Jogou há 2 dias",
    ]);
    expect(pt("explanation.current.place", { count: 21 })).toBe("21ª sessão esta semana");
  });

  it("fills placeholders and leaves one without an argument as written", () => {
    expect(en("explanation.time-week", { duration: "2 h" })).toBe("about 2 h this week");
    expect(en("explanation.time-week")).toBe("about {duration} this week");
  });

  it("writes a fraction with the language's decimal mark and a whole number as is", () => {
    const catalog = (tag: string): Catalog<"used"> => ({
      tag,
      rules: REASONS_EN_US.rules,
      messages: { used: "used {percent}%" },
    });
    expect(translator(catalog("en-US"))("used", { percent: 18.36 })).toBe("used 18.36%");
    expect(translator(catalog("pt-BR"))("used", { percent: 18.36 })).toBe("used 18,36%");
    expect(translator(catalog("pt-BR"))("used", { percent: 12000 })).toBe("used 12000%");
  });

  it("falls back to the catalog of record for a missing key, then to the key itself", () => {
    const partial: Catalog<ReasonKey> = {
      tag: "xx-XX",
      rules: REASONS_PT_BR.rules,
      messages: { "explanation.current.unknown": "xx" },
    };
    const t = translator(partial, REASONS_EN_US);
    expect(t("explanation.current.unknown")).toBe("xx");
    expect(t("explanation.separator")).toBe(" · ");
    expect(t("nothing.here" as ReasonKey)).toBe("nothing.here");
  });

  it("follows the source live, notifies on a new catalog, stops on dispose", () => {
    const locale = manualLocale("en-US");
    const i18n = createI18n({ source: locale.source, catalogs: REASON_CATALOGS });
    let notified = 0;
    i18n.state.subscribe(() => notified++);
    expect(i18n.state.get()).toEqual({ requested: "en-US", tag: "en-US" });

    locale.change("pt-BR");
    expect(i18n.t("explanation.current.unknown")).toBe("Começou antes do início da captura");
    expect(notified).toBe(1);

    locale.change("pt-PT");
    expect(i18n.catalog()).toBe(REASONS_PT_BR);
    expect(notified).toBe(1);

    locale.change("fr");
    expect(i18n.t("explanation.current.unknown")).toBe("Started before capture began");
    expect(notified).toBe(2);

    expect(locale.listeners.size).toBe(1);
    i18n.dispose();
    expect(locale.listeners.size).toBe(0);
    locale.change("pt-BR");
    expect(notified).toBe(2);
  });

  it("takes the first catalog as the record when English is not given", () => {
    const i18n = createI18n({ source: manualLocale("de").source, catalogs: [REASONS_PT_BR] });
    expect(i18n.state.get().tag).toBe("pt-BR");
  });

  it("ships complete reason catalogs with no plugin or loader vocabulary", () => {
    expect(catalogProblems(REASONS_EN_US, REASON_CATALOGS)).toEqual([]);
    const words = REASON_CATALOGS.flatMap((c) => Object.values(c.messages).flatMap(texts));
    expect(words.filter((text) => /\b(plugins?|loaders?)\b/i.test(text))).toEqual([]);
  });

  it("joins catalogs tag by tag and leaves out a tag only the second has", () => {
    const more: Catalog<"extra">[] = [
      { tag: "pt-BR", rules: REASONS_PT_BR.rules, messages: { extra: "mais" } },
      { tag: "de-DE", rules: REASONS_PT_BR.rules, messages: { extra: "mehr" } },
    ];
    const joined = joinCatalogs(REASON_CATALOGS, more);
    expect(joined.map((c) => c.tag)).toEqual(["en-US", "pt-BR"]);
    const [english, portuguese] = joined.map((c) => translator(c, joined[0]));
    expect([english("extra"), portuguese("extra"), portuguese("explanation.separator")]).toEqual([
      "extra",
      "mais",
      " · ",
    ]);
  });
});
