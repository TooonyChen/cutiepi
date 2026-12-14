// Room for toasts. shadcn-nsh 0.19.0's Toaster sits at the bottom of the window (bottom right on a
// wide one, bottom centre on a narrow one) and has no option to sit anywhere else, so while a
// toast shows, a composer pinned to the bottom moves up out of its way instead of being covered.

import { signal, windowSize } from "nsh";
import { onToastEvent } from "../components/ui/toast";

const showing = new Set<string>();
/** A toast is on screen (from its push until it is removed). */
export const toastShown = signal(false);

onToastEvent((event) => {
  if (!event.id) return;
  if (event.phase === "push") showing.add(event.id);
  else if (event.phase === "removed") showing.delete(event.id);
  else return;
  toastShown.set(showing.size > 0);
});

/**
 * How far a bottom composer moves up while a toast shows: the toast's own height and its 16pt
 * margin, less the composer's own margin. On a narrow window a long text wraps to three lines.
 */
export function toastRoom(): number {
  if (!toastShown()) return 0;
  return windowSize().width >= 700 ? 64 : 92;
}
