// Zero is `one` in Portuguese, so the texts that read oddly with it carry an exact `=0` form.
import { type CompleteCatalog, intlRules } from "../i18n/translate";
import type { ReasonKey } from "./en-us";

export const REASONS_PT_BR: CompleteCatalog<ReasonKey> = {
  tag: "pt-BR",
  rules: /* @__PURE__ */ intlRules("pt-BR"),
  messages: {
    "explanation.duration.under-minute": "menos de um minuto",
    "explanation.duration.minutes": "{count} min",
    "explanation.duration.hours": "{count} h",
    "explanation.duration.half-hours": "{count},5 h",
    "explanation.sessions-week": {
      cardinal: {
        one: "Jogou uma vez esta semana",
        "=2": "Jogou duas vezes esta semana",
        other: "Jogou {count} vezes esta semana",
      },
    },
    "explanation.days-week": {
      cardinal: { one: "em {count} dia esta semana", other: "em {count} dias esta semana" },
    },
    "explanation.time-week": "cerca de {duration} esta semana",
    "explanation.time-total": "cerca de {duration} no total",
    "explanation.last-played": {
      cardinal: {
        "=0": "Jogou hoje",
        "=1": "Jogou ontem",
        one: "Jogou há {count} dia",
        other: "Jogou há {count} dias",
      },
    },
    "explanation.resumed": {
      cardinal: {
        one: "voltou a jogar uma vez",
        "=2": "voltou a jogar duas vezes",
        other: "voltou a jogar {count} vezes",
      },
    },
    "explanation.current.unknown": "Começou antes do início da captura",
    "explanation.current.about": "Cerca de {duration} até agora",
    "explanation.current.exact": "{duration} até agora",
    "explanation.current.place": { ordinal: { other: "{count}ª sessão esta semana" } },
    "explanation.separator": " · ",
  },
};
