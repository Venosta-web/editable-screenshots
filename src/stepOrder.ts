import { cropOf, markVisible, stepNumbers, type Annotations, type Mark, type Size, type StepMark } from './marks';

export interface StepInsertion {
  anchor: StepMark;
  side: 'before' | 'after';
}

export type StepChange = { move: StepMark; to: StepMark } | (StepInsertion & { insert: StepMark });

/** Skip reserved numbers in the placement hint, too. After 4 with 5 hidden, the new step is 6. */
export function insertionNumber(state: Annotations, image: Size, first: number, position: StepInsertion): number | undefined {
  const crop = cropOf(state, image);
  const numbers = stepNumbers(state.marks, first);
  const anchor = numbers.get(position.anchor);
  if (anchor === undefined || position.side === 'before') return anchor;
  for (const [step, number] of numbers) {
    if (number > anchor && markVisible(step, crop, state.margins)) return number;
  }
  return first + numbers.size;
}

/** Refill only visible step positions. An insertion adds one new position at the end of this Frame. */
export function orderedMarks(state: Annotations, image: Size, change: StepChange): Mark[] | null {
  const crop = cropOf(state, image);
  const visible = (mark: Mark): mark is StepMark => mark.type === 'step' && markVisible(mark, crop, state.margins);
  const steps = state.marks.filter(visible);
  if ('move' in change) {
    const from = steps.indexOf(change.move);
    const to = steps.indexOf(change.to);
    if (from < 0 || to < 0 || from === to) return null;
    steps.splice(from, 1);
    steps.splice(to, 0, change.move);
  } else {
    const index = steps.indexOf(change.anchor);
    if (index < 0 || state.marks.includes(change.insert)) return null;
    steps.splice(index + (change.side === 'after' ? 1 : 0), 0, change.insert);
  }
  let next = 0;
  const marks = state.marks.map((mark) => visible(mark) ? steps[next++]! : mark);
  if (next < steps.length) marks.push(steps[next]!);
  return marks;
}
