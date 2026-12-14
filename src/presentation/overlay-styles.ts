// Sizes follow the slot and each card through container queries, never the window. The stack
// adds no gap of its own: the column it sits in places its block. The list and the grid fill the
// area the edition gives them, and the grid's blocks shrink to fit its height as well as its
// width: a block with its text below is about one and a half times as tall as it is wide. A
// crowded or narrow card gives its text one more line rather than a smaller font, and text set
// beside the art stays beside it. A game's name takes up to two lines before it is cut, three in
// a narrow grid block. The native look keeps the library's overlay card, the client's own popup
// surface, and sets the list on one block of it; only the clean look restyles the card.
/**
 * The arrangement's own stylesheet text, which `OverlayCardRoot` mounts beside the UI library's.
 */
export const OVERLAY_CSS = `
:where(.ql-root){height:100%}
:where([data-sh-plugin]) .ql-slot{display:flex;width:100%;height:100%;pointer-events:none;user-select:none;container-type:inline-size;--ql-gap:16px}
:where([data-sh-plugin]) .ql-items{display:flex;flex-direction:column;gap:8px;max-width:100%;min-width:0}
:where([data-sh-plugin]) .ql-card{container-type:inline-size;min-width:0}
:where([data-sh-plugin]) .ql-card__body{display:flex;flex-direction:column;min-width:0}
:where([data-sh-plugin]) .ql-card--icon .ql-card__body{flex-direction:row;align-items:center;gap:12px}
:where([data-sh-plugin]) .ql-card__text{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0;max-width:100%}
:where([data-sh-plugin]) .ql-card__name{font-size:var(--sh-fs-md);font-weight:600;color:var(--sh-text);overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
:where([data-sh-plugin]) .ql-card__why{font-size:var(--sh-fs-sm);color:var(--sh-text-dim);line-height:1.35}
:where([data-sh-plugin]) .ql-slot[data-ql-appearance="clean"] .ql-card{background:var(--sh-surface-raised);box-shadow:none}
:where([data-sh-plugin]) .ql-quiet{opacity:.72}
:where([data-sh-plugin]) .ql-quiet .ql-card__why{font-size:var(--sh-fs-xs)}
:where([data-sh-plugin]) .ql-icon{flex:0 0 auto;width:var(--ql-icon,32px);height:var(--ql-icon,32px);border-radius:var(--sh-radius-sm);object-fit:cover}
:where([data-sh-plugin]) .ql-icon--type{display:flex;align-items:center;justify-content:center;padding:calc(var(--ql-icon,32px) * .18);background:var(--sh-accent-soft);color:var(--sh-accent)}
:where([data-sh-plugin]) .ql-icon--type svg{display:block;width:100%;height:100%}
@container (max-width:239px){
:where([data-sh-plugin]) .ql-card__why{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
}
@container (min-width:320px){
:where([data-sh-plugin]) .ql-card__name{font-size:var(--sh-fs-lg)}
}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="stack"]{justify-content:flex-end;align-items:flex-start}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="stack"] .ql-items{width:280px}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"],:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"]{justify-content:center;align-items:center;padding:var(--ql-gap);container-type:size}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"] .ql-items{width:520px;gap:0}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"] .ql-card{--ql-icon:36px;padding:12px 4px;background:transparent;box-shadow:none;border-radius:0;text-shadow:0 1px 3px rgba(0,0,0,.7)}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"] .ql-card+.ql-card{border-top:1px solid rgba(255,255,255,.18)}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"] .ql-card--current .ql-card__title{color:var(--sh-accent)}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"][data-ql-appearance="native"] .ql-items{padding:4px 16px;border-radius:var(--sh-radius-md);background:var(--sh-surface-overlay);box-shadow:0 6px 24px rgba(0,0,0,.45)}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"][data-ql-appearance="native"] .ql-card{text-shadow:none}
:where([data-sh-plugin]) .ql-slot[data-ql-dense="on"] .ql-items{gap:6px}
:where([data-sh-plugin]) .ql-slot[data-ql-dense="on"] .ql-card{--ql-icon:28px;padding-top:7px;padding-bottom:7px;gap:2px}
:where([data-sh-plugin]) .ql-slot[data-ql-dense="on"] .ql-card__why{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
:where([data-sh-plugin]) .ql-slot[data-ql-dense="on"] .ql-card:not(.ql-card--current) .ql-card__title{display:none}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"][data-ql-dense="on"] .ql-items{gap:0}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="list"][data-ql-dense="on"] .ql-card{--ql-icon:30px}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"]{--ql-tall:1.5;--ql-block:min(220px,calc((100cqi - 2 * var(--ql-gap) - (var(--ql-cols) - 1) * var(--ql-gap)) / var(--ql-cols)),calc((100cqb - 2 * var(--ql-gap) - (var(--ql-rows) - 1) * var(--ql-gap)) / var(--ql-rows) / var(--ql-tall)))}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"][data-ql-text="beside"]{--ql-tall:.8}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"] .ql-card__why{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"][data-ql-rows="2"] .ql-card__why{-webkit-line-clamp:2}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"] .ql-items{flex-direction:row;flex-wrap:wrap;justify-content:center;gap:var(--ql-gap);width:calc(var(--ql-cols) * var(--ql-block) + (var(--ql-cols) - 1) * var(--ql-gap))}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"] .ql-card{width:var(--ql-block);padding:14px}
:where([data-sh-plugin]) .ql-slot[data-ql-text="below"] .ql-card--icon{--ql-icon:clamp(44px,45cqi,96px)}
:where([data-sh-plugin]) .ql-slot[data-ql-text="below"] .ql-card--icon .ql-card__body{flex-direction:column;text-align:center}
:where([data-sh-plugin]) .ql-slot[data-ql-text="beside"] .ql-card--icon{--ql-icon:clamp(36px,30cqi,64px)}
:where([data-sh-plugin]) .ql-icon--capsule{height:calc(var(--ql-icon,32px) * 1.5)}
:where([data-sh-plugin]) .ql-icon--header{width:calc(var(--ql-icon,32px) * 2.14);max-width:100%}
@container (max-width:179px){
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"]:not([data-ql-text="beside"]) .ql-card--icon .ql-card__body{flex-direction:column;text-align:center}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"] .ql-card__name{-webkit-line-clamp:3}
}
:where([data-sh-plugin]) .ql-slot:not([data-ql-mode="stack"]) .ql-quiet{width:320px;max-width:100%}
:where([data-sh-plugin]) .ql-slot[data-ql-mode="grid"][data-ql-state="quiet"] .ql-items{width:auto}
:where([data-sh-plugin]) .ql-slot[data-ql-layout="compact"] .ql-items{width:220px}
:where([data-sh-plugin]) .ql-slot[data-ql-layout="1080p"] .ql-items{width:340px;gap:12px}
`;
