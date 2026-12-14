import messages from "../../texts/views/pt-BR.json";
import { type CompleteCatalog, intlRules } from "../index";
import type { ViewKey } from "./en-us";

/** The views' texts in Brazilian Portuguese. */
export const VIEWS_PT_BR: CompleteCatalog<ViewKey> = {
  tag: "pt-BR",
  rules: /* @__PURE__ */ intlRules("pt-BR"),
  messages,
};
