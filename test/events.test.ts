import { describe, expect, it } from 'vitest';
import { buildSessionEvent, buildMembershipEvent, METRICS } from '../src/events';
import { buildEventBody } from '../src/klaviyo/client';
import { slugify, toBaliIso, csvSet } from '../src/lib/text';
import { toMemberInfo, toSessionInfo } from '../src/momence/shape';

const session = toSessionInfo({ id: 9, name: 'RA Vinyasa', type: 'fitness', startsAt: '2026-11-30T08:00:00.000Z', endsAt: '2026-11-30T09:30:00.000Z', teacher: { firstName: 'Niko', lastName: 'Kisic' }, inPersonLocation: { name: 'Radiantly Alive Ubud' } }, 9);
const member = toMemberInfo({ id: 3, email: 'Test@Example.com', firstName: 'Test', lastName: 'Person' }, 3);

describe('text helpers', () => {
  it('slugifies class names consistently', () => {
    expect(slugify('RA Vinyasa')).toBe('ra-vinyasa');
    expect(slugify('  ra   vinyasa ')).toBe('ra-vinyasa');
    expect(slugify('Yin & Sound Healing')).toBe('yin-sound-healing');
  });
  it('renders Bali time', () => {
    expect(toBaliIso('2026-11-30T08:00:00.000Z')).toBe('2026-11-30T16:00:00+08:00');
  });
  it('parses csv sets', () => {
    expect([...csvSet('Fitness, course ')]).toEqual(['fitness', 'course']);
  });
});

describe('response shape readers', () => {
  it('reads a session and lowercases the email', () => {
    expect(session.teacherName).toBe('Niko Kisic');
    expect(session.locationName).toBe('Radiantly Alive Ubud');
    expect(member.email).toBe('test@example.com');
  });
  it('unwraps a payload envelope', () => {
    expect(toMemberInfo({ payload: { id: 1, email: 'a@b.co' } }, 1).email).toBe('a@b.co');
  });
});

describe('session events', () => {
  const wh = { event: 'session-booking-checked-in', timestamp: '2026-11-30T08:20:00Z', requestId: 'r1', payload: { sessionBookingId: 55, sessionId: 9, memberId: 3, checkedInAt: '2026-11-30T08:19:00Z' } };

  it('builds a check-in event with a stable unique id', () => {
    const e = buildSessionEvent(wh, session, member)!;
    expect(e.metric).toBe(METRICS.sessionCheckedIn);
    expect(e.uniqueId).toBe('session-booking-checked-in:55');
    expect(e.time).toBe('2026-11-30T08:19:00Z');
    expect(e.properties.session_name).toBe('RA Vinyasa');
    expect(e.properties.session_start_local).toBe('2026-11-30T16:00:00+08:00');
  });

  it('returns null when the member has no email', () => {
    expect(buildSessionEvent(wh, session, { ...member, email: null })).toBeNull();
  });

  it('flags a booking made by someone else', () => {
    const booked = { event: 'session-booked', timestamp: 't', requestId: null, payload: { sessionBookingId: 1, sessionId: 9, payingMemberId: 1, targetMemberId: 3 } };
    expect(buildSessionEvent(booked, session, member)!.properties.booked_by_someone_else).toBe(true);
  });

  it('builds a valid Klaviyo request body', () => {
    const body: any = buildEventBody(buildSessionEvent(wh, session, member)!);
    expect(body.data.type).toBe('event');
    expect(body.data.attributes.metric.data.attributes.name).toBe('Session Checked In');
    expect(body.data.attributes.profile.data.attributes.email).toBe('test@example.com');
    expect(body.data.attributes.unique_id).toBe('session-booking-checked-in:55');
    expect(body.data.attributes.properties.$event_id).toBe('session-booking-checked-in:55');
  });
});

describe('membership events', () => {
  it('builds an activation event', () => {
    const wh = { event: 'bought-membership-activated', timestamp: '2026-11-01T00:00:00Z', requestId: 'r9', payload: { memberId: 3, boughtMembershipId: 7, membershipId: 2, type: 'subscription' } };
    const e = buildMembershipEvent(wh, member)!;
    expect(e.metric).toBe(METRICS.membershipActivated);
    expect(e.properties.membership_type).toBe('subscription');
  });
});
