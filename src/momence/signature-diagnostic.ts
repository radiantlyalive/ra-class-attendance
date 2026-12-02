// Temporary diagnostic for PLAN.md G1: the assumed signature scheme does not match real deliveries.
// On a mismatch this tries several likely schemes and reports WHICH one matched. It never returns or logs
// the secret, the signature, the body or any header value. Remove once G1 is closed and SIGNATURE_MODE is "enforce".

const enc = new TextEncoder();

type Hash = 'SHA-1' | 'SHA-256' | 'SHA-512';

async function hmac(keyBytes: Uint8Array, hash: Hash, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const b64url = (b: Uint8Array): string => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function tryDecodeBase64(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Strip a leading "sha256=", "v1=", "v1," style prefix and surrounding whitespace. */
function stripPrefix(sig: string): string {
  return sig.trim().replace(/^(?:sha1|sha256|sha512|v\d+)[=,:]\s*/i, '');
}

export interface DiagnosticInput {
  secret: string;
  signatureHeader: string;
  rawBody: string;
  innerPayload: string; // the JSON string inside {"payload": "..."}
  timestamp: string | null;
  headerNames: string[];
}

export interface DiagnosticResult {
  matched: string[];
  signatureLength: number;
  signatureShape: 'hex' | 'base64' | 'base64url' | 'other';
  prefix: string | null;
  headerNames: string[];
}

export async function diagnoseSignature(i: DiagnosticInput): Promise<DiagnosticResult> {
  const sig = stripPrefix(i.signatureHeader);
  const prefixMatch = i.signatureHeader.trim().match(/^(sha1|sha256|sha512|v\d+)[=,:]/i);

  const texts: Record<string, string> = {
    inner: i.innerPayload,
    raw_body: i.rawBody,
  };
  if (i.timestamp) {
    texts['timestamp.inner'] = `${i.timestamp}.${i.innerPayload}`;
    texts['timestamp+inner'] = `${i.timestamp}${i.innerPayload}`;
    texts['timestamp.raw_body'] = `${i.timestamp}.${i.rawBody}`;
  }

  const keys: Record<string, Uint8Array> = { secret_utf8: enc.encode(i.secret) };
  const noPrefix = i.secret.replace(/^whsec_/, '');
  const decoded = tryDecodeBase64(noPrefix);
  if (decoded && decoded.length > 0) keys['secret_base64_decoded'] = decoded;

  const encoders: Record<string, (b: Uint8Array) => string> = {
    hex: (b) => hex(b),
    base64: (b) => b64(b),
    base64url: (b) => b64url(b),
  };

  const matched: string[] = [];
  for (const [kName, key] of Object.entries(keys)) {
    for (const hash of ['SHA-256', 'SHA-1', 'SHA-512'] as Hash[]) {
      for (const [tName, text] of Object.entries(texts)) {
        const mac = await hmac(key, hash, text);
        for (const [eName, encode] of Object.entries(encoders)) {
          const candidate = encode(mac);
          if (candidate === sig || candidate.toLowerCase() === sig.toLowerCase()) {
            matched.push(`${kName}|${hash}|${tName}|${eName}`);
          }
        }
      }
    }
  }

  const shape: DiagnosticResult['signatureShape'] = /^[0-9a-f]+$/i.test(sig)
    ? 'hex'
    : /^[A-Za-z0-9+/]+=*$/.test(sig)
      ? 'base64'
      : /^[A-Za-z0-9_-]+$/.test(sig)
        ? 'base64url'
        : 'other';

  return {
    matched,
    signatureLength: sig.length,
    signatureShape: shape,
    prefix: prefixMatch ? prefixMatch[1].toLowerCase() : null,
    headerNames: i.headerNames,
  };
}
