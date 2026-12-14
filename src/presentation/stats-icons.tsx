// The drawings of the page's period tabs.
import type { ReactNode } from "react";
import type { StatsPeriod } from "../index";

function Svg(props: { children: ReactNode }) {
  return (
    <svg
      className="sh-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.children}
    </svg>
  );
}

const PERIOD_PATHS: Record<StatsPeriod | "range", ReactNode> = {
  today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </>
  ),
  week: (
    <>
      <rect x="3" y="5" width="18" height="15" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  month: (
    <>
      <rect x="3" y="5" width="18" height="15" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4M7 14h2M11 14h2M15 14h2M7 17h2M11 17h2" />
    </>
  ),
  quarter: (
    <>
      <rect x="3" y="5" width="18" height="15" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4M7 14h10M7 17h10" />
    </>
  ),
  range: (
    <>
      <path d="M4 12h16M4 8v8M20 8v8" />
    </>
  ),
};

/** The icon of a period or a chosen range. */
export const PeriodIcon = (props: { period: StatsPeriod | "range" }) => (
  <Svg>{PERIOD_PATHS[props.period]}</Svg>
);
