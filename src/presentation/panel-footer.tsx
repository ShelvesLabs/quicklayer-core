// The panel's footer: the product's name and version at the end, small and faint, where a user
// looks for them.
import type { Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { IN, tokens } from "./theme";

/**
 * The footer's spacing, size and colour.
 * @since 0.2.0
 */
export const FOOTER_CSS = `${tokens(`
--ql-version-pad:6px var(--ql-pad-x) 8px;
--ql-version-size:var(--ql-fs-xs);
--ql-version-color:var(--ql-text-faint);
`)}
${IN} .ql-version{padding:var(--ql-version-pad);font-size:var(--ql-version-size);color:var(--ql-version-color);text-align:center}
`;

/**
 * The product's name and the installed version, on one centred line; nothing without a version.
 * @since 0.2.0
 */
export function PanelFooter(props: {
  readonly name: string;
  readonly version?: string;
  readonly t: TranslateOf<PresentationKey>;
}) {
  if (!props.version) return null;
  return (
    <div className="ql-version">
      <style>{FOOTER_CSS}</style>
      {props.t("panel.version", { name: props.name, version: props.version })}
    </div>
  );
}
