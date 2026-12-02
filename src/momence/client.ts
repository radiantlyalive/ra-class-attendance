import type { Env } from '../env';
import { log } from '../lib/log';
import { toMemberInfo, toSessionInfo, type MemberInfo, type SessionInfo } from './shape';

interface StoredToken {
  access: string;
  refresh: string | null;
  expiresAt: number; // epoch ms
}

const TOKEN_KEY = 'momence:token';
const SESSION_TTL_SECONDS = 7 * 24 * 3600;

export class MomenceClient {
  constructor(private env: Env) {}

  private basicAuth(): string {
    return 'Basic ' + btoa(`${this.env.MOMENCE_CLIENT_ID}:${this.env.MOMENCE_CLIENT_SECRET}`);
  }

  private async requestToken(body: URLSearchParams): Promise<StoredToken> {
    const res = await fetch(`${this.env.MOMENCE_BASE_URL}/auth/token`, {
      method: 'POST',
      headers: { Authorization: this.basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
    });
    if (!res.ok) throw new Error(`momence_token_${res.status}`);
    const j: any = await res.json();
    // Docs say only "expires in a few hours". Default to 2 hours if expires_in is absent.
    const ttl = Number(j.expires_in ?? j.expiresIn ?? 7200);
    return {
      access: String(j.access_token ?? j.accessToken),
      refresh: (j.refresh_token ?? j.refreshToken ?? null) as string | null,
      expiresAt: Date.now() + ttl * 1000,
    };
  }

  private async token(force = false): Promise<string> {
    if (!force) {
      const cached = await this.env.STATE.get<StoredToken>(TOKEN_KEY, 'json');
      if (cached && cached.expiresAt - 5 * 60 * 1000 > Date.now()) return cached.access;
    }
    const cached = await this.env.STATE.get<StoredToken>(TOKEN_KEY, 'json');
    let fresh: StoredToken | null = null;
    if (cached?.refresh) {
      try {
        fresh = await this.requestToken(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: cached.refresh }));
      } catch (e) {
        log('warn', 'momence_refresh_failed_falling_back_to_password');
      }
    }
    if (!fresh) {
      fresh = await this.requestToken(
        new URLSearchParams({ grant_type: 'password', username: this.env.MOMENCE_USERNAME, password: this.env.MOMENCE_PASSWORD }),
      );
    }
    await this.env.STATE.put(TOKEN_KEY, JSON.stringify(fresh), { expirationTtl: 24 * 3600 });
    return fresh.access;
  }

  async get(path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<any> {
    const url = new URL(`${this.env.MOMENCE_BASE_URL}${path}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${await this.token(attempt > 0)}`, Accept: 'application/json' } });
      if (res.status === 401 && attempt === 0) continue; // refresh once
      if (!res.ok) throw new Error(`momence_get_${res.status}:${path}`);
      return res.json();
    }
    throw new Error(`momence_get_unauthorised:${path}`);
  }

  /** Session metadata, cached because session-created and session-updated webhooks keep it fresh. */
  async getSession(sessionId: number): Promise<SessionInfo> {
    const key = `session:${sessionId}`;
    const cached = await this.env.STATE.get<SessionInfo>(key, 'json');
    if (cached) return cached;
    const info = toSessionInfo(await this.get(`/host/sessions/${sessionId}`), sessionId);
    await this.env.STATE.put(key, JSON.stringify(info), { expirationTtl: SESSION_TTL_SECONDS });
    return info;
  }

  async cacheSessionFromWebhook(p: Record<string, any>): Promise<void> {
    const info = toSessionInfo(p, Number(p.sessionId));
    await this.env.STATE.put(`session:${info.id}`, JSON.stringify(info), { expirationTtl: SESSION_TTL_SECONDS });
  }

  async getMember(memberId: number): Promise<MemberInfo> {
    return toMemberInfo(await this.get(`/host/members/${memberId}`), memberId);
  }
}
