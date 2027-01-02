// What the save reading and Reentry both go by.
import type { SessionStart } from "@open-gaming-tools/game-progress";
import type { ShSettingsPort } from "@shelveslabs/ui";
import { SAVES_ACCEPTED, SAVES_SWITCH } from "./saves";
import { SAVES_SECTION } from "./settings";

type Settings = Pick<ShSettingsPort, "get">;

const defaultOf = (id: string) => SAVES_SECTION.fields.find((field) => field.id === id)?.default;

/** The days chosen in the setting `id`; its default where the edition's settings hold none yet. */
export const daysOf = (settings: Settings, id: string) =>
  Number(settings.get()[id] ?? defaultOf(id));

/** Whether the user turned the save reading on and accepted what it reads. */
export function savesAreOn(settings: Settings): boolean {
  const values = settings.get();
  return values[SAVES_SWITCH] === true && values[SAVES_ACCEPTED] === true;
}

/** Whether a later look can tell a save of the session: a first one that stopped before the end may
 *  have missed the saves the next finds. */
export const canCompare = (
  look: (Pick<SessionStart, "tracking"> & Partial<Pick<SessionStart, "complete">>) | undefined,
): boolean => look?.tracking === true && look.complete !== false;
