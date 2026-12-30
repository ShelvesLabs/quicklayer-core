import { createStore, type Store } from "../index";

// How the cards are laid out. The mapping from the declared settings is defensive: they are the
// only source of the options.

/** How the cards are arranged: stacked, as a list, as a grid, or as a panel as tall as the area. */
export type CardMode = "stack" | "list" | "grid" | "panel";
/** How many blocks the grid shows. */
export type GridSize = 2 | 3 | 4 | 6;
/** Where a grid block's text sits. */
export type TextPosition = "beside" | "below";
/** Which of the game's pictures a card shows, or the icon of its kind. */
export type Picture = "icon" | "cover" | "banner" | "kind";
/** `native` draws the cards on the client's own overlay surface; `clean` flat, as QuickLayer's. */
export type Appearance = "native" | "clean";

/** How the cards are laid out and drawn. */
export interface DisplayOptions {
  /** Whether the cards are shown at all. */
  readonly showCards: boolean;
  /** The arrangement. */
  readonly mode: CardMode;
  /** Blocks in the grid. */
  readonly gridSize: GridSize;
  /** Where the grid's text sits. */
  readonly gridText: TextPosition;
  /** Whether the cards carry pictures. */
  readonly icons: boolean;
  /** The picture stacked. */
  readonly picture: Picture;
  /** The picture in the list. */
  readonly listPicture: Picture;
  /** The picture in the grid. */
  readonly gridPicture: Picture;
  /**
   * The picture in the panel.
   * @since 0.3.0
   */
  readonly panelPicture: Picture;
  /** The look of the cards. */
  readonly appearance: Appearance;
}

/** Every arrangement. */
export const CARD_MODES: readonly CardMode[] = ["stack", "list", "grid", "panel"];
/** Every grid size. */
export const GRID_SIZES: readonly GridSize[] = [2, 3, 4, 6];
const TEXT_POSITIONS: readonly TextPosition[] = ["beside", "below"];
const PICTURES: readonly Picture[] = ["icon", "cover", "banner", "kind"];
/** The looks the cards come in, the default first. */
export const APPEARANCES: readonly Appearance[] = ["native", "clean"];

/** The options used until the settings say otherwise. */
export const DEFAULT_DISPLAY: DisplayOptions = {
  showCards: true,
  mode: "stack",
  gridSize: 4,
  gridText: "below",
  icons: true,
  picture: "icon",
  listPicture: "icon",
  gridPicture: "cover",
  panelPicture: "icon",
  appearance: "native",
};

/** The most cards any arrangement shows. */
export const MAX_CARDS = 6;

/** How many cards the arrangement shows: the grid's size, else `MAX_CARDS`. */
export function capacity(options: DisplayOptions): number {
  return options.mode === "grid" ? options.gridSize : MAX_CARDS;
}

/** Outside the grid, from this many shown cards on they are dense (one-line reasons). */
export const DENSE_FROM = 4;

/** Whether the shown cards are dense: four to six in any mode but the grid. */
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
    listPicture: oneOf(PICTURES, values.listPicture, DEFAULT_DISPLAY.listPicture),
    gridPicture: oneOf(PICTURES, values.gridPicture, DEFAULT_DISPLAY.gridPicture),
    panelPicture: oneOf(PICTURES, values.panelPicture, DEFAULT_DISPLAY.panelPicture),
    appearance: imposed ?? oneOf(APPEARANCES, values.appearance, DEFAULT_DISPLAY.appearance),
  };
}

// The options in effect as an observable. The declared settings are the only source.

/** The options in force. */
export interface DisplayState {
  /** The options in effect: the declared ones, as the defensive mapping reads them. */
  readonly options: DisplayOptions;
}

/** The display options as an observable. */
export interface Display {
  /** The options in force; changes when the declared ones do. */
  readonly state: Store<DisplayState>;
  /** Sets new options; nothing changes when they equal the current ones. */
  updateDeclared(next: DisplayOptions): void;
  /** Drops the listeners and ignores later updates. */
  dispose(): void;
}

/** What `createDisplay` needs. */
export interface DisplayConfig {
  /** The options to start with, from `displayOptions`. */
  readonly declared: DisplayOptions;
}

const KEYS = Object.keys(DEFAULT_DISPLAY) as (keyof DisplayOptions)[];

const same = (a: DisplayOptions, b: DisplayOptions) => KEYS.every((key) => a[key] === b[key]);

/**
 * Builds the display options holder.
 * @example
 * const display = createDisplay({ declared: displayOptions(settings.get()) });
 * display.updateDeclared(displayOptions(next));
 */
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
