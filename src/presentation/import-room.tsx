// The history has no room for the whole file: how much of it fits, and the way to bring that.
import { Ask } from "./import-asks";
import type { RoomStep } from "./import-step";
import type { Writing } from "./stats-text";

interface RoomProps {
  readonly step: RoomStep;
  readonly writing: Writing;
  readonly onStop: () => void;
  readonly onGo: () => void;
}

export function RoomAsk({ step: { room }, writing, onStop, onGo }: RoomProps) {
  const { t, tag } = writing;
  const count = room.sessions;
  const date =
    room.since === null
      ? ""
      : new Intl.DateTimeFormat(tag, { dateStyle: "long" }).format(room.since);
  return (
    <Ask
      title={t("import.room.title")}
      body={date ? t("import.room.part", { count, date }) : t("import.room.none")}
      stop={t("import.cancel")}
      go={date ? t("import.room.go", { count }) : undefined}
      onStop={onStop}
      onGo={onGo}
    />
  );
}
