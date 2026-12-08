import type { CompleteCatalog, Message, PluralForms } from "../src/index";

const forms = (message: Message): PluralForms | null =>
  typeof message === "string" ? null : (message.cardinal ?? message.ordinal);

/** Every text of a message: the text itself, or each of its forms. */
export const texts = (message: Message): string[] =>
  typeof message === "string"
    ? [message]
    : Object.values(forms(message) ?? {}).filter((text): text is string => text !== undefined);

const placeholders = (message: Message): Set<string> =>
  new Set(
    texts(message).flatMap((text) => [...text.matchAll(/\{([a-z0-9-]+)\}/g)].map((m) => m[1])),
  );

/** A plural message lacks `other`, or a cardinal one lacks `one`. */
function lacksForms(message: Message): boolean {
  if (typeof message === "string") return false;
  const shape = forms(message);
  return !shape?.other || (message.cardinal !== undefined && !shape.one);
}

/** What one message lacks against the record's: its kind, its plural forms, its placeholders. */
function messageProblems(record: Message, message: Message | undefined): string[] {
  if (message === undefined) return ["missing"];
  if (typeof message !== typeof record) return ["kind"];
  const extra = [...placeholders(message)].filter((name) => !placeholders(record).has(name));
  return [...(lacksForms(message) ? ["forms"] : []), ...extra.map((name) => `{${name}}`)];
}

/** `tag key problem` for every way a catalog differs from the catalog of record. */
export function catalogProblems<K extends string>(
  record: CompleteCatalog<K>,
  catalogs: readonly CompleteCatalog<K>[],
): string[] {
  const keys = Object.keys(record.messages) as K[];
  return catalogs.flatMap((catalog) => [
    ...Object.keys(catalog.messages)
      .filter((key) => !(key in record.messages))
      .map((key) => `${catalog.tag} ${key} extra`),
    ...keys.flatMap((key) =>
      messageProblems(record.messages[key], catalog.messages[key]).map(
        (problem) => `${catalog.tag} ${key} ${problem}`,
      ),
    ),
  ]);
}
