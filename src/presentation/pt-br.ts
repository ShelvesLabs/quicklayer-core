import messages from "../../texts/views/pt-BR.json";
import { type CompleteCatalog, intlRules } from "../index";
import type { ViewKey } from "./en-us";

export const VIEWS_PT_BR: CompleteCatalog<ViewKey> = {
  tag: "pt-BR",
  rules: /* @__PURE__ */ intlRules("pt-BR"),
  messages,
};
