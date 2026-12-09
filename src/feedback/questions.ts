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
  { key: 'class', label: 'How was {class}?', low: 'Not for me', high: 'Loved it' },
  { key: 'teacher', label: 'How was {teacher}?', low: 'Poor', high: 'Excellent' },
  { key: 'teaching', label: 'How was the way {teacher} taught (pace, cues, adjustments)?', low: 'Poor', high: 'Excellent' },
  { key: 'studio', label: 'How was the studio (space, cleanliness, temperature)?', low: 'Poor', high: 'Excellent' },
  { key: 'reception', label: 'How was the reception?', low: 'Poor', high: 'Excellent' },
  { key: 'team', label: 'How was the RA team overall?', low: 'Poor', high: 'Excellent' },
];

export const OPEN: OpenQuestion[] = [
  { key: 'teacher_message', label: 'What would you like to say to {teacher}?' },
  { key: 'anything_else', label: 'Anything else you would like us to know?' },
];

export const MAX_TEXT = 2000;

/** Class name for people: drops the Momence prefix ("Class | RA Vinyasa" becomes "RA Vinyasa"). */
export function displayClassName(name: string | null | undefined): string {
  const n = (name ?? '').replace(/^\s*(class|community|event|workshop)\s*\|\s*/i, '').trim();
  return n || 'your class';
}

/** Fills {teacher} and {class} in a question. Falls back to "your teacher" and "the class". */
export function fillQuestion(label: string, teacherName: string | null | undefined, sessionName: string | null | undefined): string {
  const cls = sessionName ? displayClassName(sessionName) : 'the class';
  return label.replace(/\{teacher\}/g, teacherName?.trim() || 'your teacher').replace(/\{class\}/g, cls);
}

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
