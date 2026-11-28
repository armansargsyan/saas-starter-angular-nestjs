import { describe, expect, it } from 'vitest';
import { DEMO_LINKS, generateHistory } from './demo-seed';

const NOW = new Date('2026-11-28T15:00:00Z');
const link = (code: string) => {
  const found = DEMO_LINKS.find((l) => l.code === code);
  if (!found) throw new Error(code);
  return found;
};

describe('generateHistory', () => {
  it('covers the link’s life up to now, with consistent totals', () => {
    const history = generateHistory(link('launch-week'), NOW);

    expect(history.days.length).toBeGreaterThan(30);
    expect(history.days.length).toBeLessThanOrEqual(45);
    expect(history.days.at(-1)?.date).toBe('2026-11-28');
    const sum = (pick: (d: (typeof history.days)[0]) => number) =>
      history.days.reduce((total, day) => total + pick(day), 0);
    expect(sum((d) => d.count)).toBe(history.clicks);
    expect(sum((d) => d.bots)).toBe(history.bots);
    for (const day of history.days) {
      const { mobile, desktop } = day.devices;
      expect(mobile + desktop).toBe(day.count);
      expect(Object.values(day.countries).reduce((a, b) => a + b, 0)).toBe(
        day.count,
      );
      // Clicks without a referrer aren't in the map.
      expect(
        Object.values(day.referrers).reduce((a, b) => a + b, 0),
      ).toBeLessThanOrEqual(day.count);
    }
  });

  it('keeps the newest raw clicks, in order, none in the future', () => {
    const history = generateHistory(link('acme-pricing'), NOW);

    expect(history.recent).toHaveLength(40);
    const times = history.recent.map((c) => c.at.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(history.lastClickedAt).toEqual(history.recent.at(-1)?.at);
    expect(Math.max(...times)).toBeLessThanOrEqual(NOW.getTime());
  });

  it('is deterministic per link and day', () => {
    expect(generateHistory(link('portfolio'), NOW)).toEqual(
      generateHistory(link('portfolio'), NOW),
    );
  });

  it('makes a launch-style link fade and a growing link grow', () => {
    const firstAndLastWeek = (code: string) => {
      const days = generateHistory(link(code), NOW).days;
      const week = (d: typeof days) => d.reduce((t, x) => t + x.count, 0);
      return [week(days.slice(0, 7)), week(days.slice(-8, -1))];
    };
    const [launchStart, launchEnd] = firstAndLastWeek('launch-week');
    expect(launchStart).toBeGreaterThan(launchEnd);
    const [growStart, growEnd] = firstAndLastWeek('acme-webinar');
    expect(growEnd).toBeGreaterThan(growStart);
  });
});
