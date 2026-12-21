// QuickLayer's tokens and the scope of its rules. Every colour and size of the core's stylesheets
// is a --ql-* token: they sit under :where(:root), with zero specificity, so a theme that sets
// them on :root wins; the corners are set again on the plugin's root, where a theme sets them
// instead. The rules sit under the plugin's id, so they reach nothing else on the page.

/** The id the core's rules and a theme's selectors are scoped to. */
export const QUICKLAYER_ID = "io.github.shelveslabs.quicklayer";

/** The scope every rule starts with. */
export const IN = `:where([data-sh-plugin="${QUICKLAYER_ID}"])`;

// Each stylesheet carries these, as any of them may be the only one drawn.
const GENERAL = `
--ql-surface:var(--sh-surface);
--ql-surface-raised:var(--sh-surface-raised);
--ql-surface-overlay:var(--sh-surface-overlay);
--ql-border:var(--sh-border);
--ql-text:var(--sh-text);
--ql-text-dim:var(--sh-text-dim);
--ql-text-faint:var(--sh-text-faint);
--ql-accent:var(--sh-accent);
--ql-accent-soft:var(--sh-accent-soft);
--ql-danger:var(--sh-danger);
--ql-warning:var(--sh-warning);
--ql-radius-sm:var(--sh-radius-sm);
--ql-radius-md:var(--sh-radius-md);
--ql-radius-lg:var(--sh-radius-lg);
--ql-gap-xs:var(--sh-gap-xs);
--ql-gap-sm:var(--sh-gap-sm);
--ql-gap-md:var(--sh-gap-md);
--ql-gap-lg:var(--sh-gap-lg);
--ql-fs-xs:var(--sh-fs-xs);
--ql-fs-sm:var(--sh-fs-sm);
--ql-fs-md:var(--sh-fs-md);
--ql-fs-lg:var(--sh-fs-lg);
--ql-pad-x:var(--sh-pad-x);
`;

// The corners again on the plugin's root, where the UI library reads the client theme's corner: on
// :root they would keep the corner of a client with no theme.
const CORNERS = `${IN}{--ql-radius-sm:var(--sh-radius-sm);--ql-radius-md:var(--sh-radius-md);--ql-radius-lg:var(--sh-radius-lg)}`;

/** The root block: the general tokens over the UI library's, then a stylesheet's own; and the
 *  corners on the plugin's root. */
export const tokens = (own: string) => `:where(:root){${GENERAL}${own.trim()}\n}\n${CORNERS}`;
