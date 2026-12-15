// The title over the panel in a tab of QuickLayer's own, sized and placed like the client's own
// tab titles.
import { IN, tokens } from "./theme";

/** The title's size and spacing. */
export const TITLE_CSS = `${tokens(`
--ql-title-pad:4px 16px;
--ql-title-size:18px;
--ql-title-weight:700;
`)}
${IN} .ql-title-row{display:flex;align-items:center;min-width:0;padding:var(--ql-title-pad);font-size:var(--ql-title-size);font-weight:var(--ql-title-weight)}
${IN} .ql-title-row__name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

/**
 * The product's name on one line, for the place above the panel in a tab of QuickLayer's own.
 * Draw it inside the edition's `ShProvider`, as the panel is.
 */
export function PanelTitle(props: { readonly name: string }) {
  return (
    <div className="ql-title-row">
      <style>{TITLE_CSS}</style>
      <span className="ql-title-row__name">{props.name}</span>
    </div>
  );
}
