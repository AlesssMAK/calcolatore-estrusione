// Keeps the database awake: GET /api/keepalive, called by Vercel's cron jobs
// (vercel.json, "crons").
//
// Supabase pauses a Free project with too few requests over a week — "a few a
// day" keep it running (supabase.com/docs/guides/platform/free-project-pausing)
// — and with the factory closed for the holidays nobody opens the calculator.
// On Vercel's Hobby plan a cron job runs once a day, hence several of them.
//
// Reads only, with the public key, and a code no company has (codes have no
// "0"): it finds nothing and gives nothing away, so it needs no secret.
//
// Self-contained, with the Node types here: see manifest.ts.

/// <reference types="node" />

/** A read each of the companies' codes and of the published calcs. */
const READS: [fn: string, body: Record<string, unknown>][] = [
  ['company_by_code', { p_code: '0' }],
  ['get_company_calcs_delta_by_code', { p_code: '0', p_known: {} }],
];

async function read(url: string, key: string, fn: string, body: unknown): Promise<boolean> {
  try {
    const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.error('[keepalive]', fn, res.status);
    return res.ok;
  } catch (e) {
    console.error('[keepalive]', fn, e);
    return false;
  }
}

export async function GET(): Promise<Response> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  const done = url && key ? await Promise.all(READS.map(([fn, body]) => read(url, key, fn, body))) : [];
  const ok = done.length > 0 && done.every(Boolean);
  // (not ok: an error in the cron job's log on Vercel)
  return new Response(JSON.stringify({ ok }), {
    status: ok ? 200 : 502,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
