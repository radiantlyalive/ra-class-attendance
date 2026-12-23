import { displayClassName, fillQuestion, OPEN, RATINGS } from './questions';

// RA palette only: Cream page, Soft Linen cards, Plum text, Crimson actions, Amber rule lines, White form fields.
const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#FFFDEB;color:#5A162F;font-family:Helvetica,Arial,sans-serif;line-height:1.5}
main{max-width:640px;margin:0 auto;padding:40px 16px 64px}
.eyebrow{color:#5A162F;letter-spacing:.14em;text-transform:uppercase;font-size:12px;font-weight:700;margin:0 0 8px}
.rule{width:48px;height:3px;background:#EB9000;border:0;margin:0 0 24px}
h1{font-family:Georgia,serif;font-weight:400;font-size:32px;line-height:1.2;margin:0 0 12px}
p.lead{margin:0 0 28px;font-size:17px}
fieldset{border:0;margin:0 0 16px;padding:20px;background:#EDE5D5;border-radius:12px}
legend{padding:0;font-weight:700;font-size:16px;margin-bottom:12px;float:left;width:100%}
.scale{clear:both;display:flex;gap:8px}
.scale label{flex:1;position:relative}
.scale input{position:absolute;opacity:0;inset:0;width:100%;height:100%;cursor:pointer;margin:0}
.scale span{display:block;text-align:center;padding:12px 0;background:#FFFFFF;border:1px solid #5A162F;border-radius:8px;font-size:18px}
.scale input:checked+span{background:#9B1823;border-color:#9B1823;color:#FFFDEB}
.scale input:focus-visible+span{outline:2px solid #9B1823;outline-offset:2px}
.ends{display:flex;justify-content:space-between;font-size:13px;margin-top:6px}
label.open{display:block;font-weight:700;margin:0 0 8px}
textarea{width:100%;min-height:96px;padding:12px;background:#FFFFFF;color:#5A162F;border:1px solid #5A162F;border-radius:8px;font:inherit}
button{display:block;width:100%;margin-top:24px;padding:16px;background:#9B1823;color:#FFFDEB;border:0;border-radius:8px;font:inherit;font-weight:700;font-size:17px;cursor:pointer}
.note{font-size:13px;margin-top:16px}
.card{background:#F5F0E8;border-left:4px solid #EB9000;padding:16px 20px;margin:0 0 24px;border-radius:4px}
.card p{margin:0}
.card .cn{font-family:Georgia,serif;font-size:22px;line-height:1.3}
.err{background:#EDE5D5;border-left:4px solid #9B1823;padding:12px 16px;margin-bottom:20px;border-radius:4px}
`;

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function shell(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
}

/** "Wed, 3 Dec, 09:00" in Bali time, or null when the date is missing. */
function baliWhen(iso: string | null | undefined): string | null {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Makassar', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

export function formPage(opts: { token: string; firstName: string | null; sessionName: string; teacherName?: string | null; sessionStart?: string | null; error?: string; preRating?: number }): string {
  const teacher = opts.teacherName?.trim() || null;
  const when = baliWhen(opts.sessionStart);
  const card = `<div class="card"><p class="cn">${esc(displayClassName(opts.sessionName))}</p><p>${[teacher ? `with ${esc(teacher)}` : '', when ? esc(when) : ''].filter(Boolean).join(' &middot; ')}</p></div>`;
  const hello = opts.firstName ? `Thank you, ${esc(opts.firstName)}` : 'Thank you for joining us';
  const ratings = RATINGS.map(
    (q) =>
      `<fieldset><legend>${esc(fillQuestion(q.label, teacher, opts.sessionName))}</legend><div class="scale">${[1, 2, 3, 4, 5]
        .map((n) => `<label><input type="radio" name="${q.key}" value="${n}"${q.key === 'feeling' && opts.preRating === n ? ' checked' : ''}><span>${n}</span></label>`)
        .join('')}</div><div class="ends"><span>${esc(q.low)}</span><span>${esc(q.high)}</span></div></fieldset>`,
  ).join('');
  // One-tap link from the email: the number is pre-selected and nothing is saved until the guest taps Send, so mail scanners that open links cannot record ratings.
  const quick = opts.preRating
    ? `<div class="card"><p>You chose <strong>${opts.preRating}</strong> for how you feel after class.</p><button type="submit">Send my rating</button><p class="note">Your rating is not sent until you tap Send. You can answer more questions below if you like.</p></div>`
    : '';
  const open = OPEN.map(
    (q) => `<fieldset><label class="open" for="${q.key}">${esc(fillQuestion(q.label, teacher, opts.sessionName))}</label><textarea id="${q.key}" name="${q.key}" maxlength="2000"></textarea></fieldset>`,
  ).join('');
  return shell(
    'Tell us how it was',
    `<p class="eyebrow">Radiantly Alive</p><hr class="rule"><h1>${hello}</h1><p class="lead">Two minutes, every question is optional, and your answers go straight to our team.</p>${card}${
      opts.error ? `<div class="err">${esc(opts.error)}</div>` : ''
    }<form method="post" action="/feedback"><input type="hidden" name="t" value="${esc(opts.token)}">${quick}${ratings}${open}<button type="submit">Send feedback</button></form><p class="note">1 is the lowest, 5 is the highest.</p>`,
  );
}

export function thanksPage(firstName: string | null, again = false): string {
  return shell(
    'Thank you',
    `<p class="eyebrow">Radiantly Alive</p><hr class="rule"><h1>${again ? 'We already have your feedback' : 'Thank you'}${firstName ? `, ${esc(firstName)}` : ''}</h1><p class="lead">${
      again ? 'You have already sent feedback for this class, so nothing more is needed.' : 'We read every answer. See you on the mat.'
    }</p>`,
  );
}

export function invalidPage(): string {
  return shell(
    'Link not valid',
    `<p class="eyebrow">Radiantly Alive</p><hr class="rule"><h1>This link is not valid</h1><p class="lead">It may have expired. Please reply to our email and we will help.</p>`,
  );
}
