// The questions on the feedback form. Single place to change wording or add a question.
// Ratings are whole numbers 1 to 5. Open answers are free text, optional.

export interface RatingQuestion {
  key: string;
  label: string;
  low: string;
  high: string;
}
export interface OpenQuestion {
  key: string;
  label: string;
}

export const RATINGS: RatingQuestion[] = [
  { key: 'feeling', label: 'How do you feel after class?', low: 'Drained', high: 'Radiant' },
  { key: 'class', label: 'How was the class?', low: 'Not for me', high: 'Loved it' },
  { key: 'teacher', label: 'How was your teacher?', low: 'Poor', high: 'Excellent' },
  { key: 'teaching', label: 'How was the way they taught (pace, cues, adjustments)?', low: 'Poor', high: 'Excellent' },
  { key: 'studio', label: 'How was the studio (space, cleanliness, temperature)?', low: 'Poor', high: 'Excellent' },
  { key: 'reception', label: 'How was the reception?', low: 'Poor', high: 'Excellent' },
  { key: 'team', label: 'How was the RA team overall?', low: 'Poor', high: 'Excellent' },
];

export const OPEN: OpenQuestion[] = [
  { key: 'teacher_message', label: 'What would you like to say to your teacher?' },
  { key: 'anything_else', label: 'Anything else you would like us to know?' },
];

export const MAX_TEXT = 2000;

export interface FeedbackAnswers {
  ratings: Record<string, number>;
  text: Record<string, string>;
}

/** Reads and validates a submitted form. Returns null when nothing was answered. Unknown fields are ignored. */
export function readAnswers(form: FormData): FeedbackAnswers | null {
  const ratings: Record<string, number> = {};
  for (const q of RATINGS) {
    const v = Number(form.get(q.key));
    if (Number.isInteger(v) && v >= 1 && v <= 5) ratings[q.key] = v;
  }
  const text: Record<string, string> = {};
  for (const q of OPEN) {
    const v = String(form.get(q.key) ?? '').trim().slice(0, MAX_TEXT);
    if (v) text[q.key] = v;
  }
  return Object.keys(ratings).length || Object.keys(text).length ? { ratings, text } : null;
}
