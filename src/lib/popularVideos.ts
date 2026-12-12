import type { WorshipSong } from '../data/worshipSongs';
import POPULAR_WATCH_INDEX from '../data/popularWatchIndex.json';
import { getUsageAccessToken, getUsageSessionId, isUsageAnalyticsSuppressed } from './usageAnalytics';

export interface PopularVideoCount {
  youtubeId: string;
  clicks: number;
}

export interface PopularVideosResponse {
  windowDays: number;
  totalClicks: number;
  items: PopularVideoCount[];
}

export interface TopTenEntry {
  song: WorshipSong;
  rank: number;
  clicks: number;
  watchPath?: string;
}

interface WatchPageMeta {
  youtubeId: string;
  path: string;
  catalogueTitle: string;
  channel: string;
  language: string;
  languageCode: string;
  region?: string;
  arrangement: string;
  presentation: string;
  durationSeconds: number;
  checkedAt: string;
}

const WATCH_PAGES = POPULAR_WATCH_INDEX.featured as WatchPageMeta[];
const WATCH_BY_ID = new Map<string, WatchPageMeta>(WATCH_PAGES.map((item) => [item.youtubeId, item]));
export const WATCH_PATH_BY_ID = new Map<string, string>(
  Object.entries(POPULAR_WATCH_INDEX.watchPaths as Record<string, string>),
);

/**
 * Diverse curated Top 10 fallback drawn from verified watch pages across English
 * and the site's strongest multilingual church collections. Replaced slot-by-slot
 * by live anonymous click counts from /api/popular as churches use the finder.
 */
export const FEATURED_TOP_10_IDS: readonly string[] = [
  '-f4MUUMWMV4', // Goodness of God (English)
  'DXDGE_lRI0E', // 10,000 Reasons (English)
  'DFGDU3XZmms', // Way Maker (English)
  '7PPJMrjXEJY', // Hymn 242 Mujje eri Yesu (Luganda)
  'FC9X1YNvN9Q', // Sau Levu Dina Na Loloma (Fijian)
  'n1pYR5jjF5Q', // Pour Out Afresh (Twi & English)
  '8Jy04FBDacM', // 003 Maso Ndi Maso (Chichewa)
  '5P4TAOvqTwU', // Natal Iki Berarti (Javanese)
  '90Yk0RjGV7g', // Ndagushaka Iteka (Kinyarwanda)
  'gvotZJGCbRc', // Almighty God (Igbo & English)
];

const clickedThisSession = new Set<string>();
const pendingClicks = new Set<string>();

function watchPageToSong(meta: WatchPageMeta): WorshipSong {
  return {
    id: `watch-${meta.youtubeId}`,
    title: meta.catalogueTitle,
    artist: meta.channel,
    category: meta.arrangement === 'Traditional hymn' ? 'Traditional hymn' : 'Contemporary worship',
    youtubeId: meta.youtubeId,
    language: meta.language,
    languageCode: meta.languageCode,
    region: meta.region,
    arrangement: meta.arrangement as WorshipSong['arrangement'],
    languagePresentation: meta.presentation as WorshipSong['languagePresentation'],
    wordsIndicated: true,
    catalogueReview: 'Metadata and embed checked',
    qualityCheckedOn: meta.checkedAt,
    durationSeconds: meta.durationSeconds,
    metadataConfidence: 'Uploader-stated',
  };
}

/**
 * Records an anonymous video click (at most once per video per browser session)
 * to power the public Top 10 Most Clicked list on the homepage.
 */
export function recordVideoClick(youtubeId: string): void {
  if (isUsageAnalyticsSuppressed()) return;
  if (!/^[A-Za-z0-9_-]{11}$/.test(youtubeId)) return;
  if (clickedThisSession.has(youtubeId) || pendingClicks.has(youtubeId)) return;

  pendingClicks.add(youtubeId);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8_000);
  const token = getUsageAccessToken();

  void fetch('/api/popular/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      youtube_id: youtubeId,
      session_id: getUsageSessionId(),
    }),
    keepalive: true,
    signal: controller.signal,
  })
    .then((response) => {
      if (response.ok) clickedThisSession.add(youtubeId);
    })
    .catch(() => {
      // Non-blocking: click ranking is a progressive enhancement.
    })
    .finally(() => {
      window.clearTimeout(timeout);
      pendingClicks.delete(youtubeId);
    });
}

export async function fetchPopularVideos(days = 30, limit = 10): Promise<PopularVideosResponse> {
  const fallback: PopularVideosResponse = { windowDays: days, totalClicks: 0, items: [] };
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch(`/api/popular/?days=${days}&limit=${limit}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return fallback;
    const data = await response.json() as Partial<PopularVideosResponse>;
    return {
      windowDays: typeof data.windowDays === 'number' ? data.windowDays : days,
      totalClicks: typeof data.totalClicks === 'number' ? data.totalClicks : 0,
      items: Array.isArray(data.items) ? data.items : [],
    };
  } catch {
    return fallback;
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Builds the 10-item Top 10 list for the homepage: live most-clicked videos
 * come first in descending click order, and any remaining slots up to 10 are
 * filled from the curated verified watch-page showcase (with clicks = 0).
 */
export function buildTopTenEntries(
  songs: WorshipSong[],
  liveItems: PopularVideoCount[],
  limit = 10,
): TopTenEntry[] {
  const byYoutubeId = new Map<string, WorshipSong>();
  for (const song of songs) {
    if (song.youtubeId && !byYoutubeId.has(song.youtubeId)) {
      byYoutubeId.set(song.youtubeId, song);
    }
  }

  const entries: TopTenEntry[] = [];
  const used = new Set<string>();

  const resolveSong = (youtubeId: string): WorshipSong | undefined => {
    const existing = byYoutubeId.get(youtubeId);
    if (existing) return existing;
    const watchMeta = WATCH_BY_ID.get(youtubeId);
    return watchMeta ? watchPageToSong(watchMeta) : undefined;
  };

  for (const item of liveItems) {
    if (entries.length >= limit || used.has(item.youtubeId)) continue;
    const song = resolveSong(item.youtubeId);
    if (!song) continue;
    used.add(item.youtubeId);
    entries.push({
      song,
      rank: entries.length + 1,
      clicks: item.clicks,
      watchPath: WATCH_PATH_BY_ID.get(item.youtubeId),
    });
  }

  for (const featuredId of FEATURED_TOP_10_IDS) {
    if (entries.length >= limit || used.has(featuredId)) continue;
    const song = resolveSong(featuredId);
    if (!song) continue;
    used.add(featuredId);
    entries.push({
      song,
      rank: entries.length + 1,
      clicks: 0,
      watchPath: WATCH_PATH_BY_ID.get(featuredId),
    });
  }

  for (const song of songs) {
    if (entries.length >= limit) break;
    if (!song.youtubeId || used.has(song.youtubeId)) continue;
    used.add(song.youtubeId);
    entries.push({
      song,
      rank: entries.length + 1,
      clicks: 0,
      watchPath: WATCH_PATH_BY_ID.get(song.youtubeId),
    });
  }

  return entries;
}
