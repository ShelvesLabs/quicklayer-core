import { type HostUiPort, ShProvider } from "@shelveslabs/ui";
import { act, cloneElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { useFileDialog } from "../../src/presentation/file-dialog";
import { type HistoryFiles, viewsInEnglish } from "../../src/presentation/index";
import { flush } from "../helpers";
import { folderDisk, rowNamed } from "./disk";
import { byText, click, mount } from "./render";

const t = viewsInEnglish;
const settle = () => act(flush);

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll<HTMLElement>(".sh-btn")].find((b) => b.textContent === text);

const shownPath = (c: HTMLElement) => c.querySelector(".sh-file-picker__path")?.textContent;

/** Asks for a save or an open on a press and writes down the answer. */
function Asker(p: { files: HistoryFiles; answers: unknown[] }) {
  const picker = useFileDialog(p.files, t);
  const record = (answer: unknown) => void p.answers.push(answer);
  return (
    <>
      <button type="button" onClick={() => void picker.open(".json").then(record)}>
        open
      </button>
      <button
        type="button"
        onClick={() => void picker.save({ name: "notes.json", text: "{}" }, ".json").then(record)}
      >
        save
      </button>
      {picker.inline}
    </>
  );
}

const press = (c: HTMLElement, label: string) =>
  click([...c.querySelectorAll("button")].find((b) => b.textContent === label));

async function asker(files: HistoryFiles, ui?: HostUiPort) {
  const answers: unknown[] = [];
  const view = await mount(
    <ShProvider pluginId="panel" surface="qam" ui={ui}>
      <Asker files={files} answers={answers} />
    </ShProvider>,
  );
  return { view, answers };
}

function typeName(c: HTMLElement, name: string) {
  const input = c.querySelector<HTMLInputElement>(".sh-file-picker input");
  if (!input) throw new Error("no name field");
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    set?.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the file picker", () => {
  it("starts in the downloads folder with the home and downloads as places", async () => {
    const { view } = await asker(folderDisk({ "kept.json": "{}", "kept.slvault": "{}" }).files);
    const c = view.container;
    await press(c, "open");
    await settle();
    expect(byText(c, "Open a file")).toBeDefined();
    expect(shownPath(c)).toBe("/home/deck/Downloads");
    expect(rowNamed(c, "kept.json")).toBeDefined();
    expect(rowNamed(c, "kept.slvault")).toBeUndefined();
    const marked = c.querySelector('.sh-file-picker__places [data-sh-selected="true"]');
    expect(marked?.textContent).toBe("Downloads");
    await view.unmount();
  });

  it("offers the home alone, and starts there, without a downloads folder", async () => {
    const disk = folderDisk();
    const { view } = await asker({ ...disk.files, folder: async () => "/home/deck" });
    const c = view.container;
    await press(c, "open");
    await settle();
    expect(shownPath(c)).toBe("/home/deck");
    const places = [...c.querySelectorAll(".sh-file-picker__places .sh-chip")];
    expect(places.map((chip) => chip.textContent)).toEqual(["Home"]);
    await view.unmount();
  });

  it("answers the file picked, or nothing when closed", async () => {
    const { view, answers } = await asker(folderDisk({ "kept.json": '{"a":1}' }).files);
    const c = view.container;
    await press(c, "open");
    await settle();
    await click(rowNamed(c, "kept.json"));
    await settle();
    await press(c, "open");
    await settle();
    await click(button(c, "Cancel"));
    await settle();
    expect(answers).toEqual([{ ok: true, text: '{"a":1}' }, null]);
    expect(shownPath(c)).toBeUndefined();
    await view.unmount();
  });

  it("saves under the name given, refusing one without the ending", async () => {
    const disk = folderDisk();
    const { view, answers } = await asker(disk.files);
    const c = view.container;
    await press(c, "save");
    await settle();
    expect(byText(c, "Save to a folder")).toBeDefined();
    typeName(c, "notes.txt");
    expect(
      byText(c, "Use letters, digits, spaces, dots, dashes or underscores, ending in .json"),
    ).toBeDefined();
    await click(button(c, "Save"));
    expect(disk.asked).toEqual([]);
    typeName(c, "week.json");
    await click(button(c, "Save"));
    await settle();
    expect(answers).toEqual([{ ok: true, text: "Saved as week.json" }]);
    expect(disk.asked).toEqual(["save week.json in /home/deck/Downloads"]);
    await view.unmount();
  });

  it("says when a folder cannot be read and keeps the one on show", async () => {
    const { view } = await asker(folderDisk().files);
    const c = view.container;
    await press(c, "open");
    await settle();
    await click(c.querySelector<HTMLElement>(".sh-file-picker__places .sh-chip"));
    await settle();
    expect(shownPath(c)).toBe("/home/deck");
    await click(rowNamed(c, "Locked"));
    await settle();
    expect(byText(c, "This folder could not be read")).toBeDefined();
    expect(shownPath(c)).toBe("/home/deck");
    await click(rowNamed(c, "Downloads"));
    await settle();
    expect(byText(c, "This folder could not be read")).toBeUndefined();
    await view.unmount();
  });

  it("opens on the host's modal stack when there is one", async () => {
    type Opened = ReactElement<{ closeModal?: () => void }>;
    const shown: Opened[] = [];
    const ui: HostUiPort = {
      dialogs: { open: (element) => void shown.push(element as Opened) },
    };
    const { view, answers } = await asker(folderDisk({ "kept.json": "{}" }).files, ui);
    await press(view.container, "open");
    expect(shownPath(view.container)).toBeUndefined();
    let closed = 0;
    const [opened] = shown;
    if (!opened) throw new Error("nothing opened");
    const modal = await mount(cloneElement(opened, { closeModal: () => void closed++ }));
    await settle();
    await click(rowNamed(modal.container, "kept.json"));
    await settle();
    expect(answers).toEqual([{ ok: true, text: "{}" }]);
    expect(closed).toBe(1);
    await modal.unmount();
    await view.unmount();
  });
});
