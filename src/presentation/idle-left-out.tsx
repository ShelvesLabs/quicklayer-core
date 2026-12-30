// The choice, on a game's page, to count only its time with input. The list is a declared setting,
// so it goes with the settings in a full backup; it applies to the sessions built from then on.
import { type ShSettingsPort, ShToggleRow } from "@shelveslabs/ui";
import {
  IDLE_LEFT_OUT,
  idleLeftOut,
  type Translate as TranslateOf,
  withIdleLeftOut,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues } from "./hooks";

type Translate = TranslateOf<PresentationKey>;

/** Counts only the time with input of a game, or all of it again. */
export function leaveOutIdle(
  port: Pick<ShSettingsPort, "get" | "set">,
  appId: number,
  leftOut: boolean,
): void {
  port.set(IDLE_LEFT_OUT, withIdleLeftOut(port.get(), appId, leftOut));
}

/** The switch for one game. */
export function IdleLeftOutRow(props: {
  settings: { readonly port: ShSettingsPort; readonly writable: boolean };
  appId: number;
  t: Translate;
}) {
  const { settings, appId, t } = props;
  const values = useSettingsValues(settings.port);
  return (
    <ShToggleRow
      label={t("stats.detail.idle-left-out")}
      description={t("stats.detail.idle-left-out-description")}
      checked={idleLeftOut(values).includes(appId)}
      disabled={!settings.writable}
      onChange={(on) => leaveOutIdle(settings.port, appId, on)}
    />
  );
}
