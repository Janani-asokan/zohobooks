import { describe, expect, it } from 'vitest';
import { attendanceSummary, hoursText, type Mark } from './attendance';

/**
 * Turning punches into hours. The business rule that matters most: a shop assistant goes out for lunch and for the
 * bank, so one day is several in/out sessions, and the day's hours are all of them added up — not first-in to
 * last-out, and not just the first session.
 */
const IST = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  // IST is UTC+5:30, so an IST wall-clock time is that time minus 5:30 in UTC.
  return new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), h - 5, m - 30)).toISOString();
};
const mk = (day: string, hhmm: string, kind: 'in' | 'out'): Mark => ({ userId: 'u1', kind, day, at: IST(day, hhmm) });
const DAY = '2026-03-10';
/** A moment well after everything below, so no day counts as "still running". */
const LATER = new Date(IST('2026-03-12', '12:00'));

const sum = (marks: Mark[], now = LATER) => attendanceSummary(marks, DAY, DAY, now);

describe('hours across several sessions in one day', () => {
  it('adds up every completed session, not first-in to last-out', () => {
    const s = sum([
      mk(DAY, '09:00', 'in'), mk(DAY, '13:00', 'out'),   // 4h
      mk(DAY, '14:00', 'in'), mk(DAY, '17:30', 'out'),   // 3h30
      mk(DAY, '18:00', 'in'), mk(DAY, '20:00', 'out'),   // 2h
    ]);
    const d = s.u1!.days[DAY]!;
    expect(d.minutes).toBe(4 * 60 + 210 + 120);          // 9h30, not the 11h between first in and last out
    expect(hoursText(d.minutes)).toBe('9h 30m');
    expect(d.firstIn).toBe(IST(DAY, '09:00'));
    expect(d.lastOut).toBe(IST(DAY, '20:00'));
    expect(d.open).toBe(false);
    expect(s.u1!.daysPresent).toBe(1);
  });

  it('a finger held on the scanner does not start a second session', () => {
    const s = sum([mk(DAY, '09:00', 'in'), mk(DAY, '09:00', 'in'), mk(DAY, '09:01', 'in'), mk(DAY, '17:00', 'out')]);
    expect(s.u1!.days[DAY]!.minutes).toBe(8 * 60);       // from the first in, not the last
  });

  it('a repeated check-out adds nothing', () => {
    const s = sum([mk(DAY, '09:00', 'in'), mk(DAY, '17:00', 'out'), mk(DAY, '17:00', 'out')]);
    expect(s.u1!.days[DAY]!.minutes).toBe(8 * 60);
  });

  it('a check-out with no check-in before it adds nothing and does not go negative', () => {
    const s = sum([mk(DAY, '17:00', 'out')]);
    expect(s.u1!.days[DAY]!.minutes).toBe(0);
  });

  it('marks arriving out of order are still paired correctly', () => {
    const inOrder = sum([mk(DAY, '09:00', 'in'), mk(DAY, '13:00', 'out'), mk(DAY, '14:00', 'in'), mk(DAY, '18:00', 'out')]);
    const jumbled = sum([mk(DAY, '14:00', 'in'), mk(DAY, '09:00', 'in'), mk(DAY, '18:00', 'out'), mk(DAY, '13:00', 'out')]);
    expect(jumbled.u1!.days[DAY]!.minutes).toBe(inOrder.u1!.days[DAY]!.minutes);
    expect(jumbled.u1!.days[DAY]!.minutes).toBe(8 * 60);
  });

  it('a day left open earlier counts as present but adds no hours, and is flagged', () => {
    const s = sum([mk(DAY, '09:00', 'in'), mk(DAY, '13:00', 'out'), mk(DAY, '14:00', 'in')]);
    const d = s.u1!.days[DAY]!;
    expect(d.minutes).toBe(4 * 60);
    expect(d.open).toBe(true);
    expect(s.u1!.daysPresent).toBe(1);
  });

  it('today, a session still running counts up to now', () => {
    const now = new Date(IST(DAY, '15:00'));
    const s = attendanceSummary([mk(DAY, '09:00', 'in'), mk(DAY, '12:00', 'out'), mk(DAY, '14:00', 'in')], DAY, DAY, now);
    const d = s.u1!.days[DAY]!;
    expect(d.status).toBe('in');
    expect(d.minutes).toBe(3 * 60 + 60); // 3h finished + 1h so far
  });
});

describe('a shift that runs past midnight', () => {
  const NIGHT = new Date(IST('2026-03-13', '12:00'));
  it('counts the hours, crediting them to the day the shift started', () => {
    const s = attendanceSummary([
      { userId: 'u1', kind: 'in', day: '2026-03-10', at: IST('2026-03-10', '22:00') },
      { userId: 'u1', kind: 'out', day: '2026-03-11', at: IST('2026-03-11', '02:00') },
    ], '2026-03-10', '2026-03-11', NIGHT);
    const tue = s.u1!.days['2026-03-10']!;
    expect(tue.minutes).toBe(4 * 60);
    expect(tue.open).toBe(false);
    expect(tue.lastOut).toBe(IST('2026-03-11', '02:00'));
    // The check-out does not invent a second day present out of nothing.
    expect(s.u1!.days['2026-03-11']).toBeUndefined();
    expect(s.u1!.daysPresent).toBe(1);
    expect(s.u1!.minutes).toBe(4 * 60);
  });

  it('still works when the evening had an earlier session too', () => {
    const s = attendanceSummary([
      { userId: 'u1', kind: 'in', day: '2026-03-10', at: IST('2026-03-10', '17:00') },
      { userId: 'u1', kind: 'out', day: '2026-03-10', at: IST('2026-03-10', '19:00') },
      { userId: 'u1', kind: 'in', day: '2026-03-10', at: IST('2026-03-10', '20:00') },
      { userId: 'u1', kind: 'out', day: '2026-03-11', at: IST('2026-03-11', '01:00') },
    ], '2026-03-10', '2026-03-11', NIGHT);
    expect(s.u1!.days['2026-03-10']!.minutes).toBe(2 * 60 + 5 * 60);
  });

  it('does NOT join a check-in somebody forgot to close to an unrelated check-out a day later', () => {
    const s = attendanceSummary([
      { userId: 'u1', kind: 'in', day: '2026-03-10', at: IST('2026-03-10', '09:00') },
      { userId: 'u1', kind: 'out', day: '2026-03-11', at: IST('2026-03-11', '18:00') }, // 33 hours later
    ], '2026-03-10', '2026-03-11', NIGHT);
    expect(s.u1!.days['2026-03-10']!.minutes).toBe(0);
    expect(s.u1!.days['2026-03-10']!.open).toBe(true);   // still flagged for the owner to fix by hand
    expect(s.u1!.minutes).toBe(0);
  });

  it('never reaches back more than one day', () => {
    const s = attendanceSummary([
      { userId: 'u1', kind: 'in', day: '2026-03-10', at: IST('2026-03-10', '23:00') },
      { userId: 'u1', kind: 'out', day: '2026-03-12', at: IST('2026-03-12', '02:00') },
    ], '2026-03-10', '2026-03-12', NIGHT);
    expect(s.u1!.days['2026-03-10']!.open).toBe(true);
    expect(s.u1!.minutes).toBe(0);
  });
});

describe('several people and several days', () => {
  it('keeps each person’s days and totals apart', () => {
    const other = (day: string, hhmm: string, kind: 'in' | 'out'): Mark => ({ ...mk(day, hhmm, kind), userId: 'u2' });
    const s = attendanceSummary([
      mk('2026-03-10', '09:00', 'in'), mk('2026-03-10', '17:00', 'out'),
      mk('2026-03-11', '10:00', 'in'), mk('2026-03-11', '13:00', 'out'),
      other('2026-03-10', '09:30', 'in'), other('2026-03-10', '12:30', 'out'),
    ], '2026-03-10', '2026-03-11', LATER);
    expect(s.u1!.daysPresent).toBe(2);
    expect(s.u1!.minutes).toBe(8 * 60 + 3 * 60);
    expect(s.u2!.daysPresent).toBe(1);
    expect(s.u2!.minutes).toBe(3 * 60);
  });
});

describe('what the owner is warned about', () => {
  it('counts marks made away from the shop, by hand, and without a fingerprint', () => {
    const s = attendanceSummary([
      { userId: 'u1', kind: 'in', day: DAY, at: IST(DAY, '09:00'), outside: true },
      { userId: 'u1', kind: 'out', day: DAY, at: IST(DAY, '17:00'), manual: true, note: 'No fingerprint on this device' },
    ], DAY, DAY, LATER);
    expect(s.u1!.outsideMarks).toBe(1);
    expect(s.u1!.manualMarks).toBe(1);
    expect(s.u1!.noBiometricMarks).toBe(1);
  });
});

describe('hoursText', () => {
  it('reads as hours and minutes', () => {
    expect(hoursText(0)).toBe('0h 00m');
    expect(hoursText(9)).toBe('0h 09m');
    expect(hoursText(570)).toBe('9h 30m');
    expect(hoursText(1440)).toBe('24h 00m');
  });
});
