import { describe, expect, it } from 'vitest';
import { addDays, formatMinutes, isDay, nextEmployeeCode, objectiveProgress, parseDuration, quarterOf, renderTemplate, weekStart } from './people';

describe('people rules', () => {
  it('reads durations the way people type them', () => {
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('1.5')).toBe(90);
    expect(parseDuration('90m')).toBe(90);
    expect(parseDuration('2h 15m')).toBe(135);
    expect(parseDuration('2 hrs')).toBe(120);
    expect(parseDuration('45')).toBe(45);
    expect(parseDuration('8')).toBe(480);
    for (const bad of ['', 'abc', '0', '25:00', '30h']) expect(parseDuration(bad)).toBeNull();
  });

  it('formats minutes', () => {
    expect(formatMinutes(185)).toBe('3h 05m');
    expect(formatMinutes(45)).toBe('45m');
  });

  it('finds the Monday of a week and checks days', () => {
    expect(weekStart('2026-12-11')).toBe('2026-12-07'); // Friday
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Sunday
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-02-28')).toBe(true);
    expect(quarterOf('2026-12-11')).toBe('2026-Q4');
  });

  it('averages key results, capped at 100%', () => {
    expect(objectiveProgress([])).toBe(0);
    expect(objectiveProgress([{ current: 50, target: 100 }, { current: 300, target: 100 }])).toBe(75);
  });

  it('fills letter templates and keeps unknown placeholders visible', () => {
    expect(renderTemplate('Dear {{ name }}, {{x}}', { name: 'Meena' })).toBe('Dear Meena, {{x}}');
  });

  it('numbers employees', () => {
    expect(nextEmployeeCode([])).toBe('EMP-001');
    expect(nextEmployeeCode(['EMP-009', 'X-1', 'EMP-002'])).toBe('EMP-010');
  });
});
