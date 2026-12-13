import { createStore, type Store } from "../index";

// How the cards are laid out. The mapping from the declared settings is defensive: they are the
// only source of the options.

export type CardMode = "stack" | "list" | "grid";
export type GridSize = 2 | 3 | 4 | 6;
export type TextPosition = "beside" | "below";
/** Which of the game's pictures a card shows, or the icon of its kind. */
export type Picture = "icon" | "cover" | "banner" | "kind";
/** `native` draws the cards on the client's own overlay surface; `clean` flat, as QuickLayer's. */
export type Appearance = "native" | "clean";

export interface DisplayOptions {
  readonly showCards: boolean;
  readonly mode: CardMode;
  readonly gridSize: GridSize;
  readonly gridText: TextPosition;
  readonly icons: boolean;
  /** The picture stacked and in the list. */
  readonly picture: Picture;
  readonly gridPicture: Picture;
  readonly appearance: Appearance;
}

export const CARD_MODES: readonly CardMode[] = ["stack", "list", "grid"];
export const GRID_SIZES: readonly GridSize[] = [2, 3, 4, 6];
const TEXT_POSITIONS: readonly TextPosition[] = ["beside", "below"];
const PICTURES: readonly Picture[] = ["icon", "cover", "banner", "kind"];
/** The looks the cards come in, the default first. */
export const APPEARANCES: readonly Appearance[] = ["native", "clean"];

export const DEFAULT_DISPLAY: DisplayOptions = {
  showCards: true,
  mode: "stack",
  gridSize: 4,
  gridText: "below",
  icons: true,
  picture: "icon",
  gridPicture: "cover",
  appearance: "native",
};

/** Most blocks on one row of the grid; from one more on, the blocks take two rows. */
export const GRID_ROW_MAX = 3;

/**
 * Rows and columns of the grid for the cards it shows, whatever its size: one row up to three
 * cards, two rows from four (2+2, 3+2, 3+3).
 */
export function gridShape(count: number): { rows: number; columns: number } {
  const shown = Math.max(1, Math.floor(count));
  const rows = shown > GRID_ROW_MAX ? 2 : 1;
  return { rows, columns: Math.ceil(shown / rows) };
}

export const MAX_CARDS = 6;

export function capacity(options: DisplayOptions): number {
  return options.mode === "grid" ? options.gridSize : MAX_CARDS;
}

/** In the stack and the list, from this many shown cards on they are dense (one-line reasons). */
export const DENSE_FROM = 4;

/** Whether the shown cards are dense: four to six in the stack or the list; never in the grid. */
export function isDense(options: DisplayOptions, shown: number): boolean {
  return options.mode !== "grid" && shown >= DENSE_FROM;
}

function oneOf<T>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** A number, or a text that reads as one (a settings store may keep select values as text). */
function numeric(value: unknown): unknown {
  return typeof value === "string" && value.trim() !== "" ? Number(value) : value;
}

/** Declared settings → display options, ignoring values outside their sets. A look the edition
 *  imposes wins over the one chosen in the settings. */
export function displayOptions(
  values: Readonly<Record<string, unknown>>,
  imposed?: Appearance,
): DisplayOptions {
  return {
    showCards: values.showCards !== false,
    mode: oneOf(CARD_MODES, values.cardMode, DEFAULT_DISPLAY.mode),
    gridSize: oneOf(GRID_SIZES, numeric(values.gridSize), DEFAULT_DISPLAY.gridSize),
    gridText: oneOf(TEXT_POSITIONS, values.gridText, DEFAULT_DISPLAY.gridText),
    icons: values.showIcons !== false,
    picture: oneOf(PICTURES, values.cardPicture, DEFAULT_DISPLAY.picture),
    gridPicture: oneOf(PICTURES, values.gridPicture, DEFAULT_DISPLAY.gridPicture),
    appearance: imposed ?? oneOf(APPEARANCES, values.appearance, DEFAULT_DISPLAY.appearance),
  };
}

// The options in effect as an observable. The declared settings are the only source.

export interface DisplayState {
  /** The options in effect: the declared ones, as the defensive mapping reads them. */
  readonly options: DisplayOptions;
}

export interface Display {
  readonly state: Store<DisplayState>;
  updateDeclared(next: DisplayOptions): void;
  dispose(): void;
}

export interface DisplayConfig {
  readonly declared: DisplayOptions;
}

const same = (a: DisplayOptions, b: DisplayOptions) =>
  a.showCards === b.showCards &&
  a.mode === b.mode &&
  a.gridSize === b.gridSize &&
  a.gridText === b.gridText &&
  a.icons === b.icons &&
  a.picture === b.picture &&
  a.gridPicture === b.gridPicture &&
  a.appearance === b.appearance;

export function createDisplay(config: DisplayConfig): Display {
  let disposed = false;
  const state = createStore<DisplayState>({ options: config.declared });
  return {
    state,
    updateDeclared(next) {
      if (disposed || same(next, state.get().options)) return;
      state.set({ options: next });
    },
    dispose() {
      disposed = true;
      state.clear();
    },
  };
}
