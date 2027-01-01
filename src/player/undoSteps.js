// Edit > Undo (⌘Z) for everything done to the music: songs removed, Up next, Sets, hearts. One list of
// steps, newest last, each with its own way back: { undo(), said }, `said` being what the message then
// says. Kept until the app quits.
export const UNDO_STEPS = 20;

export function createUndoSteps(limit = UNDO_STEPS) {
  let steps = [];
  return {
    add(step) { steps = [...steps, step].slice(-limit); return step; },
    /** Undoes this step, or the last one. Returns it, or null if there is nothing (left) to undo. */
    undo(step = steps.at(-1)) {
      if (!steps.includes(step)) return null;
      steps = steps.filter((s) => s !== step);
      step.undo();
      return step;
    },
  };
}
