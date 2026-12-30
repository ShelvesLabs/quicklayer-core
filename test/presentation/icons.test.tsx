import { ShIcon } from "@shelveslabs/ui";
import { describe, expect, it } from "vitest";
import { OpenFileIcon, SaveFileIcon } from "../../src/presentation/panel-icons";
import { PeriodIcon } from "../../src/presentation/stats-icons";
import { mount } from "./render";

/** The frame's attributes, the drawing inside it left out. */
async function frameOf(element: unknown) {
  const view = await mount(element);
  const svg = view.container.querySelector("svg");
  const frame = Object.fromEntries([...(svg?.attributes ?? [])].map((a) => [a.name, a.value]));
  await view.unmount();
  return frame;
}

describe("the panel's and the page's own drawings", () => {
  it("sit in the frame of the library's icons", async () => {
    const library = await frameOf(<ShIcon name="plus" />);
    for (const own of [
      <SaveFileIcon key="s" />,
      <OpenFileIcon key="o" />,
      <PeriodIcon key="p" period="week" />,
    ])
      expect(await frameOf(own)).toEqual(library);
  });
});
