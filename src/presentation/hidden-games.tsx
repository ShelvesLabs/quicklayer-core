// The games the user left out of the cards, each on a row of the Cards section that brings it
// back. The list is a declared setting, so it goes with the settings in a full backup.
import { ShButton, type ShSettingsPort, ShRow } from "@shelveslabs/ui";
import { HIDDEN_GAMES, hiddenGames, type Translate as TranslateOf, withHidden } from "../index";
import type { PresentationKey } from "./catalogs";
import { useNames, useSettingsValues } from "./hooks";
import { type GameNames, gameName } from "./names";

type Translate = TranslateOf<PresentationKey>;

/** Leaves a game out of the cards, or brings it back, through the declared settings. */
export function hideGame(
  port: Pick<ShSettingsPort, "get" | "set">,
  appId: number,
  hidden = true,
): void {
  port.set(HIDDEN_GAMES, withHidden(port.get(), appId, hidden));
}

/** One row per hidden game, with the way to show it again. */
export function HiddenGames(props: {
  settings: { readonly port: ShSettingsPort; readonly writable: boolean };
  names?: GameNames;
  t: Translate;
}) {
  const { settings, t } = props;
  const values = useSettingsValues(settings.port);
  const names = useNames(props.names);
  return hiddenGames(values).map((appId) => (
    <ShRow
      key={appId}
      label={gameName({ appId }, t, names)}
      description={t("panel.hidden.description")}
      after={
        <ShButton
          disabled={!settings.writable}
          onActivate={() => hideGame(settings.port, appId, false)}
        >
          {t("panel.hidden.show")}
        </ShButton>
      }
    />
  ));
}
