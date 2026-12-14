// The reasons' English texts: every key exists here, and it is the final fallback.
import messages from "../../texts/reasons/en-US.json";
import { type CompleteCatalog, intlRules } from "../i18n/translate";

/** The keys of a card's reason texts. */
export type ReasonKey = keyof typeof messages;

/** The reason texts in English, complete: the catalog of record. */
export const REASONS_EN_US: CompleteCatalog<ReasonKey> = {
  tag: "en-US",
  rules: /* @__PURE__ */ intlRules("en-US"),
  messages,
};
