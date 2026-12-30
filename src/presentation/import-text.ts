// How the import's page says why something is not read, not stored or left out.
import {
  type HistoryImporter,
  type ImportOutcome,
  MAX_PLAN_ITEMS,
  type StoreRefusal,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import type { Unread } from "./import-source";

type Translate = TranslateOf<PresentationKey>;

/** Something that did not go as asked. */
export interface Said {
  readonly title: string;
  readonly body: string;
}

const READ: Readonly<Partial<Record<string, PresentationKey>>> = {
  "too-large": "import.refused.too-large",
  "not-this-source": "import.refused.not-this-source",
  "unknown-version": "import.refused.unknown-version",
  damaged: "import.refused.damaged",
  "too-many": "import.refused.too-many",
  unsettled: "import.refused.unsettled",
  "in-use": "import.refused.in-use",
  missing: "import.refused.missing",
  unreadable: "import.refused.unreadable",
  unsafe: "import.refused.damaged",
  "no-room": "import.refused.no-room",
  unsupported: "import.refused.unsupported",
};

const zips = ({ endings }: HistoryImporter) => endings.includes(".zip");

function readKey({ refused, importer, other }: Unread): PresentationKey {
  if (other) return "import.refused.of-another";
  if (refused === "not-this-source" && zips(importer)) return "import.refused.not-this-source-zip";
  // An edition may have a reason this version has no sentence for.
  return READ[refused] ?? "import.refused.failed";
}

/** Why a file was not read. */
export function unreadText(unread: Unread, t: Translate, tag: string): Said {
  const names = {
    name: unread.importer.name,
    other: unread.other?.name ?? "",
    most: new Intl.NumberFormat(tag).format(MAX_PLAN_ITEMS),
  };
  return { title: t("import.refused.title"), body: t(readKey(unread), names) };
}

/** A fault that stopped an import where it was. */
export const failedText = (t: Translate): Said => ({
  title: t("import.refused.title"),
  body: t("import.refused.failed"),
});

type StoredNothing = StoreRefusal | Extract<ImportOutcome, string> | "not-ready" | "threw";

const STORE: Readonly<Partial<Record<StoredNothing, PresentationKey>>> = {
  "not-ready": "import.refused.not-ready",
  "zone-not-kept": "import.refused.zone-not-kept",
  "read-only": "import.refused.read-only",
  "no-restore-point": "import.unsaved.title",
};

/** Why nothing was stored. */
export const notStoredText = (reason: StoredNothing, t: Translate): Said => ({
  title: t("import.refused.stored"),
  body: t(STORE[reason] ?? "import.refused.not-stored"),
});

/** A time zone as the language calls it, with its city: two zones may have one name. */
export function zoneText(timeZone: string, tag: string): string {
  const parts = new Intl.DateTimeFormat(tag, {
    timeZone,
    timeZoneName: "longGeneric",
  }).formatToParts();
  const name = parts.find(({ type }) => type === "timeZoneName")?.value ?? timeZone;
  const [, ...place] = timeZone.split("/");
  const city = place.at(-1)?.replaceAll("_", " ");
  return city ? `${name} (${city})` : name;
}
