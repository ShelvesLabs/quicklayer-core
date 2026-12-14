// The texts the views draw: the reasons of the cards and the views' own, joined per language.
import {
  joinCatalogs,
  REASON_CATALOGS,
  REASONS_EN_US,
  type ReasonKey,
  type Translate,
  translator,
} from "../index";
import { VIEWS_EN_US, type ViewKey } from "./en-us";
import { VIEWS_PT_BR } from "./pt-br";

/** Every key the views can ask for: the reasons' and the views' own. */
export type PresentationKey = ReasonKey | ViewKey;

/** The views' texts in every shipped language, the catalog of record first. */
export const VIEW_CATALOGS = [VIEWS_EN_US, VIEWS_PT_BR] as const;

/** The reasons and the views' texts per language: what an edition joins its own texts to. */
export const CATALOGS = /* @__PURE__ */ joinCatalogs(REASON_CATALOGS, VIEW_CATALOGS);

/** The views' English: their texts when no translator is given. Built from the English catalogs
 *  alone, so a bundle that only draws keeps no other language. */
export const viewsInEnglish: Translate<PresentationKey> = /* @__PURE__ */ translator(
  /* @__PURE__ */ joinCatalogs([REASONS_EN_US], [VIEWS_EN_US])[0],
);
