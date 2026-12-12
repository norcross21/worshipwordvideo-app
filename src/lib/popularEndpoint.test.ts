import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../../api/popular';

const originalUrl = process.env.VITE_SUPABASE_URL;
const originalKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

function popularPostRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://www.worshipwordvideo.org/api/popular', {
    method: 'POST',
    headers: {
      Origin: 'https://www.worshipwordvideo.org',
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  process.env.VITE_SUPABASE_URL = originalUrl;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = originalKey;
});

describe('public popular videos endpoint', () => {
  it('returns an empty fallback gracefully when Supabase env vars are missing', async () => {
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

    const response = await GET(new Request('https://www.worshipwordvideo.org/api/popular'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      windowDays: 30,
      totalClicks: 0,
      items: [],
      searchClicks: { total: 1193, google: 1039, bing: 154, other: 0 },
    });
  });

  it('returns validated ranked popular video counts with edge caching', async () => {
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'publishable-test-key';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      windowDays: 30,
      totalClicks: 42,
      items: [
        { youtubeId: 'DXDGE_lRI0E', clicks: 25 },
        { youtubeId: 'invalid', clicks: 10 },
        { youtubeId: '-f4MUUMWMV4', clicks: 17 },
      ],
      searchClicks: { total: 1250, google: 1080, bing: 165, other: 5 },
    }));

    const response = await GET(new Request('https://www.worshipwordvideo.org/api/popular?days=30&limit=10'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('s-maxage=300');
    expect(await response.json()).toEqual({
      windowDays: 30,
      totalClicks: 42,
      items: [
        { youtubeId: 'DXDGE_lRI0E', clicks: 25 },
        { youtubeId: '-f4MUUMWMV4', clicks: 17 },
      ],
      searchClicks: { total: 1250, google: 1080, bing: 165, other: 5 },
    });
  });

  it('rejects cross-origin and invalid YouTube ID click submissions', async () => {
    const crossOrigin = await POST(popularPostRequest({
      youtube_id: 'DXDGE_lRI0E',
      session_id: '10000000-0000-4000-8000-000000000001',
    }, { Origin: 'https://evil.example' }));
    expect(crossOrigin.status).toBe(403);

    const badId = await POST(popularPostRequest({
      youtube_id: 'not-a-valid-id',
      session_id: '10000000-0000-4000-8000-000000000001',
    }));
    expect(badId.status).toBe(400);
  });

  it('forwards valid video click events to Supabase RPC', async () => {
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'publishable-test-key';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    const response = await POST(popularPostRequest({
      youtube_id: 'DXDGE_lRI0E',
      session_id: '10000000-0000-4000-8000-000000000001',
    }));

    expect(response.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/rpc/record_video_click',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          requested_youtube_id: 'DXDGE_lRI0E',
          requested_session_id: '10000000-0000-4000-8000-000000000001',
        }),
      }),
    );
  });

  it('validates and forwards search engine referral clicks to Supabase RPC', async () => {
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'publishable-test-key';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    const badEngine = await POST(popularPostRequest({
      search_engine: 'evil_bot',
      session_id: '10000000-0000-4000-8000-000000000002',
    }));
    expect(badEngine.status).toBe(400);

    const response = await POST(popularPostRequest({
      search_engine: 'google',
      session_id: '10000000-0000-4000-8000-000000000002',
    }));
    expect(response.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/rpc/record_search_click',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          requested_engine: 'google',
          requested_session_id: '10000000-0000-4000-8000-000000000002',
        }),
      }),
    );
  });
});
