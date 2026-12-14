// Sizes follow the slot and each card through container queries, never the window. The stack
// adds no gap of its own: the column it sits in places its block. The list and the grid fill the
// area the edition gives them, and the grid's blocks shrink to fit its height as well as its
// width: a block with its text below is about one and a half times as tall as it is wide. A
// crowded or narrow card keeps its font size, and text set beside the art stays beside it. A
// game's name and the reason take one line each, cut with an ellipsis; the card that has the focus
// moves them to show the rest. The native look keeps the library's overlay card, the client's own
// popup surface, and sets the list on one block of it; only the clean look restyles the card. The
// running game's card is set apart by a ring and an accent title, never a strip of colour.
import { IN, tokens } from "./theme";

const TOKENS = tokens(`
--ql-gap:16px;
--ql-items-gap:8px;
--ql-stack-width:280px;
--ql-list-width:520px;
--ql-quiet-width:320px;
--ql-compact-width:220px;
--ql-wide-width:340px;
--ql-wide-gap:12px;
--ql-layer-bg:var(--ql-surface-overlay);
--ql-layer-radius:var(--ql-radius-md);
--ql-layer-pad:4px 16px;
--ql-layer-shadow:0 6px 24px rgba(0,0,0,.45);
--ql-card-bg:var(--ql-surface-overlay);
--ql-card-bg-clean:var(--ql-surface-raised);
--ql-card-radius:var(--sh-look-radius-md,var(--ql-radius-md));
--ql-card-pad:12px 14px;
--ql-card-grid-pad:14px;
--ql-card-shadow:var(--ql-layer-shadow);
--ql-card-focus-scale:1;
--ql-card-gap:12px;
--ql-text-gap:2px;
--ql-name-color:var(--ql-text);
--ql-name-size:var(--ql-fs-md);
--ql-name-size-wide:var(--ql-fs-lg);
--ql-why-color:var(--ql-text-dim);
--ql-why-size:var(--ql-fs-sm);
--ql-why-leading:1.35;
--ql-icon:32px;
--ql-icon-radius:var(--ql-radius-sm);
--ql-icon-list:36px;
--ql-icon-dense:28px;
--ql-icon-list-dense:30px;
--ql-icon-below:clamp(44px,45cqi,96px);
--ql-icon-beside:clamp(36px,30cqi,64px);
--ql-type-bg:var(--ql-accent-soft);
--ql-type-color:var(--ql-accent);
--ql-list-card-bg:transparent;
--ql-list-card-pad:12px 4px;
--ql-list-text-shadow:0 1px 3px rgba(0,0,0,.7);
--ql-list-divider:1px solid rgba(255,255,255,.18);
--ql-dense-gap:6px;
--ql-dense-pad-y:7px;
--ql-block-max:220px;
--ql-lead-accent:var(--ql-accent);
--ql-lead-bg:var(--ql-accent-soft);
--ql-lead-radius:var(--ql-radius-sm);
--ql-lead-shadow:0 0 0 1px var(--ql-accent-soft),var(--ql-layer-shadow);
--ql-lead-icon:48px;
--ql-lead-icon-grid:56px;
--ql-lead-name-size:var(--ql-fs-lg);
--ql-lead-width:340px;
--ql-lead-pad:16px 18px;
--ql-lead-list-pad:16px 12px;
--ql-lead-height:88px;
--ql-lead-grid-min:360px;
--ql-quiet-opacity:.72;
--ql-quiet-why-size:var(--ql-fs-xs);
`);

/**
 * The arrangement's own stylesheet text, which `OverlayCardRoot` mounts beside the UI library's.
 */
export const OVERLAY_CSS = `${TOKENS}
${IN}.ql-root{height:100%}
${IN} .ql-slot{display:flex;width:100%;height:100%;pointer-events:none;user-select:none;container-type:inline-size}
${IN} .ql-items{display:flex;flex-direction:column;gap:var(--ql-items-gap);max-width:100%;min-width:0}
${IN} .ql-card{container-type:inline-size;min-width:0;padding:var(--ql-card-pad);border-radius:var(--ql-card-radius);background:var(--ql-card-bg);box-shadow:var(--ql-card-shadow)}
${IN} .ql-card__body{display:flex;flex-direction:column;min-width:0}
${IN} .ql-card--icon .ql-card__body{flex-direction:row;align-items:center;gap:var(--ql-card-gap)}
${IN} .ql-card__text{display:flex;flex-direction:column;gap:var(--ql-text-gap);flex:1 1 auto;min-width:0;max-width:100%}
${IN} .ql-card__name{font-size:var(--ql-name-size);font-weight:600;color:var(--ql-name-color)}
${IN} .ql-card__why{font-size:var(--ql-why-size);color:var(--ql-why-color);line-height:var(--ql-why-leading)}
${IN} .ql-slot[data-ql-appearance="clean"] .ql-card{background:var(--ql-card-bg-clean);box-shadow:none}
${IN} .ql-quiet{opacity:var(--ql-quiet-opacity)}
${IN} .ql-quiet .ql-card__why{font-size:var(--ql-quiet-why-size)}
${IN} .ql-icon{flex:0 0 auto;width:var(--ql-icon);height:var(--ql-icon);border-radius:var(--ql-icon-radius);object-fit:cover}
${IN} .ql-icon--type{display:flex;align-items:center;justify-content:center;padding:calc(var(--ql-icon) * .18);background:var(--ql-type-bg);color:var(--ql-type-color)}
${IN} .ql-icon--type svg{display:block;width:100%;height:100%}
@container (min-width:320px){
${IN} .ql-card__name{font-size:var(--ql-name-size-wide)}
}
${IN} .ql-slot[data-ql-mode="stack"]{justify-content:flex-end;align-items:flex-start}
${IN} .ql-slot[data-ql-mode="stack"] .ql-items{width:var(--ql-stack-width)}
${IN} .ql-slot[data-ql-mode="list"],${IN} .ql-slot[data-ql-mode="grid"]{justify-content:center;align-items:center;padding:var(--ql-gap);container-type:size}
${IN} .ql-slot[data-ql-mode="list"] .ql-items{width:var(--ql-list-width);gap:0}
${IN} .ql-slot[data-ql-mode="list"] .ql-card{--ql-icon:var(--ql-icon-list);padding:var(--ql-list-card-pad);background:var(--ql-list-card-bg);box-shadow:none;border-radius:0;text-shadow:var(--ql-list-text-shadow)}
${IN} .ql-slot[data-ql-mode="list"] .ql-card+.ql-card{border-top:var(--ql-list-divider)}
${IN} .ql-slot[data-ql-mode="list"] .ql-card--current .ql-card__title{color:var(--ql-lead-accent)}
${IN} .ql-slot[data-ql-mode="list"][data-ql-appearance="native"] .ql-items{padding:var(--ql-layer-pad);border-radius:var(--ql-layer-radius);background:var(--ql-layer-bg);box-shadow:var(--ql-layer-shadow)}
${IN} .ql-slot[data-ql-mode="list"][data-ql-appearance="native"] .ql-card{text-shadow:none}
${IN} .ql-slot[data-ql-dense="on"] .ql-items{gap:var(--ql-dense-gap)}
${IN} .ql-slot[data-ql-dense="on"] .ql-card{--ql-icon:var(--ql-icon-dense);padding-top:var(--ql-dense-pad-y);padding-bottom:var(--ql-dense-pad-y);gap:var(--ql-text-gap)}
${IN} .ql-slot[data-ql-dense="on"] .ql-card:not(.ql-card--current) .ql-card__title{display:none}
${IN} .ql-slot[data-ql-mode="list"][data-ql-dense="on"] .ql-items{gap:0}
${IN} .ql-slot[data-ql-mode="list"][data-ql-dense="on"] .ql-card{--ql-icon:var(--ql-icon-list-dense)}
${IN} .ql-slot[data-ql-mode="grid"]{--ql-tall:1.5;--ql-block:min(var(--ql-block-max),calc((100cqi - 2 * var(--ql-gap) - (var(--ql-cols) - 1) * var(--ql-gap)) / var(--ql-cols)),calc((100cqb - 2 * var(--ql-gap) - var(--ql-lead-h,0px) - (var(--ql-rows) - 1) * var(--ql-gap)) / var(--ql-rows) / var(--ql-tall)))}
${IN} .ql-slot[data-ql-mode="grid"][data-ql-text="beside"]{--ql-tall:.8}
${IN} .ql-slot[data-ql-mode="grid"] .ql-items{flex-direction:row;flex-wrap:wrap;justify-content:center;gap:var(--ql-gap);width:calc(var(--ql-cols) * var(--ql-block) + (var(--ql-cols) - 1) * var(--ql-gap))}
${IN} .ql-slot[data-ql-mode="grid"] .ql-card{width:var(--ql-block);padding:var(--ql-card-grid-pad)}
${IN} .ql-slot[data-ql-text="below"] .ql-card--icon{--ql-icon:var(--ql-icon-below)}
${IN} .ql-slot[data-ql-text="below"] .ql-card--icon .ql-card__body{flex-direction:column;text-align:center}
${IN} .ql-slot[data-ql-text="beside"] .ql-card--icon{--ql-icon:var(--ql-icon-beside)}
${IN} .ql-icon--capsule{height:calc(var(--ql-icon) * 1.5)}
${IN} .ql-icon--header{width:calc(var(--ql-icon) * 2.14);max-width:100%}
${IN} .ql-slot .ql-card.ql-card--lead{--ql-icon:var(--ql-lead-icon);box-shadow:var(--ql-lead-shadow)}
${IN} .ql-card--lead .ql-card__title{color:var(--ql-lead-accent)}
${IN} .ql-card--lead .ql-card__name{font-size:var(--ql-lead-name-size)}
${IN} .ql-slot[data-ql-mode="stack"] .ql-card.ql-card--lead{--ql-icon:var(--ql-lead-icon);width:min(var(--ql-lead-width),100cqi);padding:var(--ql-lead-pad)}
${IN} .ql-slot[data-ql-mode="list"] .ql-card.ql-card--lead{--ql-icon:var(--ql-lead-icon);padding:var(--ql-lead-list-pad);background:var(--ql-lead-bg);border-radius:var(--ql-lead-radius);box-shadow:none}
${IN} .ql-slot[data-ql-mode="grid"][data-ql-lead="on"]{--ql-lead-h:calc(var(--ql-lead-height) + var(--ql-gap))}
${IN} .ql-slot[data-ql-mode="grid"][data-ql-lead="on"] .ql-items{min-width:min(var(--ql-lead-grid-min),100%)}
${IN} .ql-slot[data-ql-mode="grid"] .ql-card--lead{--ql-icon:var(--ql-lead-icon-grid);flex:0 0 100%;width:100%}
${IN} .ql-slot[data-ql-mode="grid"] .ql-card--lead .ql-card__body{flex-direction:row;text-align:left}
${IN} .ql-slot[data-ql-focus="on"] .ql-card:is(.sh-focus,:focus-visible){transform:scale(var(--ql-card-focus-scale))}
@container (max-width:179px){
${IN} .ql-slot[data-ql-mode="grid"]:not([data-ql-text="beside"]) .ql-card--icon .ql-card__body{flex-direction:column;text-align:center}
}
${IN} .ql-slot:not([data-ql-mode="stack"]) .ql-quiet{width:var(--ql-quiet-width);max-width:100%}
${IN} .ql-slot[data-ql-mode="grid"][data-ql-state="quiet"] .ql-items{width:auto}
${IN} .ql-slot[data-ql-layout="compact"] .ql-items{width:var(--ql-compact-width)}
${IN} .ql-slot[data-ql-layout="1080p"] .ql-items{width:var(--ql-wide-width);gap:var(--ql-wide-gap)}
`;
