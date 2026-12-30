// The drawings of the panel's file buttons: a tray with the arrow leaving it to save a file, and
// coming into it to bring one in.
import { ShIconFrame } from "@shelveslabs/ui";

/** Saves to a file. */
export const SaveFileIcon = () => (
  <ShIconFrame>
    <path d="M4 14v6h16v-6M12 16V4M7.5 8.5 12 4l4.5 4.5" />
  </ShIconFrame>
);

/** Brings a file in. */
export const OpenFileIcon = () => (
  <ShIconFrame>
    <path d="M4 14v6h16v-6M12 4v12M7.5 11.5 12 16l4.5-4.5" />
  </ShIconFrame>
);
