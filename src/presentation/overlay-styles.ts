// The cards are the UI library's card layer, which lays out the stack, the list, the grid and the
// panel and sizes them by the space the edition gives. QuickLayer sets the layer's tokens from its
// own, so a theme reaches the cards through --ql-*, and adds what is its own: the clean look, the
// type icon, the art's shapes and the quiet note, whose text may take more than one line. In a grid
// block the name and the reason take up to two lines each, as wide as the block, and the list draws
// the running game's row on the list's own background.
import { IN, tokens } from "./theme";

const TOKENS = tokens(`
--ql-gap:var(--sh-layer-gap);
--ql-items-gap:var(--sh-layer-cards-gap);
--ql-stack-width:var(--sh-layer-stack-width);
--ql-list-width:var(--sh-layer-list-width);
--ql-quiet-width:20em;
--ql-compact-width:13.75em;
--ql-wide-width:21.25em;
--ql-wide-gap:.75em;
--ql-layer-bg:var(--sh-layer-list-bg);
--ql-layer-pad:var(--sh-layer-list-pad);
--ql-card-bg:var(--sh-layer-card-bg);
--ql-card-bg-stack:var(--sh-qam-bg);
--ql-card-bg-clean:var(--ql-surface-raised);
--ql-card-radius:var(--sh-look-radius-md,var(--ql-radius-md));
--ql-card-pad:var(--sh-layer-card-pad);
--ql-card-shadow:var(--sh-layer-card-shadow);
--ql-card-focus-scale:var(--sh-layer-focus-scale);
--ql-card-shadow-clean:0 0 transparent;
--ql-layer-bg-clean:transparent;
--ql-name-color:var(--sh-layer-name);
--ql-why-color:var(--sh-layer-detail);
--ql-icon:var(--sh-layer-media);
--ql-icon-radius:var(--sh-look-radius-sm,var(--ql-radius-sm));
--ql-icon-list:var(--sh-layer-media-list);
--ql-icon-dense:var(--sh-layer-media-dense);
--ql-icon-list-dense:var(--sh-layer-media-list-dense);
--ql-icon-below:var(--sh-layer-media-below);
--ql-icon-beside:var(--sh-layer-media-beside);
--ql-type-bg:var(--ql-accent-soft);
--ql-type-color:var(--ql-accent);
--ql-list-text-shadow:0 1px 3px rgba(0,0,0,.7);
--ql-list-divider:var(--sh-layer-list-divider);
--ql-list-divider-opened:transparent;
--ql-block-max:var(--sh-layer-block-max);
--ql-lead-accent:var(--sh-layer-accent);
--ql-lead-bg:var(--sh-layer-featured-bg);
--ql-lead-bg-list:transparent;
--ql-lead-icon:var(--sh-layer-media-featured);
--ql-lead-icon-grid:var(--sh-layer-media-featured-grid);
--ql-lead-width:var(--sh-layer-featured-width);
--ql-lead-height:var(--sh-layer-featured-row);
--ql-lead-grid-min:var(--sh-layer-featured-min);
--ql-panel-width:var(--sh-layer-panel-width);
--ql-panel-width-wide:clamp(min(100cqi,19em),78cqi,32.5em);
--ql-panel-bg:var(--sh-qam-bg);
--ql-panel-bg-clean:var(--ql-surface);
--ql-panel-line:var(--sh-layer-panel-line);
--ql-panel-line-clean:1px solid var(--ql-border);
--ql-panel-card-shadow:var(--sh-layer-panel-card-shadow);
--ql-panel-text-shadow-clean:0 0 1px #000,0 0 2px rgba(0,0,0,.95),0 1px 3px rgba(0,0,0,.85);
--ql-play-head:20em;
--ql-play-gap:10px;
--ql-play-card-pad:10px 12px;
--ql-play-banner-panel:86px;
--ql-play-banner-list:64px;
--ql-play-banner-grid:44px;
--ql-reentry-gap:var(--ql-gap-xs);
--ql-reentry-line-size:var(--ql-fs-sm);
--ql-quiet-opacity:.72;
--ql-quiet-why-size:var(--ql-fs-xs);
`);

const PLAY = `${IN} .ql-slot.ql-play`;

/**
 * The arrangement's own stylesheet text, which `OverlayCardRoot` mounts beside the UI library's.
 */
export const OVERLAY_CSS = `${TOKENS}
${IN}{--ql-card-radius:var(--sh-look-radius-md,var(--ql-radius-md));--ql-icon-radius:var(--sh-look-radius-sm,var(--ql-radius-sm))}
${IN} .ql-layer{--sh-layer-gap:var(--ql-gap);--sh-layer-cards-gap:var(--ql-items-gap);--sh-layer-stack-width:var(--ql-stack-width);--sh-layer-list-width:var(--ql-list-width);--sh-layer-featured-width:var(--ql-lead-width);--sh-layer-block-max:var(--ql-block-max);--sh-layer-featured-row:var(--ql-lead-height);--sh-layer-featured-min:var(--ql-lead-grid-min)}
${IN} .ql-layer{--sh-layer-card-bg:var(--ql-card-bg);--sh-layer-card-pad:var(--ql-card-pad);--sh-layer-card-shadow:var(--ql-card-shadow);--sh-layer-list-bg:var(--ql-layer-bg);--sh-layer-list-pad:var(--ql-layer-pad);--sh-layer-list-divider:var(--ql-list-divider);--sh-layer-text-shadow:var(--ql-text-shadow,none)}
${IN} .ql-layer{--sh-layer-name:var(--ql-name-color);--sh-layer-detail:var(--ql-why-color);--sh-layer-accent:var(--ql-lead-accent);--sh-layer-featured-bg:var(--ql-lead-bg)}
${IN} .ql-layer{--sh-layer-media:var(--ql-icon);--sh-layer-media-list:var(--ql-icon-list);--sh-layer-media-dense:var(--ql-icon-dense);--sh-layer-media-list-dense:var(--ql-icon-list-dense);--sh-layer-media-below:var(--ql-icon-below);--sh-layer-media-beside:var(--ql-icon-beside);--sh-layer-media-featured:var(--ql-lead-icon);--sh-layer-media-featured-grid:var(--ql-lead-icon-grid)}
${IN} .ql-slot[data-sh-folded]{--sh-layer-media-featured:var(--ql-icon)}
${IN} .ql-slot[data-sh-folded][data-sh-dense]{--sh-layer-media-featured:var(--ql-icon-dense)}
${IN} .ql-layer{--sh-layer-panel-width:var(--ql-panel-width);--sh-layer-panel-line:var(--ql-panel-line);--sh-layer-panel-card-shadow:var(--ql-panel-card-shadow);--sh-layer-ground-bg:var(--ql-panel-bg);--sh-layer-focus-scale:var(--ql-card-focus-scale)}
${IN}.ql-root{height:100%}
${IN} .ql-layer{height:100%;contain:layout}
${IN} .ql-layer[data-ql-appearance="clean"]{--ql-card-bg:var(--ql-card-bg-clean);--ql-layer-bg:var(--ql-layer-bg-clean);--ql-layer-pad:0;--ql-panel-bg:var(--ql-panel-bg-clean);--ql-panel-line:var(--ql-panel-line-clean);--ql-text-shadow:var(--ql-list-text-shadow)}
${IN} .ql-layer[data-ql-appearance="clean"] .ql-card:not(.ql-card--current){--sh-layer-card-shadow:var(--ql-card-shadow-clean)}
${IN} .ql-layer[data-ql-appearance="clean"] .ql-slot[data-sh-arrange="panel"]{--sh-layer-text-shadow:var(--ql-panel-text-shadow-clean);text-shadow:var(--sh-layer-text-shadow)}
${IN} .ql-card{border-radius:var(--ql-card-radius)}
${IN} .ql-layer[data-ql-panel~="wide"]{--ql-panel-width:var(--ql-panel-width-wide)}
${IN} .ql-layer[data-ql-panel~="filled"]{--sh-layer-panel-bg:var(--ql-panel-bg)}
${IN} .sh-layer-card__media>.ql-icon{border-radius:var(--ql-icon-radius)}
${IN} .sh-layer-card__media>.ql-icon--type{display:flex;align-items:center;justify-content:center;padding:calc(var(--sh-layer-media) * .18);background:var(--ql-type-bg);color:var(--ql-type-color)}
${IN} .ql-icon--type svg{display:block;width:100%;height:100%}
${IN} .sh-layer-card__media>.ql-icon--capsule{height:calc(var(--sh-layer-media) * 1.5)}
${IN} .sh-layer-card__media>.ql-icon--header{width:calc(var(--sh-layer-media) * 2.14);max-width:100%}
${IN} .ql-layer:not([data-ql-appearance="clean"]) .ql-slot[data-sh-arrange="stack"]{--sh-layer-card-bg:var(--ql-card-bg-stack)}
${IN} .ql-slot[data-sh-arrange="list"]{--sh-layer-featured-bg:var(--ql-lead-bg-list)}
${IN} .ql-slot[data-sh-arrange="list"] .ql-card[aria-expanded="true"]{border-top-color:var(--ql-list-divider-opened);border-radius:var(--sh-look-radius-sm,var(--ql-radius-sm))}
${IN} .ql-slot[data-sh-arrange="list"] .ql-card[aria-expanded="true"]+.ql-card{border-top-color:var(--ql-list-divider-opened)}
${IN} .ql-slot:is([data-sh-arrange="list"],[data-sh-arrange="grid"])[data-sh-opened]>.sh-card-arrangement__items{translate:var(--sh-layer-gap-beside) min(0px,(100% - 100cqb) / 2)}
${IN} .ql-slot[data-sh-arrange="grid"] .sh-layer-card__text{align-self:stretch}
${IN} .ql-slot[data-sh-arrange="grid"] :is(.sh-layer-card__name,.sh-layer-card__detail){display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;overflow-wrap:anywhere}
${IN} .sh-section.ql-play-head{padding-block-start:calc(2 * var(--sh-layer-panel-inset))}
${IN} .sh-section.ql-play-head>.sh-section__header{padding-block-start:0}
${IN} .ql-play-banner{display:block;width:calc(100% - 2 * var(--ql-pad-x));margin:0 var(--ql-pad-x);height:var(--ql-play-banner,var(--ql-play-banner-panel));border-radius:var(--ql-icon-radius);object-fit:cover}
${IN} .ql-play-banner[hidden]{display:none}
${IN} .ql-play-totals>.sh-row:first-child{scroll-margin-top:var(--ql-play-head)}
${PLAY}{height:auto;min-height:100%;align-items:flex-start;container-type:inline-size;--ql-play-banner:var(--ql-play-banner-list)}
${PLAY}[data-sh-arrange="grid"]{--ql-play-banner:var(--ql-play-banner-grid)}
${PLAY} .ql-play-banner{width:100%;margin:0}
${PLAY} .ql-card.sh-focusable{pointer-events:auto}
${PLAY} .ql-play-row{display:flex;justify-content:space-between;gap:var(--ql-gap);font-weight:normal}
${PLAY} .ql-play-value{color:var(--ql-why-color)}
${PLAY}[data-sh-arrange="grid"] .sh-card-arrangement__items{gap:var(--ql-play-gap);width:100%}
${PLAY}[data-sh-arrange="grid"] .ql-card{width:100%;padding:var(--ql-play-card-pad)}
${PLAY}[data-sh-arrange="grid"] .ql-card:not([data-sh-featured],.ql-play-action){width:calc((100% - var(--ql-play-gap)) / 2)}
${IN} .ql-reentry-lines{display:flex;flex-direction:column;gap:var(--ql-reentry-gap);min-width:0;font-size:var(--ql-reentry-line-size);color:var(--ql-why-color)}
${IN} .ql-reentry-line{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${IN} .ql-reentry-line b{color:var(--ql-name-color)}
${IN} .ql-quiet{opacity:var(--ql-quiet-opacity)}
${IN} .ql-quiet .sh-layer-card__name{white-space:normal;font-size:var(--ql-quiet-why-size);font-weight:normal;color:var(--ql-why-color)}
${IN} .ql-layer[data-ql-state="quiet"] :is([data-sh-arrange="list"],[data-sh-arrange="grid"]) .ql-quiet{width:var(--ql-quiet-width);max-width:100%}
${IN} .ql-layer[data-ql-state="quiet"] [data-sh-arrange="grid"] .sh-card-arrangement__items{width:auto}
${IN} .ql-layer[data-ql-layout="compact"] .sh-card-arrangement__items{width:var(--ql-compact-width)}
${IN} .ql-layer[data-ql-layout="1080p"] .sh-card-arrangement__items{width:var(--ql-wide-width);gap:var(--ql-wide-gap)}
`;
