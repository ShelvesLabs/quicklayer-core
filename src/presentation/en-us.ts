// The views' English texts: every key exists here, and it is the final fallback.
import messages from "../../texts/views/en-US.json";
import { type CompleteCatalog, intlRules } from "../index";

/** The keys of the views' own texts. */
export type ViewKey = keyof typeof messages;

/** The views' texts in English, complete: the catalog of record. */
export const VIEWS_EN_US: CompleteCatalog<ViewKey> = {
  tag: "en-US",
  rules: /* @__PURE__ */ intlRules("en-US"),
  messages,
};
