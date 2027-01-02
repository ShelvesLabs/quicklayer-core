import type {
  ShDeclaredCondition,
  ShDeclaredOption,
  ShDeclaredSection,
  ShSettingsDeclaration,
  ShSettingsPort,
} from "@shelveslabs/ui";
import { KEEP_ALL_DAYS } from "../engine/settings";
import type { SettingsValues } from "../history/storage";

// A setting about the cards means nothing while they are hidden, and the grid's own nothing in
// the other layouts; the pictures' choice nothing without pictures.
const CARDS_ON: ShDeclaredCondition = { field: "showCards", is: [true] };
const IN_THE_GRID: readonly ShDeclaredCondition[] = [CARDS_ON, { field: "cardMode", is: ["grid"] }];
const ICONS_ON: readonly ShDeclaredCondition[] = [CARDS_ON, { field: "showIcons", is: [true] }];
const NOTICES_ON: ShDeclaredCondition = { field: "showNotices", is: [true] };
// A value the panel draws its own way, or only reads, is never drawn as a field.
const notDrawn = (field: string): ShDeclaredCondition => ({ field, is: [] });

const GAME_ICON: ShDeclaredOption = {
  value: "icon",
  label: { "en-US": "The game's icon", "pt-BR": "O ícone do jogo" },
};
const GAME_COVER: ShDeclaredOption = {
  value: "cover",
  label: { "en-US": "The game's cover", "pt-BR": "A capa do jogo" },
};
const GAME_BANNER: ShDeclaredOption = {
  value: "banner",
  label: { "en-US": "The game's banner", "pt-BR": "O banner do jogo" },
};
const KIND_ICON: ShDeclaredOption = {
  value: "kind",
  label: { "en-US": "An icon for the kind of card", "pt-BR": "Um ícone do tipo de cartão" },
};

/** The notices: one switch for all, each kind's own under it, and the length and the level they
 *  wait for. */
export const NOTICES_SECTION: ShDeclaredSection = {
  id: "notices",
  label: {
    "en-US": "Notifications",
    "pt-BR": "Notificações",
  },
  fields: [
    {
      id: "showNotices",
      type: "toggle",
      label: {
        "en-US": "Notifications",
        "pt-BR": "Notificações",
      },
      description: {
        "en-US": "A session's length, a low battery, a session's end and a failed save",
        "pt-BR":
          "A duração de uma sessão, a bateria baixa, o fim de uma sessão e uma falha ao salvar",
      },
      default: false,
    },
    {
      id: "noticeDuration",
      type: "toggle",
      label: {
        "en-US": "When a session reaches a length",
        "pt-BR": "Quando uma sessão chega a uma duração",
      },
      description: {
        "en-US": "Once per session",
        "pt-BR": "Uma vez por sessão",
      },
      default: false,
      shownWhen: NOTICES_ON,
    },
    {
      id: "noticeDurationMinutes",
      type: "number",
      label: {
        "en-US": "Session length (minutes)",
        "pt-BR": "Duração da sessão (minutos)",
      },
      description: {
        "en-US": "How long a session runs before the notice",
        "pt-BR": "Quanto uma sessão dura antes do aviso",
      },
      default: 60,
      min: 15,
      max: 240,
      step: 15,
      shownWhen: [NOTICES_ON, { field: "noticeDuration", is: [true] }],
    },
    {
      id: "noticeBattery",
      type: "toggle",
      label: {
        "en-US": "When the battery runs low in a game",
        "pt-BR": "Quando a bateria fica baixa num jogo",
      },
      description: {
        "en-US": "Once per session, while it is not charging",
        "pt-BR": "Uma vez por sessão, enquanto não carrega",
      },
      default: false,
      shownWhen: NOTICES_ON,
    },
    {
      id: "noticeBatteryLevel",
      type: "number",
      label: {
        "en-US": "Battery level (%)",
        "pt-BR": "Nível da bateria (%)",
      },
      description: {
        "en-US": "The level that brings the notice",
        "pt-BR": "O nível que traz o aviso",
      },
      default: 20,
      min: 5,
      max: 50,
      step: 5,
      shownWhen: [NOTICES_ON, { field: "noticeBattery", is: [true] }],
    },
    {
      id: "noticeSummary",
      type: "toggle",
      label: {
        "en-US": "When a session ends",
        "pt-BR": "Quando uma sessão termina",
      },
      description: {
        "en-US": "Its time and the game's week so far",
        "pt-BR": "O tempo dela e a semana do jogo até agora",
      },
      default: false,
      shownWhen: NOTICES_ON,
    },
    {
      id: "noticeSaveFailed",
      type: "toggle",
      label: {
        "en-US": "When a session cannot be saved",
        "pt-BR": "Quando uma sessão não pode ser salva",
      },
      description: {
        "en-US": "Once, until a session is saved again",
        "pt-BR": "Uma vez, até uma sessão ser salva de novo",
      },
      default: false,
      shownWhen: NOTICES_ON,
    },
  ],
};

/** The settings every edition declares: the cards, their layout first and their look last, the
 *  notices, and the history's length. */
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
          id: "cardMode",
          type: "select",
          label: {
            "en-US": "Layout",
            "pt-BR": "Disposição",
          },
          description: {
            "en-US": "How the cards sit left of the menu",
            "pt-BR": "Como os cartões ficam à esquerda do menu",
          },
          default: "stack",
          shownWhen: CARDS_ON,
          options: [
            {
              value: "stack",
              label: {
                "en-US": "Stack",
                "pt-BR": "Pilha",
              },
            },
            {
              value: "list",
              label: {
                "en-US": "List",
                "pt-BR": "Lista",
              },
            },
            {
              value: "grid",
              label: {
                "en-US": "Grid",
                "pt-BR": "Grade",
              },
            },
            {
              value: "panel",
              label: {
                "en-US": "Panel",
                "pt-BR": "Painel",
              },
            },
          ],
        },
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
          id: "gridSize",
          type: "select",
          label: {
            "en-US": "Grid size",
            "pt-BR": "Tamanho da grade",
          },
          description: {
            "en-US": "The most blocks the grid shows",
            "pt-BR": "O máximo de blocos que a grade mostra",
          },
          default: 4,
          shownWhen: IN_THE_GRID,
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
            "en-US": "Where the text sits next to the big picture",
            "pt-BR": "Onde o texto fica em relação à imagem grande",
          },
          default: "below",
          shownWhen: IN_THE_GRID,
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
          shownWhen: CARDS_ON,
        },
        {
          id: "cardPicture",
          type: "select",
          label: {
            "en-US": "Picture on each card",
            "pt-BR": "Imagem em cada cartão",
          },
          description: {
            "en-US": "Stacked: which of the game's pictures the card shows",
            "pt-BR": "Empilhados: qual imagem do jogo o cartão mostra",
          },
          default: "icon",
          shownWhen: [...ICONS_ON, { field: "cardMode", is: ["stack"] }],
          options: [GAME_ICON, GAME_COVER, KIND_ICON],
        },
        {
          id: "listPicture",
          type: "select",
          label: {
            "en-US": "Picture in the list",
            "pt-BR": "Imagem na lista",
          },
          description: {
            "en-US": "Which of the game's pictures each row shows",
            "pt-BR": "Qual imagem do jogo cada linha mostra",
          },
          default: "icon",
          shownWhen: [...ICONS_ON, { field: "cardMode", is: ["list"] }],
          options: [GAME_ICON, GAME_COVER, KIND_ICON],
        },
        {
          id: "gridPicture",
          type: "select",
          label: {
            "en-US": "Picture in the grid",
            "pt-BR": "Imagem na grade",
          },
          description: {
            "en-US": "Which of the game's pictures each block shows",
            "pt-BR": "Qual imagem do jogo cada bloco mostra",
          },
          default: "cover",
          shownWhen: [...ICONS_ON, { field: "cardMode", is: ["grid"] }],
          options: [GAME_COVER, GAME_BANNER, GAME_ICON, KIND_ICON],
        },
        {
          id: "panelPicture",
          type: "select",
          label: {
            "en-US": "Picture in the panel",
            "pt-BR": "Imagem no painel",
          },
          description: {
            "en-US": "Which of the game's pictures each card shows",
            "pt-BR": "Qual imagem do jogo cada cartão mostra",
          },
          default: "icon",
          shownWhen: [...ICONS_ON, { field: "cardMode", is: ["panel"] }],
          options: [GAME_ICON, GAME_COVER, KIND_ICON],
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
          shownWhen: CARDS_ON,
        },
        {
          id: "appearance",
          type: "select",
          label: {
            "en-US": "Cards' look",
            "pt-BR": "Visual dos cartões",
          },
          default: "native",
          shownWhen: CARDS_ON,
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
        {
          // Drawn as one row per game, each bringing it back, after the cards' look.
          id: "hiddenGames",
          type: "text",
          label: {
            "en-US": "Hidden from the cards",
            "pt-BR": "Escondidos dos cartões",
          },
          default: "",
          maxLength: 2000,
          shownWhen: notDrawn("hiddenGames"),
        },
        {
          // Written from a game's page, one switch per game.
          id: "idleLeftOut",
          type: "text",
          label: {
            "en-US": "Games counted only with input",
            "pt-BR": "Jogos contados só com interação",
          },
          description: {
            "en-US": "Their time with no input on the controls is left out of their sessions.",
            "pt-BR": "O tempo sem toque nos controles fica fora das sessões deles.",
          },
          default: "",
          maxLength: 2000,
          shownWhen: notDrawn("idleLeftOut"),
        },
      ],
    },
    NOTICES_SECTION,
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
            {
              value: 365,
              label: {
                "en-US": "1 year",
                "pt-BR": "1 ano",
              },
            },
            {
              value: KEEP_ALL_DAYS,
              label: {
                "en-US": "Everything",
                "pt-BR": "Tudo",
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
        {
          id: "mergeGapMinutes",
          type: "number",
          label: {
            "en-US": "Join a game opened again within (minutes)",
            "pt-BR": "Juntar um jogo aberto de novo em até (minutos)",
          },
          description: {
            "en-US":
              "A game opened again this soon after it closed goes on in the same session. Sessions already folded into the history stay as they are",
            "pt-BR":
              "Um jogo aberto de novo até esse tempo depois de fechar segue na mesma sessão. As sessões já guardadas no histórico ficam como estão",
          },
          default: 2,
          min: 1,
          max: 10,
          step: 1,
        },
      ],
    },
  ],
};

/**
 * The native integrations, declared apart: only an edition that offers an area declares them, and
 * they stay on the device, out of every backup.
 */
export const NATIVE_SECTION: ShDeclaredSection = {
  id: "native",
  label: {
    "en-US": "Native integrations",
    "pt-BR": "Integrações nativas",
  },
  fields: [
    {
      id: "nativeIntegrations",
      type: "toggle",
      label: {
        "en-US": "Native integrations",
        "pt-BR": "Integrações nativas",
      },
      description: {
        "en-US": "Let QuickLayer show what you turn on on the client's own surfaces",
        "pt-BR": "Deixar o QuickLayer mostrar o que você ligar nas superfícies do próprio cliente",
      },
      default: false,
    },
    {
      // With the master and the `notices` consent, says the notices are on; `carryNotices`
      // reads it.
      id: "nativeNotices",
      type: "toggle",
      label: {
        "en-US": "Notifications",
        "pt-BR": "Notificações",
      },
      description: {
        "en-US": "As the client's own notifications",
        "pt-BR": "Como notificações do próprio cliente",
      },
      default: false,
      shownWhen: notDrawn("nativeNotices"),
    },
    {
      id: "nativePerformance",
      type: "toggle",
      label: {
        "en-US": "Performance tab",
        "pt-BR": "Aba de desempenho",
      },
      description: {
        "en-US": "The game running now, its session and today's time",
        "pt-BR": "O jogo aberto agora, a sessão e o tempo de hoje",
      },
      default: false,
    },
    {
      id: "nativeQuickSettings",
      type: "toggle",
      label: {
        "en-US": "Quick Settings tab",
        "pt-BR": "Aba de configurações rápidas",
      },
      description: {
        "en-US": "Pause and resume the capture",
        "pt-BR": "Pausar e retomar a captura",
      },
      default: false,
    },
    {
      id: "nativeConsent",
      type: "text",
      label: {
        "en-US": "Accepted areas",
        "pt-BR": "Áreas aceitas",
      },
      description: {
        "en-US": "The areas you accepted when you turned them on",
        "pt-BR": "As áreas que você aceitou ao ligá-las",
      },
      default: "",
    },
  ],
};

/**
 * The update check and the own tab, declared apart like the native integrations: only an edition
 * that offers them declares them.
 */
export const ADDITIONAL_SECTION: ShDeclaredSection = {
  id: "additional",
  label: {
    "en-US": "Additional features",
    "pt-BR": "Recursos adicionais",
  },
  fields: [
    {
      id: "checkUpdates",
      type: "toggle",
      label: {
        "en-US": "Check for updates",
        "pt-BR": "Procurar atualizações",
      },
      description: {
        "en-US": "Asks QuickLayer's releases for a newer version",
        "pt-BR": "Pergunta às versões do QuickLayer se há uma mais nova",
      },
      default: true,
    },
    {
      id: "betaChannel",
      type: "toggle",
      label: {
        "en-US": "Beta channel",
        "pt-BR": "Canal beta",
      },
      description: {
        "en-US": "Offers the test versions too",
        "pt-BR": "Oferece também as versões de teste",
      },
      default: false,
      shownWhen: { field: "checkUpdates", is: [true] },
    },
    {
      id: "ownTab",
      type: "toggle",
      label: {
        "en-US": "Own tab (experimental)",
        "pt-BR": "Aba própria (experimental)",
      },
      description: {
        "en-US": "QuickLayer in a tab of its own in the Quick Access menu",
        "pt-BR": "O QuickLayer numa aba própria do menu de acesso rápido",
      },
      default: false,
    },
  ],
};

// Each row of the save reading means nothing while the one above it is off.
const SAVES_ON: ShDeclaredCondition = { field: "readSaves", is: [true] };
const REENTRY_ON: readonly ShDeclaredCondition[] = [SAVES_ON, { field: "reentry", is: [true] }];

const daysOption = (value: number, en: string, pt: string): ShDeclaredOption => ({
  value,
  label: { "en-US": en, "pt-BR": pt },
});

/**
 * The save reading and Reentry, declared apart like the native integrations: only an edition that
 * reads saves declares them. Everything starts off.
 * @since 0.3.0
 */
export const SAVES_SECTION: ShDeclaredSection = {
  id: "saves",
  label: { "en-US": "Saves", "pt-BR": "Saves" },
  fields: [
    {
      id: "readSaves",
      type: "toggle",
      label: { "en-US": "Read save progress", "pt-BR": "Ler o progresso dos saves" },
      description: {
        "en-US": "When your games last saved; no save is opened",
        "pt-BR": "Quando os seus jogos salvaram por último; nenhum save é aberto",
      },
      default: false,
    },
    {
      id: "savesAccepted",
      type: "toggle",
      label: { "en-US": "Save reading accepted", "pt-BR": "Leitura de saves aceita" },
      default: false,
      shownWhen: notDrawn("savesAccepted"),
    },
    {
      id: "savesListDays",
      type: "select",
      label: {
        "en-US": "Check the list of save places",
        "pt-BR": "Conferir a lista de locais de save",
      },
      description: {
        "en-US": "Downloaded again only when it changed",
        "pt-BR": "Baixada de novo só quando mudou",
      },
      default: 7,
      shownWhen: SAVES_ON,
      options: [
        daysOption(1, "Every day", "Todo dia"),
        daysOption(7, "Every week", "Toda semana"),
        daysOption(14, "Every 2 weeks", "A cada 2 semanas"),
        daysOption(30, "Every month", "Todo mês"),
      ],
    },
    {
      id: "reentry",
      type: "toggle",
      label: { "en-US": "Reentry", "pt-BR": "Reentry" },
      description: {
        "en-US": "When you return to a game after a break",
        "pt-BR": "Quando você volta a um jogo depois de uma pausa",
      },
      default: false,
      shownWhen: SAVES_ON,
    },
    {
      id: "reentryAfter",
      type: "select",
      label: { "en-US": "Show after", "pt-BR": "Mostrar depois de" },
      description: {
        "en-US": "Days since the last session",
        "pt-BR": "Dias desde a última sessão",
      },
      default: 3,
      shownWhen: REENTRY_ON,
      options: [
        daysOption(0, "Next day", "No dia seguinte"),
        daysOption(3, "3 days", "3 dias"),
        daysOption(7, "7 days", "7 dias"),
        daysOption(14, "14 days", "14 dias"),
        daysOption(30, "30 days", "30 dias"),
      ],
    },
    {
      id: "reentryBar",
      type: "toggle",
      label: { "en-US": "Achievements bar", "pt-BR": "Barra de conquistas" },
      description: {
        "en-US": "Your achievements under the card",
        "pt-BR": "Suas conquistas sob o cartão",
      },
      default: false,
      shownWhen: REENTRY_ON,
    },
    {
      id: "reentryKeepBar",
      type: "toggle",
      label: { "en-US": "Keep it after Reentry", "pt-BR": "Manter depois do Reentry" },
      description: {
        "en-US": "Under the running game's card until the session ends",
        "pt-BR": "Sob o cartão do jogo aberto até o fim da sessão",
      },
      default: false,
      shownWhen: [...REENTRY_ON, { field: "reentryBar", is: [true] }],
    },
  ],
};

/** The type of a declared setting's value. */
export type SettingDefault = string | number | boolean;

/** Each declared setting's default, by id. */
export const DEFAULT_SETTINGS: Readonly<Record<string, SettingDefault>> =
  /* @__PURE__ */ Object.fromEntries(
    SETTINGS_DECLARATION.sections.flatMap((section) =>
      section.fields.map((field) => [field.id, field.default as SettingDefault]),
    ),
  );

/**
 * The declared settings as a full backup carries them. Each one a backup brings back goes through
 * the port's own write, so a value its field refuses leaves the setting as it is.
 *
 * @example
 * const engine = createEngine({ kv, storage: "persistent", source, clock, scheduler,
 *   data: { settings: backupSettings(settingsPort) } });
 */
export function backupSettings(port: Pick<ShSettingsPort, "get" | "set">): SettingsValues {
  const declared = (id: string, value: unknown): value is SettingDefault =>
    id in DEFAULT_SETTINGS && typeof value === typeof DEFAULT_SETTINGS[id];
  return {
    get: () => port.get(),
    set(values) {
      for (const [id, value] of Object.entries(values))
        if (declared(id, value)) port.set(id, value);
    },
  };
}

/** The panel's icon, as an SVG document. */
export const PANEL_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="4" width="13" height="4" rx="1.5"/><rect x="3" y="10" width="13" height="4" rx="1.5"/><rect x="3" y="16" width="13" height="4" rx="1.5"/><rect x="18.9" y="4" width="2.2" height="16" rx="1.1"/></svg>';
