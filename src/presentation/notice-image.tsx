// The picture of a notice: the game's icon from the client's library with the notice's kind in a
// small mark at its corner, or the kind's icon alone when there is no game, no icon is known yet
// or the icon does not load. It is drawn once, when the notice is shown, by a host that may not
// carry the panel's styles, so it holds no hooks and its styles are inline.
import type { CSSProperties, ReactElement, ReactNode, SyntheticEvent } from "react";
import type { Notice, NoticeKind } from "../index";
import type { Art } from "./art";

/** What a notice is about, the update notice included. */
export type NoticeImageKind = NoticeKind | "update";

/** What the picture needs from the art reader. */
export type NoticeArt = Pick<Art, "state" | "request" | "untried" | "held" | "missed">;

const PATHS: Readonly<Record<NoticeImageKind, ReactNode>> = {
  // A timer: the session has gone on this long.
  duration: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2M10 2h4M12 2v3" />
    </>
  ),
  // A battery with one bar left.
  battery: (
    <>
      <rect x="2" y="7" width="17" height="10" rx="2" />
      <path d="M22 11v2M6 10v4" />
    </>
  ),
  // A flag: the session is over.
  summary: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  // A warning sign: the history was not saved.
  "save-failed": <path d="M12 3 2.5 20h19ZM12 9v5M12 17h.01" />,
  // An arrow down to a line: a new version.
  update: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />,
};

const FILL: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%" };

const BOX: CSSProperties = {
  position: "relative",
  display: "block",
  width: "100%",
  height: "100%",
};

const ALONE: CSSProperties = { ...FILL, boxSizing: "border-box", padding: "14%" };

const GAME: CSSProperties = { ...FILL, objectFit: "cover", borderRadius: "4px" };

const MARK: CSSProperties = {
  position: "absolute",
  right: "-6%",
  bottom: "-6%",
  width: "46%",
  height: "46%",
  boxSizing: "border-box",
  padding: "7%",
  borderRadius: "50%",
  background: "rgba(14, 20, 27, 0.92)",
  boxShadow: "0 0 0 2px rgba(14, 20, 27, 0.92)",
  color: "#ffffff",
};

function Glyph(props: { readonly kind: NoticeImageKind; readonly style: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={props.style}
    >
      {PATHS[props.kind]}
    </svg>
  );
}

/** The address of the game's icon to draw now: the first known one still worth trying. */
export function noticeIconAddress(art: NoticeArt | undefined, appId: number): string | undefined {
  const icons = art?.state.get().art[appId]?.icon ?? [];
  return art?.untried(icons)[0];
}

/** What `NoticeImage` draws. */
export interface NoticeImageProps {
  /** The notice's kind. */
  readonly kind: NoticeImageKind;
  /** The game the notice is about; none for a notice about no game. */
  readonly appId?: number;
  /** The art reader the cards use; without it, the kind's icon alone. */
  readonly art?: NoticeArt;
}

// An icon that does not load gives way to the kind's icon alone.
function showAlone(box: HTMLElement | null): void {
  if (!box) return;
  box.setAttribute("data-ql-notice-art", "missed");
  for (const child of Array.from(box.children) as HTMLElement[]) {
    child.style.display = child.getAttribute("data-ql-notice-part") === "alone" ? "" : "none";
  }
}

function GameWithMark(props: {
  readonly kind: NoticeImageKind;
  readonly src: string;
  readonly failed: () => void;
}) {
  const failed = (event: SyntheticEvent<HTMLImageElement>) => {
    showAlone(event.currentTarget.parentElement);
    props.failed();
  };
  return (
    <>
      <img
        data-ql-notice-part="game"
        src={props.src}
        alt=""
        draggable={false}
        onError={failed}
        style={GAME}
      />
      <span data-ql-notice-part="mark" style={MARK}>
        <Glyph kind={props.kind} style={{ display: "block", width: "100%", height: "100%" }} />
      </span>
    </>
  );
}

/** A notice's picture: the game's icon marked with the kind, else the kind's icon. */
export function NoticeImage(props: NoticeImageProps): ReactElement {
  const { kind, appId, art } = props;
  const address = appId === undefined ? undefined : noticeIconAddress(art, appId);
  // The icon that did not load is not tried again.
  const failed = () => {
    if (appId !== undefined && address) art?.missed(appId, address);
  };
  return (
    <span
      className="ql-notice-image"
      data-ql-notice={kind}
      data-ql-notice-art={address ? "game" : "none"}
      style={BOX}
    >
      <span data-ql-notice-part="alone" style={{ ...FILL, display: address ? "none" : "" }}>
        <Glyph kind={kind} style={ALONE} />
      </span>
      {address ? (
        <GameWithMark kind={kind} src={art?.held(address) ?? address} failed={failed} />
      ) : null}
    </span>
  );
}

/** The picture of a notice, as an element for the host's toast. Asks for the game's art, so a
 *  later notice about the same game finds its icon when this one did not. */
export function noticeImage(notice: Notice, art?: NoticeArt): ReactElement {
  if (notice.kind === "save-failed") return <NoticeImage kind="save-failed" />;
  art?.request([notice.appId]);
  return <NoticeImage kind={notice.kind} appId={notice.appId} art={art} />;
}
