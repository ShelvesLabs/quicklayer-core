import { ShProvider } from "@shelveslabs/ui";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { createStore } from "../../src/index";
import {
  panelSections,
  SAVES_SECTION,
  type SavesFacts,
  type SavesMissing,
  SavesSection,
  SETTINGS_DECLARATION,
  viewsInEnglish,
} from "../../src/presentation/index";
import { settingsPort, settle, type Values } from "./progress-kit";
import { byText, click, mount } from "./render";

const FACTS: SavesFacts = {
  known: 37,
  installed: 52,
  checkedAt: Date.UTC(2026, 11, 20, 12),
  checking: false,
  failed: false,
  erasing: false,
};
const ON = { readSaves: true, savesAccepted: true };
const ASKED = "No save is opened, copied or changed.";

interface Case {
  readonly values?: Values;
  readonly facts?: Partial<SavesFacts>;
  readonly refusal?: string;
  /** Whether what is kept is erased when asked. */
  readonly erases?: boolean;
  readonly writable?: boolean;
  /** Read through another plugin, in this state. */
  readonly through?: { readonly missing: SavesMissing | null };
}

async function section(asked: Case = {}) {
  const { values, facts, refusal, erases = true, writable = true, through } = asked;
  const { port, writes } = settingsPort(values, refusal);
  const told: string[] = [];
  const settings = {
    declaration: SETTINGS_DECLARATION,
    port,
    writable,
    onRefused: (id: string, reason: string) => void told.push(`${id}: ${reason}`),
  };
  const sections = panelSections();
  sections.keep("saves", true);
  const list = {
    state: createStore({ ...FACTS, ...facts }),
    checkNow: () => void told.push("check"),
    erase: async () => {
      told.push("erase");
      return erases;
    },
  };
  const saves = through
    ? { through: { name: () => "the Reader", state: createStore(through) } }
    : { list };
  const view = await mount(
    <ShProvider pluginId="panel" surface="qam">
      <SavesSection
        settings={settings}
        saves={saves}
        sections={sections}
        locale="en-US"
        t={viewsInEnglish}
      />
    </ShProvider>,
  );
  const c = view.container;
  const row = (label: string) =>
    [...c.querySelectorAll<HTMLElement>(".sh-row")].find((r) => r.textContent?.startsWith(label));
  const press = (label: string) =>
    click([...c.querySelectorAll(".sh-btn")].find((b) => b.textContent === label) ?? row(label));
  return { ...view, writes, told, row, press, text: () => c.textContent ?? "" };
}

describe("the save reading's section", () => {
  it("has everything off, Reentry after 3 days and the list checked weekly", () => {
    expect(Object.fromEntries(SAVES_SECTION.fields.map((f) => [f.id, f.default]))).toEqual({
      readSaves: false,
      savesAccepted: false,
      savesListDays: 7,
      reentry: false,
      reentryAfter: 3,
      reentryBar: false,
      reentryKeepBar: false,
    });
  });

  it("asks what it may read before it turns on, and writes both answers", async () => {
    const view = await section();
    expect(view.container.querySelectorAll(".sh-row")).toHaveLength(1);
    await view.press("Read save progress");
    expect(view.text()).toContain(ASKED);
    expect(view.writes).toEqual([]);
    await view.press("Turn on");
    expect(view.writes).toEqual(["savesAccepted=true", "readSaves=true"]);
    expect(view.row("Reentry")).toBeDefined();
    await view.unmount();
  });

  it("stays off when the user cancels", async () => {
    const view = await section();
    await view.press("Read save progress");
    await view.press("Cancel");
    expect(view.writes).toEqual([]);
    expect(view.text()).not.toContain(ASKED);
    await view.unmount();
  });

  it("does not ask again once accepted", async () => {
    const view = await section({ values: { savesAccepted: true } });
    await view.press("Read save progress");
    await view.press("Read save progress");
    expect(view.writes).toEqual(["readSaves=true", "readSaves=false"]);
    await view.unmount();
  });

  it("says how many games the list knows and credits it", async () => {
    const view = await section({ values: ON });
    expect(view.text()).toContain("Saves known for 37 of 52 games · list of Dec 20, 2026");
    expect(view.text()).toContain("PCGamingWiki, through the Ludusavi Manifest");
    await view.press("Check now");
    expect(view.told).toEqual(["check"]);
    await view.unmount();
  });

  it.each([
    [{ checking: true }, "Checking the list"],
    [{ checkedAt: null }, "was not checked yet"],
    [{ failed: true }, "The last check failed; the last list stays"],
  ])("says the list's state %o", async (facts, said) => {
    const view = await section({ values: ON, facts });
    expect(view.text()).toContain(said);
    await view.unmount();
  });

  it("shows each of Reentry's rows only under the one above while it is on", async () => {
    const view = await section({ values: ON });
    const shown = () =>
      ["Achievements bar", "Keep it after Reentry"].filter((label) => view.row(label));
    expect(byText(view.container, "Show after")).toBeUndefined();
    await view.press("Reentry");
    expect(byText(view.container, "Show after")).toBeDefined();
    expect(shown()).toEqual(["Achievements bar"]);
    await view.press("Achievements bar");
    expect(shown()).toEqual(["Achievements bar", "Keep it after Reentry"]);
    await view.unmount();
  });

  it("is off until accepted, wherever it was turned on", async () => {
    const view = await section({ values: { readSaves: true } });
    expect(view.container.querySelectorAll(".sh-row")).toHaveLength(1);
    await view.press("Read save progress");
    expect(view.text()).toContain(ASKED);
    await view.press("Turn on");
    expect(view.row("Reentry")).toBeDefined();
    await view.unmount();
  });

  it("says where the list comes from, when, and what stays on the device", async () => {
    const view = await section();
    await view.press("Read save progress");
    for (const said of [
      "It looks at nothing before a session starts.",
      "from GitHub when you turn this on, and checks it again at the days you choose",
      "stay on this device, even after you turn this off",
    ])
      expect(view.text()).toContain(said);
    await view.unmount();
  });

  it("erases what is kept after asking: the reading turns off first, then the answer goes", async () => {
    const view = await section({ values: ON });
    await view.press("Erase what the reading keeps");
    expect(view.text()).toContain("No save is touched.");
    expect(view.told).toEqual([]);
    await view.press("Erase");
    await settle();
    expect(view.told).toEqual(["erase"]);
    expect(view.writes).toEqual(["readSaves=false", "savesAccepted=false"]);
    await view.unmount();
  });

  it("puts the focus back on the switch once erased", async () => {
    const view = await section({ values: ON });
    await view.press("Erase what the reading keeps");
    await view.press("Erase");
    await act(settle);
    const row = view.row("Read save progress");
    expect(row?.contains(document.activeElement)).toBe(true);
    expect(view.text()).not.toContain("Erase what the reading keeps");
    await view.unmount();
  });

  it("cannot be turned on while what it kept is being erased", async () => {
    const view = await section({ values: { savesAccepted: true }, facts: { erasing: true } });
    await view.press("Read save progress");
    expect(view.writes).toEqual([]);
    await view.unmount();
  });

  it("offers it while the reading is off, and says when it could not", async () => {
    const view = await section({ values: ON, erases: false });
    await view.press("Erase what the reading keeps");
    await view.press("Cancel");
    expect(view.told).toEqual([]);
    await view.press("Erase what the reading keeps");
    await view.press("Erase");
    await act(settle);
    expect(view.text()).toContain("It could not be erased; try again");
    expect(view.writes).toEqual(["readSaves=false"]);
    await view.unmount();
  });

  it("names the plugin it reads through, with no list of its own", async () => {
    const view = await section({ through: { missing: null } });
    await view.press("Read save progress");
    expect(view.text()).toContain("QuickLayer will ask the Reader");
    expect(view.text()).not.toContain("GitHub");
    await view.press("Turn on");
    expect(view.row("Reentry")).toBeDefined();
    expect(view.text()).not.toContain("Check now");
    expect(view.text()).not.toContain("PCGamingWiki");
    await view.unmount();
  });

  it.each([
    ["absent", "Needs the Reader, which is not installed or is too old"],
    ["off", "Needs the Reader, which is turned off or not allowed"],
    ["silent", "No answer from the Reader, which reads the saves"],
  ] as const)("cannot be turned on while that plugin is %s", async (missing, said) => {
    const view = await section({ through: { missing } });
    expect(view.text()).toContain(said);
    await view.press("Read save progress");
    expect(view.writes).toEqual([]);
    expect(view.text()).not.toContain(ASKED);
    await view.unmount();
  });

  it("can still be turned off while that plugin is missing", async () => {
    const view = await section({ values: ON, through: { missing: "absent" } });
    expect(view.text()).toContain("Needs the Reader");
    await view.press("Read save progress");
    expect(view.writes).toEqual(["readSaves=false"]);
    await view.unmount();
  });

  it("tells the edition a refused write", async () => {
    const view = await section({ values: { savesAccepted: true }, refusal: "locked" });
    await view.press("Read save progress");
    expect(view.told).toEqual(["readSaves: locked"]);
    await view.unmount();
  });

  it("writes nothing where the settings cannot be kept", async () => {
    const view = await section({ writable: false });
    await view.press("Read save progress");
    expect(view.writes).toEqual([]);
    expect(view.text()).not.toContain(ASKED);
    await view.unmount();
  });
});
