/** A section's title with a quiet text after it. */
export const QuietTitle = (props: { title: string; quiet?: string }) => (
  <>
    {props.title}
    {props.quiet ? <span className="ql-title-note">{props.quiet}</span> : null}
  </>
);
