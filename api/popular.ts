const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

  const fallback = { windowDays: days, totalClicks: 0, items: [] as Array<{ youtubeId: string; clicks: number }> };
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

  let payload: { youtube_id?: unknown; session_id?: unknown };
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  if (typeof payload.youtube_id !== 'string' || !YOUTUBE_ID_PATTERN.test(payload.youtube_id)) {
    return jsonResponse({ error: 'Invalid YouTube video ID' }, 400);
  }
  if (typeof payload.session_id !== 'string' || !UUID_PATTERN.test(payload.session_id)) {
    return jsonResponse({ error: 'Invalid session' }, 400);
  }

  const config = supabaseConfig();
  if (!config) {
    return jsonResponse({ error: 'Popular metrics unavailable' }, 503);
  }

  const clientAuthorization = request.headers.get('authorization');
  const authorization = clientAuthorization?.startsWith('Bearer ')
    ? clientAuthorization
    : `Bearer ${config.publishableKey}`;

  try {
    const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/record_video_click`, {
      method: 'POST',
      headers: {
        apikey: config.publishableKey,
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requested_youtube_id: payload.youtube_id,
        requested_session_id: payload.session_id,
      }),
    });

    if (!response.ok) {
      return jsonResponse({ error: 'Could not record video click' }, 502);
    }
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return jsonResponse({ error: 'Could not record video click' }, 502);
  }
}
