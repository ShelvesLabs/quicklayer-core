// One icon per card type, shown when a game has no art.
import type { ReactNode } from "react";
import type { CardType } from "../index";

const PATHS: Readonly<Record<CardType, ReactNode>> = {
  // A play mark in a ring: the game running now.
  current: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8.5v7l6-3.5z" />
    </>
  ),
  // A clock: played lately.
  recent: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  // A week with ticked days: played again and again this week.
  streak: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4M8.5 15l2 2 4-4" />
    </>
  ),
  // An arrow coming back round: picked up again.
  resume: (
    <>
      <path d="M19 12a7 7 0 1 1-3-5.7" />
      <path d="M19 4.5v4h-4" />
    </>
  ),
  // A cup, for achievement cards.
  achievement: (
    <>
      <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
      <path d="M8 6H5.5a2.5 2.5 0 0 0 2.5 3.5M16 6h2.5a2.5 2.5 0 0 1-2.5 3.5M12 13v4M8.5 20h7" />
    </>
  ),
};

/** The icon of a card's type, drawn when a game has no art. */
export function TypeIcon(props: { type: CardType }) {
  return (
    <span className="ql-icon ql-icon--type" data-ql-type={props.type}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {PATHS[props.type]}
      </svg>
    </span>
  );
}
