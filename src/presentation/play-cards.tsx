import { ShCardArrangement, ShLayerCard } from "@shelveslabs/ui/card-layer";
import type { ReactNode } from "react";
import {
  type ColumnActionsProps,
  columnButtons,
  type PlayFact,
  type PlayLayout,
} from "./game-play";

interface PlayCardsProps extends ColumnActionsProps {
  readonly layout: PlayLayout;
  readonly name: string;
  readonly reason: string;
  readonly banner?: ReactNode;
  readonly facts: readonly PlayFact[];
  readonly inRows?: boolean;
  readonly onBack?: () => void;
}

const doNothing = () => undefined;

const rowOf = ({ name, detail }: PlayFact) => (
  <span className="ql-play-row">
    <span>{name}</span>
    <span className="ql-play-value">{detail}</span>
  </span>
);

export function PlayCards(props: PlayCardsProps) {
  const { layout, name, reason, banner, facts, inRows, onBack, ...actions } = props;
  return (
    <ShCardArrangement
      className="ql-slot ql-play"
      layout={layout}
      dense={layout !== "grid"}
      columns={2}
      text="beside"
      featured={layout === "grid"}
    >
      <ShLayerCard
        className="ql-card"
        name={name}
        detail={reason}
        attached={banner}
        onActivate={doNothing}
      />
      {facts.map((fact) => (
        <ShLayerCard
          key={fact.id}
          className="ql-card"
          name={inRows ? rowOf(fact) : fact.name}
          label={`${fact.name}: ${fact.detail}`}
          detail={inRows ? undefined : fact.detail}
          onActivate={doNothing}
        />
      ))}
      {onBack && (
        <ShLayerCard
          className="ql-card ql-play-action"
          name={actions.t("stats.back")}
          onActivate={onBack}
        />
      )}
      {columnButtons(actions).map((button) => (
        <ShLayerCard
          key={button.place}
          className="ql-card ql-play-action"
          name={button.label}
          onActivate={() => button.onSelect()}
        />
      ))}
    </ShCardArrangement>
  );
}
