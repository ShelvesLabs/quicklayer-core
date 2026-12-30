import { ShProvider } from "@shelveslabs/ui";
import { describe, expect, it } from "vitest";
import {
  HistorySection,
  type HistorySectionProps,
  panelSections,
  viewsInEnglish,
} from "../../src/presentation/index";
import { startedEngine } from "./kit";
import { byText, click, mount } from "./render";

type Opens = Pick<HistorySectionProps, "openChanges" | "openShortSessions">;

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
});
