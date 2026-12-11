import type { ShSettingsDeclaration } from "@shelveslabs/ui";

/** The settings every edition declares: the cards' layout and look, and the history's length. */
export const SETTINGS_DECLARATION: ShSettingsDeclaration = {
  sections: [
    {
      id: "cards",
      label: {
        "en-US": "Cards",
        "pt-BR": "Cartões",
      },
      fields: [
        {
          id: "showCards",
          type: "toggle",
          label: {
            "en-US": "Show cards",
            "pt-BR": "Mostrar cartões",
          },
          description: {
            "en-US": "Hide the cards and keep remembering sessions",
            "pt-BR": "Esconder os cartões e continuar guardando as sessões",
          },
          default: true,
        },
        {
          id: "cardMode",
          type: "select",
          label: {
            "en-US": "Layout",
            "pt-BR": "Disposição",
          },
          description: {
            "en-US":
              "How the cards sit left of the menu: stacked in a block beside it, or a list or a grid across the whole area",
            "pt-BR":
              "Como os cartões ficam à esquerda do menu: empilhados num bloco ao lado dele, ou em lista ou grade na área inteira",
          },
          default: "stack",
          options: [
            {
              value: "stack",
              label: {
                "en-US": "Stacked beside the menu",
                "pt-BR": "Empilhados ao lado do menu",
              },
            },
            {
              value: "list",
              label: {
                "en-US": "Centered list",
                "pt-BR": "Lista centralizada",
              },
            },
            {
              value: "grid",
              label: {
                "en-US": "Centered grid",
                "pt-BR": "Grade centralizada",
              },
            },
          ],
        },
        {
          id: "gridSize",
          type: "select",
          label: {
            "en-US": "Grid size",
            "pt-BR": "Tamanho da grade",
          },
          description: {
            "en-US": "Grid layout only: the most blocks it shows",
            "pt-BR": "Só na grade: o máximo de blocos que ela mostra",
          },
          default: 4,
          options: [
            {
              value: 2,
              label: {
                "en-US": "2 blocks (1 × 2)",
                "pt-BR": "2 blocos (1 × 2)",
              },
            },
            {
              value: 3,
              label: {
                "en-US": "3 blocks (1 × 3)",
                "pt-BR": "3 blocos (1 × 3)",
              },
            },
            {
              value: 4,
              label: {
                "en-US": "4 blocks (2 × 2)",
                "pt-BR": "4 blocos (2 × 2)",
              },
            },
            {
              value: 6,
              label: {
                "en-US": "6 blocks (2 × 3)",
                "pt-BR": "6 blocos (2 × 3)",
              },
            },
          ],
        },
        {
          id: "gridText",
          type: "select",
          label: {
            "en-US": "Text in the grid",
            "pt-BR": "Texto na grade",
          },
          description: {
            "en-US": "Grid layout only: where the text sits next to the big picture",
            "pt-BR": "Só na grade: onde o texto fica em relação à imagem grande",
          },
          default: "below",
          options: [
            {
              value: "below",
              label: {
                "en-US": "Below the picture",
                "pt-BR": "Abaixo da imagem",
              },
            },
            {
              value: "beside",
              label: {
                "en-US": "Beside the picture",
                "pt-BR": "Ao lado da imagem",
              },
            },
          ],
        },
        {
          id: "showIcons",
          type: "toggle",
          label: {
            "en-US": "Show icons",
            "pt-BR": "Mostrar ícones",
          },
          description: {
            "en-US": "The game's art from your library, or an icon for the kind of card",
            "pt-BR": "A arte do jogo da sua biblioteca, ou um ícone do tipo de cartão",
          },
          default: true,
        },
        {
          id: "showCurrentSession",
          type: "toggle",
          label: {
            "en-US": "Show the game running now",
            "pt-BR": "Mostrar o jogo aberto agora",
          },
          description: {
            "en-US": "Reserve the first card for the current session",
            "pt-BR": "Reservar o primeiro cartão para a sessão atual",
          },
          default: true,
        },
      ],
    },
    {
      id: "appearance",
      label: {
        "en-US": "Look",
        "pt-BR": "Aparência",
      },
      fields: [
        {
          id: "appearance",
          type: "select",
          label: {
            "en-US": "Cards' look",
            "pt-BR": "Visual dos cartões",
          },
          description: {
            "en-US":
              "Native draws the cards as the client's own surfaces; clean keeps QuickLayer's",
            "pt-BR":
              "O nativo desenha os cartões como as superfícies do próprio cliente; o limpo mantém os do QuickLayer",
          },
          default: "native",
          options: [
            {
              value: "native",
              label: {
                "en-US": "Native",
                "pt-BR": "Nativo",
              },
            },
            {
              value: "clean",
              label: {
                "en-US": "Clean",
                "pt-BR": "Limpo",
              },
            },
          ],
        },
      ],
    },
    {
      id: "history",
      label: {
        "en-US": "History",
        "pt-BR": "Histórico",
      },
      fields: [
        {
          id: "retentionDays",
          type: "select",
          label: {
            "en-US": "Keep history for",
            "pt-BR": "Guardar o histórico por",
          },
          description: {
            "en-US": "Finished sessions older than this are deleted from this device",
            "pt-BR": "Sessões terminadas mais antigas que isso são apagadas deste dispositivo",
          },
          default: 30,
          options: [
            {
              value: 7,
              label: {
                "en-US": "7 days",
                "pt-BR": "7 dias",
              },
            },
            {
              value: 30,
              label: {
                "en-US": "30 days",
                "pt-BR": "30 dias",
              },
            },
            {
              value: 90,
              label: {
                "en-US": "90 days",
                "pt-BR": "90 dias",
              },
            },
          ],
        },
        {
          id: "minSessionMinutes",
          type: "number",
          label: {
            "en-US": "Ignore launches shorter than (minutes)",
            "pt-BR": "Ignorar aberturas mais curtas que (minutos)",
          },
          description: {
            "en-US": "Shorter sessions are treated as accidental launches",
            "pt-BR": "Sessões mais curtas contam como aberturas acidentais",
          },
          default: 5,
          min: 1,
          max: 30,
          step: 1,
        },
      ],
    },
  ],
};

export type SettingDefault = string | number | boolean;

/** Each declared setting's default, by id. */
export const DEFAULT_SETTINGS: Readonly<Record<string, SettingDefault>> =
  /* @__PURE__ */ Object.fromEntries(
    SETTINGS_DECLARATION.sections.flatMap((section) =>
      section.fields.map((field) => [field.id, field.default as SettingDefault]),
    ),
  );

/** The panel's icon, as an SVG document. */
export const PANEL_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="13" height="4" rx="1.5"/><rect x="3" y="10" width="13" height="4" rx="1.5"/><rect x="3" y="16" width="13" height="4" rx="1.5"/><path d="M20 4v16"/></svg>';
