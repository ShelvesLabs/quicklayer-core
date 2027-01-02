// A button held since before the focus came in: what brought the focus to the cards would also act
// on the card it stopped at. Up and down only move it, and go on along the side.
import type { ButtonCodesPort, HostUiPort } from "@shelveslabs/ui";
import { SECOND, systemClock } from "../index";

// The client tells a press by both, each repeat marked.
const PRESSES = ["vgp_onbuttondown", "vgp_ondirection"] as const;
// A repeat this long after the last press heard is not taken for the same hold.
const LAPSE = SECOND;
const MOVES = ["DIR_UP", "DIR_DOWN"] as const;

interface Press {
  readonly button?: number;
  readonly is_repeat?: boolean;
}

// An unconfirmed number stands for the way only where no button is known to have it.
function isMove(button: number | undefined, { focus }: HostUiPort): boolean {
  const known = (focus?.buttonCodes ?? {}) as ButtonCodesPort;
  const others = (focus?.unconfirmedCodes ?? {}) as ButtonCodesPort;
  const codes = Object.values(known).includes(button) ? known : others;
  return button !== undefined && MOVES.some((name) => codes[name] === button);
}

/** Keeps from an element the repeats of a button that was not pressed in it, but for up and down;
 *  answers the remover. The presses alone tell it: a window without the system's focus hears no
 *  focus come in. The port is read at each press. */
export function leaveOutHeld(element: HTMLElement, port: () => HostUiPort): () => void {
  let last: number | undefined;
  let at = Number.NEGATIVE_INFINITY;
  const isHeldHere = (button: number | undefined, now: number) =>
    button === last && now - at < LAPSE;
  const goesOn = ({ button, is_repeat }: Press, now: number) =>
    !is_repeat || isHeldHere(button, now) || isMove(button, port());
  const pressed = (event: Event) => {
    const press = (event as CustomEvent<Press | null>).detail ?? {};
    const now = systemClock.mono();
    if (goesOn(press, now)) {
      last = press.button;
      at = now;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  for (const name of PRESSES) element.addEventListener(name, pressed, true);
  return () => {
    for (const name of PRESSES) element.removeEventListener(name, pressed, true);
  };
}
