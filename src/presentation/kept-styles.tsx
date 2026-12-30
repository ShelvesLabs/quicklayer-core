// The cards and the tab sections come and go with the Quick Access menu. Their rules stay in the
// document from the first drawing on: putting them in and taking them out at every opening and
// closing would have the client restyle its whole window both times.
import { ensureStyles } from "@shelveslabs/ui";
import { useLayoutEffect, useRef } from "react";

/** Keeps the library's rules and `own`, under `id`, in the element's document for good. */
export function KeptStyles(props: { library?: string; own: string; id: string }) {
  const { library, own, id } = props;
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const doc = ref.current?.ownerDocument;
    if (!doc) return;
    if (library) ensureStyles(doc, library);
    ensureStyles(doc, own, id);
  }, [library, own, id]);
  return <span ref={ref} hidden />;
}
