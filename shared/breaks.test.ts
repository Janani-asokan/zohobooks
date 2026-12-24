import { describe, expect, it } from 'vitest';
import { attendanceSummary, type Mark } from './attendance';
import { shiftPayableMinutes, summarise, type Shift } from './hr';

/*
 * Lunch, and the two sittings of a split shift.
 *
 * Worked minutes are the sum of the sittings, so time a person punched out for is already missing from them.
 * The shift's break used to be subtracted on top of that, which charged staff for lunch twice: once because
 * the hour was not counted and again because the hour was deducted. On a nine-to-six shift with an hour's
 * break that turned an honest eight-hour day into seven payable hours, every day, for everyone who punched out
 * to eat — a wage error, not a display one.
 */
const SHIFT: Shift = { id: 's', name: 'Shop hours', start: '09:00', end: '18:00', graceMin: 10, breakMin: 60, weeklyOff: [0] };

const mark = (day: string, time: string, kind: 'in' | 'out'): Mark =>
  ({ userId: 'u1', kind, day, at: `${day}T${time}:00+05:30` });

/** The one day's summary for our single person. */
const dayOf = (marks: Mark[], day: string, now = `${day}T23:00:00+05:30`) =>
  attendanceSummary(marks, day, day, new Date(now)).u1!.days[day]!;

describe('what a break actually costs a day', () => {
  it('takes the whole break off someone who worked straight through', () => {
    // 09:00–18:00 with no punch out: nine hours on the clock, eight payable. Unchanged behaviour.
    const d = dayOf([mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '18:00', 'out')], '2026-03-02');
    expect(d.minutes).toBe(540);
    expect(d.breakTakenMin).toBe(0);
    expect(d.sittings).toBe(1);
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(480);
  });

  it('does not take it off twice when they punched out for lunch', () => {
    const d = dayOf([
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '14:00', 'in'), mark('2026-03-02', '18:00', 'out'),
    ], '2026-03-02');
    // Eight hours on the clock: the lunch hour is already not counted.
    expect(d.minutes).toBe(480);
    expect(d.breakTakenMin).toBe(60);
    expect(d.sittings).toBe(2);
    // So all eight are payable. Before this fix it was seven.
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(480);
  });

  it('takes off only the part of the break that was not taken', () => {
    // Twenty minutes out of a sixty-minute break: forty are still owed.
    const d = dayOf([
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '13:20', 'in'), mark('2026-03-02', '18:00', 'out'),
    ], '2026-03-02');
    expect(d.minutes).toBe(520);
    expect(d.breakTakenMin).toBe(20);
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(480);
  });

  it('handles a split shift: two sittings with hours in between', () => {
    // The shape of a great many Indian shops: morning, shut for the afternoon, evening again.
    const d = dayOf([
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '16:00', 'in'), mark('2026-03-02', '20:00', 'out'),
    ], '2026-03-02');
    expect(d.minutes).toBe(480);
    expect(d.breakTakenMin).toBe(180);
    expect(d.sittings).toBe(2);
    // Eight hours worked, a three-hour gap plainly longer than any break: nothing further comes off.
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(480);
  });

  it('counts every sitting when somebody comes and goes all day', () => {
    const d = dayOf([
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '11:00', 'out'),
      mark('2026-03-02', '11:30', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '14:00', 'in'), mark('2026-03-02', '18:00', 'out'),
    ], '2026-03-02');
    expect(d.sittings).toBe(3);
    expect(d.minutes).toBe(450);          // 2h + 1.5h + 4h
    expect(d.breakTakenMin).toBe(90);     // 30m + 60m
    // Ninety minutes already taken against a sixty-minute break: nothing further owed.
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(450);
  });

  it('still caps a long day at the shift, so overtime is the shop’s decision', () => {
    const d = dayOf([mark('2026-03-02', '08:00', 'in'), mark('2026-03-02', '21:00', 'out')], '2026-03-02');
    expect(d.minutes).toBe(780);
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(480);
  });

  it('pays what was worked when the shop keeps no shift at all', () => {
    const d = dayOf([
      mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '13:00', 'out'),
      mark('2026-03-02', '14:00', 'in'), mark('2026-03-02', '18:00', 'out'),
    ], '2026-03-02');
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, null)).toBe(480);
  });

  it('never goes negative, however short the day', () => {
    const d = dayOf([mark('2026-03-02', '09:00', 'in'), mark('2026-03-02', '09:05', 'out')], '2026-03-02');
    expect(d.minutes).toBe(5);
    expect(shiftPayableMinutes(d.minutes, d.breakTakenMin, SHIFT)).toBe(0);
  });

  it('measures the gap on the day the sitting belongs to, across midnight', () => {
    // A late shop: in at 8pm, out at 1am, back at 2am, out at 4am. The gap belongs to the day it started.
    const d = dayOf([
      mark('2026-03-02', '20:00', 'in'), mark('2026-03-03', '01:00', 'out'),
      mark('2026-03-03', '02:00', 'in'), mark('2026-03-03', '04:00', 'out'),
    ], '2026-03-02', '2026-03-03T10:00:00+05:30');
    expect(d.minutes).toBe(300);          // the 8pm–1am sitting, credited to the 2nd
    expect(d.breakTakenMin).toBe(60);     // and the hour it was shut, against the same day
  });
});

describe('the month total a shop pays from', () => {
  it('no longer loses an hour a day to a lunch break that was punched out for', () => {
    const days = ['2026-03-02', '2026-03-03', '2026-03-04'];
    const marks = days.flatMap((day) => [
      mark(day, '09:00', 'in'), mark(day, '13:00', 'out'),
      mark(day, '14:00', 'in'), mark(day, '18:00', 'out'),
    ]);
    const att = attendanceSummary(marks, days[0]!, days[2]!, new Date('2026-03-05T10:00:00+05:30')).u1!.days;
    const r = summarise({ days, today: '2026-03-05', shift: SHIFT, holidays: new Map(), leaves: [], att });
    expect(r.rows.map((x) => x.status)).toEqual(['present', 'present', 'present']);
    // Three honest eight-hour days. The old sum was 1 260 minutes — three hours short across three days.
    expect(r.totals.payableMinutes).toBe(1440);
    expect(r.totals.present).toBe(3);
  });
});
