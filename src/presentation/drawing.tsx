import type { ReactNode } from "react";

/** An outline drawing at the library's icon size, hidden from assistive technology. */
export function Svg(props: { children: ReactNode }) {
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
