// Whose play the page counts: the account, the device and the games. Each choice shows only while
// there is more than one to choose from.
import { type ShChoiceOption, ShDropdownChip, ShFocusable, ShSection } from "@shelveslabs/ui";
import type { ReactNode } from "react";
import type { PlayHistory } from "../index";
import { deviceOf } from "../stats/plays";
import { AccountChip, type AccountChoiceEngine } from "./account-choice";
import type { Writing } from "./stats-text";

/**
 * A set of games the edition can tell, such as a collection, a genre or a platform.
 * @since 0.3.0
 */
export interface GameGroup {
  /** The set's id, stable while the page is open. */
  readonly id: string;
  /** Its name, as the choice shows it. */
  readonly label: string;
  /** The games' app ids. */
  readonly games: ReadonlySet<number>;
}

/** The device and the games chosen; every one without them. */
export interface PageFilter {
  readonly device?: string;
  readonly group?: string;
}

export type DeviceNames = ReadonlyMap<string, string>;

/** The devices with play and where each came from, this one first. */
function devicesOf(history: PlayHistory): Map<string, string | undefined> {
  const devices = new Map<string, string | undefined>();
  for (const play of [...history.sessions, ...history.open, ...history.daily])
    devices.set(deviceOf(play.device, history), play.origin);
  const own = devices.delete(history.device);
  return new Map([...(own ? ([[history.device, undefined]] as const) : []), ...devices]);
}

/** Each device's name: this one, another one or an import, numbered where two would read the same. */
export function deviceNames(history: PlayHistory, t: Writing["t"]): DeviceNames {
  const devices = [...devicesOf(history)];
  const imported = devices.filter(([, origin]) => origin !== undefined);
  const others = devices.filter(([id, origin]) => !origin && id !== history.device);
  const nameIn = (list: typeof devices, id: string, name: string) => {
    const place = list.findIndex(([own]) => own === id) + 1;
    return list.length > 1 ? t("stats.device.numbered", { name, number: place }) : name;
  };
  const nameOf = (id: string, origin?: string) => {
    if (id === history.device) return t("stats.device.this");
    return origin
      ? nameIn(imported, id, t("stats.source.imported"))
      : nameIn(others, id, t("stats.device.other"));
  };
  return new Map(devices.map(([id, origin]) => [id, nameOf(id, origin)]));
}

const EVERY = "";

function Choice(props: {
  label: string;
  every: string;
  options: readonly ShChoiceOption[];
  value?: string;
  onChange: (value: string | undefined) => void;
}) {
  const { label, value, options } = props;
  return (
    <ShDropdownChip
      label={label}
      menuTitle={label}
      options={[{ value: EVERY, label: props.every }, ...options]}
      value={value ?? EVERY}
      onChange={(next) => props.onChange(next || undefined)}
    />
  );
}

interface FiltersProps {
  readonly engine: AccountChoiceEngine;
  readonly devices: DeviceNames;
  readonly groups: readonly GameGroup[];
  readonly filter: PageFilter;
  readonly onChange: (filter: PageFilter) => void;
  readonly t: Writing["t"];
  /** A choice of the page's own, drawn first in the line. */
  readonly lead?: ReactNode;
}

/** The page's choices in one line; nothing without any. */
export function Filters(props: FiltersProps) {
  const { engine, devices, groups, filter, onChange, t } = props;
  const choices = {
    accounts: engine.accounts().length > 1,
    devices: devices.size > 1,
    groups: groups.length > 0 && devices.size > 0,
  };
  if (![props.lead, ...Object.values(choices)].some(Boolean)) return null;
  return (
    <ShSection>
      <ShFocusable className="sh-chips" flow="horizontal">
        {props.lead}
        {choices.accounts ? <AccountChip engine={engine} t={t} /> : null}
        {choices.devices ? (
          <Choice
            label={t("stats.filter.device")}
            every={t("stats.filter.all-devices")}
            options={[...devices].map(([value, label]) => ({ value, label }))}
            value={filter.device}
            onChange={(device) => onChange({ ...filter, device })}
          />
        ) : null}
        {choices.groups ? (
          <Choice
            label={t("stats.totals.games")}
            every={t("stats.filter.all-games")}
            options={groups.map(({ id, label }) => ({ value: id, label }))}
            value={filter.group}
            onChange={(group) => onChange({ ...filter, group })}
          />
        ) : null}
      </ShFocusable>
    </ShSection>
  );
}
