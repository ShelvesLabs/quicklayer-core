import { ShProvider } from "@shelveslabs/ui";
import { describe, expect, it, vi } from "vitest";
import {
  HistorySection,
  type HistorySectionProps,
  panelSections,
  viewsInEnglish,
} from "../../src/presentation/index";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";

type Opens = Pick<
  HistorySectionProps,
  "openChanges" | "openShortSessions" | "openImport" | "files"
>;

/** The History section alone, open, with the pages the edition opens from it. */
async function history(opens: Opens = {}) {
  const { engine } = await startedEngine("week-of-play");
  const sections = panelSections();
  sections.keep("history", true);
  const view = await mount(
    <ShProvider pluginId="panel" surface="qam">
      <HistorySection
        engine={engine}
        name="QuickLayer"
        sections={sections}
        locale="en-US"
        t={viewsInEnglish}
        {...opens}
      />
    </ShProvider>,
  );
  const labels = () =>
    [...view.container.querySelectorAll(".sh-row__label")].map((el) => el.textContent);
  const close = async () => {
    await view.unmount();
    await engine.dispose();
  };
  return { c: view.container, labels, close };
}

describe("the History section's pages", () => {
  it("are behind rows of their own, each only where the edition opens it", async () => {
    const plain = await history();
    const before = plain.labels();
    await plain.close();
    const opened: string[] = [];
    const view = await history({
      openChanges: () => void opened.push("changes"),
      openShortSessions: () => void opened.push("short"),
    });
    const added = view.labels().filter((label) => !before.includes(label));
    expect(added).toEqual(["Changes you made", "Clean up short sessions"]);
    expect(view.labels().filter((label) => !added.includes(label))).toEqual(before);
    await click(byText(view.c, "Changes you made")?.closest(".sh-row"));
    await click(byText(view.c, "Clean up short sessions")?.closest(".sh-row"));
    expect(opened).toEqual(["changes", "short"]);
    await view.close();
  });

  it("show one row alone where the edition opens only that page", async () => {
    const view = await history({ openShortSessions: () => undefined });
    expect(view.labels()).toContain("Clean up short sessions");
    expect(view.labels()).not.toContain("Changes you made");
    await view.close();
  });

  it("open the import from the history file's row, which reads no file then", async () => {
    const refuse = vi.fn(async () => ({ ok: false, reason: "x", message: "x" }) as const);
    const files = { saveText: refuse, openText: refuse };
    const openImport = vi.fn();
    const plain = await history({ files });
    const before = plain.labels();
    await click(plain.c.querySelector('[aria-label="Import history"]'));
    expect(refuse).toHaveBeenCalledTimes(1);
    await plain.close();
    const view = await history({ files, openImport });
    expect(view.labels()).toEqual(before);
    const programs = '[aria-label="Import history from QuickLayer or another program"]';
    expect(view.c.querySelector('[aria-label="Import history"]')).toBeNull();
    await click(view.c.querySelector(programs));
    expect(openImport).toHaveBeenCalledTimes(1);
    expect(refuse).toHaveBeenCalledTimes(1);
    await view.close();
  });

  it("say the import reads other programs too, only where the edition opens its page", async () => {
    const files = { saveText: vi.fn(), openText: vi.fn() };
    const plain = await history({ files });
    expect(byText(plain.c, "The sessions in a .json file")).toBeDefined();
    await plain.close();
    const view = await history({ files, openImport: () => undefined });
    const described = byText(
      view.c,
      "The sessions in a .json file; import also reads other programs' play history",
    );
    expect(described).toBeDefined();
    await view.close();
  });

  it("open the import from a row of its own where there is no file to save", async () => {
    const openImport = vi.fn();
    const view = await history({ openImport });
    const row = byText(view.c, "Import history")?.closest(".sh-row");
    expect(row?.textContent).toContain("or another program's play history");
    await click(byText(view.c, "Import history")?.closest(".sh-row"));
    expect(openImport).toHaveBeenCalledTimes(1);
    await view.close();
  });
});
