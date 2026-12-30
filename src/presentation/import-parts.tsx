// What the previews of an import share: the file's line, the four numbers, what stays out and why,
// what did not go as asked, and the two buttons.
import {
  ShBanner,
  ShButton,
  ShButtonSet,
  ShRow,
  ShSection,
  ShTileGrid,
  ShValueRow,
} from "@shelveslabs/ui";
import { ShMetric } from "@shelveslabs/ui/charts";
import type { ReactNode } from "react";
import type { StayedOut, StayedOutReason } from "../index";
import type { PresentationKey } from "./catalogs";
import type { Said } from "./import-text";
import { joined, timePlayedText, type Writing } from "./stats-text";

/** The narrowest a number gets before the line breaks, in px. */
const NARROWEST = 170;

/** What did not go as asked, over the page; it takes the focus as it comes. */
export function SaidBanner({ said }: { readonly said?: Said }) {
  if (!said) return null;
  return (
    <div className="ql-import-said">
      <ShBanner focusable state="warning" title={said.title}>
        {said.body}
      </ShBanner>
    </div>
  );
}

interface HeadProps {
  /** The file's name, or where its history was found. */
  readonly name?: string;
  readonly from: number | null;
  readonly to: number | null;
  readonly writing: Writing;
}

/** Which file it is, the days it covers and that nothing of it is here yet. */
export function Head({ name, from, to, writing: { t, tag } }: HeadProps) {
  const dates = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric" });
  const covers = from === null || to === null ? undefined : dates.formatRange(from, to);
  return <ShSection note={joined([name, covers, t("import.head.none-yet")], t)} />;
}

interface CountsProps {
  readonly added: number;
  readonly addedDetail?: string;
  readonly existing: number;
  readonly doubtful: number;
  /** Whether the user can bring any of the ones in doubt. */
  readonly canChoose?: boolean;
  readonly out: number;
  readonly writing: Writing;
}

/** The four numbers a preview opens with. */
export function Counts(props: CountsProps) {
  const { writing, existing, doubtful, out } = props;
  const { t, tag } = writing;
  const text = (count: number) => new Intl.NumberFormat(tag).format(count);
  const told = (count: number, key: PresentationKey) => (count > 0 ? t(key) : undefined);
  const doubt = props.canChoose ? "import.count.doubtful-choose" : "import.count.doubtful-out";
  return (
    <ShTileGrid minWidth={NARROWEST} fill label={t("import.count.title")}>
      <ShMetric
        label={t("import.count.added")}
        value={text(props.added)}
        detail={props.addedDetail}
      />
      <ShMetric
        label={t("import.count.existing")}
        value={text(existing)}
        detail={told(existing, "import.count.existing-detail")}
      />
      <ShMetric
        label={t("import.count.doubtful")}
        value={text(doubtful)}
        detail={told(doubtful, doubt)}
      />
      <ShMetric
        label={t("import.count.out")}
        value={text(out)}
        detail={told(out, "import.count.out-detail")}
      />
    </ShTileGrid>
  );
}

type OutReason = Exclude<StayedOutReason, "doubtful" | "too-long" | "to-link">;

const OUT: Readonly<Record<OutReason, PresentationKey>> = {
  malformed: "import.out.malformed",
  unfinished: "import.out.unfinished",
  future: "import.out.future",
  "too-old": "import.out.too-old",
  "unknown-kind": "import.out.unknown-kind",
  unplaced: "import.out.unplaced",
  "before-since": "import.out.before-since",
  capped: "import.out.capped",
  rounding: "import.out.rounding",
};

const OUT_BODY: Readonly<Partial<Record<OutReason, PresentationKey>>> = {
  unplaced: "import.out.unplaced-body",
  capped: "import.out.capped-body",
  rounding: "import.out.rounding-body",
};

/** These count sessions that do go in, less some of their time. */
const GO_IN: readonly StayedOutReason[] = ["capped", "rounding"];

type Out = StayedOut & { readonly reason: OutReason };

/** The entries told apart as left out: not the ones in doubt, nor of a game to link. */
export const leftOutOf = (stayedOut: readonly StayedOut[]) =>
  stayedOut.filter((out): out is Out => out.reason in OUT);

/** How many entries stay out whole. */
export const countOut = (stayedOut: readonly StayedOut[]) =>
  leftOutOf(stayedOut)
    .filter(({ reason }) => !GO_IN.includes(reason))
    .reduce((sum, { count }) => sum + count, 0);

function outDetail({ reason, activeMs }: Out, { t }: Writing): string | undefined {
  const time = activeMs ? timePlayedText(activeMs, t) : undefined;
  const body = OUT_BODY[reason];
  return body ? t(body, { time: time ?? "" }) : time;
}

/** Why each entry stays out, with the time it holds where the reason is told with it. */
export function LeftOut(props: { stayedOut: readonly StayedOut[]; writing: Writing }) {
  const { writing } = props;
  const { t, tag } = writing;
  const all = leftOutOf(props.stayedOut);
  if (all.length === 0) return null;
  return (
    <ShSection variant="page" title={t("import.out.title")}>
      {all.map((out) => (
        <ShValueRow
          key={out.reason}
          focusable
          label={t(OUT[out.reason])}
          description={outDetail(out, writing)}
          value={new Intl.NumberFormat(tag).format(out.count)}
        />
      ))}
    </ShSection>
  );
}

/** A thing to know before confirming. */
export interface Known {
  readonly id: string;
  readonly title: string;
  readonly body?: string;
}

/** What else the user is told before confirming. */
export function GoodToKnow(props: { known: readonly Known[]; writing: Writing }) {
  if (props.known.length === 0) return null;
  return (
    <ShSection variant="page" title={props.writing.t("import.know.title")}>
      {props.known.map(({ id, title, body }) => (
        <ShRow key={id} focusable label={title} description={body} />
      ))}
    </ShSection>
  );
}

interface ActionsProps {
  /** The name of the action that stores. */
  readonly label: string;
  readonly busy?: string;
  readonly off: boolean;
  /** Whether a restore point will be there to take the import back. */
  readonly canUndo: boolean;
  readonly onAdd: () => void;
  readonly onCancel: () => void;
  readonly writing: Writing;
}

/** "Cancel" and the one press that stores, with whether it can be undone. */
export function Actions(props: ActionsProps) {
  const { t } = props.writing;
  return (
    <>
      <ShButtonSet fill>
        <ShButton shape="wide" disabled={props.busy !== undefined} onActivate={props.onCancel}>
          {t("import.cancel")}
        </ShButton>
        <ShButton
          shape="wide"
          variant="primary"
          busy={props.busy}
          disabled={props.off}
          onActivate={props.onAdd}
        >
          {props.label}
        </ShButton>
      </ShButtonSet>
      <ShSection note={t(props.canUndo ? "import.undo-note" : "import.no-undo")} />
    </>
  );
}

/** That confirming would add nothing, and why. */
export const NothingNew = ({ why }: { readonly why: ReactNode }) => (
  <ShBanner focusable state="info" title={why} />
);
