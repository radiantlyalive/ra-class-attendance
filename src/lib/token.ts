// Signed per-booking tokens for the private feedback link. The token carries ids only (no name, no email).
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256 of that first part).

export interface FeedbackTokenPayload {
  /** Momence session booking id. */
  b: number;
  /** Momence session id. */
  s: number;
  /** Momence member id. */
  m: number;
  /** Expiry, unix seconds. */
  x: number;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

export async function signFeedbackToken(secret: string, payload: FeedbackTokenPayload): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

/** Returns the payload when the signature is valid and the token has not expired, otherwise null. */
export async function verifyFeedbackToken(secret: string, token: string, nowMs: number = Date.now()): Promise<FeedbackTokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const sig = fromB64url(parts[1]);
  if (!sig) return null;
  // crypto.subtle.verify compares in constant time.
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), sig, enc.encode(parts[0]));
  if (!ok) return null;
  const raw = fromB64url(parts[0]);
  if (!raw) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(raw)) as FeedbackTokenPayload;
    if (![p.b, p.s, p.m, p.x].every((n) => Number.isInteger(n))) return null;
    if (p.x * 1000 < nowMs) return null;
    return p;
  } catch {
    return null;
  }
}
