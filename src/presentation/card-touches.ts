const TAP_SLOP = 10;

function findScroller(from: Element, root: Element): Element | null {
  for (let at: Element | null = from; at && root.contains(at); at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(overflowY)) return at;
  }
  return null;
}

// An SVG drawing has no click of its own.
function click(target: Element | null): void {
  let at = target;
  while (at && !("click" in at)) at = at.parentElement;
  (at as HTMLElement | null)?.click();
}

interface Touch {
  readonly id: number;
  readonly target: Element;
  readonly x: number;
  readonly y: number;
  lastY: number;
  isDrag: boolean;
}

/** Taps and scrolls the cards without the client giving the focus to their window: it would leave
 *  the menu's tabs out of the controller's reach. Answers the remover. */
export function handleTouches(root: HTMLElement): () => void {
  let touch: Touch | null = null;
  const take = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const find = (event: TouchEvent) =>
    [...event.changedTouches].find(({ identifier }) => identifier === touch?.id);
  const onStart = (event: TouchEvent) => {
    if (event.target === root) return;
    take(event);
    const [at] = event.changedTouches;
    if (event.touches.length > 1 || !at) return;
    const { identifier: id, clientX: x, clientY: y } = at;
    touch = { id, target: event.target as Element, x, y, lastY: y, isDrag: false };
  };
  const onMove = (event: TouchEvent) => {
    const at = find(event);
    if (!touch || !at) return;
    take(event);
    touch.isDrag ||= Math.hypot(at.clientX - touch.x, at.clientY - touch.y) >= TAP_SLOP;
    if (!touch.isDrag) return;
    const scroller = findScroller(touch.target, root);
    if (scroller) scroller.scrollTop += touch.lastY - at.clientY;
    touch.lastY = at.clientY;
  };
  const onEnd = (event: TouchEvent) => {
    if (!touch || !find(event)) return;
    take(event);
    const { target, isDrag } = touch;
    touch = null;
    if (!isDrag && event.type === "touchend") click(target);
  };
  const handlers = [
    ["touchstart", onStart],
    ["touchmove", onMove],
    ["touchend", onEnd],
    ["touchcancel", onEnd],
  ] as const;
  for (const [name, handler] of handlers) root.addEventListener(name, handler, { passive: false });
  return () => {
    for (const [name, handler] of handlers) root.removeEventListener(name, handler);
  };
}
