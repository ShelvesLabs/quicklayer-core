// A plural message is a whole sentence per form, chosen by `count`: an exact form (`=2`) first,
// then the category the language's rules give the count, then `other`.

/** A language's plural categories, as the runtime's locale data names them. */
export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

/** A category, or an exact count written `=2`. */
export type PluralForm = PluralCategory | `=${number}`;

/** A sentence per form; `other` is required. */
export type PluralForms = Readonly<Partial<Record<PluralForm, string>>> & {
  readonly other: string;
};

/** A language's mapping of a number to its cardinal and ordinal categories. */
export interface PluralRules {
  /** The category of a count (how many). */
  cardinal(count: number): PluralCategory;
  /** The category of a position (which one). */
  ordinal(count: number): PluralCategory;
}

/** A text with `{name}` placeholders, or a plural message (cardinal: how many; ordinal: which position). */
export type Message =
  | string
  | { readonly cardinal: PluralForms; readonly ordinal?: undefined }
  | { readonly ordinal: PluralForms; readonly cardinal?: undefined };

/** The arguments of a text: the placeholders' values, and `count` for a plural message. */
export type Args = Readonly<Record<string, string | number>>;

/** A language's texts and its plural rules. */
export interface Catalog<K extends string = string> {
  /** The language tag, such as `en-US`. */
  readonly tag: string;
  /** Its plural rules. */
  readonly rules: PluralRules;
  /** Texts by key; a key may be missing, and the catalog of record answers. */
  readonly messages: Readonly<Partial<Record<K, Message>>>;
}

/** A catalog with a text for every key: the catalog of record of its keys. */
export type CompleteCatalog<K extends string> = Catalog<K> & {
  readonly messages: Readonly<Record<K, Message>>;
};

/** The plural rules of a language, from the runtime's locale data (CLDR categories). */

export function intlRules(tag: string): PluralRules {
  const cardinal = new Intl.PluralRules(tag);
  const ordinal = new Intl.PluralRules(tag, { type: "ordinal" });
  return {
    cardinal: (count) => cardinal.select(count),
    ordinal: (count) => ordinal.select(count),
  };
}

/** Resolving a language tag to a shipped catalog: exact, then the same language, then English. */

const LANGUAGE = /^[a-z]{2,3}$/;
const REGION = /^(?:[A-Z]{2}|\d{3})$/;

/** A language tag split in its language and region. */
export interface TagParts {
  /** The lowercase language, such as `pt`. */
  readonly language: string;
  /** The region, such as `BR`, when the tag has one. */
  readonly region?: string;
}

/** Language and region of a tag; other subtags (script, variants) are ignored. Null when malformed. */
export function parseTag(tag: string | null | undefined): TagParts | null {
  if (typeof tag !== "string") return null;
  const [first = "", ...rest] = tag.trim().split(/[-_]/);
  const language = first.toLowerCase();
  if (!LANGUAGE.test(language)) return null;
  const region = rest.map((part) => part.toUpperCase()).find((part) => REGION.test(part));
  return region ? { language, region } : { language };
}

/** The shipped tag the request resolves to, or `fallback` (the catalog of record). */
export function resolveLocale(
  requested: string | null | undefined,
  shipped: readonly string[],
  fallback: string,
): string {
  const wanted = parseTag(requested);
  if (!wanted) return fallback;
  const candidates = shipped
    .map((tag) => ({ tag, parts: parseTag(tag) }))
    .filter((c) => c.parts?.language === wanted.language);
  const exact = candidates.find((c) => c.parts?.region === wanted.region);
  return (exact ?? candidates[0])?.tag ?? fallback;
}

/** The text of a key: placeholders filled, the plural form chosen, the catalog of record as the fallback, the key as the last resort. */

export type Translate<K extends string = string> = (key: K, args?: Args) => string;

const PLACEHOLDER = /\{([a-z][a-z0-9-]*)\}/g;

// A whole number reads the same in every language; a fraction takes the language's decimal mark.
function shown(value: string | number, tag: string | undefined): string {
  if (typeof value === "string" || tag === undefined || Number.isInteger(value)) {
    return String(value);
  }
  return new Intl.NumberFormat(tag, { maximumFractionDigits: 20, useGrouping: false }).format(
    value,
  );
}

/** Replaces `{name}` with the argument of that name, a number as the language `tag` writes it; a
 *  placeholder without one stays as written. */
export function fill(text: string, args: Args, tag?: string): string {
  return text.replace(PLACEHOLDER, (match, name: string) =>
    name in args ? shown(args[name] as string | number, tag) : match,
  );
}

/** The sentence for a count: an exact form, else the category's, else `other`. */
export function selectForm(forms: PluralForms, count: number, category: PluralCategory): string {
  return forms[`=${count}`] ?? forms[category] ?? forms.other;
}

/** The text of a key in one catalog; undefined when the catalog lacks the key. */
export function render<K extends string>(
  catalog: Catalog<K>,
  key: K,
  args: Args = {},
): string | undefined {
  const message = catalog.messages[key];
  if (message === undefined) return undefined;
  if (typeof message === "string") return fill(message, args, catalog.tag);
  const count = Number(args.count);
  const forms = message.cardinal ?? message.ordinal;
  const category = message.cardinal ? catalog.rules.cardinal(count) : catalog.rules.ordinal(count);
  return fill(selectForm(forms, count, category), args, catalog.tag);
}

/** A translate function over `catalog`, falling back to the catalog of record and then to the key. */
export function translator<K extends string>(
  catalog: Catalog<K>,
  fallback: Catalog<K> = catalog,
): Translate<K> {
  return (key, args) => render(catalog, key, args) ?? render(fallback, key, args) ?? key;
}

/**
 * The catalogs of `first` with the messages of `second` added, tag by tag: how an edition joins
 * the reasons, the views and its own texts. A tag only `second` has is left out.
 */
export function joinCatalogs<A extends string, B extends string>(
  first: readonly Catalog<A>[],
  second: readonly Catalog<B>[],
): Catalog<A | B>[] {
  return first.map((catalog) => {
    const more = second.find((other) => other.tag === catalog.tag);
    const messages = { ...catalog.messages, ...more?.messages } as Catalog<A | B>["messages"];
    return { tag: catalog.tag, rules: catalog.rules, messages };
  });
}
