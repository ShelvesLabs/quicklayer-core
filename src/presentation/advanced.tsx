// What few people change, in one section: how sessions are counted, the native integrations, the
// update check and the tab of QuickLayer's own, each group only where there is something in it.
import {
  type ShDeclaredField,
  ShSection,
  type ShSectionMemory,
  type ShSettingsSnapshot,
} from "@shelveslabs/ui";
import type { ReactNode } from "react";
import type { NativeArea, TabSections, Translate as TranslateOf } from "../index";
import { type OwnTabPort, type UpdatesPort, updateFields, useOwnTabFields } from "./additional";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues } from "./hooks";
import { NativeRows, nativeFields } from "./native";
import { DeclaredFields, type PanelSettings } from "./panel";
import { changedSwitches, Section } from "./sections";

type Translate = TranslateOf<PresentationKey>;

const COUNTING: readonly string[] = ["minSessionMinutes", "mergeGapMinutes"];

/** Whether a field of the history says how its sessions are counted. */
export const isCounting = ({ id }: ShDeclaredField) => COUNTING.includes(id);

/**
 * What the advanced section draws from; each part left out takes its group with it.
 * @since 0.3.0
 */
export interface AdvancedSectionProps {
  readonly settings: PanelSettings;
  /** The fields that say how sessions are counted. */
  readonly counting: readonly ShDeclaredField[];
  readonly nativeAreas?: readonly NativeArea[];
  readonly tabs?: TabSections;
  readonly updates?: UpdatesPort;
  readonly ownTab?: OwnTabPort;
  readonly sections: ShSectionMemory;
  readonly locale: string;
  readonly t: Translate;
}

/** The switches of every group, as the closed header counts them. */
function switches(
  { nativeAreas = [], updates }: AdvancedSectionProps,
  values: ShSettingsSnapshot,
  ownTab: readonly ShDeclaredField[],
) {
  const channel = updates ? updateFields(values) : [];
  return { native: nativeFields(nativeAreas, values), channel, ownTab };
}

function Group(props: { title: string; shown: boolean; children: ReactNode }) {
  if (!props.shown) return null;
  return (
    <ShSection own title={props.title}>
      {props.children}
    </ShSection>
  );
}

/**
 * How sessions are counted, the native integrations, the update check and the own tab, in a section
 * that starts closed and counts, while closed, the switches changed from their default.
 * @since 0.3.0
 */
export function AdvancedSection(props: AdvancedSectionProps) {
  const { settings, counting, nativeAreas = [], locale, t } = props;
  const values = useSettingsValues(settings.port);
  const { native, channel, ownTab } = switches(props, values, useOwnTabFields(props.ownTab));
  const all = [...native, ...channel, ...ownTab];
  if (counting.length + all.length === 0) return null;
  const rows = (fields: readonly ShDeclaredField[]) => (
    <DeclaredFields fields={fields} settings={settings} locale={locale} />
  );
  return (
    <Section
      id="advanced"
      title={t("panel.advanced.title")}
      sections={props.sections}
      summary={changedSwitches(all, values)}
    >
      <Group title={t("panel.advanced.counting")} shown={counting.length > 0}>
        {rows(counting)}
      </Group>
      <Group title={t("panel.advanced.native")} shown={native.length > 0}>
        <NativeRows
          settings={settings}
          areas={nativeAreas}
          tabs={props.tabs}
          locale={locale}
          t={t}
        />
      </Group>
      <Group title={t("panel.advanced.updates")} shown={channel.length > 0}>
        {rows(channel)}
      </Group>
      <Group title={t("panel.advanced.experimental")} shown={ownTab.length > 0}>
        {rows(ownTab)}
      </Group>
    </Section>
  );
}
