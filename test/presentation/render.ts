import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/** Renders in its own root, as an edition does. */
export async function mount(
  element: unknown,
): Promise<{ container: HTMLElement; root: Root; unmount: () => Promise<void> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(element as ReactElement));
  return {
    container,
    root,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

export async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error("element not found");
  await act(async () => (el as HTMLElement).click());
}

/** A key pressed on `el`, as an arrow that steps a field. */
export async function key(el: Element | null | undefined, name: string): Promise<void> {
  if (!el) throw new Error("element not found");
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  });
}

export function byText(container: HTMLElement, text: string): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>("*")].find(
    (el) => el.children.length === 0 && el.textContent === text,
  );
}
