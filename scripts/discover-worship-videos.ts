import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LanguagePresentation, WorshipArrangement } from '../src/data/worshipSongs';

type ResearchedWordVideoRow = [
  youtubeId: string,
  sourceTitle: string,
  sourceChannel: string,
  language: string,
  languageCode: string,
  region: string,
  arrangement: WorshipArrangement,
  languagePresentation: LanguagePresentation,
  wordEvidence: string,
  durationSeconds: number,
  checkedOn: string,
  englishTitle?: string,
  viewCountAtReview?: number,
];

interface DiscoveryTarget {
  query: string;
  language: string;
  languageCode: string;
  region: string;
  defaultArrangement: WorshipArrangement;
  defaultPresentation: LanguagePresentation;
  languageSignal: RegExp;
}

const ROOT = process.cwd();
const RESEARCHED_PATH = resolve(ROOT, 'src/data/researchedWordWorshipVideos.json');
const REMOVED_PATH = resolve(ROOT, 'src/data/removedVideoIds.json');
const CATALOGUE_PATH = resolve(ROOT, 'public/catalogue/worship-songs.json');

// Stay safely inside validate-seo.ts's 12,000,000 byte budget for public/catalogue/worship-songs.json
const CATALOGUE_SAFE_LIMIT_BYTES = 11_750_000;
const MIN_DURATION_SECONDS = 90;
const MAX_DURATION_SECONDS = 900;
const DEFAULT_MAX_ADDITIONS = 40;
const DEFAULT_TARGETS_PER_RUN = 10;

const DISCOVERY_TARGETS: DiscoveryTarget[] = [
  // English high-demand church categories
  { query: 'christian worship song official lyric video church', language: 'English', languageCode: 'en', region: 'United Kingdom & International', defaultArrangement: 'Contemporary worship', defaultPresentation: 'English vocal with English words', languageSignal: /\b(worship|hymn|jesus|christ|lord|grace|praise)\b/i },
  { query: 'traditional christian hymn with lyrics organ choir', language: 'English', languageCode: 'en', region: 'United Kingdom & International', defaultArrangement: 'Traditional hymn', defaultPresentation: 'English vocal with English words', languageSignal: /\b(hymn|organ|choir|choral|traditional)\b/i },
  { query: 'church funeral hymn with lyrics on screen', language: 'English', languageCode: 'en', region: 'United Kingdom & International', defaultArrangement: 'Traditional hymn', defaultPresentation: 'English vocal with English words', languageSignal: /\b(hymn|funeral|memorial|shepherd|grace|abide)\b/i },
  { query: 'christian communion worship song with lyrics', language: 'English', languageCode: 'en', region: 'United Kingdom & International', defaultArrangement: 'Contemporary worship', defaultPresentation: 'English vocal with English words', languageSignal: /\b(communion|cross|blood|lamb|worthy|calvary|worship)\b/i },
  { query: 'acoustic christian worship song with lyrics', language: 'English', languageCode: 'en', region: 'United Kingdom & International', defaultArrangement: 'Acoustic / unplugged', defaultPresentation: 'English vocal with English words', languageSignal: /\b(acoustic|worship|jesus|lord|praise)\b/i },
  { query: 'kids sunday school christian worship song with lyrics', language: 'English', languageCode: 'en', region: 'United Kingdom & International', defaultArrangement: 'Children / family', defaultPresentation: 'English vocal with English words', languageSignal: /\b(kids|children|sunday\s+school|junior|vbs)\b/i },

  // Bilingual / English-subtitled high-growth hubs
  { query: 'alabanza adoracion letra spanish worship song english subtitles', language: 'Spanish', languageCode: 'es', region: 'Latin America & Spain', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /\b(spanish|espa[ñn]ol|alabanza|adoraci[oó]n|letra|dios|jes[uú]s|se[ñn]or)\b/i },
  { query: 'yoruba gospel worship song lyrics english translation', language: 'Yoruba', languageCode: 'yo', region: 'Nigeria & West Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /\b(yoruba|oluwa|jesu|oba|olorun|kabiyesi|imela|ese)\b/i },
  { query: 'twi ghanaian gospel worship song lyrics english translation', language: 'Twi', languageCode: 'tw', region: 'Ghana & West Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /\b(twi|ghana(?:ian)?|nyame|awurade|yesu|medaase|ayeyi)\b/i },
  { query: 'tagalog filipino christian worship song lyrics english', language: 'Tagalog / Filipino', languageCode: 'tl', region: 'Philippines', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /\b(tagalog|filipino|papuri|pagsamba|diyos|panginoon|hesukristo|awit)\b/i },
  { query: 'swahili gospel worship song lyrics english subtitles', language: 'Swahili', languageCode: 'sw', region: 'East Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /\b(swahili|kiswahili|mungu|yesu|bwana|sifa|kuabudu)\b/i },
  { query: 'malayalam christian worship song lyrics english subtitles', language: 'Malayalam', languageCode: 'ml', region: 'India & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\u0D00-\u0D7F]|\bmalayalam\b/i },
  { query: 'tamil christian worship song lyrics english subtitles', language: 'Tamil', languageCode: 'ta', region: 'India, Sri Lanka & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\u0B80-\u0BFF]|\btamil\b/i },
  { query: 'arabic christian worship song lyrics english subtitles', language: 'Arabic', languageCode: 'ar', region: 'Middle East & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\u0600-\u06FF]|\b(arabic|taranim|taraneem)\b/i },
  { query: 'persian farsi christian worship song lyrics english subtitles', language: 'Persian / Farsi', languageCode: 'fa', region: 'Iran & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\u0600-\u06FF]|\b(persian|farsi|parastesh)\b/i },
  { query: 'hindi christian worship song lyrics english subtitles', language: 'Hindi', languageCode: 'hi', region: 'India & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\u0900-\u097F]|\b(hindi|masihi|yeshu|aradhana)\b/i },
  { query: 'louvor adoracao portuguese worship song letra', language: 'Portuguese', languageCode: 'pt', region: 'Brazil & Portugal', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(portugu[eê]s|portuguese|louvor|adora[çc][ãa]o|letra|deus|senhor|esp[ií]rito\s+santo)\b/i },
  { query: 'louange adoration chretien paroles french worship', language: 'French', languageCode: 'fr', region: 'France, Francophone Africa & Canada', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(fran[çc]ais|french|louange|adoration|paroles|chr[eé]tien|seigneur|dieu|j[eé]sus)\b/i },

  // Fastest-growing GSC native-language demand
  { query: 'amharic protestant mezmur worship song with lyrics', language: 'Amharic', languageCode: 'am', region: 'Ethiopia & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /[\u1200-\u137F]|\b(amharic|mezmur|ethiopian)\b/i },
  { query: 'igbo gospel worship praise song with lyrics', language: 'Igbo', languageCode: 'ig', region: 'Nigeria & West Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(igbo|chineke|chukwu|imela|ebube|onye|nara\s+ekele)\b/i },
  { query: 'kinyarwanda gospel worship song with lyrics indirimbo', language: 'Kinyarwanda', languageCode: 'rw', region: 'Rwanda & East Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(kinyarwanda|rwanda|indirimbo|imana|yesu|mwami)\b/i },
  { query: 'luganda christian gospel worship hymn lyrics', language: 'Luganda', languageCode: 'lg', region: 'Uganda & East Africa', defaultArrangement: 'Traditional hymn', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(luganda|uganda|katonda|yesu|mukama)\b/i },
  { query: 'afrikaans christian worship lofsang lirieke video', language: 'Afrikaans', languageCode: 'af', region: 'South Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(afrikaans|lofsang|lirieke|aanbidding|here|jesus|god)\b/i },
  { query: 'fijian christian gospel worship hymn sere ni lotu lyrics', language: 'Fijian', languageCode: 'fj', region: 'Fiji & Pacific', defaultArrangement: 'Traditional hymn', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(fiji(?:an)?|sere\s+ni\s+lotu|jisu|kalou|turaga|loloma)\b/i },
  { query: 'lingala gospel worship song congo with lyrics', language: 'Lingala', languageCode: 'ln', region: 'DR Congo & Central Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(lingala|congo|nzambe|yesu|nkolo|kembo)\b/i },
  { query: 'javanese christian worship pujian rohani kristen lirik', language: 'Javanese', languageCode: 'jv', region: 'Indonesia', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(jawa|javanese|gusti|yesus|rohani|kristen|pujian)\b/i },
  { query: 'chichewa gospel worship song malawi with lyrics', language: 'Chichewa', languageCode: 'ny', region: 'Malawi & Southern Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(chichewa|malawi|mulungu|yesu|ambuye)\b/i },
  { query: 'hausa christian gospel worship song with lyrics', language: 'Hausa', languageCode: 'ha', region: 'Nigeria & West Africa', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(hausa|yesu|ubangiji|yabo|sujada)\b/i },
  { query: 'urdu masihi geet christian worship song with lyrics', language: 'Urdu', languageCode: 'ur', region: 'Pakistan & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with native words', languageSignal: /[\u0600-\u06FF]|\b(urdu|masihi|zaboor|geet|khuda|yeshu)\b/i },
  { query: 'korean christian worship song lyrics english subtitles', language: 'Korean', languageCode: 'ko', region: 'South Korea & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\uAC00-\uD7AF]|\b(korean|cc[m]?|찬양)\b/i },
  { query: 'mandarin chinese christian worship song lyrics english subtitles', language: 'Mandarin Chinese', languageCode: 'zh', region: 'China, Taiwan & Diaspora', defaultArrangement: 'Contemporary worship', defaultPresentation: 'Native-language vocal with English subtitles', languageSignal: /[\u4E00-\u9FFF]|\b(mandarin|chinese)\b/i },
  { query: 'welsh christian hymn worship song with lyrics', language: 'Welsh', languageCode: 'cy', region: 'Wales, United Kingdom', defaultArrangement: 'Traditional hymn', defaultPresentation: 'Native-language vocal with native words', languageSignal: /\b(welsh|cymraeg|emyn|arglwydd|iesu|duw|moliant)\b/i },
];

const WORD_EVIDENCE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'lyric video', regex: /\blyric(?:s)?\s+video\b/i },
  { label: 'with lyrics', regex: /\bwith\s+lyrics\b/i },
  { label: 'english subtitles', regex: /\benglish\s+(?:subtitles?|subs|translation)\b/i },
  { label: 'subtitles', regex: /\b(?:subtitles?|subt[ií]tulos|sottotitoli|sous[- ]titres)\b/i },
  { label: 'with words', regex: /\bwith\s+words\b/i },
  { label: 'lyrics', regex: /\b(?:lyrics?|lirieke|lirik|letra|paroles|teksten|sing\s+along)\b/i },
];

const STRICT_WORSHIP_RE = /\b(worship|hymn|hymnal|gospel|praise|jesus|christ|lord|god|psalm|church|christian|hallelujah|halleluiah|alleluia|grace|saviour|savior|messiah|hosanna|glory|holy|yahweh|jehovah|mezmur|lofsang|aanbidding|alabanza|adoraci[oó]n|louange|adoration|louvor|rohani|masihi|zaboor|geet|indirimbo|nyimbo|sere\s+ni\s+lotu|awit|papuri|pagsamba)\b/i;

const BLOCKED_RE = /\b(sermon|preaching|bible\s+study|podcast|interview|reaction|reacts|review|tutorial|guitar\s+lesson|piano\s+lesson|chord\s+tutorial|how\s+to\s+play|full\s+album|nonstop|non[- ]stop|playlist|medley\s+mix|1\s+hour|2\s+hours?|3\s+hours?|compilation|top\s+\d+\s+songs|tiktok|shorts|#shorts|dj\s+mix|remix\s+club|official\s+trailer|movie|episode)\b/i;

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function parseDurationText(label: string): number | null {
  const clean = label.trim();
  if (!/^\d{1,2}(?::\d{2}){1,2}$/.test(clean)) return null;
  const parts = clean.split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function isoWeekNumber(date: Date): number {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil((((utc.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

interface SearchCandidate {
  youtubeId: string;
  title: string;
  channel: string;
  durationSeconds: number;
  views?: number;
}

async function searchYouTubePublic(query: string, spFilter = 'EgQIBRAB'): Promise<SearchCandidate[]> {
  // YouTube search `sp` filters:
  // - EgQIBRAB = Videos uploaded this year (great for fresh worship releases)
  // - EgQIBBAB = Videos uploaded this month
  // - EgIQAQ%3D%3D = Videos (all time)
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${spFilter}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7_000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-GB,en;q=0.9',
      },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const html = await response.text();
    const marker = 'var ytInitialData = ';
    const startIdx = html.indexOf(marker);
    if (startIdx < 0) return [];
    const jsonStart = startIdx + marker.length;
    const endIdx = html.indexOf(';</script>', jsonStart);
    if (endIdx < 0) return [];
    const data = JSON.parse(html.slice(jsonStart, endIdx)) as unknown;

    const candidates: SearchCandidate[] = [];
    const seen = new Set<string>();

    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.videoRenderer && typeof record.videoRenderer === 'object') {
        const vr = record.videoRenderer as Record<string, unknown>;
        const videoId = typeof vr.videoId === 'string' ? vr.videoId : '';
        if (YOUTUBE_ID_RE.test(videoId) && !seen.has(videoId)) {
          const titleObj = vr.title as { runs?: Array<{ text?: string }> } | undefined;
          const title = (titleObj?.runs ?? []).map((r) => r.text ?? '').join('').trim();
          const ownerObj = (vr.ownerText ?? vr.longBylineText) as { runs?: Array<{ text?: string }> } | undefined;
          const channel = (ownerObj?.runs ?? []).map((r) => r.text ?? '').join('').trim();
          const lengthObj = vr.lengthText as { simpleText?: string } | undefined;
          const durationSeconds = lengthObj?.simpleText ? parseDurationText(lengthObj.simpleText) : null;
          const viewObj = vr.viewCountText as { simpleText?: string } | undefined;
          const viewMatch = viewObj?.simpleText?.replace(/,/g, '').match(/(\d+)/);
          const views = viewMatch ? Number(viewMatch[1]) : undefined;

          if (title && channel && durationSeconds !== null) {
            seen.add(videoId);
            candidates.push({ youtubeId: videoId, title, channel, durationSeconds, views });
          }
        }
      }
      for (const value of Object.values(record)) walk(value);
    };

    walk(data);
    return candidates;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyYouTubeOEmbed(youtubeId: string): Promise<{ title: string; author: string } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(youtubeId)}&format=json`,
      { signal: controller.signal },
    );
    if (!response.ok) return null;
    const data = await response.json() as { title?: unknown; author_name?: unknown; html?: unknown };
    if (
      typeof data.title !== 'string'
      || data.title.trim().length <= 3
      || typeof data.author_name !== 'string'
      || data.author_name.trim().length === 0
      || typeof data.html !== 'string'
      || !data.html.includes('iframe')
    ) {
      return null;
    }
    return { title: data.title.trim(), author: data.author_name.trim() };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function extractWordEvidence(title: string): string | null {
  for (const { label, regex } of WORD_EVIDENCE_PATTERNS) {
    const match = title.match(regex);
    if (match) return `${label}: "${match[0]}"`;
  }
  return null;
}

function inferPresentation(title: string, target: DiscoveryTarget): LanguagePresentation {
  if (target.language === 'English') {
    return 'English vocal with English words';
  }
  if (/\benglish\s+(?:subtitles?|subs|translation|lyrics)\b/i.test(title)) {
    return 'Native-language vocal with English subtitles';
  }
  if (/\bbilingual\b/i.test(title)) {
    return 'Bilingual vocal or subtitles';
  }
  return target.defaultPresentation;
}

function inferArrangement(title: string, target: DiscoveryTarget): WorshipArrangement {
  if (/\b(kids|children|sunday\s+school|all[- ]age)\b/i.test(title)) return 'Children / family';
  if (/\b(organ|choir|choral|cathedral)\b/i.test(title)) return 'Choir / choral';
  if (/\b(acoustic|unplugged)\b/i.test(title)) return 'Acoustic / unplugged';
  if (/\b(piano|instrumental)\b/i.test(title)) return 'Orchestral / instrumental';
  if (/\bhymn\b/i.test(title)) return 'Traditional hymn';
  return target.defaultArrangement;
}

function parseCliFlag(name: string, fallback: number): number {
  const idx = process.argv.indexOf(name);
  if (idx < 0 || !process.argv[idx + 1]) return fallback;
  const parsed = Number(process.argv[idx + 1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const maxAdditions = parseCliFlag('--max', DEFAULT_MAX_ADDITIONS);
  const targetsPerRun = parseCliFlag('--targets', DEFAULT_TARGETS_PER_RUN);

  // Guard against exceeding the 12 MB catalogue budget enforced by validate-seo.ts
  if (existsSync(CATALOGUE_PATH)) {
    const catalogueText = await readFile(CATALOGUE_PATH, 'utf8');
    const currentBytes = Buffer.byteLength(catalogueText, 'utf8');
    if (currentBytes >= CATALOGUE_SAFE_LIMIT_BYTES) {
      console.log(JSON.stringify({
        status: 'skipped_budget_limit',
        catalogueBytes: currentBytes,
        safeLimitBytes: CATALOGUE_SAFE_LIMIT_BYTES,
        added: 0,
      }, null, 2));
      return;
    }
  }

  const researchedRows = JSON.parse(await readFile(RESEARCHED_PATH, 'utf8')) as ResearchedWordVideoRow[];
  const removedRaw: unknown = existsSync(REMOVED_PATH)
    ? JSON.parse(await readFile(REMOVED_PATH, 'utf8'))
    : [];

  const existingIds = new Set<string>();
  for (const row of researchedRows) existingIds.add(row[0]);
  if (Array.isArray(removedRaw)) {
    for (const entry of removedRaw) {
      if (typeof entry === 'string' && YOUTUBE_ID_RE.test(entry)) existingIds.add(entry);
    }
  } else if (removedRaw && typeof removedRaw === 'object' && Array.isArray((removedRaw as { removed?: unknown[] }).removed)) {
    for (const entry of (removedRaw as { removed: Array<{ youtubeId?: string }> }).removed) {
      if (entry?.youtubeId && YOUTUBE_ID_RE.test(entry.youtubeId)) existingIds.add(entry.youtubeId);
    }
  }
  if (existsSync(CATALOGUE_PATH)) {
    const catalogue = JSON.parse(await readFile(CATALOGUE_PATH, 'utf8')) as { songs?: unknown[][] };
    for (const row of catalogue.songs ?? []) {
      if (typeof row[4] === 'string') existingIds.add(row[4]);
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const week = isoWeekNumber(new Date());
  const startOffset = (week * targetsPerRun) % DISCOVERY_TARGETS.length;
  const selectedTargets: DiscoveryTarget[] = [];
  for (let i = 0; i < Math.min(targetsPerRun, DISCOVERY_TARGETS.length); i++) {
    selectedTargets.push(DISCOVERY_TARGETS[(startOffset + i) % DISCOVERY_TARGETS.length]);
  }

  const perTargetCap = Math.max(2, Math.ceil(maxAdditions / selectedTargets.length));
  const additions: ResearchedWordVideoRow[] = [];
  const addedByLanguage: Record<string, number> = {};
  const rejectStats = {
    duplicate: 0,
    duration: 0,
    blocked: 0,
    notWorship: 0,
    wrongLanguage: 0,
    noWordEvidence: 0,
    oembedFailed: 0,
  };
  let scanned = 0;
  let oembedChecked = 0;

  for (const target of selectedTargets) {
    if (additions.length >= maxAdditions) break;
    // Check fresh uploads from this year first, then fall back to all-time videos if needed.
    const recent = await searchYouTubePublic(target.query, 'EgQIBRAB');
    const allTime = recent.length < 10 ? await searchYouTubePublic(target.query, 'EgIQAQ%3D%3D') : [];
    const candidates = [...recent, ...allTime];
    let addedForTarget = 0;

    for (const candidate of candidates) {
      if (additions.length >= maxAdditions || addedForTarget >= perTargetCap) break;
      scanned++;
      if (existingIds.has(candidate.youtubeId)) { rejectStats.duplicate++; continue; }
      if (candidate.durationSeconds < MIN_DURATION_SECONDS || candidate.durationSeconds > MAX_DURATION_SECONDS) { rejectStats.duration++; continue; }

      const combinedText = `${candidate.title} ${candidate.channel}`;
      if (BLOCKED_RE.test(combinedText)) { rejectStats.blocked++; continue; }
      // Require explicit Christian worship signal in the VIDEO TITLE itself (prevents secular songs on generic lyric channels)
      if (!STRICT_WORSHIP_RE.test(candidate.title)) { rejectStats.notWorship++; continue; }
      // Require target language evidence in the title or channel (prevents cross-language mislabeling)
      if (!target.languageSignal.test(combinedText)) { rejectStats.wrongLanguage++; continue; }

      const wordEvidence = extractWordEvidence(candidate.title);
      if (!wordEvidence) { rejectStats.noWordEvidence++; continue; }

      oembedChecked++;
      const verified = await verifyYouTubeOEmbed(candidate.youtubeId);
      if (!verified) { rejectStats.oembedFailed++; continue; }

      // Re-verify canonical oEmbed title passes quality, language & blocklist rules
      if (BLOCKED_RE.test(`${verified.title} ${verified.author}`)) { rejectStats.blocked++; continue; }
      if (!STRICT_WORSHIP_RE.test(verified.title)) { rejectStats.notWorship++; continue; }
      if (!target.languageSignal.test(`${verified.title} ${verified.author}`)) { rejectStats.wrongLanguage++; continue; }
      const canonicalWordEvidence = extractWordEvidence(verified.title) ?? wordEvidence;
      const arrangement = inferArrangement(verified.title, target);
      const presentation = inferPresentation(verified.title, target);

      const row: ResearchedWordVideoRow = candidate.views
        ? [
          candidate.youtubeId,
          verified.title,
          verified.author,
          target.language,
          target.languageCode,
          target.region,
          arrangement,
          presentation,
          canonicalWordEvidence,
          candidate.durationSeconds,
          today,
          undefined,
          candidate.views,
        ]
        : [
          candidate.youtubeId,
          verified.title,
          verified.author,
          target.language,
          target.languageCode,
          target.region,
          arrangement,
          presentation,
          canonicalWordEvidence,
          candidate.durationSeconds,
          today,
        ];

      existingIds.add(candidate.youtubeId);
      additions.push(row);
      addedForTarget++;
      addedByLanguage[target.language] = (addedByLanguage[target.language] ?? 0) + 1;
    }
  }

  if (additions.length > 0 && !dryRun) {
    const updated = [...researchedRows, ...additions];
    await writeFile(RESEARCHED_PATH, `${JSON.stringify(updated)}\n`, 'utf8');
  }

  console.log(JSON.stringify({
    status: dryRun ? 'dry_run' : (additions.length > 0 ? 'updated' : 'no_new_matches'),
    checkedOn: today,
    isoWeek: week,
    targetsScanned: selectedTargets.map((t) => `${t.language}: ${t.query}`),
    candidatesScanned: scanned,
    rejectStats,
    oembedVerifiedCalls: oembedChecked,
    added: additions.length,
    addedByLanguage,
    sampleTitles: additions.slice(0, 12).map((r) => `${r[3]} | ${r[1]} (${r[0]})`),
  }, null, 2));
}

await main();
