import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { rpc } }));

// The list cache lives in the module: a fresh copy for each test.
async function load() {
  vi.resetModules();
  return (await import('./sharedCalc')).loadCompanyCalcs;
}

const payload = (label: string) => ({
  v: 1,
  mode: 'sheets',
  label,
  values: { settings: { startAt: '2026-05-11T06:00:00.000Z' }, orders: [] },
  result: { rows: [{ start: '2026-05-11T06:00:00.000Z' }] },
});
const row = (id: string, version: number, label: string | null) => ({
  id,
  payload: label === null ? null : payload(label),
  version,
  updated_at: '2026-05-11T06:00:00Z',
  is_editable: false,
});
const answer = (data: unknown, error: unknown = null) => ({ data, error });
/** What the app said it already has, call by call. */
const knownSent = () =>
  rpc.mock.calls
    .filter(([fn]) => fn === 'get_company_calcs_delta_by_code')
    .map(([, args]) => (args as { p_known: unknown }).p_known);

describe('loadCompanyCalcs — only what changed comes back', () => {
  beforeEach(() => rpc.mockReset());

  it('says what it has, and fills in the unchanged ones itself', async () => {
    const loadCompanyCalcs = await load();
    rpc.mockResolvedValueOnce(answer([row('a', 1, 'A'), row('b', 4, 'B')]));
    const first = await loadCompanyCalcs('acme');
    expect(first?.map(c => [c.id, c.version, c.payload.label])).toEqual([
      ['a', 1, 'A'],
      ['b', 4, 'B'],
    ]);

    // «a» unchanged (no payload), «b» edited, «c» new.
    rpc.mockResolvedValueOnce(
      answer([row('a', 1, null), row('b', 5, 'B2'), row('c', 1, 'C')])
    );
    const second = await loadCompanyCalcs('acme');
    expect(knownSent()).toEqual([{}, { a: 1, b: 4 }]);
    expect(second?.map(c => [c.id, c.version, c.payload.label])).toEqual([
      ['a', 1, 'A'],
      ['b', 5, 'B2'],
      ['c', 1, 'C'],
    ]);
    // Revived like a full read: dates as Date, the form's startAt as text.
    const a = second![0].payload;
    expect(
      (a.result as unknown as { rows: { start: unknown }[] }).rows[0].start
    ).toBeInstanceOf(Date);
    expect(a.values.settings.startAt).toBe('2026-05-11T06:00:00.000Z');
  });

  it('a calc taken off the list is forgotten', async () => {
    const loadCompanyCalcs = await load();
    rpc.mockResolvedValueOnce(answer([row('a', 1, 'A'), row('b', 1, 'B')]));
    await loadCompanyCalcs('acme');
    rpc.mockResolvedValueOnce(answer([row('b', 1, null)]));
    expect((await loadCompanyCalcs('acme'))?.map(c => c.id)).toEqual(['b']);
    rpc.mockResolvedValueOnce(answer([]));
    await loadCompanyCalcs('acme');
    expect(knownSent()[2]).toEqual({ b: 1 });
  });

  it('every read hands out its own copies', async () => {
    const loadCompanyCalcs = await load();
    rpc.mockResolvedValueOnce(answer([row('a', 1, 'A')]));
    const first = await loadCompanyCalcs('acme');
    first![0].payload.label = 'changed here';
    rpc.mockResolvedValueOnce(answer([row('a', 1, null)]));
    expect((await loadCompanyCalcs('acme'))![0].payload.label).toBe('A');
  });

  it('each company its own list', async () => {
    const loadCompanyCalcs = await load();
    rpc.mockResolvedValueOnce(answer([row('a', 2, 'A')]));
    await loadCompanyCalcs('acme');
    rpc.mockResolvedValueOnce(answer([]));
    await loadCompanyCalcs('other');
    expect(knownSent()).toEqual([{}, {}]);
  });

  it('offline: null, and what it had is kept for the next read', async () => {
    const loadCompanyCalcs = await load();
    rpc.mockResolvedValueOnce(answer([row('a', 1, 'A')]));
    await loadCompanyCalcs('acme');
    rpc.mockResolvedValueOnce(
      answer(null, { code: '', message: 'Failed to fetch' })
    );
    expect(await loadCompanyCalcs('acme')).toBeNull();
    rpc.mockResolvedValueOnce(answer([row('a', 1, null)]));
    expect((await loadCompanyCalcs('acme'))![0].payload.label).toBe('A');
    expect(knownSent()[2]).toEqual({ a: 1 });
  });

  it('asks with the company code', async () => {
    const loadCompanyCalcs = await load();
    rpc.mockResolvedValueOnce(answer([]));
    await loadCompanyCalcs('K7QM4XPR');
    expect(rpc).toHaveBeenCalledWith('get_company_calcs_delta_by_code', {
      p_code: 'K7QM4XPR',
      p_known: {},
    });
  });
});

describe('changes to the company’s calcs', () => {
  beforeEach(() => {
    rpc.mockReset();
    localStorage.clear();
  });

  it('an «editable by anyone» calc: with this device’s company code', async () => {
    const { updateCompanyCalc } = await import('./sharedCalc');
    const p = payload('A') as never;
    expect(await updateCompanyCalc('a', p)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();

    localStorage.setItem('calc.companyCode', 'K7QM4XPR');
    rpc.mockResolvedValueOnce(answer(7));
    expect(await updateCompanyCalc('a', p)).toBe(7);
    expect(rpc).toHaveBeenCalledWith('update_company_calc_by_code', {
      p_code: 'K7QM4XPR',
      p_id: 'a',
      p_payload: p,
    });
  });

  it('publishing: with the calc’s token and the company code', async () => {
    const { setCompanyPublish } = await import('./sharedCalc');
    rpc.mockResolvedValueOnce(answer(true));
    expect(await setCompanyPublish('a', 'tok', 'K7QM4XPR', true, false)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_company_publish_by_code', {
      p_id: 'a',
      p_token: 'tok',
      p_code: 'K7QM4XPR',
      p_public: true,
      p_editable: false,
    });
  });
});
