import { describe, expect, it } from 'vitest';
import { durationParts } from './durationParts';

const r = (production: number, gaps: number, total: number) => ({
  totalProductionMinutes: production,
  totalGapMinutes: gaps,
  totalDurationMinutes: total,
});

describe('durationParts', () => {
  it('production, pauses and the line stopped add up to the total', () => {
    expect(durationParts(r(367, 120, 10447))).toEqual({
      production: 367,
      pauses: 120,
      stopped: 9960,
    });
  });

  it('rounds each part so they still add up', () => {
    const p = durationParts(r(100.6, 10.4, 200.4))!;
    expect(p).toEqual({ production: 101, pauses: 10, stopped: 89 });
    expect(p.production + p.pauses + p.stopped).toBe(200);
  });

  it('nothing but production (24/7, no pauses): nothing to break down', () => {
    expect(durationParts(r(500, 0, 500))).toBeNull();
    expect(durationParts(r(500.2, 0, 500.4))).toBeNull();
    expect(durationParts(r(0, 0, 0))).toBeNull();
  });

  it('never a negative part', () => {
    expect(durationParts(r(300, 0, 290))).toBeNull();
    expect(durationParts(r(100, 50, 120))).toEqual({
      production: 100,
      pauses: 20,
      stopped: 0,
    });
  });
});
