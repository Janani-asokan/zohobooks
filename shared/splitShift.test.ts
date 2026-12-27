import { describe, expect, it } from 'vitest';
import { attendanceSummary, type Mark } from './attendance';
import { lateMinutes, shiftMinutes, shiftWindows, summarise, type Shift } from './hr';

/*
 * A shop that shuts for the afternoon: 9–1, then 4–9.
 *
 * Before a second sitting could be described, such a shop had to call itself a 9-to-9 shift with a
 * three-hour break. The hours came out right but the shape was a fiction, and lateness was measured against
 * nine in the morning and nothing else — so somebody an hour late back from the afternoon was never marked
 * late once.
 */
const SPLIT: Shift = {
  id: 's', name: 'Morning and evening', start: '09:00', end: '13:00',
  secondStart: '16:00', secondEnd: '21:00', graceMin: 10, breakMin: 0, weeklyOff: [0],
};
const STRAIGHT: Shift = { id: 'p', name: 'Shop hours', start: '09:00', end: '18:00', graceMin: 10, breakMin: 60, weeklyOff: [0] };

const mark = (day: string, time: string, kind: 'in' | 'out'): Mark => ({ userId: 'u1', kind, day, at: `${day}T${time}:00+05:30` });
const dayOf = (marks: Mark[], day: string, now = `${day}T23:30:00+05:30`) =>
  attendanceSummary(marks, day, day, new Date(now)).u1!.days[day]!;
const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

describe('a shift made of two sittings', () => {
  it('counts both sittings as the day’s length', () => {
    expect(shiftWindows(SPLIT)).toHaveLength(2);
    expect(shiftMinutes(SPLIT)).toBe(540);        // 4h + 5h
    expect(shiftWindows(STRAIGHT)).toHaveLength(1);
    expect(shiftMinutes(STRAIGHT)).toBe(480);     // 9h less the hour's break
  });

  it('marks a late return after the shop reopens, which a single sitting never could', () => {
    // On time at nine, an hour late back at five. The old rule saw only the morning and called this punctual.
    expect(lateMinutes(SPLIT, [min('09:00'), min('17:00')])).toBe(50);   // 60 late, less 10 grace
    expect(lateMinutes(SPLIT, [min('09:00'), min('16:05')])).toBe(0);    // back inside the grace
  });

  it('adds up lateness from both sittings', () => {
    expect(lateMinutes(SPLIT, [min('09:30'), min('16:40')])).toBe(20 + 30);
  });

  it('does not punish an early arrival', () => {
    expect(lateMinutes(SPLIT, [min('08:30'), min('15:30')])).toBe(0);
  });

  it('says nothing about a sitting nobody turned up for', () => {
    // Missing the evening entirely is an absence for part of the day, not a late arrival. The hours say so.
    expect(lateMinutes(SPLIT, [min('09:00')])).toBe(0);
    expect(lateMinutes(SPLIT, [min('16:00')])).toBe(0);
  });

  it('behaves exactly as before for an ordinary one-sitting shift', () => {
    expect(lateMinutes(STRAIGHT, [min('09:05')])).toBe(0);
    expect(lateMinutes(STRAIGHT, [min('10:15')])).toBe(65);
  });

  it('records when each sitting began, which is what makes any of this possible', () => {
    const d = dayOf([
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '17:00', 'in'), mark('2026-03-02', '21:00', 'out'),
    ], '2026-03-02');
    expect(d.sittingStarts).toHaveLength(2);
    expect(d.sittings).toBe(2);
    expect(d.minutes).toBe(480);
  });

  it('works end to end: a full day, then the same day back late', () => {
    const run = (eveningIn: string) => {
      const marks = [
        mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
        mark('2026-03-02', eveningIn, 'in'), mark('2026-03-02', '21:00', 'out'),
      ];
      const att = attendanceSummary(marks, '2026-03-02', '2026-03-02', new Date('2026-03-03T10:00:00+05:30')).u1!.days;
      return summarise({ days: ['2026-03-02'], today: '2026-03-03', shift: SPLIT, holidays: new Map(), leaves: [], att }).rows[0]!;
    };
    const onTime = run('16:00');
    expect(onTime.status).toBe('present');
    expect(onTime.lateByMin).toBe(0);
    expect(onTime.payableMinutes).toBe(540);     // 4h + 5h, the shop's shut hours not deducted

    const lateBack = run('17:00');
    expect(lateBack.status).toBe('late');
    expect(lateBack.lateByMin).toBe(50);
    expect(lateBack.payableMinutes).toBe(480);   // an hour less work, and it shows
  });

  it('keeps the three-hour-break way of describing the same shop working', () => {
    // Shops already set up the old way must not shift under them when they update.
    const asBreak: Shift = { id: 'o', name: 'Old way', start: '09:00', end: '21:00', graceMin: 10, breakMin: 180, weeklyOff: [0] };
    expect(shiftMinutes(asBreak)).toBe(540);
    const marks = [
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '16:00', 'in'), mark('2026-03-02', '21:00', 'out'),
    ];
    const att = attendanceSummary(marks, '2026-03-02', '2026-03-02', new Date('2026-03-03T10:00:00+05:30')).u1!.days;
    const row = summarise({ days: ['2026-03-02'], today: '2026-03-03', shift: asBreak, holidays: new Map(), leaves: [], att }).rows[0]!;
    expect(row.payableMinutes).toBe(540);
    expect(row.lateByMin).toBe(0);
  });
});

describe('saying where the lateness came from', () => {
  const run = (morningIn: string, eveningIn: string) => {
    const marks = [
      mark('2026-03-02', morningIn, 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', eveningIn, 'in'), mark('2026-03-02', '21:00', 'out'),
    ];
    const att = attendanceSummary(marks, '2026-03-02', '2026-03-02', new Date('2026-03-03T10:00:00+05:30')).u1!.days;
    return summarise({ days: ['2026-03-02'], today: '2026-03-03', shift: SPLIT, holidays: new Map(), leaves: [], att }).rows[0]!;
  };

  it('separates a late return from a late arrival', () => {
    // On time at nine, an hour late back. Printing "50 min late" under a nine o'clock arrival would be a lie.
    const back = run('09:00', '17:00');
    expect(back.lateByMin).toBe(50);
    expect(back.lateFirstMin).toBe(0);

    const morning = run('09:30', '16:00');
    expect(morning.lateByMin).toBe(20);
    expect(morning.lateFirstMin).toBe(20);

    const both = run('09:30', '17:00');
    expect(both.lateByMin).toBe(70);
    expect(both.lateFirstMin).toBe(20);
  });

  it('is the same number on a shift with one sitting', () => {
    const marks = [mark('2026-03-02', '10:15', 'in'), mark('2026-03-02', '18:00', 'out')];
    const att = attendanceSummary(marks, '2026-03-02', '2026-03-02', new Date('2026-03-03T10:00:00+05:30')).u1!.days;
    const row = summarise({ days: ['2026-03-02'], today: '2026-03-03', shift: STRAIGHT, holidays: new Map(), leaves: [], att }).rows[0]!;
    expect(row.lateByMin).toBe(65);
    expect(row.lateFirstMin).toBe(65);
  });
});
