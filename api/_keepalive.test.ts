// The "_" keeps this file from becoming a Vercel function.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import config from '../vercel.json';
import { GET } from './keepalive';

/** The database, answering `status(fn)` to each read. */
function serve(status: (fn: string) => number = () => 200) {
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
    const fn = String(input).split('/rpc/')[1];
    calls.push({ fn, body: JSON.parse(String(init?.body)) });
    return new Response('null', { status: status(fn) });
  });
  return calls;
}

describe('keeping the database awake', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reads the database, with a code no company can have', async () => {
    const calls = serve();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true });
    expect(calls.map((c) => c.fn)).toEqual(['company_by_code', 'get_company_calcs_delta_by_code']);
    expect(calls.every((c) => c.body.p_code === '0')).toBe(true);
  });

  it('fails (for the log) when a read does, or without the settings', async () => {
    serve((fn) => (fn === 'company_by_code' ? 200 : 500));
    expect((await GET()).status).toBe(502);
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')));
    expect((await GET()).status).toBe(502);
    vi.stubEnv('VITE_SUPABASE_URL', '');
    expect((await GET()).status).toBe(502);
  });

  it('is called several times a day, each job once (all Hobby allows)', () => {
    const jobs = config.crons.filter((c) => c.path === '/api/keepalive');
    expect(jobs.length).toBeGreaterThanOrEqual(4);
    expect(new Set(jobs.map((c) => c.schedule)).size).toBe(jobs.length);
    for (const c of jobs) expect(c.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
  });
});
