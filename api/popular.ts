const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SEARCH_ENGINES = new Set(['google', 'bing', 'other_search']);

// Verified baseline from Google Search Console (1,039 clicks) + Bing Webmaster Tools (154 clicks)
// through 11 Dec 2026, used as fallback if the search_engine_clicks_daily table is unavailable.
const BASELINE_SEARCH_CLICKS = {
  total: 1193,
  google: 1039,
  bing: 154,
  other: 0,
};

function sanitizeSearchClicks(raw: unknown): { total: number; google: number; bing: number; other: number } {
  if (!raw || typeof raw !== 'object') return BASELINE_SEARCH_CLICKS;
  const candidate = raw as Record<string, unknown>;
  const google = typeof candidate.google === 'number' && Number.isFinite(candidate.google) && candidate.google >= 0
    ? Math.floor(candidate.google)
    : BASELINE_SEARCH_CLICKS.google;
  const bing = typeof candidate.bing === 'number' && Number.isFinite(candidate.bing) && candidate.bing >= 0
    ? Math.floor(candidate.bing)
    : BASELINE_SEARCH_CLICKS.bing;
  const other = typeof candidate.other === 'number' && Number.isFinite(candidate.other) && candidate.other >= 0
    ? Math.floor(candidate.other)
    : 0;
  const total = typeof candidate.total === 'number' && Number.isFinite(candidate.total) && candidate.total >= google + bing + other
    ? Math.floor(candidate.total)
    : google + bing + other;
  return { total, google, bing, other };
}

function jsonResponse(body: Record<string, unknown>, status: number, cacheControl = 'no-store'): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': cacheControl },
  });
}

function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  return origin === new URL(request.url).origin;
}

function supabaseConfig(): { supabaseUrl: string; publishableKey: string } | null {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !publishableKey) return null;
  return { supabaseUrl, publishableKey };
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawDays = Number(url.searchParams.get('days') ?? '30');
  const rawLimit = Number(url.searchParams.get('limit') ?? '10');
  const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(90, Math.round(rawDays))) : 30;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.round(rawLimit))) : 10;

  const fallback = {
    windowDays: days,
    totalClicks: 0,
    items: [] as Array<{ youtubeId: string; clicks: number }>,
    searchClicks: BASELINE_SEARCH_CLICKS,
  };
  const config = supabaseConfig();
  if (!config) {
    return jsonResponse(fallback, 200, 'public, max-age=60, s-maxage=300');
  }

  try {
    const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/get_popular_videos`, {
      method: 'POST',
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${config.publishableKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requested_days: days,
        requested_limit: limit,
      }),
    });

    if (!response.ok) {
      return jsonResponse(fallback, 200, 'public, max-age=60, s-maxage=120');
    }

    const data = await response.json() as {
      windowDays?: unknown;
      totalClicks?: unknown;
      items?: unknown;
      searchClicks?: unknown;
    };
    const items = Array.isArray(data.items)
      ? data.items
        .filter((entry): entry is { youtubeId: string; clicks: number } => (
          Boolean(entry)
          && typeof entry === 'object'
          && typeof (entry as { youtubeId?: unknown }).youtubeId === 'string'
          && YOUTUBE_ID_PATTERN.test((entry as { youtubeId: string }).youtubeId)
          && typeof (entry as { clicks?: unknown }).clicks === 'number'
          && (entry as { clicks: number }).clicks > 0
        ))
        .slice(0, limit)
      : [];

    return jsonResponse(
      {
        windowDays: typeof data.windowDays === 'number' ? data.windowDays : days,
        totalClicks: typeof data.totalClicks === 'number' ? data.totalClicks : 0,
        items,
        searchClicks: sanitizeSearchClicks(data.searchClicks),
      },
      200,
      'public, max-age=60, s-maxage=300, stale-while-revalidate=1800',
    );
  } catch {
    return jsonResponse(fallback, 200, 'public, max-age=60, s-maxage=120');
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) return jsonResponse({ error: 'Forbidden' }, 403);

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 1024) return jsonResponse({ error: 'Request too large' }, 413);

  let payload: { youtube_id?: unknown; search_engine?: unknown; session_id?: unknown };
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  if (typeof payload.session_id !== 'string' || !UUID_PATTERN.test(payload.session_id)) {
    return jsonResponse({ error: 'Invalid session' }, 400);
  }

  const isSearchReferral = payload.search_engine !== undefined;
  if (isSearchReferral) {
    if (typeof payload.search_engine !== 'string' || !SEARCH_ENGINES.has(payload.search_engine)) {
      return jsonResponse({ error: 'Invalid search engine' }, 400);
    }
  } else if (typeof payload.youtube_id !== 'string' || !YOUTUBE_ID_PATTERN.test(payload.youtube_id)) {
    return jsonResponse({ error: 'Invalid YouTube video ID' }, 400);
  }

  const config = supabaseConfig();
  if (!config) {
    return jsonResponse({ error: 'Popular metrics unavailable' }, 503);
  }

  const clientAuthorization = request.headers.get('authorization');
  const authorization = clientAuthorization?.startsWith('Bearer ')
    ? clientAuthorization
    : `Bearer ${config.publishableKey}`;

  const rpcName = isSearchReferral ? 'record_search_click' : 'record_video_click';
  const rpcBody = isSearchReferral
    ? {
      requested_engine: payload.search_engine,
      requested_session_id: payload.session_id,
    }
    : {
      requested_youtube_id: payload.youtube_id,
      requested_session_id: payload.session_id,
    };

  try {
    const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${rpcName}`, {
      method: 'POST',
      headers: {
        apikey: config.publishableKey,
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(rpcBody),
    });

    if (!response.ok) {
      return jsonResponse({ error: isSearchReferral ? 'Could not record search click' : 'Could not record video click' }, 502);
    }
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return jsonResponse({ error: isSearchReferral ? 'Could not record search click' : 'Could not record video click' }, 502);
  }
}
