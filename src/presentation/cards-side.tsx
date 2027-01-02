// The cards at the side of the Quick Access, where the controller reaches them from any of its tabs
// and comes back. Who draws there is the edition's port; without one, or while it draws nothing,
// the cards stay where the edition already draws them.
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { createStore, type Store } from "../index";
import { useStore } from "./hooks";

/**
 * What the side draws, and where.
 * @since 0.3.0
 */
export interface CardsSideArea {
  /** The edition's element for the cards, already in the page. */
  readonly element: Element;
  /** The cards. */
  readonly node: ReactElement;
}

/**
 * The left side of the Quick Access, as the edition binds it.
 * @since 0.3.0
 */
export interface CardsSidePort {
  /** Draws the area while the menu is open, in place of the one before; null takes it away. */
  draw(area: CardsSideArea | null): void;
  /** Takes the focus to the cards; false when it did not go. */
  enter(): boolean;
  /** Gives the focus back to where it was in the menu; false when it did not move. */
  back(): boolean;
}

/**
 * The focus of the cards drawn apart, as the edition tells and moves it: the menu may be in another
 * window, where nothing of the cards hears it.
 * @since 0.3.0
 */
export interface CardsApartFocus {
  /** Whether the controller's focus is on them: an element can stay the active one of its window
   *  with the controller in another. */
  isHeld(): boolean;
  /** Whether the menu is open and nothing has the controller's focus. */
  isLost(): boolean;
  /** Gives it to the menu, when the cards at the side cannot take it. */
  giveBack(): void;
  /** Hears the menu being used; answers the remover. */
  onMenuUsed(listener: () => void): () => void;
}

/** What {@link CardsSide.Place} draws. */
export interface CardsSidePlaceProps {
  /** The cards at the side. */
  readonly cards: ReactElement;
  /** The cards as the edition draws them without the side. */
  readonly apart: ReactNode;
  /** With it, the focus the cards apart have goes with them to the side. */
  readonly focus?: CardsApartFocus;
}

/**
 * The cards at the side, shared by what draws them and the way back.
 * @since 0.3.0
 */
export interface CardsSide {
  /** Whether the side draws the cards now. */
  readonly state: Store<{ readonly joined: boolean }>;
  /** Draws the cards at the side, or apart when the side does not take them. */
  Place(props: CardsSidePlaceProps): ReactNode;
  /** Gives the focus back to the menu; false when it did not move. */
  leave(): boolean;
}

// How late the side may be before the cards are drawn apart: drawn there first, they would come, go
// and come again as the menu opens.
const LATE_MS = 250;

const FILL = { position: "absolute", inset: 0 } as const;

const InSide = /* @__PURE__ */ createContext<(() => void) | null>(null);

/** At the side, what the cards call once they are drawn, or will not be; null elsewhere. */
export const useSideArrival = (): (() => void) | null => useContext(InSide);

/**
 * Whether what calls it is drawn at the side.
 * @since 0.3.0
 */
export const useInCardsSide = (): boolean => useContext(InSide) !== null;

/**
 * The cards at the side the port gives; without a port they are always drawn apart.
 * @since 0.3.0
 */
export function createCardsSide(port?: CardsSidePort): CardsSide {
  const state = createStore({ joined: false });
  // After a side that did not come, the next cards are drawn apart at once.
  let missed = false;
  // The cards drawn apart go as the side takes them, and the focus they had would go too. Those at
  // the side can take it only once they know their space, and only while nothing else took it.
  let apartFocus: CardsApartFocus | undefined;
  let forget: (() => void) | null = null;

  const drop = () => {
    forget?.();
    forget = null;
  };

  // The menu was used, or the cards went, before they could take the focus. What the client does of
  // a press comes first; a focus still nowhere after it goes to the menu.
  const giveUp = () => {
    if (!forget) return;
    drop();
    setTimeout(() => {
      if (apartFocus?.isLost()) apartFocus.giveBack();
    });
  };

  const follow = () => {
    if (apartFocus?.isHeld()) forget = apartFocus.onMenuUsed(giveUp);
  };

  const arrived = () => {
    if (!forget) return;
    drop();
    if (!port?.enter()) apartFocus?.giveBack();
  };

  function Joined(props: { readonly children: ReactNode }) {
    useLayoutEffect(() => {
      missed = false;
      follow();
      state.set({ joined: true });
      return () => {
        giveUp();
        state.set({ joined: false });
      };
    }, []);
    return <InSide.Provider value={arrived}>{props.children}</InSide.Provider>;
  }

  function useApart(): boolean {
    const { joined } = useStore(state);
    const [late, setLate] = useState(missed);
    useEffect(() => {
      if (joined) return setLate(false);
      const timer = setTimeout(() => {
        missed = true;
        setLate(true);
      }, LATE_MS);
      return () => clearTimeout(timer);
    }, [joined]);
    return late && !joined;
  }

  function Placed(props: CardsSidePlaceProps & { readonly side: CardsSidePort }) {
    const { side, cards } = props;
    const [element, setElement] = useState<Element | null>(null);
    const apart = useApart();
    useLayoutEffect(() => {
      if (element) side.draw({ element, node: <Joined>{cards}</Joined> });
    }, [side, element, cards]);
    useLayoutEffect(() => () => side.draw(null), [side]);
    useLayoutEffect(() => {
      apartFocus = props.focus;
    }, [props.focus]);
    return (
      <>
        <div ref={setElement} style={FILL} />
        {apart && props.apart}
      </>
    );
  }

  return {
    state,
    Place: (props) => (port ? <Placed {...props} side={port} /> : props.apart),
    leave: () => port?.back() ?? false,
  };
}
