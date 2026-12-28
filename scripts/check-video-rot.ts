import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

interface VideoWatchPageRecord {
  youtubeId: string;
  path: string;
  catalogueTitle: string;
  videoTitle: string;
  channel: string;
  language: string;
  languageCode: string;
  region?: string;
  arrangement: string;
  presentation: string;
  uploadDate: string;
  durationSeconds: number;
  thumbnailUrl: string;
  familySlug?: string;
  familyTitle?: string;
  checkedAt: string;
}

type CheckOutcome = 'ok' | 'dead' | 'transient';

const ROOT = process.cwd();
const WATCH_PAGES_PATH = resolve(ROOT, 'src', 'data', 'videoWatchPages.json');
const REMOVED_IDS_PATH = resolve(ROOT, 'src', 'data', 'removedVideoIds.json');
const STARTER_PATH = resolve(ROOT, 'public', 'catalogue', 'worship-songs-starter.json');
const POPULAR_INDEX_PATH = resolve(ROOT, 'src', 'data', 'popularWatchIndex.json');
const VERCEL_CONFIG_PATH = resolve(ROOT, 'vercel.json');
const MIN_WATCH_PAGE_TARGET = 220;
const TODAY = new Date().toISOString().slice(0, 10);

function slugifyLanguage(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function appendRetiredWatchRedirects(retired: VideoWatchPageRecord[]): Promise<number> {
  if (!retired.length) return 0;
  const raw = await readFile(VERCEL_CONFIG_PATH, 'utf8');
  const config = JSON.parse(raw) as {
    redirects?: Array<{ source: string; destination: string; permanent: boolean }>;
    [key: string]: unknown;
  };
  const redirects = Array.isArray(config.redirects) ? [...config.redirects] : [];
  const existingSources = new Set(redirects.map((entry) => entry.source));
  let added = 0;
  for (const video of retired) {
    if (!video.path || existingSources.has(video.path)) continue;
    const langSlug = slugifyLanguage(video.language);
    const hasLanguageHub = Boolean(langSlug)
      && existsSync(resolve(ROOT, 'public', 'languages', langSlug, 'index.html'));
    redirects.push({
      source: video.path,
      destination: hasLanguageHub ? `/languages/${langSlug}/` : '/videos/',
      permanent: true,
    });
    existingSources.add(video.path);
    added += 1;
  }
  if (added > 0) {
    config.redirects = redirects;
    await writeFile(VERCEL_CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  }
  return added;
}
const SITE = 'https://www.worshipwordvideo.org';
const TIMEOUT_MS = 15_000;
const CONCURRENCY = Number(process.env.ROT_CHECK_CONCURRENCY ?? 5);
const STARTER_BATCH_LIMIT = Number(process.env.ROT_CHECK_STARTER_LIMIT ?? 400);
// Safety guard: abort auto-removal if more than 15% of checked videos appear dead
// (protects against YouTube regional blocks or CI IP throttling).
const MAX_DEAD_RATIO = 0.15;

async function checkWatchPageEmbed(youtubeId: string): Promise<CheckOutcome> {
  // Use YouTube's official oEmbed endpoint first: it accurately returns 200 for public
  // embeddable videos and 401/403/404 for deleted, private, or embed-disabled uploads,
  // without triggering datacenter-IP "LOGIN_REQUIRED" bot gates on CI runners.
  const oembedOutcome = await checkOembed(youtubeId);
  if (oembedOutcome === 'dead') return 'dead';
  if (oembedOutcome === 'ok' && process.env.ROT_DEEP_WATCH_CHECK !== '1') return 'ok';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(youtubeId)}&hl=en`, {
      headers: {
        'Accept-Language': 'en-GB,en;q=0.9',
        'User-Agent': `Mozilla/5.0 (compatible; WorshipWordVideo/1.0; +${SITE})`,
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (response.status === 429 || response.status >= 500) return oembedOutcome;
    if (!response.ok) return oembedOutcome;
    const html = await response.text();
    if (!html.includes('ytInitialPlayerResponse')) return oembedOutcome;
    const isPlayable = /"playabilityStatus":\{"status":"OK"/.test(html);
    const isEmbeddable = /"playableInEmbed":true/.test(html);
    if (isPlayable && isEmbeddable) return 'ok';
    // Never treat LOGIN_REQUIRED as dead: YouTube returns LOGIN_REQUIRED to cloud/CI IPs.
    if (/"playabilityStatus":\{"status":"LOGIN_REQUIRED"/.test(html)) return oembedOutcome;
    if (/"playabilityStatus":\{"status":"(?:ERROR|UNPLAYABLE)"/.test(html)
      || /"playableInEmbed":false/.test(html)) {
      return 'dead';
    }
    return oembedOutcome;
  } catch {
    return oembedOutcome;
  } finally {
    clearTimeout(timeout);
  }
}

async function checkOembed(youtubeId: string): Promise<CheckOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const url = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(youtubeId)}&format=json`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    });
    if (response.status === 200) return 'ok';
    if (response.status === 401 || response.status === 403 || response.status === 404) return 'dead';
    return 'transient';
  } catch {
    return 'transient';
  } finally {
    clearTimeout(timeout);
  }
}

async function mapWithLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function run(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function syncPopularWatchIndex(watchPages: VideoWatchPageRecord[]): Promise<void> {
  const byId = new Map(watchPages.map((video) => [video.youtubeId, video]));
  let existingFeaturedIds: string[] = [];
  try {
    const existing = JSON.parse(await readFile(POPULAR_INDEX_PATH, 'utf8')) as {
      featured?: Array<{ youtubeId: string }>;
    };
    existingFeaturedIds = (existing.featured ?? []).map((item) => item.youtubeId);
  } catch {
    existingFeaturedIds = [];
  }
  const featuredRecords: VideoWatchPageRecord[] = [];
  const used = new Set<string>();
  for (const id of existingFeaturedIds) {
    const match = byId.get(id);
    if (match && !used.has(id)) {
      used.add(id);
      featuredRecords.push(match);
    }
  }
  for (const candidate of watchPages) {
    if (featuredRecords.length >= 10) break;
    if (!used.has(candidate.youtubeId)) {
      used.add(candidate.youtubeId);
      featuredRecords.push(candidate);
    }
  }
  const payload = {
    featured: featuredRecords.map((video) => ({
      youtubeId: video.youtubeId,
      path: video.path,
      catalogueTitle: video.catalogueTitle,
      channel: video.channel,
      language: video.language,
      languageCode: video.languageCode,
      ...(video.region ? { region: video.region } : {}),
      arrangement: video.arrangement,
      presentation: video.presentation,
      durationSeconds: video.durationSeconds,
      checkedAt: video.checkedAt,
    })),
    watchPaths: Object.fromEntries(watchPages.map((video) => [video.youtubeId, video.path])),
  };
  await writeFile(POPULAR_INDEX_PATH, JSON.stringify(payload), 'utf8');
}

async function main(): Promise<void> {
  const watchPages = JSON.parse(await readFile(WATCH_PAGES_PATH, 'utf8')) as VideoWatchPageRecord[];
  const removedSet = new Set<string>(JSON.parse(await readFile(REMOVED_IDS_PATH, 'utf8')) as string[]);

  // Pass 1: Verify all curated watch pages.
  const watchOutcomes = await mapWithLimit(watchPages, CONCURRENCY, async (video) => ({
    video,
    outcome: await checkWatchPageEmbed(video.youtubeId),
  }));

  const deadWatch = watchOutcomes.filter((entry) => entry.outcome === 'dead');
  const transientWatch = watchOutcomes.filter((entry) => entry.outcome === 'transient');

  if (watchPages.length > 0 && deadWatch.length / watchPages.length > MAX_DEAD_RATIO) {
    throw new Error(
      `Safety abort: ${deadWatch.length}/${watchPages.length} watch pages reported dead (> ${Math.round(MAX_DEAD_RATIO * 100)}%). Likely CI IP throttling; no files modified.`,
    );
  }

  const deadWatchIds = new Set(deadWatch.map((entry) => entry.video.youtubeId));
  const affectedLanguages = [...new Set(deadWatch.map((entry) => entry.video.language))];
  const healthyWatchPages = watchOutcomes
    .filter((entry) => entry.outcome !== 'dead')
    .map((entry) => (entry.outcome === 'ok' ? { ...entry.video, checkedAt: TODAY } : entry.video));

  for (const id of deadWatchIds) removedSet.add(id);

  // Pass 2: Check rotating slice of starter catalogue via oEmbed.
  let starterChecked = 0;
  let starterDead = 0;
  if (STARTER_BATCH_LIMIT > 0) {
    try {
      const starter = JSON.parse(await readFile(STARTER_PATH, 'utf8')) as { songs?: unknown[][] };
      const allStarterIds = (starter.songs ?? [])
        .map((row) => row[4])
        .filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id) && !removedSet.has(id));
      // Rotate start offset by week of year so the entire 2,500 starter pool is audited every ~6 weeks.
      const weekNumber = Math.floor(Date.now() / (7 * 24 * 60 * 60 * 1000));
      const offset = allStarterIds.length ? (weekNumber * STARTER_BATCH_LIMIT) % allStarterIds.length : 0;
      const slice = [...allStarterIds.slice(offset), ...allStarterIds.slice(0, offset)].slice(0, STARTER_BATCH_LIMIT);
      starterChecked = slice.length;
      const oembedResults = await mapWithLimit(slice, CONCURRENCY * 2, async (id) => ({
        id,
        outcome: await checkOembed(id),
      }));
      const confirmedDead = oembedResults.filter((entry) => entry.outcome === 'dead');
      if (slice.length > 0 && confirmedDead.length / slice.length <= MAX_DEAD_RATIO) {
        starterDead = confirmedDead.length;
        for (const entry of confirmedDead) removedSet.add(entry.id);
      }
    } catch {
      // Starter file may not exist before first build; skip Pass 2 cleanly.
    }
  }

  await writeFile(REMOVED_IDS_PATH, `${JSON.stringify([...removedSet].sort(), null, 2)}\n`, 'utf8');

  let retiredRedirectsAdded = 0;
  if (deadWatchIds.size > 0) {
    retiredRedirectsAdded = await appendRetiredWatchRedirects(deadWatch.map((entry) => entry.video));
    await writeFile(WATCH_PAGES_PATH, `${JSON.stringify(healthyWatchPages, null, 2)}\n`, 'utf8');
  }

  if (deadWatchIds.size > 0 || healthyWatchPages.length < MIN_WATCH_PAGE_TARGET) {
    // Immediately replace dead watch pages and maintain the full 220 watch-page target.
    execFileSync(
      'npx',
      ['tsx', 'scripts/refresh-video-watch-pages.ts'],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          WATCH_PAGE_TARGET: String(Math.max(MIN_WATCH_PAGE_TARGET, watchPages.length)),
          WATCH_PAGE_PRIORITY_LANGUAGES: affectedLanguages.join(','),
        },
      },
    );
  } else {
    // Only persist watch-page date refresh if explicitly requested so git history stays clean when nothing rotted.
    if (process.env.ROT_TOUCH_CHECKED_DATES === '1') {
      await writeFile(WATCH_PAGES_PATH, `${JSON.stringify(healthyWatchPages, null, 2)}\n`, 'utf8');
    }
  }

  const finalWatchPages = JSON.parse(await readFile(WATCH_PAGES_PATH, 'utf8')) as VideoWatchPageRecord[];
  await syncPopularWatchIndex(finalWatchPages);

  console.log(JSON.stringify({
    date: TODAY,
    watchPagesChecked: watchPages.length,
    watchPagesRemoved: deadWatchIds.size,
    retiredRedirectsAdded,
    watchPagesTransientSkipped: transientWatch.length,
    watchPagesFinal: finalWatchPages.length,
    starterChecked,
    starterRemoved: starterDead,
    totalRemovedIds: removedSet.size,
  }, null, 2));
}

await main();
