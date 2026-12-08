// The reasons' English texts: every key exists here, and it is the final fallback.
import { type CompleteCatalog, intlRules, type Message } from "../i18n/translate";

const MESSAGES = {
  "explanation.duration.under-minute": "under a minute",
  "explanation.duration.minutes": "{count} min",
  "explanation.duration.hours": "{count} h",
  "explanation.duration.half-hours": "{count}.5 h",
  "explanation.sessions-week": {
    cardinal: {
      one: "Played once this week",
      "=2": "Played twice this week",
      other: "Played {count} times this week",
    },
  },
  "explanation.days-week": {
    cardinal: { one: "on {count} day this week", other: "on {count} days this week" },
  },
  "explanation.time-week": "about {duration} this week",
  "explanation.time-total": "about {duration} in total",
  "explanation.last-played": {
    cardinal: {
      "=0": "Played today",
      "=1": "Played yesterday",
      one: "Played {count} day ago",
      other: "Played {count} days ago",
    },
  },
  "explanation.resumed": {
    cardinal: {
      one: "picked up again once",
      "=2": "picked up again twice",
      other: "picked up again {count} times",
    },
  },
  "explanation.current.unknown": "Started before capture began",
  "explanation.current.about": "About {duration} so far",
  "explanation.current.exact": "{duration} so far",
  "explanation.current.place": {
    ordinal: {
      one: "{count}st session this week",
      two: "{count}nd session this week",
      few: "{count}rd session this week",
      other: "{count}th session this week",
    },
  },
  "explanation.separator": " · ",
} satisfies Readonly<Record<string, Message>>;

export type ReasonKey = keyof typeof MESSAGES;

export const REASONS_EN_US: CompleteCatalog<ReasonKey> = {
  tag: "en-US",
  rules: /* @__PURE__ */ intlRules("en-US"),
  messages: MESSAGES,
};
