// The title over the panel in a tab of QuickLayer's own, sized and placed like the client's own
// tab titles.
import { ShPanelTitle } from "@shelveslabs/ui";

/**
 * The product's name on one line, for the place above the panel in a tab of QuickLayer's own.
 * Draw it inside the edition's `ShProvider`, as the panel is.
 */
export function PanelTitle(props: { readonly name: string }) {
  return <ShPanelTitle title={props.name} />;
}
