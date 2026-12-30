// The two choices a preview asks in a dialog: which sessions changed in their program go in beside
// the ones here, and which game of this device each game nobody knew is.
import { ShButton, ShDropdownRow, ShModal, type ShChoiceOption, ShTickRow } from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import type { ChangedPlay, EditedPlay, UnlinkedCheck } from "../index";
import { DialogBody } from "./dialogs";
import type { PlayedGame } from "./import-names";
import { hoursText } from "./session-change";
import { joined, timePlayedText, type Writing } from "./stats-text";

type Here = EditedPlay["here"];
type Named = (game: PlayedGame) => string;

const hoursAndTime = ({ start, end, activeMs }: Here | ChangedPlay, writing: Writing) => ({
  hours: hoursText(start, end, writing),
  time: timePlayedText(activeMs, writing.t),
});

const dayOf = (at: number, tag: string) =>
  new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "short" }).format(at);

/** The play here, which is a day's total once its detail is gone; `game` where it is under another
 *  one than the file's. */
function hereText(here: Here, game: string | undefined, writing: Writing): string {
  const { t } = writing;
  const day = dayOf(here.start, writing.tag);
  const args = { ...hoursAndTime(here, writing), day, count: here.sessions };
  const text = t(here.id === undefined ? "import.edited.here-day" : "import.edited.here", args);
  return game === undefined ? text : t("import.edited.under", { text, game });
}

interface EditedProps {
  readonly pairs: readonly EditedPlay[];
  /** The sessions already chosen, by key. */
  readonly chosen: readonly string[];
  readonly named: Named;
  /** The game of this device a session of the file goes to, and the file's name for it. */
  readonly gameOf: (there: ChangedPlay) => PlayedGame | undefined;
  readonly picture: (appId: number) => ReactNode;
  readonly writing: Writing;
  readonly onDone: (chosen: readonly string[]) => void;
  readonly close: () => void;
}

interface PairProps {
  readonly here: Here;
  readonly there: ChangedPlay;
  readonly checked: boolean;
  readonly onChange: (on: boolean) => void;
  readonly props: EditedProps;
}

/** The file's session and the one here, one over the other: they may be under two games. */
function Pair({ here, there, checked, onChange, props }: PairProps) {
  const { writing, named, picture } = props;
  const game = props.gameOf(there) ?? here;
  const other = game.appId === here.appId ? undefined : named(here);
  const { t, tag } = writing;
  const isCrossing = there.outcome === "crossing";
  return (
    <ShTickRow
      icon={picture(game.appId)}
      label={t("import.edited.row", { game: named(game), day: dayOf(there.start, tag) })}
      description={
        <>
          {t("import.edited.there", hoursAndTime(there, writing))}
          <br />
          {hereText(here, other, writing)}
          {isCrossing ? (
            <>
              <br />
              {t("import.edited.crossing")}
            </>
          ) : null}
        </>
      }
      checked={checked}
      disabled={isCrossing}
      onChange={onChange}
    />
  );
}

/** Asks which sessions are play of their own; every one starts unmarked. */
export function EditedDialog(props: EditedProps) {
  const { t } = props.writing;
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(props.chosen));
  const mark = (key: string, on: boolean) =>
    setChosen(new Set(on ? [...chosen, key] : [...chosen].filter((other) => other !== key)));
  const done = () => {
    props.close();
    props.onDone([...chosen]);
  };
  return (
    <ShModal
      title={t("import.edited.title")}
      description={t("import.edited.body")}
      onCancel={props.close}
      onConfirm={done}
      confirmHint={t("import.choose.done")}
      actions={
        <>
          <ShButton
            shape="wide"
            disabled={chosen.size === 0}
            onActivate={() => setChosen(new Set())}
          >
            {t("import.edited.none")}
          </ShButton>
          <ShButton shape="wide" variant="primary" onActivate={done}>
            {t("import.choose.done")}
          </ShButton>
        </>
      }
    >
      <DialogBody>
        {props.pairs.flatMap(({ here, there }) =>
          there.map((each) => (
            <Pair
              key={each.key}
              here={here}
              there={each}
              checked={chosen.has(each.key)}
              onChange={(on) => mark(each.key, on)}
              props={props}
            />
          )),
        )}
      </DialogBody>
    </ShModal>
  );
}

/** A game a file's play can be given to. */
export interface LinkTarget {
  readonly appId: number;
  readonly name: string;
}

type Links = Readonly<Record<string, number>>;

interface LinksProps {
  readonly games: readonly UnlinkedCheck[];
  readonly targets: readonly LinkTarget[];
  readonly links: Links;
  readonly writing: Writing;
  readonly onDone: (links: Links) => void;
  readonly close: () => void;
}

/** No app id: the game's play stays out. */
const NONE = 0;

/** This device's games, the ones the file's may be before the others. */
function targetOptions(
  { suggestions }: UnlinkedCheck,
  { targets, writing }: LinksProps,
): ShChoiceOption<number>[] {
  const place = (target: LinkTarget) => {
    const at = suggestions.indexOf(target.appId);
    return at === -1 ? suggestions.length : at;
  };
  const sorted = [...targets].sort((a, b) => place(a) - place(b));
  return [
    { value: NONE, label: writing.t("import.links.none") },
    ...sorted.map(({ appId, name }) => ({ value: appId, label: name })),
  ];
}

const unlinkedName = ({ name }: UnlinkedCheck, { t }: Writing) => name ?? t("import.links.no-name");

function bringsText({ sessions, activeMs, totalMs }: UnlinkedCheck, { t }: Writing): string {
  const args = { count: sessions, time: timePlayedText(activeMs, t) };
  const total = totalMs ? timePlayedText(Math.abs(totalMs), t) : undefined;
  return joined(
    [
      sessions > 0 ? t("import.links.brings", args) : undefined,
      total
        ? t("import.links.total", { time: `${Number(totalMs) < 0 ? "−" : ""}${total}` })
        : undefined,
    ],
    t,
  );
}

/** Asks which game of this device each game of the file is. */
export function LinksDialog(props: LinksProps) {
  const { writing } = props;
  const { t } = writing;
  const [links, setLinks] = useState(props.links);
  const link = (key: string, appId: number) => {
    const { [key]: _, ...others } = links;
    setLinks(appId === NONE ? others : { ...others, [key]: appId });
  };
  const done = () => {
    props.close();
    props.onDone(links);
  };
  return (
    <ShModal
      title={t("import.links.title")}
      description={t("import.links.body")}
      onCancel={props.close}
      onConfirm={done}
      confirmHint={t("import.choose.done")}
      actions={
        <>
          <ShButton shape="wide" onActivate={props.close}>
            {t("import.cancel")}
          </ShButton>
          <ShButton shape="wide" variant="primary" onActivate={done}>
            {t("import.choose.done")}
          </ShButton>
        </>
      }
    >
      <DialogBody>
        {props.games.map((game) => (
          <ShDropdownRow
            key={game.key}
            label={unlinkedName(game, writing)}
            description={bringsText(game, writing)}
            menuTitle={unlinkedName(game, writing)}
            options={targetOptions(game, props)}
            value={links[game.key] ?? NONE}
            onChange={(appId) => link(game.key, appId)}
          />
        ))}
      </DialogBody>
    </ShModal>
  );
}
