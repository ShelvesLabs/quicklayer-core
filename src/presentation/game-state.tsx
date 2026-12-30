// A game's state, which the user alone gives: the choice at the top of its detail and the tag
// beside its name in a period's games.
import { ShDropdownChip, ShTag } from "@shelveslabs/ui";
import {
  GAME_STATES,
  type GameState,
  type NotesView,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";

type Translate = TranslateOf<PresentationKey>;

const NAMES: Record<GameState, PresentationKey> = {
  playing: "stats.state.playing",
  finished: "stats.state.finished",
  paused: "stats.state.paused",
  wanted: "stats.state.wanted",
};

const TONES = { playing: "accent", finished: "ok", paused: "warning", wanted: "info" } as const;

/** Whose states and notes the page shows: the one account it counts, else the one signed in,
 *  else no account's. */
export const notesAccount = (shown: string | null | undefined, signedIn: string | null) =>
  shown ?? signedIn ?? undefined;

/** The state a game has for an account, or for none. */
export const stateOf = (notes: NotesView | undefined, appId: number, account?: string) =>
  notes?.states.find((given) => given.appId === appId && given.account === account)?.state;

/** A game's name, with its state's tag when it has one. */
export function GameName(props: { name?: string; state?: GameState; t: Translate }) {
  const { name, state, t } = props;
  if (!state) return name;
  return (
    <span className="ql-name">
      {name}
      <ShTag tone={TONES[state]} label={t(NAMES[state])} />
    </span>
  );
}

const NO_STATE = "";

interface ChoiceProps {
  readonly state?: GameState;
  /** Called with the state chosen, null for none. */
  readonly onChange: (state: GameState | null) => void;
  readonly t: Translate;
}

/** The choice of a game's state, none being the last option. */
export function StateChoice({ state, onChange, t }: ChoiceProps) {
  const label = t("stats.state.label");
  return (
    <ShDropdownChip<GameState | typeof NO_STATE>
      label={label}
      menuTitle={label}
      options={[
        ...GAME_STATES.map((value) => ({ value, label: t(NAMES[value]) })),
        { value: NO_STATE, label: t("stats.state.none") },
      ]}
      value={state ?? NO_STATE}
      onChange={(next) => onChange(next || null)}
    />
  );
}
