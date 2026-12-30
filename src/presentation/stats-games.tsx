// A period's games with the share of each: the list has its own search and order, which change none
// of the totals.
import {
  ShDropdownChip,
  ShEmptyState,
  ShFocusable,
  ShRow,
  ShSearchField,
  ShSection,
} from "@shelveslabs/ui";
import { ShBarList, type ShBarListItem } from "@shelveslabs/ui/charts";
import type { ReactNode } from "react";
import {
  type GameState,
  type ListOrder,
  listGames,
  type PeriodReport,
  type ReportGame,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { GameName } from "./game-state";
import { QuietTitle } from "./quiet-title";
import { joined, timePlayedText, type Writing } from "./stats-text";

const ORDERS: readonly (readonly [ListOrder, PresentationKey])[] = [
  ["time", "stats.totals.time"],
  ["recent", "stats.games.recent"],
  ["sessions", "stats.totals.sessions"],
  ["name", "stats.games.name"],
];

/** How the list is searched and ordered. */
export interface GamesView {
  readonly name: string;
  readonly order: ListOrder;
}

/** A list this short needs no search. */
const FEW_GAMES = 5;

/** A game open on two devices at once counts in full on each, and still fills the bar at most. */
const shareText = (share: number) => `${Math.round(Math.min(1, share) * 100)}%`;

interface GamesProps {
  readonly report: PeriodReport;
  readonly named: (game: { readonly appId: number; readonly name?: string }) => string;
  readonly picture: (appId: number) => ReactNode;
  readonly writing: Writing;
  readonly view: GamesView;
  readonly onView: (view: GamesView) => void;
  readonly onOpen: (appId: number) => void;
  /** The state the user gave a game, tagged beside its name. */
  readonly stateOf?: (appId: number) => GameState | undefined;
  /** Given while a filter narrows the page. */
  readonly onClear?: () => void;
}

function Empty({ writing, onClear }: GamesProps) {
  const { t } = writing;
  return (
    <ShSection variant="page" title={t("stats.games.title")}>
      <ShFocusable className="sh-focusable" focusable>
        <ShEmptyState
          title={t("stats.games.empty")}
          body={onClear ? t("stats.games.filtered") : undefined}
        />
      </ShFocusable>
      {onClear ? <ShRow label={t("stats.filter.clear")} onActivate={onClear} /> : null}
    </ShSection>
  );
}

function Lines(props: GamesProps & { readonly games: readonly ReportGame[] }) {
  const { games, writing, report } = props;
  const { t } = writing;
  const line = (game: ReportGame): ShBarListItem => ({
    id: String(game.appId),
    label: <GameName name={game.name} state={props.stateOf?.(game.appId)} t={t} />,
    art: props.picture(game.appId),
    meta: joined([t("stats.games.sessions", { count: game.sessions }), shareText(game.share)], t),
    value: game.activeMs,
    valueText: timePlayedText(game.activeMs, t),
    onActivate: () => props.onOpen(game.appId),
  });
  if (games.length === 0)
    return (
      <ShFocusable className="sh-focusable" focusable>
        <ShEmptyState title={t("stats.games.none-found")} />
      </ShFocusable>
    );
  return (
    <ShBarList
      label={t("stats.games.title")}
      max={report.totals?.activeMs}
      items={games.map(line)}
      okLabel={t("stats.games.open")}
    />
  );
}

function Listed(props: GamesProps) {
  const { report, writing, named, view, onView } = props;
  const { t } = writing;
  const all = report.games.map((game) => ({ ...game, name: named(game) }));
  const searched = all.length > FEW_GAMES;
  const games = listGames(all, { ...view, name: searched ? view.name : "" });
  const found = t("stats.games.found", { shown: games.length, count: all.length });
  return (
    <ShSection
      variant="page"
      title={
        <QuietTitle
          title={t("stats.games.title")}
          quiet={games.length < all.length ? found : undefined}
        />
      }
      count={games.length < all.length ? undefined : all.length}
      headerControl={
        <ShDropdownChip
          label={t("stats.games.order")}
          menuTitle={t("stats.games.order")}
          options={ORDERS.map(([value, label]) => ({ value, label: t(label) }))}
          value={view.order}
          onChange={(order) => onView({ ...view, order })}
        />
      }
    >
      {searched ? (
        <ShSearchField
          label={t("stats.games.search")}
          placeholder={t("stats.games.search")}
          clearLabel={t("stats.games.search-clear")}
          value={view.name}
          onChange={(name) => onView({ ...view, name })}
        />
      ) : null}
      <Lines {...props} games={games} />
    </ShSection>
  );
}

/** The games of a period, or that nothing was played in it. */
export const Games = (props: GamesProps) =>
  props.report.games.length > 0 ? <Listed {...props} /> : <Empty {...props} />;
