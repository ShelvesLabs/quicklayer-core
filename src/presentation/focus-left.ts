import { systemScheduler } from "../index";

const CAME = ["focusin", "vgp_onfocus"] as const;
const LEFT = ["focusout", "vgp_onblur"] as const;
const SETTLED_MS = 250;

export function hearFocusLeft(root: HTMLElement, left: () => void): () => void {
  let timer: unknown = null;
  const stay = () => {
    systemScheduler.clearTimeout(timer);
    timer = null;
  };
  const leave = (event: Event) => {
    // The document also says so as its window loses the system's focus, or a line goes.
    if ("relatedTarget" in event && !event.relatedTarget) return;
    stay();
    timer = systemScheduler.setTimeout(left, SETTLED_MS);
  };
  for (const name of CAME) root.addEventListener(name, stay, true);
  for (const name of LEFT) root.addEventListener(name, leave, true);
  return () => {
    stay();
    for (const name of CAME) root.removeEventListener(name, stay, true);
    for (const name of LEFT) root.removeEventListener(name, leave, true);
  };
}
