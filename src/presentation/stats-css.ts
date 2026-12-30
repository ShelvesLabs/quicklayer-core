import { IN, tokens } from "./theme";

/** The page's own rules, beside the UI library's stylesheet: a level below the first keeps the
 *  page's full height, each game's picture its box, and a day's sessions sit over its hours. */
export const STATS_CSS = `${tokens(`
--ql-game-art-size:32px;
--ql-game-art-capsule-height:48px;
--ql-game-art-radius:var(--ql-radius-sm);
--ql-game-art-bg:var(--ql-surface-raised);
--ql-lane-height:40px;
--ql-lane-gap:var(--sh-gap-sm);
--ql-lane-session-min:10px;
--ql-lane-session-bg:var(--ql-accent);
--ql-lane-session-doubt:color-mix(in srgb,var(--ql-accent) 40%,var(--ql-surface));
--ql-lane-session-stripe:var(--sh-gap-xs);
--ql-lane-session-open:3px dotted var(--sh-text-strong);
--ql-lane-session-art:var(--sh-icon);
--ql-lane-line:1px solid var(--sh-border-strong);
--ql-lane-half:50%;
`)}
${IN}{--ql-game-art-radius:var(--ql-radius-sm)}
${IN}{--ql-lane-gap:var(--sh-gap-sm);--ql-lane-session-art:var(--sh-icon)}
${IN} .ql-level{height:100%}
${IN} .ql-dialog-level{display:grid;place-items:center;box-sizing:border-box;min-height:100%;padding:var(--ql-gap-lg)}
${IN} .ql-name{display:inline-flex;flex-wrap:wrap;align-items:center;gap:var(--ql-gap-sm)}
${IN} .ql-dim{color:var(--ql-text-dim)}
${IN} .ql-dialog{display:contents}
${IN} .ql-fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--ql-gap-md);align-items:start}
${IN} .ql-game-art{display:block;flex:0 0 auto;width:var(--ql-game-art-size);height:var(--ql-game-art-size);border-radius:var(--ql-game-art-radius);object-fit:cover;background:var(--ql-game-art-bg)}
${IN} .ql-game-art--capsule{height:var(--ql-game-art-capsule-height)}
${IN} .ql-title-note{margin-inline-start:var(--ql-gap-md);color:var(--ql-text-dim);font-weight:400}
${IN} .ql-note{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;white-space:pre-line}
${IN} .ql-lanes{padding-block:var(--ql-gap-sm)}
${IN} .ql-lanes__plot{position:relative;isolation:isolate;height:calc(var(--ql-lanes)*var(--ql-lane-height))}
${IN} .ql-lanes__line{position:absolute;inset-block:0;inset-inline-start:calc(var(--ql-lane-from)*100%);border-inline-start:var(--ql-lane-line)}
${IN} .ql-lanes__session{position:absolute;display:flex;align-items:center;justify-content:center;overflow:hidden;box-sizing:border-box;inset-inline-start:min(calc(var(--ql-lane-from)*100%),calc(100% - var(--ql-lane-session-min)));top:calc(var(--ql-lane-place)*var(--ql-lane-height));width:max(var(--ql-lane-session-min),calc(var(--ql-lane-length)*100%));height:calc(var(--ql-lane-height) - var(--ql-lane-gap));border-radius:var(--ql-radius-sm);background:var(--ql-lane-session-bg)}
${IN} .ql-lanes__session .ql-game-art{--ql-game-art-size:var(--ql-lane-session-art);--ql-game-art-capsule-height:var(--ql-lane-session-art)}
${IN} .ql-lanes__session[data-doubt]{background:repeating-linear-gradient(135deg,var(--ql-lane-session-bg) 0 var(--ql-lane-session-stripe),var(--ql-lane-session-doubt) var(--ql-lane-session-stripe) calc(2*var(--ql-lane-session-stripe)))}
${IN} .ql-lanes__session[data-eve]{border-start-start-radius:0;border-end-start-radius:0;border-inline-start:var(--ql-lane-session-open)}
${IN} .ql-lanes__session[data-on]{border-start-end-radius:0;border-end-end-radius:0;border-inline-end:var(--ql-lane-session-open)}
${IN} .ql-lanes__hours{position:relative;height:1lh;margin-top:var(--ql-gap-xs);font-size:var(--ql-fs-xs);color:var(--ql-text-faint)}
${IN} .ql-lanes__hour{position:absolute;inset-inline-start:calc(var(--ql-lane-from)*100%);translate:calc(-1*var(--ql-lane-half))}
${IN} .ql-lanes__hour:first-child{translate:0}
${IN} .ql-lanes__hour:last-child{translate:-100%}
`;
