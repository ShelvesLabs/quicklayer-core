// A level over a page: B goes back one instead of out of the page.
import { ShFocusable, type ShPress } from "@shelveslabs/ui";
import type { ReactNode } from "react";

interface LevelProps {
  /** Whether there is a level to go back to; without one, B is left to what is around. */
  readonly nested: boolean;
  readonly onBack: () => void;
  readonly children: ReactNode;
}

// The press is taken before the client goes back on its own. Both ways only set the level, so
// either may run.
export function Level({ nested, onBack, children }: LevelProps) {
  if (!nested) return children;
  const onPress = (press: ShPress) => {
    if (press.button !== "CANCEL") return false;
    onBack();
    return true;
  };
  return (
    <ShFocusable className="ql-level" onCancel={onBack} onPress={onPress}>
      {children}
    </ShFocusable>
  );
}
