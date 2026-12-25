// A tab of QuickLayer's own, as far as every edition agrees: the switch that asks for it and
// whether the settings ask now. The edition shows the tab and takes it away; where it goes in the
// client is the edition's.
import type { ShSettingsPort } from "@shelveslabs/ui";

/**
 * The switch that asks for a tab of QuickLayer's own; off until the user turns it on.
 * @since 0.3.0
 */
export const OWN_TAB_SWITCH = "ownTab";

/**
 * Whether the settings ask for the own tab.
 * @since 0.3.0
 */
export function ownTabAsked(values: Readonly<Record<string, unknown>>): boolean {
  return values[OWN_TAB_SWITCH] === true;
}

/**
 * Follows the own tab's switch. `turn` hears true when the settings come to ask for the tab, at
 * once when they already do, and false when they stop, never the same answer twice in a row. The
 * function it returns stops following the settings and, if the tab was asked, tells `turn` false
 * one last time.
 * @since 0.3.0
 * @example
 * const stop = followOwnTab(settings.port, (asked) => {
 *   if (asked) tab.show(content());
 *   else tab.remove();
 * });
 */
export function followOwnTab(
  settings: Pick<ShSettingsPort, "get" | "subscribe">,
  turn: (asked: boolean) => void,
): () => void {
  let asked = false;
  const follow = (now: boolean) => {
    if (now === asked) return;
    asked = now;
    turn(now);
  };
  const read = () => follow(ownTabAsked(settings.get()));
  read();
  const stop = settings.subscribe(read);
  return () => {
    stop();
    follow(false);
  };
}
