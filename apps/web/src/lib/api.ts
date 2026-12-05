import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import {
  competitionSchema,
  listResponse,
  matchSummarySchema,
  sportSchema,
  type Competition,
  type MatchSummary,
  type Sport, matchDetailSchema, type MatchDetail } from '@betpro/shared';

/**
 * Server-side API client. The browser never talks to the API directly for these reads:
 * Next.js server components fetch them, validate the shape with Zod and render HTML.
 */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

const API_URL = (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/$/, '');

async function get<T extends z.ZodTypeAny>(path: string, schema: T): Promise<ApiResult<z.infer<T>>> {
  try {
    const res = await fetch(`${API_URL}/api${path}`, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ok: false, error: `API responded ${res.status}` };
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) return { ok: false, error: 'Unexpected API response' };
    return { ok: true, data: parsed.data };
  } catch (err) {
    // Let Next.js internal control-flow errors (dynamic rendering, redirects) pass through.
    unstable_rethrow(err);
    console.error(`[api] GET ${path} failed:`, err instanceof Error ? err.message : err);
    return { ok: false, error: 'API unavailable' };
  }
}

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export async function getSports(): Promise<ApiResult<Sport[]>> {
  const r = await get('/v1/sports', listResponse(sportSchema));
  return r.ok ? { ok: true, data: r.data.data } : r;
}

export async function getCompetitions(sport?: string): Promise<ApiResult<Competition[]>> {
  const r = await get(`/v1/competitions${qs({ sport })}`, listResponse(competitionSchema));
  return r.ok ? { ok: true, data: r.data.data } : r;
}

export async function getMatches(params: {
  sport?: string;
  status?: 'live' | 'upcoming';
  featured?: boolean;
  competitionId?: number;
  /** Comma-separated league ids. */
  competitions?: string;
  day?: number;
  sort?: 'time' | 'league';
  q?: string;
  market?: string;
  limit?: number;
  offset?: number;
}): Promise<ApiResult<MatchSummary[]>> {
  const r = await get(`/v1/matches${qs(params)}`, listResponse(matchSummarySchema));
  return r.ok ? { ok: true, data: r.data.data } : r;
}

export async function getMatch(id: number): Promise<ApiResult<MatchDetail> & { notFound?: boolean }> {
  try {
    const res = await fetch(`${API_URL}/api/v1/matches/${id}`, { cache: 'no-store', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    if (res.status === 404) return { ok: false, error: 'Match not found', notFound: true };
    if (!res.ok) return { ok: false, error: `API responded ${res.status}` };
    const parsed = matchDetailSchema.safeParse(await res.json());
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: 'Unexpected API response' };
  } catch (err) {
    unstable_rethrow(err);
    return { ok: false, error: 'API unavailable' };
  }
}
