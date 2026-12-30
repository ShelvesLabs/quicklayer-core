// What an import shows before there is a preview: that it is reading, and which clock its times
// are read by when the device is no longer on it.
import { ShBanner, ShButton, ShButtonSet, ShProgress, ShSection } from "@shelveslabs/ui";
import type { ClocksApart } from "./import-source";
import { zoneText } from "./import-text";
import type { Writing } from "./stats-text";

/** The file is being read; the one stop ends it. */
export function Reading(props: { writing: Writing; onStop: () => void }) {
  const { t } = props.writing;
  return (
    <ShSection>
      <ShProgress label={t("import.reading")} status={t("import.reading")} />
      <ShButton shape="wide" onActivate={props.onStop}>
        {t("import.reading.stop")}
      </ShButton>
    </ShSection>
  );
}

interface AskProps {
  readonly title: string;
  readonly body: string;
  readonly stop: string;
  readonly go?: string;
  readonly onStop: () => void;
  readonly onGo: () => void;
}

/** What has to be said before going on, and the two ways out of it. */
export function Ask(props: AskProps) {
  return (
    <>
      <ShBanner focusable state="warning" title={props.title}>
        {props.body}
      </ShBanner>
      <ShButtonSet fill>
        <ShButton shape="wide" onActivate={props.onStop}>
          {props.stop}
        </ShButton>
        {props.go ? (
          <ShButton shape="wide" variant="primary" onActivate={props.onGo}>
            {props.go}
          </ShButton>
        ) : null}
      </ShButtonSet>
    </>
  );
}

interface ClockProps {
  readonly clocks: ClocksApart;
  readonly writing: Writing;
  readonly onStop: () => void;
  readonly onGo: () => void;
}

/** The first import's time zone is not the device's now: the user says whether to go on by it. */
export function ClockAsk({ clocks, writing: { t, tag }, onStop, onGo }: ClockProps) {
  const kept = zoneText(clocks.kept, tag);
  return (
    <Ask
      title={t("import.clock.title", { kept })}
      body={t("import.clock.body", { kept, here: zoneText(clocks.here, tag) })}
      stop={t("import.clock.stop")}
      go={t("import.clock.go")}
      onStop={onStop}
      onGo={onGo}
    />
  );
}
