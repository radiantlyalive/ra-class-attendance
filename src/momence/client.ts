import type { Env } from '../env';
import { log } from '../lib/log';
import {
  readMember,
  readPaymentTransaction,
  readSessionDetail,
  readSessionListItem,
  readSessionWebhook,
  UNKNOWN_SESSION_TYPE,
  type HostMemberDto,
  type HostSessionBookingDto,
  type HostPaymentTransactionDto,
  type HostSessionDetailDto,
  type HostSessionDto,
  type MemberInfo,
  type Paginated,
  type PaymentInfo,
  type SessionInfo,
} from './shape';

interface StoredToken {
  access: string;
  refresh: string | null;
  expiresAt: number; // epoch ms
}

const TOKEN_KEY = 'momence:token';
const SESSION_TTL_SECONDS = 7 * 24 * 3600;

/** A non-2xx answer from Momence. The message keeps the old `momence_get_<status>:<path>` form. */
export class MomenceHttpError extends Error {
  constructor(readonly status: number, path: string) {
    super(`momence_get_${status}:${path}`);
  }
}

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
      if (!res.ok) throw new MomenceHttpError(res.status, path);
      return res.json();
    }
    throw new Error(`momence_get_unauthorised:${path}`);
  }

  /**
   * Session metadata, cached. The detail endpoint has no `type` (PLAN.md C1), so the type comes from
   * the session webhook payload when it carried one (see cacheSessionFromWebhook), else from the sessions
   * list. A session whose type could not be found is returned as "unknown" and is NOT cached.
   */
  async getSession(sessionId: number): Promise<SessionInfo> {
    const key = `session:${sessionId}`;
    const cached = await this.env.STATE.get<SessionInfo>(key, 'json');
    if (cached) return cached;
    const detail = await this.get(`/host/sessions/${sessionId}`) as HostSessionDetailDto;
    const info = (await this.findInSessionList(detail)) ?? readSessionDetail(detail);
    if (info.type === UNKNOWN_SESSION_TYPE) {
      log('warn', 'session_type_unresolved', { sessionId });
      return info;
    }
    await this.env.STATE.put(key, JSON.stringify(info), { expirationTtl: SESSION_TTL_SECONDS });
    return info;
  }

  /** The sessions list is the only response with `type`. Search a one-minute window around the start time. */
  private async findInSessionList(detail: HostSessionDetailDto): Promise<SessionInfo | null> {
    const start = Date.parse(detail.startsAt);
    if (!Number.isFinite(start)) return null;
    const res = await this.get('/host/sessions', {
      page: 0,
      pageSize: 200,
      includeCancelled: true,
      startAfter: new Date(start - 60_000).toISOString(),
      startBefore: new Date(start + 60_000).toISOString(),
    }) as Paginated<HostSessionDto>;
    const hit = res.payload.find((s) => s.id === detail.id);
    return hit ? readSessionListItem(hit) : null;
  }

  /** Keep the cache fresh from session-created and session-updated. Drops the entry if the payload lacks a name or type. */
  async cacheSessionFromWebhook(p: Record<string, any>): Promise<void> {
    const info = readSessionWebhook(p);
    if (!info) {
      const id = Number(p.id ?? p.sessionId);
      if (Number.isFinite(id)) await this.env.STATE.delete(`session:${id}`);
      return;
    }
    await this.env.STATE.put(`session:${info.id}`, JSON.stringify(info), { expirationTtl: SESSION_TTL_SECONDS });
  }

  async getMember(memberId: number): Promise<MemberInfo> {
    return readMember(await this.get(`/host/members/${memberId}`) as HostMemberDto);
  }

  async getPaymentTransaction(id: number): Promise<PaymentInfo> {
    return readPaymentTransaction(await this.get(`/host/payment-transactions/${id}`) as HostPaymentTransactionDto);
  }

  /** Sessions that ended between two instants (not cancelled, not draft). Paged. */
  async listSessionsEndedBetween(fromIso: string, toIso: string): Promise<SessionInfo[]> {
    const pageSize = 200;
    const out: SessionInfo[] = [];
    for (let page = 0; page < 10; page++) {
      const res = (await this.get('/host/sessions', { page, pageSize, endAfter: fromIso, endBefore: toIso })) as Paginated<HostSessionDto>;
      for (const s of res.payload) if (!s.isCancelled && !s.isDraft) out.push(readSessionListItem(s));
      if ((page + 1) * pageSize >= res.pagination.totalCount) break;
    }
    return out;
  }

  /** Bookings of one session that are checked in and not cancelled. Paged. */
  async listCheckedInBookings(sessionId: number): Promise<HostSessionBookingDto[]> {
    const pageSize = 100;
    const out: HostSessionBookingDto[] = [];
    for (let page = 0; page < 20; page++) {
      const res = (await this.get(`/host/sessions/${sessionId}/bookings`, { page, pageSize, includeCancelled: false })) as Paginated<HostSessionBookingDto>;
      for (const b of res.payload) if (b.checkedIn && b.cancelledAt === null) out.push(b);
      if ((page + 1) * pageSize >= res.pagination.totalCount) break;
    }
    return out;
  }
}
