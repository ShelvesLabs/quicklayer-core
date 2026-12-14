// Zero is `one` in Portuguese, so the texts that read oddly with it carry an exact `=0` form.
import messages from "../../texts/reasons/pt-BR.json";
import { type CompleteCatalog, intlRules } from "../i18n/translate";
import type { ReasonKey } from "./en-us";

/** The reason texts in Brazilian Portuguese. */
export const REASONS_PT_BR: CompleteCatalog<ReasonKey> = {
  tag: "pt-BR",
  rules: /* @__PURE__ */ intlRules("pt-BR"),
  messages,
};
