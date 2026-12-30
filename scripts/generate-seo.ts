import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { getFullSongLibrary, HYMNAL_COLLECTION_OPTIONS, songHymnalReferences } from '../src/data/songLibraryStore';
import { inferWorshipSeasons, WORSHIP_SEASONS, type WorshipSeason } from '../src/data/songSeason';
import { LANGUAGE_PRESENTATIONS, inferLanguagePresentation, inferWorshipArrangement } from '../src/data/songPresentation';
import { videoTitleIndicatesWords } from '../src/data/videoApproval';
import { WORSHIP_VIDEO_AUDIT } from '../src/data/worshipVideoAudit';
import type { LanguagePresentation, WorshipSong } from '../src/data/worshipSongs';
import { canonicaliseSongLanguage } from '../src/data/songLanguage';
import { SONG_FAMILIES, songFamilyForSong, type SongFamilyDefinition } from '../src/data/songFamilies';
import { finderUrl, videoFinderUrl } from '../src/data/finderLocation';
import { PUBLIC_CONTACT_EMAIL } from '../src/data/contact';
import VIDEO_WATCH_PAGE_DATA from '../src/data/videoWatchPages.json';

const SITE = 'https://www.worshipwordvideo.org';
const PUBLIC_DIR = resolve(process.cwd(), 'public');
const LAST_MODIFIED = new Date().toISOString().slice(0, 10);
const FEED_DATE = new Date(`${LAST_MODIFIED}T00:00:00Z`).toUTCString();
const INDEXNOW_KEY = 'b2b960d2c713e3e71a89a4f6e34345d1';
const MIN_LANGUAGE_PAGE_VIDEOS = 3;

/**
 * Catalogue totals are computed once here so that guide copy, FAQ answers and
 * llms.txt all quote the same live figures instead of hard-coded numbers that
 * silently go stale as the catalogue grows.
 */
const PLAYABLE_SONGS = getFullSongLibrary()
  .filter((song) => Boolean(song.youtubeId))
  .map(canonicaliseSongLanguage);
const UNIQUE_PLAYABLE_VIDEOS = new Set(PLAYABLE_SONGS.map((song) => song.youtubeId)).size;
const NAMED_LANGUAGE_COUNT = new Set(
  PLAYABLE_SONGS
    .map((song) => song.language ?? 'English')
    .filter((language) => language !== 'Language not stated'),
).size;
const DEEP_LANGUAGE_COUNT = [...PLAYABLE_SONGS.reduce((counts, song) => {
  const language = song.language ?? 'English';
  if (language !== 'Language not stated') counts.set(language, (counts.get(language) ?? 0) + 1);
  return counts;
}, new Map<string, number>()).values()].filter((count) => count >= 500).length;

function approximateTotal(value: number): string {
  return `${(Math.floor(value / 1000) * 1000).toLocaleString('en-GB')}`;
}

interface SeoPage {
  path: string;
  title: string;
  description: string;
  body: string;
  schema: Record<string, unknown> | Array<Record<string, unknown>>;
  openGraphType?: 'website' | 'article' | 'video.other';
  socialImage?: string;
  socialImageAlt?: string;
  socialImageWidth?: number;
  socialImageHeight?: number;
  videoEmbedUrl?: string;
}

interface PageFingerprint {
  path: string;
  title: string;
  description: string;
  body: string;
}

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

const VIDEO_WATCH_PAGES = VIDEO_WATCH_PAGE_DATA as VideoWatchPageRecord[];
const WATCH_PAGE_PATHS = new Map(VIDEO_WATCH_PAGES.map((video) => [video.youtubeId, video.path]));

const PRESENTATION_PAGE_DETAILS: Record<LanguagePresentation, {
  slug: string;
  title: string;
  heading: string;
  description: string;
  explanation: string;
}> = {
  'English vocal with English words': {
    slug: 'english-worship-videos-with-lyrics',
    title: 'English Worship Videos with Lyrics | Church Finder',
    heading: 'English worship videos with lyrics and words',
    description: 'Find English worship songs and hymns with on-screen lyrics or words for church services, playlists and second-screen projection.',
    explanation: 'The singing and the displayed words are both in English, making these videos a practical starting point for English-speaking congregations.',
  },
  'English vocal with translated subtitles': {
    slug: 'english-worship-translated-subtitles',
    title: 'English Worship Songs with Translated Subtitles',
    heading: 'English worship songs with translated subtitles',
    description: 'Find English-language worship videos with translated subtitles for multilingual churches and congregations where English is a second language.',
    explanation: 'The vocal is in English while the visible subtitles provide another language, helping multilingual congregations follow the meaning of a familiar recording.',
  },
  'Native-language vocal with English subtitles': {
    slug: 'native-worship-english-subtitles',
    title: 'Native-Language Worship with English Subtitles',
    heading: 'Native-language worship videos with English subtitles',
    description: 'Find native-language Christian worship songs with English subtitles for international and multilingual church services.',
    explanation: 'The song is sung in a language other than English and the video identifies English subtitles, helping English-speaking worshippers understand a native-language performance.',
  },
  'Native-language vocal with native words': {
    slug: 'native-language-worship-with-lyrics',
    title: 'Native-Language Worship Videos with Lyrics & Words',
    heading: 'Native-language worship videos with lyrics and words',
    description: 'Explore Christian worship songs sung with on-screen words in their native language for international churches and language-speaking congregations.',
    explanation: 'The vocal and the visible words are in the same native language, supporting congregational singing for fluent speakers.',
  },
  'Bilingual vocal or subtitles': {
    slug: 'bilingual-worship-videos',
    title: 'Bilingual Worship Videos with Lyrics or Subtitles',
    heading: 'Bilingual worship videos with lyrics or subtitles',
    description: 'Find bilingual Christian worship videos that combine two languages in the vocal, lyrics or subtitles for multilingual church services.',
    explanation: 'These videos indicate two languages in the vocal or on-screen presentation and can help a mixed-language congregation participate together.',
  },
  'Words or subtitles indicated': {
    slug: 'worship-videos-with-words-or-subtitles',
    title: 'Worship Videos with Words or Subtitles | Church Finder',
    heading: 'Worship videos with words or subtitles',
    description: 'Search worship and hymn videos whose uploaders indicate lyrics, words or subtitles, with tools for church playlists and projection.',
    explanation: 'The public uploader information indicates words or subtitles, but does not state enough detail for a more specific language-presentation label.',
  },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function hasPublicWordEvidence(song: WorshipSong): boolean {
  const audit = WORSHIP_VIDEO_AUDIT[song.youtubeId];
  return song.wordsIndicated === true
    || Boolean(song.wordEvidence)
    || videoTitleIndicatesWords(song.title)
    || videoTitleIndicatesWords(audit?.title ?? '');
}

function hasNamedLanguage(song: WorshipSong): boolean {
  return (song.language ?? 'English') !== 'Language not stated';
}

function buildCompactCatalogue(songs: WorshipSong[]) {
  const dictionaryKeys = ['artist', 'category', 'language', 'region', 'arrangement', 'languagePresentation'] as const;
  const dictionaries = Object.fromEntries(dictionaryKeys.map((key) => [
    key,
    [...new Set(songs.map((song) => song[key]).filter((value): value is string => Boolean(value)))],
  ])) as Record<(typeof dictionaryKeys)[number], string[]>;
  const indexes = Object.fromEntries(dictionaryKeys.map((key) => [
    key,
    new Map(dictionaries[key].map((value, index) => [value, index + 1])),
  ])) as Record<(typeof dictionaryKeys)[number], Map<string, number>>;
  const checkedOn = songs
    .map((song) => song.qualityCheckedOn)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? LAST_MODIFIED;

  const rows = songs.map((song) => {
    const flags = Number(song.wordsIndicated === true)
      | (song.catalogueReview ? 2 : 0)
      | (song.metadataConfidence === 'Uploader-stated' ? 4 : 0);
    return [
      song.id,
      song.title,
      indexes.artist.get(song.artist) ?? 0,
      indexes.category.get(song.category) ?? 0,
      song.youtubeId,
      indexes.language.get(song.language ?? 'English') ?? 0,
      indexes.region.get(song.region ?? '') ?? 0,
      song.englishTitle ?? '',
      song.ccliUkRank ?? 0,
      flags,
      indexes.arrangement.get(song.arrangement ?? '') ?? 0,
      indexes.languagePresentation.get(song.languagePresentation ?? '') ?? 0,
      song.durationSeconds ?? 0,
      song.hymnalReferences?.length ? song.hymnalReferences : 0,
      song.transliteration ?? '',
    ];
  });

  return { version: 2, checkedOn, dictionaries, songs: rows };
}

function starterCatalogue(songs: WorshipSong[], limit = 2500): WorshipSong[] {
  const score = (song: WorshipSong) => (
    (song.catalogueReview ? 5000 : 0)
    + (song.wordsIndicated ? 3500 : 0)
    + (song.metadataConfidence === 'Uploader-stated' ? 1400 : 0)
    + (song.ccliUkRank ? 1200 - Math.min(song.ccliUkRank, 1000) : 0)
    + (hasNamedLanguage(song) ? 250 : 0)
    + (song.languagePresentation?.includes('English subtitles') ? 300 : 0)
  );
  const ranked = [...songs].sort((left, right) => score(right) - score(left) || left.title.localeCompare(right.title));
  const chosen: WorshipSong[] = [];
  const ids = new Set<string>();
  const add = (song: WorshipSong) => {
    if (ids.has(song.youtubeId) || chosen.length >= limit) return;
    ids.add(song.youtubeId);
    chosen.push(song);
  };

  // Put a small, strong sample from every named language in the first response.
  const byLanguage = new Map<string, WorshipSong[]>();
  for (const song of ranked) {
    if (!song.wordsIndicated || !hasNamedLanguage(song)) continue;
    const language = song.language ?? 'English';
    byLanguage.set(language, [...(byLanguage.get(language) ?? []), song]);
  }
  for (const languageSongs of byLanguage.values()) languageSongs.slice(0, 8).forEach(add);
  ranked.filter((song) => song.wordsIndicated).forEach(add);
  ranked.forEach(add);
  return chosen;
}

function canonicalUrl(path: string): string {
  return `${SITE}${path}`;
}

function formatList(items: Array<[string, number]>, limit = 3): string {
  return items.slice(0, limit).map(([label, count]) => `${label} (${count.toLocaleString('en-GB')})`).join(', ');
}

/** Join labels as readable prose: "Korean", "Korean and Spanish", "Korean, Spanish and Tamil". */
function formatConjunction(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

function countBy(songs: WorshipSong[], getValue: (song: WorshipSong) => string): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const song of songs) {
    const value = getValue(song);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
}

function breadcrumbSchema(items: Array<{ name: string; path: string }>): Record<string, unknown> {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: canonicalUrl(item.path),
    })),
  };
}

function applyLastModified(value: unknown, lastModified: string): unknown {
  if (Array.isArray(value)) return value.map((item) => applyLastModified(item, lastModified));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    key === 'dateModified' ? lastModified : applyLastModified(item, lastModified),
  ]));
}

function pageShell(page: SeoPage, lastModified: string): string {
  const url = canonicalUrl(page.path);
  const socialImage = page.socialImage ?? `${SITE}/og-cover.png`;
  const socialImageAlt = page.socialImageAlt ?? 'Worship Word Video — free worship videos with words for churches';
  const schemas = (Array.isArray(page.schema) ? page.schema : [page.schema])
    .map((schema) => applyLastModified(schema, lastModified));
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE}/#organization`,
        name: 'Worship Word Video',
        url: `${SITE}/`,
        logo: `${SITE}/worship-word-video-logo-512.png`,
        sameAs: ['https://www.youtube.com/@worshipwordvideo'],
        founder: {
          '@type': 'Person',
          name: 'Stephen Norcross',
        },
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'editorial and catalogue enquiries',
          email: PUBLIC_CONTACT_EMAIL,
          availableLanguage: ['English'],
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE}/#website`,
        url: `${SITE}/`,
        name: 'Worship Word Video',
        alternateName: ['Worship Word Lyrics', 'Worship Lyric Video Finder', 'Worship Video Word Finder'],
        description: 'A worship word lyrics and lyric-video finder for English-speaking and multilingual churches.',
        inLanguage: 'en-GB',
        publisher: { '@id': `${SITE}/#organization` },
      },
      ...schemas,
    ],
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(page.title)}</title>
  <meta name="description" content="${escapeHtml(page.description)}">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
  <link rel="canonical" href="${url}">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="/site.webmanifest">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/seo-pages.css">
  <meta property="og:site_name" content="Worship Word Video">
  <meta property="og:type" content="${page.openGraphType ?? 'website'}">
  <meta property="og:locale" content="en_GB">
  <meta property="og:title" content="${escapeHtml(page.title)}">
  <meta property="og:description" content="${escapeHtml(page.description)}">
  <meta property="og:url" content="${url}">
${page.openGraphType === 'article' ? `  <meta property="article:modified_time" content="${lastModified}">` : ''}
  <meta property="og:image" content="${socialImage}">
  <meta property="og:image:width" content="${page.socialImageWidth ?? 1200}">
  <meta property="og:image:height" content="${page.socialImageHeight ?? 630}">
  <meta property="og:image:alt" content="${escapeHtml(socialImageAlt)}">
${page.videoEmbedUrl ? `  <meta property="og:video" content="${page.videoEmbedUrl}">
  <meta property="og:video:secure_url" content="${page.videoEmbedUrl}">
  <meta property="og:video:type" content="text/html">
  <meta property="og:video:width" content="1280">
  <meta property="og:video:height" content="720">` : ''}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(page.title)}">
  <meta name="twitter:description" content="${escapeHtml(page.description)}">
  <meta name="twitter:image" content="${socialImage}">
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body>
  <header class="seo-header">
    <a class="seo-brand" href="/"><img src="/favicon.svg" width="42" height="42" alt="Worship Word Video"><span>Worship Word Video</span></a>
    <a class="seo-button seo-button--quiet" href="/#main-content">Open the free finder</a>
  </header>
  <main>${page.body}<p class="seo-print-source">Source: ${url} — Free church worship lyric video directory (Worship Word Video)</p></main>
  <footer class="seo-footer">
    <nav aria-label="Useful links"><a href="/top-songs/">Top 10 chart</a><a href="/videos/">Featured videos</a><a href="/hymnals/">Hymn books</a><a href="/occasions/">Church occasions</a><a href="/translations/">English subtitles</a><a href="/guides/worship-word-lyrics/">Worship word lyrics</a><a href="/songs/">Songs across languages</a><a href="/languages/">Languages</a><a href="/seasons/">Church seasons</a><a href="/formats/">Lyrics & subtitle formats</a><a href="/arrangements/">Worship styles</a><a href="/guides/">Church guides</a><a href="/embed-widget/">Embed on church site</a><a href="/about/">About & catalogue method</a><a href="/legal/">Terms, privacy &amp; copyright</a><a href="/#main-content">Song finder</a></nav>
    <p>Worship Word Video is a free directory and playlist-planning tool. Videos remain hosted by YouTube and subject to the uploader's and YouTube's terms. Always preview a video and confirm church licensing before public use.</p>
    <p><a href="https://www.youtube.com/@worshipwordvideo" target="_blank" rel="noopener noreferrer">YouTube channel (@worshipwordvideo)</a> · <a href="mailto:${PUBLIC_CONTACT_EMAIL}?subject=Worship%20Word%20Video%20enquiry">Contact: ${PUBLIC_CONTACT_EMAIL}</a> · <a href="mailto:${PUBLIC_CONTACT_EMAIL}?subject=Worship%20Word%20Video%20content%20report">Report a content concern</a></p>
  </footer>
  <script>(function(){document.addEventListener('click',function(e){var b=e.target&&e.target.closest&&e.target.closest('[data-seo-print],[data-seo-share],[data-seo-copy]');if(!b)return;if(b.hasAttribute('data-seo-print')){window.print();return;}if(b.hasAttribute('data-seo-share')){var u=window.location.href,t=document.title;if(navigator.share){navigator.share({title:t,url:u}).catch(function(){});return;}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(u).then(function(){var old=b.textContent;b.textContent='Link copied!';setTimeout(function(){b.textContent=old;},2200);}).catch(function(){});}return;}if(b.hasAttribute('data-seo-copy')){var id=b.getAttribute('data-seo-copy'),el=id&&document.getElementById(id);if(el&&navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(el.textContent||'').then(function(){var old=b.textContent;b.textContent='Embed code copied!';setTimeout(function(){b.textContent=old;},2200);}).catch(function(){});}}});try{var r=document.referrer;if(r&&!sessionStorage.getItem('wwv_search_ref_recorded')){var h=new URL(r).hostname.toLowerCase(),eng=/(^|\\.)google\\.[a-z.]+$/.test(h)?'google':/(^|\\.)bing\\.com$/.test(h)?'bing':/(^|\\.)(duckduckgo\\.com|ecosia\\.org|search\\.yahoo\\.com|search\\.brave\\.com)$/.test(h)?'other_search':null;if(eng){sessionStorage.setItem('wwv_search_ref_recorded','1');var sid=(crypto&&crypto.randomUUID)?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){var n=Math.random()*16|0;return(c==='x'?n:(n&3|8)).toString(16);});fetch('/api/popular/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({search_engine:eng,session_id:sid}),keepalive:true}).catch(function(){});}}}catch(_){}})();</script>
  <script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments);};</script>
  <script defer src="/_vercel/insights/script.js"></script>
</body>
</html>`;
}

function songRows(songs: WorshipSong[], language?: string, watchPagePaths?: Map<string, string>): string {
  return songs.slice(0, 18).map((song) => {
    const presentation = inferLanguagePresentation(song);
    const href = watchPagePaths?.get(song.youtubeId) ?? escapeHtml(videoFinderUrl(song.youtubeId, language ?? song.language));
    return `<li>
      <a href="${href}"><strong>${escapeHtml(song.title)}</strong></a>
      ${song.englishTitle && song.englishTitle !== song.title ? `<span class="seo-translation">English: ${escapeHtml(song.englishTitle)}</span>` : ''}
      <span>${escapeHtml(song.artist)} · ${escapeHtml(presentation)}</span>
    </li>`;
  }).join('\n');
}

function verifiedVideoCards(videos: VideoWatchPageRecord[]): string {
  return videos.map((video) => `<a class="seo-video-card" href="${video.path}"><img src="${video.thumbnailUrl}" width="480" height="360" loading="lazy" alt="${escapeHtml(`${video.catalogueTitle} (${video.language} worship lyric video)`)}"><span><strong>${escapeHtml(video.catalogueTitle)}</strong><small>${escapeHtml(video.language)} · ${escapeHtml(video.presentation)}</small><small>Uploaded by ${escapeHtml(video.channel)}</small></span></a>`).join('');
}

interface LanguageSeoEntry {
  /** Country or region searchers name alongside the language. */
  region?: string;
  /** Words real searchers use for this language's Christian music, taken from Search Console. */
  terms?: Array<'praise' | 'gospel' | 'christian' | 'masihi' | 'messianic'>;
  /** Church traditions worth naming where the catalogue genuinely carries them. */
  traditions?: string;
  /** Searchers ask for a "list of ..." rather than one song. */
  listIntent?: boolean;
  /**
   * What speakers call this music in their own language, as it appears in the
   * catalogue's own upload titles (louvor, mezmur, geethika...). Shown beside the
   * language name so the page matches the words people actually type.
   */
  nativeTerms?: string;
  /** Hand-written copy. `{count}` is replaced with the live catalogue total. */
  title?: string;
  description?: string;
  heading?: string;
  schemaName?: string;
  lead?: string;
  /** Static HTML. The shared English-subtitle paragraph is appended automatically. */
  intentSection?: string;
}

/**
 * Per-language search intent, taken from the queries this site actually receives
 * rather than from guesses. Searchers overwhelmingly ask for "<language> worship
 * songs lyrics" and "praise and worship songs in <language>", and in several
 * markets for a "list of" them, so the copy leads with those words and names the
 * country because that is how people phrase it.
 *
 * Entries are declarative only: no value here may interpolate a runtime
 * variable, because this table is built once at module load. Use `{count}` and
 * let languageSeoCopy substitute the live total.
 */
const LANGUAGE_SEO: Record<string, LanguageSeoEntry> = {
  Armenian: {
    region: 'Armenia and the diaspora',
    terms: ['christian'],
    title: 'Armenian Worship Songs with Lyrics | Church Videos',
    description: 'Browse {count} Armenian Christian songs, Apostolic Church hymns and worship videos with lyrics, Armenian words or subtitles.',
    heading: 'Armenian Christian worship songs with lyrics',
    schemaName: 'Armenian worship videos with words',
    lead: 'Explore {count} playable Armenian Christian songs, Apostolic Church hymns and contemporary worship videos with on-screen words or subtitles.',
    intentSection: '<section class="seo-section"><h2>Armenian Christian songs and Apostolic Church hymns</h2><p>This collection brings together contemporary Armenian praise, Christian lyric videos and Armenian Apostolic Church hymns. Examples include Der Voghormia and Nor Dzaghig alongside newer <em>hogevor erg</em> (spiritual song) recordings.</p><p>Many titles include both Armenian script and a Latin transliteration, making it easier to identify a familiar song before checking the exact words and arrangement with a fluent Armenian speaker.</p></section>',
  },
  'Tok Pisin': {
    region: 'Papua New Guinea',
    terms: ['gospel'],
    title: 'Tok Pisin Worship & Gospel Songs with Lyrics',
    description: 'Browse {count} Tok Pisin worship and gospel songs with lyrics, words or English translations for churches in Papua New Guinea. Preview each exact video.',
    heading: 'Tok Pisin worship and gospel songs with lyrics',
    schemaName: 'Tok Pisin worship and gospel songs with lyrics',
    lead: 'Find {count} playable Tok Pisin Christian praise, worship and gospel videos with words on screen for churches in Papua New Guinea and beyond.',
    intentSection: '<section class="seo-section"><h2>Tok Pisin gospel songs and lyrics for PNG churches</h2><p>Use this collection to find Tok Pisin worship songs with lyrics, PNG gospel lyric videos and Christian praise recordings with words on screen. The catalogue keeps the uploader\'s exact title and channel so you can identify and preview the right version before a service.</p></section>',
  },
  Fijian: {
    region: 'Fiji',
    terms: ['gospel'],
    listIntent: true,
    nativeTerms: 'sere ni lotu and Viti gospel',
    title: 'Fijian Gospel Songs & Worship Lyrics | Free Videos & List',
    // The titles named here are the Fijian songs searchers ask for by name;
    // all three are in the catalogue. Revisit if any upload is ever removed.
    description: 'Watch {count} Fijian gospel songs & worship videos with lyrics — including Sa Ka Talei, Sau Levu Dina Na Loloma & Jisu Au Sa Lako Mai. Free printable church list.',
    heading: 'Fijian gospel songs and worship videos with lyrics',
    schemaName: 'Fijian gospel songs and worship videos with lyrics',
    lead: 'Browse {count} Fijian gospel songs, Fijian Methodist hymns (FMHB) and worship videos with words on screen or English translation.',
    intentSection: '<section class="seo-section"><h2>Choosing a Fijian gospel lyric video</h2><p>Find Fijian gospel songs with lyrics, Fijian hymns (sere ni lotu) and sing-along karaoke videos — including popular searches such as <em>Sa Ka Talei</em>, <em>Sau Levu Dina Na Loloma</em> and <em>Jisu Au Sa Lako Mai</em>. For congregational singing, look for Fijian vocals with Fijian words; for a service shared with English speakers, compare the English-subtitle and bilingual options below.</p><p>Preview the lettering, pace and arrangement on your church screen. A choir performance may suit listening or reflection, while a clear lyric recording may be easier for everyone to sing along with.</p></section>',
  },
  English: {
    title: 'Worship Lyric Videos for Churches | English Songs',
    description: 'Find {count} English worship lyric videos and hymns for churches without live musicians. Build a service playlist and set start and stop times.',
    heading: 'English worship lyric videos for churches',
    schemaName: 'English worship lyric videos for churches',
    lead: 'Preparing worship without live musicians? Find English worship songs and hymns with words on screen, then arrange your videos into a service playlist. No account is needed.',
    intentSection: '<section class="seo-section"><h2>Plan a service without hours of searching</h2><p>Start with a song your congregation knows. Preview the exact video for readable lyrics, a singable arrangement and a suitable introduction. Add it to a named service, set the start and stop points, and use the separate church-screen view while keeping the controls on your laptop.</p><p>Service plans are saved in this browser on this device. Before the service, test the internet connection, sound and display; YouTube playback and adverts remain outside this tool\'s control.</p><p><a href="/guides/">Read the church planning guides →</a></p></section>',
  },
  Luganda: {
    region: 'Uganda',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'ennyimba z’okutendereza and Tukutendereza',
    title: 'List of Luganda Praise & Worship Songs with Lyrics (Free)',
    description: 'Complete list of {count} Luganda praise & worship songs with lyrics, Church of Uganda hymns and gospel videos. Watch & print free for church, no sign-up.',
    traditions: 'Anglican / Church of Uganda hymns, Catholic and SDA songbook videos, contemporary praise and Luganda gospel songs',
  },
  Chichewa: {
    region: 'Malawi',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'Chewa and nyimbo za Mulungu',
    title: 'Chichewa Praise & Worship Songs | Malawi Gospel Lyrics List',
    description: 'Free printable PDF list of {count} Malawi praise and worship songs in Chichewa (Chewa) with lyrics on screen. Watch church gospel videos free, no sign-up.',
    traditions: 'Malawian gospel choirs, CCAP and RCZ hymns, Chewa praise and contemporary Chichewa worship',
  },
  Igbo: {
    region: 'Nigeria',
    terms: ['praise', 'christian'],
    listIntent: true,
    nativeTerms: 'egwu otito na ofufe (Igbo gospel)',
    title: 'Igbo Worship & Praise Songs with Lyrics | Nigerian Gospel List',
    description: 'Complete list of {count} Igbo worship & praise songs with lyrics, Nigerian gospel hymns and bilingual Igbo-English videos. Watch & print free for church.',
    heading: 'Igbo praise and worship songs with lyrics',
    schemaName: 'Igbo praise and worship songs with lyrics',
    lead: 'Explore {count} playable Igbo worship songs, Nigerian gospel praise and bilingual Igbo-English lyric videos with words or English subtitles on screen.',
    intentSection: '<section class="seo-section"><h2>Igbo worship and praise songs for Nigerian &amp; diaspora churches</h2><p>Browse {count} Igbo Christian worship and praise lyric videos (<em>egwu otito na ofufe</em>) — spanning powerful Igbo congregational choruses, Nigerian gospel choirs and bilingual Igbo-English uploads with English subtitles so every generation can sing together.</p><p>Use the presentation filters below to compare Igbo-only lyrics with English-subtitled versions before previewing the exact video for your service.</p></section>',
    traditions: 'powerful Igbo worship songs, Nigerian gospel praise, Igbo hymns and Igbo-English lyric videos',
  },
  Yoruba: {
    region: 'Nigeria',
    terms: ['praise', 'christian'],
    listIntent: true,
    nativeTerms: 'orin iyin ati ijosin (Yoruba gospel)',
    title: 'Yoruba Praise & Worship Songs with Lyrics | Free Videos & List',
    description: 'Complete list of {count} Yoruba praise & worship songs with lyrics, Nigerian gospel hymns and Yoruba-English church videos. Watch & print free, no sign-up.',
    heading: 'Yoruba praise and worship songs with lyrics',
    schemaName: 'Yoruba praise and worship songs with lyrics',
    lead: 'Browse {count} playable Yoruba praise, worship and gospel lyric videos (<em>orin iyin ati ijosin</em>), including Yoruba songs with English subtitles for multicultural churches.',
    intentSection: '<section class="seo-section"><h2>Yoruba worship songs and gospel lyrics for church</h2><p>This collection brings together {count} Yoruba Christian worship songs, Nigerian gospel praise medleys, classic Yoruba hymns and bilingual Yoruba-English lyric videos. Preview each upload to check clear lettering, key and tempo before adding it to your Sunday service plan.</p></section>',
    traditions: 'Yoruba praise and worship songs, Nigerian gospel hymns and bilingual Yoruba-English lyric videos',
  },
  Hausa: {
    region: 'Northern Nigeria and West Africa',
    terms: ['praise', 'gospel'],
    listIntent: true,
    description: 'Free printable PDF list of {count} Hausa praise and worship songs with lyrics, Northern Nigerian gospel and English-subtitled videos. Watch free, no sign-up.',
    traditions: 'Hausa praise and worship songs, Northern Nigerian Christian gospel and English-subtitled worship videos',
  },
  Kinyarwanda: {
    region: 'Rwanda',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'indirimbo zo guhimbaza Imana',
    title: 'Worship in Kinyarwanda | Praise & Gospel Songs with Lyrics',
    description: 'Free list of {count} Kinyarwanda worship songs with lyrics (indirimbo zo guhimbaza Imana), including Ndagushaka, for churches in Rwanda.',
    traditions: 'indirimbo zo guhimbaza Imana hymnbook songs, Rwandan choirs and contemporary Kinyarwanda gospel worship',
  },
  Ndebele: { region: 'Zimbabwe', terms: ['gospel'], listIntent: true, nativeTerms: 'isiNdebele gospel' },
  Lingala: {
    region: 'DR Congo',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'chants d’adoration en lingala',
    title: 'Lingala Worship & Praise Songs with Lyrics | Congolese Gospel',
    description: 'Complete list of {count} Lingala worship & praise songs with lyrics (chants d’adoration en lingala), Congolese gospel and English/French subtitles. Free for church.',
    heading: 'Lingala worship and praise songs with lyrics',
    schemaName: 'Lingala worship and praise songs with lyrics',
    lead: 'Discover {count} playable Lingala Christian praise, Congolese gospel and worship videos with Lingala words, French translations or English subtitles on screen.',
    intentSection: '<section class="seo-section"><h2>Congolese worship and chants d’adoration en lingala</h2><p>Find {count} Lingala praise and worship lyric videos for Congolese and international churches worldwide — covering contemporary Kinshasa gospel, choir worship and bilingual Lingala-English or Lingala-French subtitle uploads so everyone in the room can join in.</p></section>',
  },
  Swahili: { region: 'East Africa', terms: ['praise', 'gospel'], listIntent: true, nativeTerms: 'nyimbo za kusifu na kuabudu' },
  Twi: {
    region: 'Ghana',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'Akan Twi and Ghanaian gospel',
    title: 'Twi Worship Songs List & Lyrics (Twi & English Videos)',
    description: 'Complete list of {count} Ghanaian Twi & English worship songs with lyrics, Pentecostal praise and gospel videos for church. Watch & print free, no sign-up.',
    heading: 'Twi worship songs list with Twi and English lyrics',
    schemaName: 'Twi worship songs list with Twi and English lyrics',
    lead: 'Explore {count} playable Ghanaian Twi worship songs, Pentecostal praise and bilingual Twi-English gospel videos with words or English subtitles on screen.',
    intentSection: '<section class="seo-section"><h2>Worship songs in Twi and English for Ghanaian churches</h2><p>Browse the complete list of {count} Twi worship and gospel lyric videos below — including Pentecostal praise, Ghanaian church worship and Twi songs with English subtitles or bilingual words so mixed congregations can sing together.</p><p>Use the uploader titles and presentation filters to compare Twi-only lyrics with English-subtitled recordings before previewing the exact video for your service.</p></section>',
  },
  Javanese: {
    region: 'Java and Indonesia',
    terms: ['christian'],
    listIntent: true,
    nativeTerms: 'lagu rohani Jawa, tembang rohani and KPJ',
    title: 'Javanese Christian Worship Songs & Lirik Rohani Jawa',
    description: 'Free list of {count} Javanese Christian worship songs (lagu rohani Jawa) with lyrics, including Natal Iki Berarti and KPJ hymns. Watch free for church.',
    heading: 'Javanese Christian worship songs and lirik lagu rohani Jawa',
    schemaName: 'Javanese Christian worship songs with lyrics',
    lead: 'Browse {count} playable Javanese Christian worship songs (lagu rohani Kristen bahasa Jawa), KPJ hymns and Christmas lyric videos with words on screen.',
    intentSection: '<section class="seo-section"><h2>Lagu rohani Jawa, KPJ hymns and Christmas lyrics</h2><p>This collection brings together Javanese Christian praise, <em>Kidung Pasamuwan Jawi</em> (KPJ) hymns, karaoke lyric videos and seasonal worship such as <em>Natal Iki Berarti</em>. Many uploads carry Javanese or Indonesian lyrics on screen for congregational singing.</p></section>',
  },
  Indonesian: {
    region: 'Indonesia',
    terms: ['praise', 'christian'],
    listIntent: true,
    nativeTerms: 'lagu rohani Kristen, pujian dan penyembahan',
    title: 'Indonesian Worship Songs with Lyrics | Lagu Rohani Kristen',
  },
  'Tagalog / Filipino': {
    region: 'the Philippines',
    terms: ['praise'],
    listIntent: true,
    nativeTerms: 'papuri at pagsamba',
    intentSection: '<section class="seo-section"><h2>Tagalog and Filipino praise, worship and Scripture songs</h2><p>Use this collection to browse {count} playable Tagalog and Filipino praise and worship lyric videos (<em>papuri at pagsamba</em>) for churches in the Philippines and Filipino congregations worldwide. Filter by presentation format to compare Tagalog words on screen with bilingual or English-subtitled uploads.</p><p><strong>Related Filipino Scripture-song resource:</strong> For Bible lessons, youth nights or special numbers rather than congregational choruses, <a href="https://cbiblesongs.com/ph/watch" rel="noopener noreferrer">Cinematic Bible Songs (Filipino)</a> publishes Bible-story Scripture songs with Filipino lyrics on screen on its own website.</p></section>',
  },
  Sinhala: { region: 'Sri Lanka', terms: ['christian'], listIntent: true, nativeTerms: 'geethika' },
  Kannada: { region: 'India', terms: ['christian'] },
  Telugu: { region: 'India', terms: ['christian'] },
  Tamil: { region: 'India and Sri Lanka', terms: ['christian'], nativeTerms: 'ஆராதனை பாடல்கள்' },
  Hindi: { region: 'India', terms: ['masihi', 'christian'], nativeTerms: 'masihi geet and aradhana' },
  Khasi: { region: 'Meghalaya, India', terms: ['gospel', 'christian'], listIntent: true, nativeTerms: 'Jingrwai Khasi' },
  Punjabi: {
    region: 'Punjab',
    terms: ['masihi', 'christian'],
    listIntent: true,
    nativeTerms: 'masih songs and masihi geet',
    title: 'Punjabi Masih Song Lyrics | Christian Worship & Masihi Geet',
    description: 'Free list of {count} Punjabi masih songs, masihi geet and Christian worship videos with lyrics for churches in Punjab. Preview each video free.',
    heading: 'Punjabi masih songs with lyrics: masihi geet and Christian worship',
  },
  Urdu: { region: 'Pakistan', terms: ['masihi', 'christian'], listIntent: true, nativeTerms: 'masihi geet and zaboor' },
  Khmer: { region: 'Cambodia', terms: ['christian'], listIntent: true },
  Malay: { region: 'Malaysia', terms: ['christian'], nativeTerms: 'lagu pujian dan penyembahan' },
  Hebrew: { region: 'Israel', terms: ['messianic'] },
  Arabic: {
    region: 'the Middle East and diaspora',
    terms: ['christian'],
    nativeTerms: 'ترانيم مسيحية بالكلمات',
    title: 'Arabic Christian Worship Songs with Lyrics | ترانيم مسيحية',
  },
  Korean: { region: 'South Korea and the diaspora', terms: ['christian'], nativeTerms: '찬양 가사' },
  Spanish: { terms: ['praise', 'christian'], listIntent: true, nativeTerms: 'alabanza y adoración con letra' },
  Portuguese: {
    region: 'Brazil and Portugal',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'louvor, adoração, hinos e músicas gospel com letra',
    title: 'Portuguese Worship Songs with Lyrics | Louvor e Adoração',
    description: 'Free list of {count} Portuguese worship songs with lyrics (louvor, adoração e hinos) for churches in Brazil and Portugal. Watch and preview free.',
  },
  Amharic: {
    region: 'Ethiopia',
    terms: ['christian'],
    listIntent: true,
    nativeTerms: 'mezmur (መዝሙር)',
    title: 'Amharic Mezmur Lyrics | Ethiopian Worship Songs List (Free)',
    description: 'Complete list of {count} Amharic mezmur (መዝሙር) & Ethiopian Christian worship songs with lyrics and English subtitles. Watch & print free for church, no sign-up.',
    heading: 'Amharic mezmur and Ethiopian worship songs with lyrics',
    schemaName: 'Amharic mezmur and Ethiopian worship songs with lyrics',
    lead: 'Browse {count} playable Amharic mezmur (መዝሙር) and Ethiopian Christian worship videos with Amharic lyrics or English subtitles on screen for local and diaspora churches.',
    intentSection: '<section class="seo-section"><h2>Amharic mezmur and Ethiopian worship for church services</h2><p>Explore {count} Ethiopian Amharic gospel and worship lyric videos (<em>መዝሙር</em>) — including classic Protestant worship songs, choir mezmur and English-subtitled uploads for multilingual congregations. Always preview the full recording with a fluent Amharic speaker before Sunday use.</p></section>',
  },
  Oromo: {
    region: 'Ethiopia (Oromia)',
    terms: ['christian'],
    listIntent: true,
    nativeTerms: 'faarfannaa Afaan Oromoo',
    title: 'Oromo Gospel & Worship Songs with Lyrics | Faarfannaa List',
    description: 'Complete list of {count} Afaan Oromo gospel & Christian worship songs (faarfannaa) with lyrics and English subtitles. Watch free for church, no sign-up.',
    heading: 'Oromo Christian worship and faarfannaa songs with lyrics',
    schemaName: 'Oromo Christian worship and faarfannaa songs with lyrics',
    lead: 'Explore {count} playable Afaan Oromo Christian worship and gospel videos (<em>faarfannaa</em>) with on-screen lyrics or English subtitles for Oromo and multilingual churches.',
    intentSection: '<section class="seo-section"><h2>Faarfannaa Afaan Oromoo worship lyrics for church</h2><p>Find {count} Afaan Oromo praise and worship lyric videos for churches in Oromia, Ethiopia and the global Oromo diaspora. Compare native Oromo lyric videos with English-subtitled versions before adding songs to your free service plan.</p></section>',
  },
  'Burmese / Myanmar': {
    region: 'Myanmar',
    terms: ['christian'],
    listIntent: true,
    title: 'Myanmar Worship Song Lyrics | Burmese Christian Songs',
    description: 'Free Myanmar worship song lyrics: {count} Burmese Christian worship and gospel lyric videos for church services. Preview each video before use.',
  },
  French: { terms: ['praise', 'gospel'], nativeTerms: 'louange et adoration avec paroles' },
  Italian: { region: 'Italy', terms: ['christian'], nativeTerms: 'canti di lode e adorazione con testo' },
  Ukrainian: { region: 'Ukraine and the diaspora', terms: ['christian'], nativeTerms: 'християнські пісні прославлення з текстом' },
  Finnish: { region: 'Finland', terms: ['christian'], listIntent: true, nativeTerms: 'ylistyslaulut sanoilla ja virret' },
  Afrikaans: {
    region: 'South Africa',
    terms: ['praise', 'gospel'],
    listIntent: true,
    nativeTerms: 'lofprysing, aanbidding en lirieke',
    title: 'Afrikaans Worship & Lofprysing Songs with Lyrics | Lirieke',
  },
  Somali: { region: 'Somalia and the diaspora', terms: ['christian'], listIntent: true, nativeTerms: 'heeso Masiixi' },
  Hmong: { region: 'South-East Asia and the diaspora', terms: ['christian'], listIntent: true, nativeTerms: 'nkauj qhuas Vajtswv' },
  Samoan: { region: 'Samoa and the Pacific', terms: ['gospel'], listIntent: true, nativeTerms: 'pese lotu Samoa' },
  Albanian: { region: 'Albania and Kosovo', terms: ['christian'], listIntent: true, nativeTerms: 'këngë adhurimi dhe lavdërimi me tekst' },
  'Persian / Farsi': {
    region: 'Iran and the diaspora',
    terms: ['christian'],
    listIntent: true,
    nativeTerms: 'سرود پرستشی (sorood parastesh)',
    title: 'Farsi & Persian Worship Songs with Lyrics | سرود پرستشی',
  },
};

/**
 * Language pages list every title up to this many, so a song searched for by
 * its own name ("sau levu dina na loloma lyrics") has text on the page to
 * match. Above it the list is the first entries alphabetically and links on.
 */
const LANGUAGE_FULL_LIST_LIMIT = 300;

const LANGUAGE_TERM_LABEL: Record<string, string> = {
  praise: 'praise',
  gospel: 'gospel',
  christian: 'Christian',
  masihi: 'masihi',
  messianic: 'messianic',
};

interface ResolvedLanguageSeo {
  title: string;
  description: string;
  heading: string;
  schemaName: string;
  lead: string;
  intentSection: string;
}

/**
 * Compose the wording for a language collection from its search-intent entry.
 * Hand-written copy wins; anything absent is generated from the region, the
 * terms searchers use and the live counts, so no two pages share a sentence
 * that is not genuinely true of both.
 */
function languageSeoCopy(
  language: string,
  entry: LanguageSeoEntry | undefined,
  count: number,
  withEnglishSupport: number,
  arrangements: Array<[string, number]>,
  presentations: Array<[string, number]>,
): ResolvedLanguageSeo | undefined {
  if (!entry) return undefined;
  const total = count.toLocaleString('en-GB');
  const fill = (value: string) => value.split('{count}').join(total);
  const terms = (entry.terms ?? []).map((term) => LANGUAGE_TERM_LABEL[term]);
  const where = entry.region ? ` for churches in ${entry.region}` : '';
  // "Praise and worship" is the order searchers type it in.
  const headline = terms.includes('praise')
    ? 'Praise & Worship'
    : terms.includes('gospel')
      ? 'Worship & Gospel'
      : terms.includes('Christian') || terms.includes('masihi')
        ? 'Christian Worship'
        : terms.includes('messianic')
          ? 'Messianic Worship'
          : 'Worship';
  const wideTitle = `${language} ${headline} Songs with Lyrics`;
  // Searchers ask for a "list of" these songs. A number in the title tells them
  // the page really is one, but only claim it when every title is on the page.
  const listTitle = entry.listIntent
    ? count <= LANGUAGE_FULL_LIST_LIMIT
      ? `List of ${total} ${language} ${headline} Songs with Lyrics`
      : `List of ${language} ${headline} Songs with Lyrics`
    : undefined;
  const title = entry.title
    ?? [listTitle, wideTitle].find((candidate) => candidate && candidate.length <= 65)
    ?? `${language} Worship Songs with Lyrics`;
  const termProse = terms.length ? `${formatConjunction([...terms, 'worship'])} songs` : 'worship songs';
  const named = entry.nativeTerms ? `${language} (${entry.nativeTerms})` : language;
  const description = entry.description
    ? truncateAtWord(fill(entry.description), 164)
    : truncateAtWord(entry.listIntent
      ? `Free list of ${total} ${named} ${termProse} with lyrics${where}. Preview each lyric video before your service.`
      : `Free ${named} ${termProse} with lyrics: ${total} videos${where}. Preview each lyric video before your service.`, 164);
  const heading = entry.heading ?? `${language} ${termProse} with lyrics`;
  const lead = entry.lead
    ? fill(entry.lead)
    : `Explore ${total} playable ${language} ${termProse} with words on screen${where ? `${where} and for ${language}-speaking congregations worldwide` : ` for ${language}-speaking congregations worldwide`}.`;
  const listLine = entry.listIntent
    ? ' The complete list is below, so you can scan it rather than search one title at a time.'
    : '';
  const traditionLine = entry.traditions
    ? `<p>This collection includes ${escapeHtml(entry.traditions)}. Use the uploader titles and presentation labels to narrow the list before previewing the exact words and arrangement.</p>`
    : '';
  const englishLine = withEnglishSupport
    ? `<p>${withEnglishSupport.toLocaleString('en-GB')} ${withEnglishSupport === 1 ? 'entry carries' : 'entries carry'} English subtitles, translated words or a bilingual presentation, which helps when a service is shared with English speakers.</p>`
    : '';
  // Describe this language's own mix rather than repeating one sentence across
  // every collection, which is what made these pages near-duplicates before.
  const topArrangement = arrangements[0];
  const topPresentation = presentations[0];
  const mixLine = topArrangement
    ? ` Most of what the catalogue holds here is ${escapeHtml(topArrangement[0].toLowerCase())} (${topArrangement[1].toLocaleString('en-GB')} of ${total})${topPresentation ? `, and the commonest word format is ${escapeHtml(topPresentation[0].toLowerCase())}` : ''}.`
    : '';
  const nativeLine = entry.nativeTerms
    ? ` Many uploads here are titled in ${escapeHtml(language)} itself, as ${escapeHtml(entry.nativeTerms)}, so those words are worth searching too.`
    : '';
  const generatedIntent = `<section class="seo-section"><h2>${escapeHtml(`${terms.includes('praise') ? 'Praise and worship' : 'Worship'} songs in ${language} with lyrics`)}</h2><p>Use this collection to find ${escapeHtml(language)} ${escapeHtml(termProse)} with words on screen.${mixLine}${listLine}${nativeLine}</p>${traditionLine}</section>`;
  const baseIntent = entry.intentSection ? fill(entry.intentSection) : generatedIntent;
  const intentSection = englishLine
    ? baseIntent.replace('</section>', `${englishLine}</section>`)
    : baseIntent;
  return { title, description, heading, schemaName: entry.schemaName ?? heading, lead, intentSection };
}


/**
 * The catalogue stores a narrow region per video — "Uganda", "Rwanda",
 * "Malawi / Southern Africa" — which is right for describing one upload but too
 * granular to relate collections to each other. Folding those into broad areas
 * lets a language page point at its actual neighbours instead of whichever
 * collection happens to sit beside it in the size ordering.
 */
const REGION_AREAS: Array<[RegExp, string]> = [
  [/uganda|kenya|tanzania|rwanda|burundi|east africa|ethiopia|eritrea|somali|swahili/i, 'East Africa'],
  [/nigeria|ghana|senegal|west africa|liberia|sierra leone|gambia|benin|togo/i, 'West Africa'],
  [/south africa|zimbabwe|botswana|malawi|zambia|southern africa|lesotho|namibia|mozambique/i, 'Southern Africa'],
  [/congo|cameroon|central africa|angola|chad/i, 'Central Africa'],
  [/india|sri lanka|pakistan|nepal|bangladesh|south asia|bhutan|punjab/i, 'South Asia'],
  [/indonesia|philippines|malaysia|thailand|vietnam|cambodia|myanmar|burma|laos|singapore|timor/i, 'South-East Asia'],
  [/china|taiwan|korea|japan|mongolia|hong kong|east asia/i, 'East Asia'],
  [/iran|iraq|israel|turkey|arab|middle east|syria|egypt|lebanon|jordan|gulf|armenia|georgia|kurd/i, 'Middle East and Caucasus'],
  [/fiji|samoa|tonga|papua|pacific|new zealand|maori|māori|solomon|vanuatu/i, 'Pacific'],
  [/brazil|mexico|peru|colombia|argentina|chile|latin america|caribbean|haiti|cuba/i, 'Latin America and the Caribbean'],
  [/portugal|spain|france|germany|italy|poland|europe|romania|russia|ukraine|czech|slovak|hungary|croatia|serbia|bulgaria|greece|albania|kosovo|finland|sweden|norway|denmark|iceland|latvia|lithuania|slovenia|wales|ireland|netherlands|belgium|austria|switzerland/i, 'Europe'],
  [/united states|canada|north america|usa/i, 'North America'],
];

function areaForRegion(region: string): string | undefined {
  return REGION_AREAS.find(([pattern]) => pattern.test(region))?.[1];
}

/**
 * The broad area a language collection mostly belongs to, taken from the
 * regions its own uploads carry. Generic labels such as "Worldwide" are ignored
 * because they say nothing about where a congregation would look next.
 */
function dominantArea(songs: WorshipSong[]): string | undefined {
  const counts = new Map<string, number>();
  for (const song of songs) {
    const area = song.region ? areaForRegion(song.region) : undefined;
    if (area) counts.set(area, (counts.get(area) ?? 0) + 1);
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0];
}

function languagePage(language: string, songs: WorshipSong[], related: string[], publishedFamilies: SongFamilyDefinition[]): SeoPage {
  const slug = slugify(language);
  const languageArticle = /^[aeiou]/i.test(language) ? 'an' : 'a';
  const arrangements = countBy(songs, inferWorshipArrangement);
  const presentations = countBy(songs, inferLanguagePresentation);
  const count = songs.length;
  const appQuery = new URLSearchParams({ language });
  const examples = songs.slice(0, 18);

  // Facts that genuinely differ between one language collection and another, so
  // each of the 105 pages describes its own catalogue rather than repeating a
  // template with the language name swapped in.
  const familiesHere = publishedFamilies
    .map((family) => [family, songs.filter((song) => songFamilyForSong(song)?.slug === family.slug).length] as const)
    .filter(([, familyCount]) => familyCount > 0)
    .sort((left, right) => right[1] - left[1] || left[0].title.localeCompare(right[0].title));
  const regions = [...new Set(songs.map((song) => song.region).filter((region): region is string => Boolean(region)))];
  const durations = songs
    .map((song) => song.durationSeconds)
    .filter((seconds): seconds is number => Boolean(seconds))
    .sort((left, right) => left - right);
  const withEnglishSubtitles = songs.filter((song) => /English subtitles/i.test(inferLanguagePresentation(song))).length;
  const withEnglishSupport = songs.filter((song) => /English subtitles|bilingual/i.test(inferLanguagePresentation(song))).length;
  const withNativeWords = songs.filter((song) => /native words/i.test(inferLanguagePresentation(song))).length;
  const rankedHere = [...new Set(songs.filter((song) => song.ccliUkRank).map((song) => song.title))];
  const entries = (total: number) => `${total.toLocaleString('en-GB')} ${total === 1 ? 'entry' : 'entries'}`;

  const languageSeoOverride = languageSeoCopy(language, LANGUAGE_SEO[language], count, withEnglishSupport, arrangements, presentations);

  const description = truncateAtWord(
    languageSeoOverride
      ? languageSeoOverride.description
      : familiesHere.length
      ? `${count.toLocaleString('en-GB')} ${language} worship videos with on-screen words, including ${language} versions of ${formatConjunction(familiesHere.slice(0, 2).map(([family]) => family.title))}.`
      : `Find ${count.toLocaleString('en-GB')} ${language} Christian worship and hymn videos with lyrics, on-screen words or subtitles for church services.`,
    164,
  );

  const timingSentence = durations.length
    ? durations[0] === durations.at(-1)
      ? ` Versions run about ${readableDuration(durations[0])}.`
      : ` They run from ${readableDuration(durations[0])} to ${readableDuration(durations.at(-1)!)}, typically around ${readableDuration(durations[Math.floor(durations.length / 2)])}.`
    : '';
  const regionSentence = regions.length > 3
    ? ` Uploads are associated with ${regions.length.toLocaleString('en-GB')} regions, including ${escapeHtml(formatConjunction(regions.slice(0, 3)))}.`
    : regions.length > 1
      ? ` Uploads are associated with ${escapeHtml(formatConjunction(regions))}.`
      : regions.length === 1
        ? ` Uploads are associated mainly with ${escapeHtml(regions[0])}.`
        : '';
  const subtitleSentence = withEnglishSubtitles && withNativeWords
    ? `${entries(withNativeWords)} ${withNativeWords === 1 ? 'shows' : 'show'} ${escapeHtml(language)} words on screen for a congregation reading and singing together, and ${withEnglishSubtitles.toLocaleString('en-GB')} ${withEnglishSubtitles === 1 ? 'carries' : 'carry'} English subtitles so an English-speaking congregation can follow the meaning.`
    : withNativeWords
      ? `${entries(withNativeWords)} ${withNativeWords === 1 ? 'shows' : 'show'} ${escapeHtml(language)} words on screen, which suits a congregation reading and singing in ${escapeHtml(language)}.`
      : withEnglishSubtitles
        ? `${entries(withEnglishSubtitles)} ${withEnglishSubtitles === 1 ? 'carries' : 'carry'} English subtitles, so an English-speaking congregation can follow the meaning of a ${escapeHtml(language)} performance.`
        : `Word and subtitle formats in this collection are ${escapeHtml(formatList(presentations, 3))}.`;
  const rankedSentence = rankedHere.length
    ? ` This collection includes ${escapeHtml(formatConjunction(rankedHere.slice(0, 3)))}, ${rankedHere.length === 1 ? 'a song' : 'songs'} from the CCLI UK Top 100 snapshot held in this catalogue.`
    : '';
  const verifiedVideos = VIDEO_WATCH_PAGES
    .filter((video) => video.language === language)
    .sort((left, right) => left.catalogueTitle.localeCompare(right.catalogueTitle))
    .slice(0, 12);
  const languageIntentSection = languageSeoOverride?.intentSection ?? '';

  // Every title in the collection up to LANGUAGE_FULL_LIST_LIMIT, alphabetically,
  // as plain text. For collections above the cap, select the most useful/popular
  // songs first (verified watch pages, CCLI rank, familiar families, views) before
  // sorting alphabetically so G-Z songs are not cut off.
  const watchPagePaths = new Map(VIDEO_WATCH_PAGES.map((video) => [video.youtubeId, video.path]));
  const listPriority = (song: WorshipSong) => (
    (watchPagePaths.has(song.youtubeId) ? 20_000 : 0)
    + (song.ccliUkRank ? 10_000 - Math.min(song.ccliUkRank, 1000) * 5 : 0)
    + (songFamilyForSong(song) ? 4_000 : 0)
    + (song.metadataConfidence === 'Uploader-stated' ? 1_500 : 0)
    + (song.wordsIndicated ? 1_000 : 0)
    + (song.viewCountAtReview ? Math.min(2_000, Math.log10(song.viewCountAtReview + 1) * 300) : 0)
  );
  const selectedForList = count <= LANGUAGE_FULL_LIST_LIMIT
    ? [...songs]
    : [...songs]
      .sort((left, right) => listPriority(right) - listPriority(left) || left.title.localeCompare(right.title, 'en', { sensitivity: 'base' }))
      .slice(0, LANGUAGE_FULL_LIST_LIMIT);
  const listedSongs = selectedForList
    .sort((left, right) => left.title.localeCompare(right.title, 'en', { sensitivity: 'base' }));
  const listIsComplete = listedSongs.length === count;
  const listTerms = LANGUAGE_SEO[language]?.terms?.includes('praise') ? 'praise and worship songs' : 'worship songs';
  const topTenCandidates: WorshipSong[] = [];
  const seenTopTitles = new Set<string>();
  const rankedForTopTen = [...songs].sort((left, right) => {
    const leftWatch = Number(watchPagePaths.has(left.youtubeId));
    const rightWatch = Number(watchPagePaths.has(right.youtubeId));
    return rightWatch - leftWatch
      || listPriority(right) - listPriority(left)
      || left.title.localeCompare(right.title, 'en', { sensitivity: 'base' });
  });
  for (const song of rankedForTopTen) {
    if (topTenCandidates.length >= 10) break;
    const normTitle = song.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!normTitle || seenTopTitles.has(normTitle)) continue;
    seenTopTitles.add(normTitle);
    topTenCandidates.push(song);
  }
  const topTenSection = count >= 10 && topTenCandidates.length >= 10
    ? `<section class="seo-section" id="top-10"><h2>Top 10 popular ${escapeHtml(language)} ${listTerms} with lyrics</h2>
    <p>Ten standout ${escapeHtml(language)} worship and praise videos from this collection with words or subtitles indicated — ready to preview or add to a Sunday service plan in one click.</p>
    <ol class="seo-top-list">${topTenCandidates.map((song) => {
      const href = watchPagePaths.get(song.youtubeId) ?? escapeHtml(videoFinderUrl(song.youtubeId, language));
      const presentation = inferLanguagePresentation(song);
      return `<li><a href="${href}"><strong>${escapeHtml(song.title)}</strong><span>${escapeHtml(song.artist)} · ${escapeHtml(presentation)}</span></a></li>`;
    }).join('')}</ol>
  </section>`
    : '';
  const fullListSection = `<section class="seo-section" id="song-list"><h2>${listIsComplete
    ? `Complete list of ${count.toLocaleString('en-GB')} ${escapeHtml(language)} ${listTerms} with lyrics`
    : `Featured list of ${listedSongs.length.toLocaleString('en-GB')} ${escapeHtml(language)} ${listTerms} with lyrics (of ${count.toLocaleString('en-GB')})`}</h2>
    <p>${listIsComplete
      ? `Every ${escapeHtml(language)} lyric video in the catalogue, in alphabetical order by its upload title, with the uploader alongside.`
      : `${listedSongs.length.toLocaleString('en-GB')} selected ${escapeHtml(language)} lyric videos across A–Z, in alphabetical order by upload title. <a class="seo-text-link" href="${finderUrl(appQuery)}">Search all ${count.toLocaleString('en-GB')} in the finder →</a>`}</p>
    <ol class="seo-title-list">${listedSongs.map((song) => {
      const path = watchPagePaths.get(song.youtubeId) ?? escapeHtml(videoFinderUrl(song.youtubeId, language));
      const title = escapeHtml(song.title);
      return `<li>${path ? `<a href="${path}">${title}</a>` : title}<span> · ${escapeHtml(song.artist)}</span></li>`;
    }).join('')}</ol>
  </section>`;
  const hasTranslationHub = TRANSLATION_HUB_LANGUAGES.has(language) && withEnglishSupport >= 15;
  const translationCallout = hasTranslationHub
    ? `<p><a class="seo-text-link" href="/translations/${slug}/">Browse ${withEnglishSupport.toLocaleString('en-GB')} ${escapeHtml(language)} worship songs with English subtitles &amp; bilingual words →</a></p>`
    : '';
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/languages/">Languages</a><span>›</span><span>${escapeHtml(language)}</span></nav>
  <article class="seo-hero">
    <p class="seo-eyebrow">Multilingual worship catalogue</p>
    <h1>${languageSeoOverride?.heading ?? `${escapeHtml(language)} worship videos with words`}</h1>
    <p class="seo-lead">${languageSeoOverride?.lead ?? `Explore ${count.toLocaleString('en-GB')} playable Christian worship and hymn videos catalogued for ${escapeHtml(language)}-speaking churches, international congregations and services where English is a second language.`}</p>
    <div class="seo-actions"><a class="seo-button" href="${finderUrl(appQuery)}">Search all ${escapeHtml(language)} videos</a><a class="seo-button seo-button--quiet" href="#song-list">Browse A–Z</a></div>
    <p><a class="seo-text-link" href="/guides/multilingual-worship/">Plan multilingual worship →</a></p>
    <div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-print>Print / Save PDF song list</button><button type="button" class="seo-utility-btn" data-seo-share>Share this collection</button></div>
  </article>
  <section class="seo-stats" aria-label="Catalogue summary">
    <div><strong>${count.toLocaleString('en-GB')}</strong><span>playable videos</span></div>
    <div><strong>${arrangements.length}</strong><span>musical styles</span></div>
    <div><strong>${presentations.length}</strong><span>word and subtitle formats</span></div>
  </section>
  <section class="seo-section">
    <h2>What is in the ${escapeHtml(language)} collection?</h2>
    <p>${escapeHtml(language)} uploads break down as ${escapeHtml(formatList(arrangements, 4))}.${timingSentence}${regionSentence}</p>
    <p>${subtitleSentence}${rankedSentence}</p>
    ${translationCallout}
    <p><a class="seo-text-link" href="/formats/">Understand what each words and subtitle label means →</a></p>
  </section>
  ${languageIntentSection}
  ${topTenSection}
  <section class="seo-section"><h2>Choose the words and vocal format</h2>
    <p>Open a filtered selection below. Counts describe catalogue labels, not a human review of every translation. Preview the exact upload before choosing it for worship.</p>
    <div class="seo-card-grid">${presentations.map(([presentation, total]) => {
      const query = new URLSearchParams({ language, presentation });
      return `<a class="seo-card" href="${finderUrl(query)}"><strong>${escapeHtml(presentation)}</strong><span>${total.toLocaleString('en-GB')} ${total === 1 ? 'video' : 'videos'} · browse this format</span></a>`;
    }).join('')}</div>
  </section>
  ${familiesHere.length ? `<section class="seo-section"><h2>Familiar worship songs available in ${escapeHtml(language)}</h2><p>${familiesHere.length === 1 ? 'One well-known worship song in this catalogue has' : `${familiesHere.length.toLocaleString('en-GB')} well-known worship songs in this catalogue have`} a ${escapeHtml(language)} version, which helps a congregation sing something familiar in a language they read most naturally.</p><div class="seo-card-grid">${familiesHere.slice(0, 12).map(([family, familyCount]) => `<a class="seo-card" href="/songs/${family.slug}/"><strong>${escapeHtml(family.title)}</strong><span>${familyCount.toLocaleString('en-GB')} ${escapeHtml(language)} ${familyCount === 1 ? 'version' : 'versions'} · compare other languages</span></a>`).join('')}</div></section>` : ''}
  ${verifiedVideos.length ? `<section class="seo-section"><h2>Verified ${escapeHtml(language)} watch pages</h2><p>${verifiedVideos.length === 1 ? `One ${escapeHtml(language)} upload has` : `${verifiedVideos.length} ${escapeHtml(language)} uploads have`} a dedicated page with the YouTube title, uploader and publication date checked.</p><div class="seo-video-grid">${verifiedVideoCards(verifiedVideos)}</div></section>` : ''}
  <section class="seo-section">
    <h2>Example ${escapeHtml(language)} worship word videos</h2>
    <ul class="seo-song-list">${songRows(examples, language, watchPagePaths)}</ul>
    <p><a class="seo-text-link" href="${finderUrl(appQuery)}">View the complete filtered catalogue →</a></p>
  </section>
  ${fullListSection}
  <section class="seo-section seo-help">
    <h2>Before using ${languageArticle} ${escapeHtml(language)} video in church</h2>
    <p>Catalogue labels come from public uploader metadata, so they narrow the search rather than confirm the words. Ask a fluent ${escapeHtml(language)} speaker to watch the exact upload before a service.</p>
    <p><a class="seo-text-link" href="/guides/review-multilingual-worship-videos/">Help review this language collection →</a></p>
  </section>
  <section class="seo-section"><h2>Explore other language collections</h2><div class="seo-link-grid">${related.map((item) => `<a href="/languages/${slugify(item)}/">${escapeHtml(item)} worship videos</a>`).join('')}</div></section>`;

  return {
    path: `/languages/${slug}/`,
    title: languageSeoOverride?.title ?? (language.length > 20
      ? `${language} Worship Videos | Lyrics`
      : `${language} Worship Songs with Lyrics | Church Videos`),
    description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/languages/${slug}/#page`,
        url: `${SITE}/languages/${slug}/`,
        name: languageSeoOverride?.schemaName ?? `${language} worship videos with words`,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: verifiedVideos.length
            ? verifiedVideos.map((video, index) => ({
              '@type': 'ListItem',
              position: index + 1,
              name: video.catalogueTitle,
              url: canonicalUrl(video.path),
            }))
            : examples.map((song, index) => ({
              '@type': 'ListItem',
              position: index + 1,
              name: song.englishTitle ? `${song.title} (${song.englishTitle})` : song.title,
            })),
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Languages', item: `${SITE}/languages/` },
          { '@type': 'ListItem', position: 3, name: language, item: `${SITE}/languages/${slug}/` },
        ],
      },
    ],
  };
}

function arrangementPage(arrangement: string, songs: WorshipSong[], siblingArrangements: string[]): SeoPage {
  const slug = slugify(arrangement);
  const titleLabel = arrangement.replace(/\s+worship$/i, '');
  const languages = countBy(songs, (song) => song.language ?? 'English');
  const count = songs.length;
  const query = new URLSearchParams({ arrangement });
  const description = `Find ${count.toLocaleString('en-GB')} ${arrangement.toLowerCase()} worship and hymn videos with on-screen words or subtitles. Build and project a free church playlist.`;
  const otherLinks = siblingArrangements
    .filter((item) => item !== arrangement)
    .map((item) => `<a href="/arrangements/${slugify(item)}/">${escapeHtml(item)}</a>`)
    .join('');
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/arrangements/">Worship styles</a><span>›</span><span>${escapeHtml(arrangement)}</span></nav>
  <article class="seo-hero"><p class="seo-eyebrow">Worship style collection</p><h1>${escapeHtml(arrangement)} videos with words</h1><p class="seo-lead">Search ${count.toLocaleString('en-GB')} playable ${escapeHtml(arrangement.toLowerCase())} videos selected for church use, with lyrics, words or subtitles indicated by the uploader.</p><div class="seo-actions"><a class="seo-button" href="${finderUrl(query)}">Open this collection</a><a class="seo-button seo-button--quiet" href="/guides/church-youtube-lyric-videos/">Video selection guide</a></div></article>
  <section class="seo-stats"><div><strong>${count.toLocaleString('en-GB')}</strong><span>playable videos</span></div><div><strong>${languages.length}</strong><span>language labels</span></div><div><strong>Free</strong><span>playlist planning</span></div></section>
  <section class="seo-section"><h2>Languages represented</h2><p>${escapeHtml(formatList(languages, 8))}.</p><p>Arrangement labels are taken from uploader wording where possible and otherwise conservatively inferred from titles and catalogue metadata. Preview every video to confirm that the performance style suits your service.</p></section>
  <section class="seo-section"><h2>Examples in this collection</h2><ul class="seo-song-list">${songRows(songs, undefined, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="${finderUrl(query)}">Search the full ${escapeHtml(arrangement.toLowerCase())} collection →</a></p></section>
  <section class="seo-section"><h2>Explore other worship styles</h2><div class="seo-link-grid">${otherLinks}</div></section>`;
  return {
    path: `/arrangements/${slug}/`,
    title: `${titleLabel} Worship Videos with Lyrics | Churches`,
    description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/arrangements/${slug}/#page`,
        url: `${SITE}/arrangements/${slug}/`,
        name: `${arrangement} worship videos with words`,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Worship styles', path: '/arrangements/' },
        { name: arrangement, path: `/arrangements/${slug}/` },
      ]),
    ],
  };
}

function seasonPage(season: WorshipSeason, songs: WorshipSong[], siblingSeasons: WorshipSeason[]): SeoPage {
  const slug = slugify(season);
  const count = songs.length;
  const languages = countBy(songs, (song) => song.language ?? 'English');
  const arrangements = countBy(songs, inferWorshipArrangement);
  const query = new URLSearchParams({ season });
  const title = `${season} Worship Songs with Lyrics | Churches`;
  const description = `Find ${count.toLocaleString('en-GB')} ${season} worship songs and hymns with on-screen lyrics, words or subtitles for church services and projection.`;
  const examples = songs.slice(0, 18);
  const otherSeasons = siblingSeasons
    .filter((item) => item !== season)
    .map((item) => `<a href="/seasons/${slugify(item)}/">${escapeHtml(item)} worship</a>`)
    .join('');
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/seasons/">Church seasons</a><span>›</span><span>${escapeHtml(season)}</span></nav>
  <article class="seo-hero"><p class="seo-eyebrow">Seasonal church worship</p><h1>${escapeHtml(season)} worship songs with lyrics and words</h1><p class="seo-lead">Explore ${count.toLocaleString('en-GB')} playable worship and hymn videos associated with ${escapeHtml(season)}, with on-screen lyrics, words or subtitles indicated in the catalogue.</p><div class="seo-actions"><a class="seo-button" href="${finderUrl(query)}">Search ${escapeHtml(season)} videos</a><a class="seo-button seo-button--quiet" href="/guides/church-youtube-lyric-videos/">Preview checklist</a></div></article>
  <section class="seo-stats"><div><strong>${count.toLocaleString('en-GB')}</strong><span>playable videos</span></div><div><strong>${languages.length}</strong><span>language labels</span></div><div><strong>${arrangements.length}</strong><span>musical arrangements</span></div></section>
  <section class="seo-section"><h2>Plan ${escapeHtml(season)} worship</h2><p>Use this collection to begin a service plan, then preview the exact recording for theology, verse order, key, tempo, audio quality and readable word timing. Seasonal labels are inferred conservatively from song titles, familiar hymn names and public catalogue metadata.</p><p>The collection includes ${escapeHtml(formatList(arrangements, 5))}. Languages represented include ${escapeHtml(formatList(languages, 6))}.</p></section>
  <section class="seo-section"><h2>Example ${escapeHtml(season)} worship lyric videos</h2><ul class="seo-song-list">${songRows(examples, undefined, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="${finderUrl(query)}">Open the complete ${escapeHtml(season)} collection →</a></p></section>
  <section class="seo-section seo-help"><h2>Prepare it for church</h2><ol><li>Preview the complete video and check the visible words.</li><li>Confirm that the arrangement and language suit your congregation.</li><li>Save the running order on this device and tidy any silent beginning or ending.</li><li>Rehearse the service using the same internet connection and projection screen.</li></ol></section>
  <section class="seo-section"><h2>Explore other church seasons</h2><div class="seo-link-grid">${otherSeasons}</div></section>`;
  return {
    path: `/seasons/${slug}/`,
    title,
    description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/seasons/${slug}/#page`,
        url: `${SITE}/seasons/${slug}/`,
        name: `${season} worship songs with lyrics and words`,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: examples.map((song, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: song.englishTitle ? `${song.title} (${song.englishTitle})` : song.title,
          })),
        },
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Church seasons', path: '/seasons/' },
        { name: season, path: `/seasons/${slug}/` },
      ]),
    ],
  };
}

function presentationPage(presentation: LanguagePresentation, songs: WorshipSong[], siblingPresentations: LanguagePresentation[]): SeoPage {
  const details = PRESENTATION_PAGE_DETAILS[presentation];
  const count = songs.length;
  const languages = countBy(songs, (song) => song.language ?? 'English');
  const arrangements = countBy(songs, inferWorshipArrangement);
  const query = new URLSearchParams({ presentation });
  const examples = songs.slice(0, 18);
  const otherFormats = siblingPresentations
    .filter((item) => item !== presentation)
    .map((item) => `<a href="/formats/${PRESENTATION_PAGE_DETAILS[item].slug}/">${escapeHtml(item)}</a>`)
    .join('');
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/formats/">Lyrics & subtitle formats</a><span>›</span><span>${escapeHtml(presentation)}</span></nav>
  <article class="seo-hero"><p class="seo-eyebrow">Words and language format</p><h1>${escapeHtml(details.heading)}</h1><p class="seo-lead">${escapeHtml(details.explanation)} Search ${count.toLocaleString('en-GB')} playable catalogue entries in this format.</p><div class="seo-actions"><a class="seo-button" href="${finderUrl(query)}">Search this format</a><a class="seo-button seo-button--quiet" href="/guides/multilingual-worship/">Multilingual worship guide</a></div></article>
  <section class="seo-stats"><div><strong>${count.toLocaleString('en-GB')}</strong><span>playable videos</span></div><div><strong>${languages.length}</strong><span>language labels</span></div><div><strong>${arrangements.length}</strong><span>musical arrangements</span></div></section>
  <section class="seo-section"><h2>What this format label means</h2><p>${escapeHtml(details.explanation)} Labels are based on public uploader wording and conservative catalogue checks. Preview the exact video and ask a fluent speaker to review translated words before using it in public worship.</p><p>Languages represented include ${escapeHtml(formatList(languages, 8))}. Common arrangements include ${escapeHtml(formatList(arrangements, 5))}.</p></section>
  <section class="seo-section"><h2>Example worship videos in this format</h2><ul class="seo-song-list">${songRows(examples, undefined, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="${finderUrl(query)}">Search all ${count.toLocaleString('en-GB')} matching videos →</a></p></section>
  <section class="seo-section seo-help"><h2>Check before your service</h2><p>Catalogue wording helps narrow a large YouTube search, but it is not a guarantee of translation accuracy, theology, video availability or permission for public use. Watch the complete upload and confirm the licences needed by your church.</p></section>
  <section class="seo-section"><h2>Explore other lyrics and subtitle formats</h2><div class="seo-link-grid">${otherFormats}</div></section>`;
  return {
    path: `/formats/${details.slug}/`,
    title: details.title,
    description: details.description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/formats/${details.slug}/#page`,
        url: `${SITE}/formats/${details.slug}/`,
        name: details.heading,
        description: details.description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: examples.map((song, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: song.englishTitle ? `${song.title} (${song.englishTitle})` : song.title,
          })),
        },
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Lyrics and subtitle formats', path: '/formats/' },
        { name: presentation, path: `/formats/${details.slug}/` },
      ]),
    ],
  };
}

interface SongFamilyProfile {
  catalogueAttribution?: string;
  ccliRank?: number;
  isTraditional: boolean;
  isContemporary: boolean;
  hymnalRefs: Array<{ shortName: string; hymnalName: string; number: string }>;
  arrangements: Array<[string, number]>;
  presentations: Array<[string, number]>;
  regions: string[];
  shortest?: number;
  longest?: number;
  typical?: number;
}

/**
 * Derive the facts that genuinely differ between one familiar song and another,
 * so each song-family page carries its own detail rather than repeating a shared
 * template with only the title swapped.
 */
function songFamilyProfile(songs: WorshipSong[]): SongFamilyProfile {
  const englishSongs = songs.filter((song) => (song.language ?? 'English') === 'English');
  // `artist` is catalogue attribution, not verified songwriting authorship. It
  // may identify a performer, ministry or uploader channel, so the public page
  // must describe it conservatively and never call it a song credit.
  const attributionCandidates = englishSongs.filter((song) => song.artist);
  const attributionCounts = countBy(attributionCandidates, (song) => song.artist);
  const catalogueAttribution = attributionCandidates.find((song) => song.ccliUkRank)?.artist ?? attributionCounts[0]?.[0];
  const ranks = songs.map((song) => song.ccliUkRank).filter((rank): rank is number => Boolean(rank));
  const durations = songs
    .map((song) => song.durationSeconds)
    .filter((seconds): seconds is number => Boolean(seconds))
    .sort((left, right) => left - right);
  const seenHymnals = new Set<string>();
  const hymnalRefs: SongFamilyProfile['hymnalRefs'] = [];
  for (const reference of songs.flatMap((song) => song.hymnalReferences ?? [])) {
    const key = `${reference.shortName} ${reference.number}`;
    if (seenHymnals.has(key)) continue;
    seenHymnals.add(key);
    hymnalRefs.push({ shortName: reference.shortName, hymnalName: reference.hymnalName, number: reference.number });
  }
  return {
    catalogueAttribution,
    ccliRank: ranks.length ? Math.min(...ranks) : undefined,
    isTraditional: songs.some((song) => /hymn|psalm|chant|liturgy/i.test(song.category)),
    isContemporary: songs.some((song) => !/hymn|psalm|chant|liturgy/i.test(song.category)),
    hymnalRefs,
    arrangements: countBy(songs, inferWorshipArrangement),
    presentations: countBy(songs, inferLanguagePresentation),
    regions: [...new Set(songs.map((song) => song.region).filter((region): region is string => Boolean(region)))],
    shortest: durations[0],
    longest: durations.at(-1),
    typical: durations[Math.floor(durations.length / 2)],
  };
}

function songFamilyPage(family: SongFamilyDefinition, songs: WorshipSong[]): SeoPage {
  const orderedSongs = [...songs].sort((left, right) => {
    const languageOrder = (left.language ?? 'English').localeCompare(right.language ?? 'English');
    return languageOrder || (right.viewCountAtReview ?? 0) - (left.viewCountAtReview ?? 0);
  });
  const languageGroups = new Map<string, WorshipSong[]>();
  for (const song of orderedSongs) {
    const language = song.language ?? 'English';
    languageGroups.set(language, [...(languageGroups.get(language) ?? []), song]);
  }
  const languages = [...languageGroups.entries()].sort((left, right) => {
    if (left[0] === 'English') return -1;
    if (right[0] === 'English') return 1;
    return right[1].length - left[1].length || left[0].localeCompare(right[0]);
  });
  const count = songs.length;
  const presentationFormatCount = new Set(songs.map(inferLanguagePresentation)).size;
  const query = new URLSearchParams({ q: family.title });
  const profile = songFamilyProfile(songs);
  const namedLanguages = languages.filter(([language]) => language !== 'English' && language !== 'Language not stated');
  const leadLanguages = namedLanguages.slice(0, 3).map(([language]) => language);
  const description = truncateAtWord(
    leadLanguages.length
      ? `${family.title} worship videos with words in ${languages.length} languages including ${formatConjunction(leadLanguages)}. Compare native words, translated subtitles and bilingual versions.`
      : `${family.title} worship videos with on-screen words in ${languages.length} languages. Compare arrangements, subtitle formats and running times before your service.`,
    164,
  );
  const fullPageTitle = `${family.title} in Different Languages | Worship Videos`;
  const pageTitle = fullPageTitle.length <= 65
    ? fullPageTitle
    : `${family.title} Languages | Worship Videos`;
  const verifiedVideos = VIDEO_WATCH_PAGES
    .filter((video) => video.familySlug === family.slug)
    .sort((left, right) => left.language.localeCompare(right.language) || left.videoTitle.localeCompare(right.videoTitle));
  const languageCards = languages.map(([language, languageSongs]) => {
    const languageQuery = new URLSearchParams({ q: family.title, language });
    const formats = countBy(languageSongs, inferLanguagePresentation);
    return `<a class="seo-card" href="${finderUrl(languageQuery)}"><strong>${escapeHtml(language)}</strong><span>${languageSongs.length.toLocaleString('en-GB')} playable ${languageSongs.length === 1 ? 'version' : 'versions'} · ${escapeHtml(formatList(formats, 2))}</span></a>`;
  }).join('');
  const attributionSentence = profile.catalogueAttribution
    ? `One English-language result is catalogued under ${escapeHtml(profile.catalogueAttribution)}. This attribution comes from catalogue metadata, may identify a songwriter, performer, ministry or uploader, and has not been independently verified.`
    : '';
  const rankSentence = profile.ccliRank
    ? `${attributionSentence ? ' The song sits' : `${escapeHtml(family.title)} sits`} at number ${profile.ccliRank} in the CCLI UK Top 100 snapshot held in this catalogue, so many English-speaking congregations will already know it.`
    : '';
  const attributionParagraph = attributionSentence || rankSentence
    ? `<p>${attributionSentence}${rankSentence}</p>`
    : '';
  const spreadSentence = leadLanguages.length
    ? leadLanguages.length === 1
      ? ` The one non-English collection here is ${escapeHtml(leadLanguages[0])}.`
      : ` The widest non-English collections are ${escapeHtml(formatConjunction(leadLanguages))}.`
    : '';
  const lead = `${profile.isTraditional && profile.isContemporary
    ? `${escapeHtml(family.title)} is catalogued here as a traditional hymn as well as a modern worship song, so the ${count.toLocaleString('en-GB')} versions below range from plain hymn settings to contemporary arrangements.`
    : profile.isTraditional
      ? `${escapeHtml(family.title)} is catalogued here as a traditional hymn, with ${count.toLocaleString('en-GB')} versions across ${languages.length.toLocaleString('en-GB')} languages.`
      : `This page gathers ${count.toLocaleString('en-GB')} playable versions of ${escapeHtml(family.title)} across ${languages.length.toLocaleString('en-GB')} languages.`}${spreadSentence}`;

  const arrangementSentence = `Uploaders present ${escapeHtml(family.title)} in ${profile.arrangements.length === 1 ? 'one catalogued arrangement' : `${profile.arrangements.length} catalogued arrangements`}: ${escapeHtml(formatList(profile.arrangements, 5))}.`;
  const timingSentence = profile.shortest && profile.longest && profile.typical
    ? profile.shortest === profile.longest
      ? ` Every catalogued version runs about ${readableDuration(profile.typical)}.`
      : ` Running times go from ${readableDuration(profile.shortest)} to ${readableDuration(profile.longest)}, with a typical version around ${readableDuration(profile.typical)} — worth checking against the time you have in the service.`
    : '';
  const regionSentence = profile.regions.length > 1
    ? ` Uploads are associated with ${profile.regions.length.toLocaleString('en-GB')} regions, including ${escapeHtml(formatConjunction(profile.regions.slice(0, 3)))}.`
    : '';

  const hymnalSection = profile.hymnalRefs.length
    ? `<section class="seo-section"><h2>${escapeHtml(family.title)} in the hymn books</h2><p>This song appears in ${profile.hymnalRefs.length === 1 ? 'one indexed hymn book' : `${profile.hymnalRefs.length} indexed hymn-book entries`}, which is useful when a service sheet or organist refers to a number rather than a title.</p><ul class="seo-song-list">${profile.hymnalRefs.slice(0, 12).map((reference) => `<li><strong>${escapeHtml(reference.shortName)} ${escapeHtml(reference.number)}</strong><span>${escapeHtml(reference.hymnalName)}</span></li>`).join('')}</ul></section>`
    : '';

  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/songs/">Songs across languages</a><span>›</span><span>${escapeHtml(family.title)}</span></nav>
  <article class="seo-hero"><p class="seo-eyebrow">Well-known worship across languages</p><h1>${escapeHtml(family.title)} in different languages</h1><p class="seo-lead">${lead}</p><div class="seo-actions"><a class="seo-button" href="${finderUrl(query)}">Search all ${escapeHtml(family.title)} versions</a><a class="seo-button seo-button--quiet" href="/formats/">Understand lyrics and subtitle labels</a></div></article>
  <section class="seo-stats"><div><strong>${count.toLocaleString('en-GB')}</strong><span>playable word videos</span></div><div><strong>${languages.length.toLocaleString('en-GB')}</strong><span>languages represented</span></div><div><strong>${presentationFormatCount.toLocaleString('en-GB')}</strong><span>lyrics and subtitle formats</span></div></section>
  <section class="seo-section"><h2>What this catalogue holds for ${escapeHtml(family.title)}</h2>${attributionParagraph}<p>${arrangementSentence}${timingSentence}${regionSentence}</p><p>On-screen wording splits into ${escapeHtml(formatList(profile.presentations, 4))}, taken from uploader metadata rather than a line-by-line check.</p></section>
  ${hymnalSection}
  <section class="seo-section"><h2>Choose a language version</h2><div class="seo-card-grid">${languageCards}</div></section>
  ${verifiedVideos.length ? `<section class="seo-section"><h2>Watch verified ${escapeHtml(family.title)} videos</h2><p>Each of these ${verifiedVideos.length === 1 ? 'pages holds one' : `${verifiedVideos.length} pages holds a`} currently embeddable upload with its checked title, uploader and publication date.</p><div class="seo-video-grid">${verifiedVideoCards(verifiedVideos)}</div></section>` : ''}
  <section class="seo-section"><h2>Example ${escapeHtml(family.title)} lyric and subtitle videos</h2><ul class="seo-song-list">${songRows(orderedSongs, undefined, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="${finderUrl(query)}">Open all ${count.toLocaleString('en-GB')} matching videos in the finder →</a></p></section>
  <section class="seo-section seo-help"><h2>Before using ${escapeHtml(family.title)} in a service</h2><p>A familiar English title can front a translation, adaptation, cover or subtitled original, so preview the exact upload you intend to project.</p><p><a class="seo-text-link" href="/guides/church-youtube-lyric-videos/">Read the full selection, language-review and licensing checklist →</a></p></section>`;
  return {
    path: `/songs/${family.slug}/`,
    title: pageTitle,
    description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/songs/${family.slug}/#page`,
        url: `${SITE}/songs/${family.slug}/`,
        name: `${family.title} in different languages`,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: orderedSongs.slice(0, 30).map((song, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: `${song.title} — ${song.language ?? 'English'}`,
          })),
        },
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Songs across languages', path: '/songs/' },
        { name: family.title, path: `/songs/${family.slug}/` },
      ]),
    ],
  };
}

function truncateAtWord(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const shortened = value.slice(0, Math.max(1, maxLength - 1)).replace(/\s+\S*$/, '').trim();
  return `${shortened || value.slice(0, Math.max(1, maxLength - 1)).trim()}…`;
}

function isoDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `PT${hours ? `${hours}H` : ''}${minutes ? `${minutes}M` : ''}${remainder || (!hours && !minutes) ? `${remainder}S` : ''}`;
}

function readableDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, '0')}`;
}

function videoPageTitle(video: VideoWatchPageRecord): string {
  const label = video.language === 'English' ? 'English Lyric Video' : `${video.language} Worship Video`;
  const suffix = ` | ${label}`;
  const safeSuffix = suffix.length <= 38 ? suffix : ' | Multilingual Worship Video';
  const title = `${truncateAtWord(video.catalogueTitle, 65 - safeSuffix.length)}${safeSuffix}`;
  return title.length >= 25 ? title : `${title} for Church`;
}

function videoDescription(video: VideoWatchPageRecord): string {
  const article = /^[aeiou]/i.test(video.language) ? 'an' : 'a';
  const description = `Watch ${video.catalogueTitle}, ${article} ${video.language} worship word video from ${video.channel}. Check the words, arrangement and suitability before church use.`;
  return truncateAtWord(description, 165);
}

function indefiniteArticle(label: string): 'a' | 'an' {
  const trimmed = label.trim();
  // Acronyms pronounced with an initial vowel sound (AM, AAHH, EH, LEVS, NEH, RS, SoF)
  if (/^(?:A|E|F|H|I|L|M|N|O|R|S|X)(?:[A-Z0-9]|$)/.test(trimmed)) return 'an';
  if (/^SoF\b/.test(trimmed)) return 'an';
  return /^[aeiou]/i.test(trimmed) ? 'an' : 'a';
}

function durationServiceNote(seconds: number): string {
  if (seconds < 180) {
    return `At ${readableDuration(seconds)}, this is a concise recording well suited as a gathering chorus, prayer response or short hymn slot.`;
  }
  if (seconds <= 360) {
    return `At ${readableDuration(seconds)}, this fits a typical congregational song slot in a Sunday service. Preview the intro and ending so you can trim any spoken prelude or fade-out in your service plan.`;
  }
  return `At ${readableDuration(seconds)}, this is an extended recording. Consider setting start and stop trim times in the free service planner if you want to skip a long intro, spoken interlude or reprise.`;
}

function presentationServiceNote(video: VideoWatchPageRecord): string {
  switch (video.presentation) {
    case 'Native-language vocal with English subtitles':
      return `The vocal is in ${video.language} with English subtitles indicated on screen, helping English-speaking guests and mixed-language congregations follow the meaning while singing or listening together.`;
    case 'Bilingual vocal or subtitles':
      return `This upload is catalogued as a bilingual ${video.language} presentation, making it useful for multicultural services where two language groups share the same song.`;
    case 'English vocal with translated subtitles':
      return `The singing is in English with ${video.language} subtitles indicated, allowing ${video.language} speakers to follow a familiar English recording.`;
    case 'Native-language vocal with native words':
      return `Both the singing and the on-screen words are catalogued in ${video.language}, suited for ${video.language}-speaking congregations reading and singing together.`;
    case 'English vocal with English words':
      return `Both the singing and the displayed lyrics are in English, ready to preview and drop into a church service plan or second-screen projection queue.`;
    default:
      return `Public uploader metadata indicates on-screen words or subtitles in ${video.language}; preview the full upload to confirm legibility on your projector.`;
  }
}

interface VideoWatchContext {
  songById: Map<string, WorshipSong>;
  languageGroups: Map<string, WorshipSong[]>;
  songsByFamily: Map<string, WorshipSong[]>;
  publishedLanguageSlugs: Set<string>;
}

function videoWatchPage(video: VideoWatchPageRecord, allVideos: VideoWatchPageRecord[], context: VideoWatchContext): SeoPage {
  const { songById, languageGroups, songsByFamily, publishedLanguageSlugs } = context;
  const finderQuery = new URLSearchParams({ q: video.catalogueTitle });
  if (video.language !== 'English') finderQuery.set('language', video.language);
  const uploadDateLabel = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(video.uploadDate));
  const checkedDateLabel = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${video.checkedAt}T00:00:00Z`));
  const related = allVideos
    .filter((candidate) => candidate.youtubeId !== video.youtubeId)
    .sort((left, right) => {
      const leftScore = Number(Boolean(left.familySlug && left.familySlug === video.familySlug)) * 3 + Number(left.language === video.language);
      const rightScore = Number(Boolean(right.familySlug && right.familySlug === video.familySlug)) * 3 + Number(right.language === video.language);
      return rightScore - leftScore || left.catalogueTitle.localeCompare(right.catalogueTitle);
    })
    .slice(0, 6);
  const embedUrl = `https://www.youtube-nocookie.com/embed/${video.youtubeId}`;
  const languageSlug = slugify(video.language);
  const languagePath = publishedLanguageSlugs.has(languageSlug) ? `/languages/${languageSlug}/` : '/languages/';
  const description = videoDescription(video);
  const catalogueSong = songById.get(video.youtubeId);
  const hymnalRefs = catalogueSong ? songHymnalReferences(catalogueSong) : [];
  const languagePool = languageGroups.get(video.language) ?? [];
  const familyPool = video.familySlug ? (songsByFamily.get(video.familySlug) ?? []) : [];
  const familyLanguageCount = familyPool.length
    ? new Set(familyPool.map((song) => song.language ?? 'English').filter((lang) => lang !== 'Language not stated')).size
    : 0;
  const sameLanguageAlternatives = languagePool
    .filter((song) => song.youtubeId !== video.youtubeId)
    .slice(0, 4);
  const hymnalSection = hymnalRefs.length
    ? `<section class="seo-section"><h2>Hymn book cross-references</h2><p>This title also appears in ${hymnalRefs.length === 1 ? 'an indexed church hymn book' : `${hymnalRefs.length} indexed church hymn books`}:</p><div class="seo-link-grid">${hymnalRefs.map((ref) => `<a href="/hymnals/${slugify(ref.hymnalName)}/">${escapeHtml(ref.hymnalName)} #${escapeHtml(ref.number)}${ref.tune ? ` (${escapeHtml(ref.tune)})` : ''}</a>`).join('')}</div></section>`
    : '';
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/videos/">Featured videos</a><span>›</span><span>${escapeHtml(video.catalogueTitle)}</span></nav>
  <article class="seo-watch-hero">
    <p class="seo-eyebrow">${escapeHtml(video.language)} worship word video</p>
    <h1>${escapeHtml(video.videoTitle)}</h1>
    <div class="seo-video-frame">
      <iframe src="${embedUrl}" title="${escapeHtml(video.videoTitle)}" width="1280" height="720" loading="eager" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>
    </div>
    <p class="seo-lead">${escapeHtml(video.catalogueTitle)} by ${escapeHtml(video.channel)} — a ${readableDuration(video.durationSeconds)} ${escapeHtml(video.language)} ${escapeHtml(video.arrangement.toLowerCase())} upload catalogued as ${escapeHtml(video.presentation.toLowerCase())}.</p>
    <div class="seo-actions"><a class="seo-button" href="${escapeHtml(videoFinderUrl(video.youtubeId, video.language))}">Open in service planner</a><a class="seo-button seo-button--quiet" href="${finderUrl(finderQuery)}">Find related versions</a><a class="seo-button seo-button--quiet" href="${languagePath}">Explore ${escapeHtml(video.language)} worship</a><a class="seo-button seo-button--quiet" href="https://www.youtube.com/watch?v=${video.youtubeId}" rel="noopener noreferrer">Open on YouTube</a></div>
    <div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-share>Share this video page</button></div>
  </article>
  <section class="seo-video-facts" aria-label="Video details">
    <div><strong>Uploader</strong><span>${escapeHtml(video.channel)}</span></div>
    <div><strong>Language</strong><span>${escapeHtml(video.language)}</span></div>
    <div><strong>Format</strong><span>${escapeHtml(video.presentation)}</span></div>
    <div><strong>Arrangement</strong><span>${escapeHtml(video.arrangement)}</span></div>
    <div><strong>Duration</strong><span>${readableDuration(video.durationSeconds)}</span></div>
    <div><strong>Published on YouTube</strong><span>${uploadDateLabel}</span></div>
  </section>
  <section class="seo-section"><h2>Using this ${escapeHtml(video.language)} video in church</h2><p>${escapeHtml(presentationServiceNote(video))}</p><p>${escapeHtml(durationServiceNote(video.durationSeconds))}${video.region ? ` Uploader metadata associates this recording with ${escapeHtml(video.region)}.` : ''}${languagePool.length > 1 ? ` It is one of ${languagePool.length.toLocaleString('en-GB')} playable ${escapeHtml(video.language)} worship videos in the directory.` : ''}</p></section>
  ${hymnalSection}
  <section class="seo-section seo-verification"><h2>Verification &amp; licensing notes</h2><div class="seo-check-grid"><div><strong>Words evidence</strong><span>${escapeHtml(video.presentation)} — recorded from public YouTube uploader metadata.</span></div><div><strong>Playback checked</strong><span>Embed and availability verified on <time datetime="${video.checkedAt}">${checkedDateLabel}</time>.</span></div><div><strong>Church responsibility</strong><span>Worship Word Video embeds YouTube and never reproduces lyrics. Confirm words, theology and CCLI/PRS/PPL licences before use (<a href="/legal/">terms &amp; copyright</a>).</span></div></div></section>
  ${video.familySlug ? `<section class="seo-section"><h2>Compare ${escapeHtml(video.familyTitle ?? video.catalogueTitle)} across languages</h2><p>${familyPool.length > 1 ? `Compare ${familyPool.length.toLocaleString('en-GB')} playable versions across ${familyLanguageCount.toLocaleString('en-GB')} languages to pair English and multilingual worship smoothly.` : `Compare related multilingual versions of this familiar song.`}</p><p><a class="seo-text-link" href="/songs/${video.familySlug}/">Explore ${escapeHtml(video.familyTitle ?? video.catalogueTitle)} in other languages →</a></p></section>` : ''}
  ${sameLanguageAlternatives.length ? `<section class="seo-section"><h2>More ${escapeHtml(video.language)} worship videos in the finder</h2><ul class="seo-song-list">${songRows(sameLanguageAlternatives, video.language, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="${languagePath}">Browse all ${languagePool.length.toLocaleString('en-GB')} ${escapeHtml(video.language)} worship videos →</a></p></section>` : ''}
  <section class="seo-section"><h2>More verified worship watch pages</h2><div class="seo-video-grid">${related.map((item) => `<a class="seo-video-card" href="${item.path}"><img src="${item.thumbnailUrl}" width="480" height="360" loading="lazy" alt="${escapeHtml(`${item.catalogueTitle} (${item.language} worship video)`)}"><span><strong>${escapeHtml(item.catalogueTitle)}</strong><small>${escapeHtml(item.language)} · ${escapeHtml(item.channel)}</small></span></a>`).join('')}</div></section>`;
  return {
    path: video.path,
    title: videoPageTitle(video),
    description,
    body,
    openGraphType: 'video.other',
    socialImage: video.thumbnailUrl,
    socialImageAlt: video.videoTitle,
    socialImageWidth: 480,
    socialImageHeight: 360,
    videoEmbedUrl: embedUrl,
    schema: [
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl(video.path)}#page`,
        url: canonicalUrl(video.path),
        name: video.videoTitle,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        dateModified: video.checkedAt,
        primaryImageOfPage: { '@type': 'ImageObject', url: video.thumbnailUrl },
        mainEntity: { '@id': `${canonicalUrl(video.path)}#video` },
      },
      {
        '@type': 'VideoObject',
        '@id': `${canonicalUrl(video.path)}#video`,
        name: video.videoTitle,
        description,
        thumbnailUrl: [video.thumbnailUrl],
        uploadDate: video.uploadDate,
        duration: isoDuration(video.durationSeconds),
        embedUrl,
        url: canonicalUrl(video.path),
        ...(video.languageCode !== 'und' ? { inLanguage: video.languageCode } : {}),
        isFamilyFriendly: true,
        potentialAction: { '@type': 'WatchAction', target: canonicalUrl(video.path) },
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Featured videos', path: '/videos/' },
        { name: video.catalogueTitle, path: video.path },
      ]),
    ],
  };
}

interface FaqEntry {
  question: string;
  answer: string;
}

/**
 * Visible FAQ markup and FAQPage structured data are rendered from the same
 * entries, so the schema can never describe an answer the reader cannot see.
 */
function faqSection(entries: FaqEntry[]): string {
  const items = entries
    .map((entry) => `<div class="seo-faq-item"><h3>${escapeHtml(entry.question)}</h3><p>${escapeHtml(entry.answer)}</p></div>`)
    .join('');
  return `<section class="seo-section seo-faq"><h2>Common questions</h2>${items}</section>`;
}

function faqSchema(path: string, entries: FaqEntry[]): Record<string, unknown> {
  return {
    '@type': 'FAQPage',
    '@id': `${canonicalUrl(path)}#faq`,
    mainEntity: entries.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: { '@type': 'Answer', text: entry.answer },
    })),
  };
}

const GUIDE_FAQS: Record<string, FaqEntry[]> = {
  '/guides/worship-word-lyrics/': [
    {
      question: 'Is Worship Word Video free to use, and do I need an account?',
      answer: 'Worship Word Video is free to use and needs no account. Anyone can search and preview videos, build and save a named running order on their device, set tidy start and stop points, and open the separate church-screen window. There is no subscription or fee, and the optional charity donation link is never a condition of use. Videos play in YouTube’s own embedded player, so any adverts or restrictions come from YouTube and the uploader, not from this directory.',
    },
    {
      question: 'What does it mean when a video is labelled as having words indicated?',
      answer: 'On Worship Word Video, a words-indicated label means the uploader’s own title, description or the maintained metadata signalled that lyrics, words or subtitles appear on screen. It is a search shortcut rather than a human review: nobody has confirmed that every verse appears, that the spelling is correct, or that the wording suits your congregation. Watch each video right through before the service, and if it is not in English, ask someone who knows the language well to check it.',
    },
    {
      question: 'Does using Worship Word Video mean our church service is properly licensed?',
      answer: 'No. Finding a video through Worship Word Video says nothing about your church’s permissions. Copyright licensing for singing, projecting words, recording or live-streaming stays your church’s own responsibility, and a video being publicly visible on YouTube does not grant those permissions. Check what your service involves with the licensing bodies relevant to your country, such as CCLI, PRS or PPL in the UK, or take your own professional advice. This directory has no affiliation with them.',
    },
    {
      question: 'What happens if a worship video is removed or blocked before the service?',
      answer: 'Any linked video can disappear, because each one stays on YouTube under its uploader’s control and may be edited, made private, geo-blocked or deleted without notice. Worship Word Video stores only the link and public metadata, so there is no copy here to fall back on. Check your running order again shortly before the service, keep an alternative video for each song, and be ready to sing unaccompanied if a link fails.',
    },
    {
      question: 'Can I find worship songs with words in languages other than English?',
      answer: `Yes. Worship Word Video lists more than ${approximateTotal(UNIQUE_PLAYABLE_VIDEOS)} playable YouTube links across ${NAMED_LANGUAGE_COUNT} named languages, and you can search or filter by language as well as by song title, artist or hymn number. Listings show whether uploader information suggests native-language words, translated subtitles, English subtitles or a bilingual format. Those labels come from public metadata rather than any language review, so treat them as a starting point and have a fluent speaker check the words first.`,
    },
    {
      question: 'Why do some results say the language is not stated?',
      answer: 'Worship Word Video says the language is not stated when the uploader’s title, channel or writing system gave no dependable evidence of it, even though the wording pointed to words or subtitles on screen. The alternative would be to inherit the language of whichever search found the video, which can be wrong. Treat those entries as worth previewing rather than as faults, and confirm the language yourself before planning a service around one.',
    },
  ],
  '/guides/worship-videos-for-churches-without-musicians/': [
    {
      question: 'Can a church hold a worship service if it has no musicians?',
      answer: 'Yes. Congregations regularly sing to a YouTube worship video that supplies both the accompaniment and the words on screen, so no instrumentalist is needed. Worship Word Video is a free directory that points to public uploads whose wording indicates words or subtitles; it does not host recordings or reproduce lyrics, and that wording is not a fluent-language or theological review. Watch each upload right through yourself, and settle your own licensing position separately.',
    },
    {
      question: 'Do we still need a CCLI or PRS licence if we use YouTube worship videos instead of live musicians?',
      answer: 'Treat the requirement as unchanged: playing a recorded video instead of using live musicians does not remove a church’s own licensing duties. Permissions for public performance, copying, projection and any online stream remain the individual church’s responsibility, and depend on your country, venue and what the service involves. Worship Word Video is a directory of links and cannot make a service licensed. Confirm your position with CCLI, PRS, PPL or your own adviser.',
    },
    {
      question: 'What happens if a worship video is removed or blocked before Sunday?',
      answer: 'Plan for it, because it does happen. Videos found through a directory such as Worship Word Video stay on third-party YouTube channels, so an uploader can edit, restrict, make private, geo-block or delete one at any time, sometimes between a Thursday rehearsal and Sunday morning. Re-check every link shortly before the service, hold a second suitable video for each slot, and keep an unaccompanied song or a reading available as a fallback.',
    },
    {
      question: 'How do we get a congregation to sing along with a video instead of just watching it?',
      answer: 'Repetition and clear leadership do more than the technology. Keep to a short pool of songs the congregation already knows and return to them over several weeks, set the volume so voices are supported rather than covered, and say out loud that this is a song to join in with. Someone at the front, visibly singing, changes how a room responds to a worship video.',
    },
    {
      question: 'How many worship videos should we put in one service?',
      answer: 'Usually fewer than a live band would play; three or four songs is a manageable pattern, because a recording runs to a fixed length and cannot read the room or extend a chorus. In Worship Word Video, anyone can add optional start and stop points to shorten a long opening or a trailing end screen, although YouTube seeks to the nearest keyframe, so treat that timing as approximate. Leave a little silence between songs for prayer.',
    },
    {
      question: 'Can one volunteer run the whole thing on their own?',
      answer: 'Usually yes, because there is no band to rehearse or cue. One volunteer can assemble the running order in advance, then step to the next item when the moment comes. In Worship Word Video the dashboard and its Next control stay on the laptop, and the projection window it opens carries nothing but the player; saved services stay in that browser and need no account. Teach a second volunteer the same routine so no service depends on one person attending.',
    },
  ],
  '/guides/church-youtube-lyric-videos/': [
    {
      question: 'Is it legal to play YouTube worship lyric videos in a church service?',
      answer: 'It depends on your own church’s permissions and the platform’s terms, so it is a question for your church and its licensing bodies rather than one a directory can answer. Showing a video to a gathered congregation raises different questions from watching it privately at home, and recording or streaming raises further ones again. Worship Word Video only links to public YouTube uploads; it cannot make any service licensed.',
    },
    {
      question: 'How can I tell if a YouTube video actually shows the words on screen?',
      answer: 'The only reliable check is playing the exact upload yourself, from the first verse to the last. A title containing lyrics, with words or sing along tells you what the uploader chose to type, and it can be inaccurate, incomplete or true of only part of the song. On Worship Word Video the words on screen filter follows uploader wording and maintained catalogue metadata, not a fluent-speaker check of every line.',
    },
    {
      question: 'Which YouTube channel should we choose when a worship song has dozens of versions?',
      answer: 'Prefer an official artist, publisher, church or ministry channel where one exists, then compare arrangement, key and word presentation. A video being visible on YouTube does not prove the uploader holds the rights to it, and re-uploads are more likely to be blocked or taken down later. Keep the exact video link and channel name in your own order of service so the same upload can be found and rechecked.',
    },
    {
      question: 'What if a worship video is deleted or blocked before Sunday?',
      answer: 'Assume it can happen and choose a second option for every song. An uploader can delete a video, make it private, restrict it by country or switch embedding off without warning, so recheck each item a day or two before the service and again on the morning itself. A different upload, another arrangement or an unaccompanied version prevents a scramble as people arrive.',
    },
    {
      question: 'Can we use the same lyric video in our livestream or online service?',
      answer: 'Streaming is a separate question from showing a video in the room, and both sit with your church rather than with this directory. Recording or broadcasting a service that includes someone else’s video is normally treated separately from projecting it to a gathered congregation, and platforms may mute or block a stream automatically. Ask your licensing bodies and check the platform’s terms before publishing anything online.',
    },
    {
      question: 'How do we stop adverts interrupting a worship video during a service?',
      answer: 'There is no reliable way to guarantee advert-free playback, so plan around it rather than promise it. Adverts are decided by YouTube and the rights holders, not by a church or by a directory, and a video that played cleanly last month may carry one this week. Worship Word Video uses the official YouTube embed player, does not remove adverts and makes no advert-free claim, so preview on the day and keep an operator at the controls.',
    },
  ],
  '/guides/multilingual-worship/': [
    {
      question: 'How many languages should we use in one worship service?',
      answer: 'Most churches handle one or two languages beyond the main service language well. Depth matters more than breadth, so a single well-prepared item in an additional language usually serves people better than several partly-prepared ones. Fewer languages also means fewer screen changes for the AV volunteer, less unfamiliar pronunciation for anyone leading, and enough time to say briefly why the church is singing it.',
    },
    {
      question: 'Does Worship Word Video check that a video’s language and subtitle labels are correct?',
      answer: 'No. Language, region and presentation labels in Worship Word Video come from public uploader metadata such as the video title, channel and script, plus maintained catalogue records. They are discovery aids, not a linguistic, translation-quality or theological endorsement. Where the available wording does not support a language claim, the entry says the language is not stated. A fluent speaker and a trusted church leader should watch the exact video before public use.',
    },
    {
      question: 'What if nobody in our church speaks the language we want to include?',
      answer: 'Find someone to review it before the service rather than relying on a catalogue label. A neighbouring church, a denominational or mission network, a local community organisation, or the family of someone in the congregation can often watch a short worship video and comment on the visible words. Until a fluent speaker has watched that exact upload, it is safer to postpone the item than to project words nobody present can check.',
    },
    {
      question: 'Do we need extra permissions to sing or project a worship song in another language?',
      answer: 'Worship Word Video cannot answer that, and licensing is always your own church’s responsibility, whichever language is sung. The site is a free directory of public YouTube links, so finding a video here does not make a service licensed and does not cover singing, projection, recording or streaming permissions. Ask your own licence providers, such as CCLI, PRS or PPL, about the specific song, translation and arrangement you plan to use.',
    },
    {
      question: 'Which languages have the most worship videos with words on screen?',
      answer: `Portuguese, Tamil, Hindi, Arabic, Burmese, Spanish, Indonesian and Tagalog/Filipino are currently among the largest collections in Worship Word Video, and ${DEEP_LANGUAGE_COUNT} named languages each hold at least five hundred playable links, within ${NAMED_LANGUAGE_COUNT} named languages overall. Depth varies a great deal. Country names are also not languages, so a request for Nigerian or Indian worship needs narrowing to something specific such as Yoruba, Telugu or Malayalam.`,
    },
    {
      question: 'What should we do if a multilingual video disappears before the Sunday we planned to use it?',
      answer: 'Plan a second option for every multilingual item and check each link again shortly before the service. Videos belong to their YouTube uploaders, who can edit, restrict, make private, geo-block or delete them at any time, and embedding can be switched off, so no external link can be promised for a future date. Keep the alternative in the same saved service plan, then preview the whole running order on the church equipment.',
    },
  ],
  '/guides/second-screen-church-projection/': [
    {
      question: 'How do I project a YouTube worship video without the congregation seeing my browser tabs?',
      answer: 'Open the dedicated church-screen window and leave the operator dashboard on the laptop. Worship Word Video’s projection window carries only the YouTube player plus a small caption naming the song and any trim times; no search box, catalogue or playlist appears on it. The transport buttons remain with the operator, and the two windows keep in step, so choosing the next item changes the church screen and nothing else.',
    },
    {
      question: 'Do I need a second monitor to use a worship video playlist in church?',
      answer: 'No, though a second display gives a cleaner result. On a single screen you can still work through the playlist and use the player’s own full-screen control, but you will be swapping between the video and the controls, and the congregation may glimpse the browser. In browsers that can report connected displays, Worship Word Video says so when it finds only one rather than leaving a window nobody can see. An extended projector, television or spare monitor is preferable.',
    },
    {
      question: 'Will adverts appear on the church screen during worship?',
      answer: 'They can. Videos play through YouTube’s own embedded player, so any advertising, banner or end screen the uploader or platform includes may appear, and Worship Word Video does not block or remove it. Preview each video shortly before the service, note where interruptions occur, and be ready to move on using the operator controls. Uploads can change between rehearsal and Sunday, so check again on the day.',
    },
    {
      question: 'Do we need a licence to project YouTube worship videos in a church service?',
      answer: 'That is your church’s own decision and responsibility, and this directory cannot answer it for you. Public performance, projection, recording and livestreaming of worship songs can each involve separate permissions such as CCLI, PPL or PRS, depending on your country and how the material is used. Worship Word Video only points to publicly available YouTube uploads, grants no permission of any kind, and has no affiliation with CCLI or any licensing body. Ask your denomination or the licensing body directly.',
    },
    {
      question: 'What happens if the internet drops or a video disappears during the service?',
      answer: 'Playback stops or stalls, because the video streams from YouTube and Worship Word Video never stores a copy. A third-party upload can also be made private, geo-blocked, edited or removed without notice, so a link that worked at rehearsal may not work on Sunday. Plan a fallback you control: a word sheet your church is licensed to use, a second video you have watched through yourself, or a spoken introduction while the operator moves on.',
    },
    {
      question: 'Why did nothing appear on the projector when I opened the church screen?',
      answer: 'Worship Word Video opens the church screen as a separate browser window, so the usual causes are a blocked pop-up or a window the browser could not place on the second display. Allow pop-ups for the site in the operator’s desktop browser, then reopen the church screen. If the clean window lands on the laptop instead of the projector, grant window-management access when prompted, or drag the window across and choose Full screen there.',
    },
  ],
  '/guides/review-multilingual-worship-videos/': [
    {
      question: 'How long does it take to review one multilingual worship video?',
      answer: 'Allow the full running time of the video plus a few minutes for notes, so a four-minute song usually takes about ten minutes from start to finish. Skipping through is where mistakes happen, because a spoken introduction, a mistimed subtitle or an unexpected closing screen only shows itself on a complete watch. Stop while your concentration is still fresh rather than working quickly through a long list in one sitting.',
    },
    {
      question: 'Nobody in our church speaks the language, so how can we still get a video checked?',
      answer: 'Look outside your own congregation for a fluent speaker willing to watch the worship video once. A neighbouring church, a diaspora fellowship, a hospital or university chaplaincy, a mission partner or a denominational language network can often help. Give them the exact link and a short list of what you need judged. If nobody is available, treat the entry as unreviewed and consider a version that carries English subtitles alongside the sung language.',
    },
    {
      question: 'What should I do if the subtitles do not match what is being sung?',
      answer: `Email ${PUBLIC_CONTACT_EMAIL}, the correction and content-report route for Worship Word Video, giving the catalogue page and the YouTube link. Describe the mismatch in your own words rather than pasting the text shown on screen. Say whether the problem is timing, spelling, a loose paraphrase or an entirely different song. Entries that turn out to be wrongly labelled can be relabelled, corrected or removed from public results.`,
    },
    {
      question: 'Once a fluent speaker has reviewed a video, can we rely on it indefinitely?',
      answer: 'Treat it as a snapshot rather than a standing guarantee. Uploaders can re-edit a video, replace the subtitle track, restrict it by country, switch it to private or delete it, and none of that produces any warning to a directory that merely links to it. Open and watch the exact link again shortly before any service that depends on it, and keep a second option ready.',
    },
    {
      question: 'Can we use a multilingual worship video in a service before a fluent speaker has reviewed it?',
      answer: 'That decision belongs to the church rather than to a directory, and a practical middle path is to preview the exact upload with a fluent speaker present even when no formal written review ever happens. Catalogue labels are drawn from public uploader wording and cautious inference, so they indicate what to expect rather than confirm it, and they are not a translation or theological endorsement. Permissions for singing, projecting or streaming remain the church’s own responsibility.',
    },
    {
      question: 'What is the difference between native-language words and translated subtitles on screen?',
      answer: 'The format labels used in the Worship Word Video catalogue describe what is sung alongside what appears on screen. Native-language words means the on-screen text is in the same language as the singing, which suits a congregation reading and singing together. Translated subtitles means the sung language and the written text differ, so people follow the meaning rather than sing from it. Separate labels cover a native vocal with English subtitles and bilingual versions.',
    },
  ],
  '/guides/christmas-carols-and-worship-lyric-videos/': [
    {
      question: 'Can we run a church Christmas carol service using YouTube lyric videos without an organist?',
      answer: 'Yes. Many smaller churches, care-home services, schools and midweek carol gatherings sing traditional Christmas carols and modern nativity worship songs using YouTube videos that show the words on screen. Preview each upload from start to finish to confirm verse order, key, tempo and readable lettering, and confirm your church’s own music and projection licences.',
    },
    {
      question: 'Which Christmas carols with lyrics are easiest for a mixed congregation to sing along with?',
      answer: 'Steady choir, organ or clear acoustic lyric versions of well-known carols — such as O Come All Ye Faithful, Hark! The Herald Angels Sing, Silent Night, Joy to the World and O Little Town of Bethlehem — work well when verses match familiar hymn books. Check the verse order before printing orders of service or projecting words.',
    },
    {
      question: 'How do we avoid YouTube sidebars or notifications showing on the church screen at Christmas?',
      answer: 'Build your carol order in Worship Word Video’s free service planner, set tidy start and stop times to skip spoken intros or end screens, connect your projector in Extend mode, and open the clean second-screen presentation window so the congregation sees only the carol video.',
    },
  ],
  '/guides/easter-hymns-and-worship-lyric-videos/': [
    {
      question: 'Where can churches without musicians find Easter hymns and Good Friday lyric videos?',
      answer: 'Worship Word Video indexes playable Easter, Lent and Holy Week YouTube lyric videos across traditional hymns and contemporary worship songs — including In Christ Alone, Living Hope, When I Survey the Wondrous Cross, Christ the Lord Is Risen Today and Thine Be the Glory — with no account required.',
    },
    {
      question: 'Should we choose different arrangements for Good Friday and Easter Sunday?',
      answer: 'Usually yes. Reflective piano, acoustic or choral hymn settings tend to suit Palm Sunday, Maundy Thursday and Good Friday, while brighter congregational organ, choir or contemporary lyric videos fit Easter Sunday celebrations. Preview the audio level and pace on your church speakers in advance.',
    },
    {
      question: 'Can we include Easter worship songs in other languages for an international congregation?',
      answer: 'Yes. Use the Songs across languages hub to compare familiar Easter songs such as Living Hope, In Christ Alone and Amazing Grace in multiple languages, or filter by English subtitles and bilingual formats so everyone in the room can understand the words.',
    },
  ],
  '/guides/free-church-worship-playlist-maker/': [
    {
      question: 'Do we need a paid subscription like ProPresenter or EasyWorship just to play worship lyric videos?',
      answer: 'Not if your church mainly needs to search YouTube worship lyric videos, arrange a Sunday running order, trim start and stop times and project cleanly onto a second screen. Worship Word Video provides those tools free in any modern browser with no subscription or account.',
    },
    {
      question: 'Where are our saved church service playlists stored?',
      answer: 'Service playlists are saved directly in browser storage on the laptop or device you plan on, so no account or login is required. Keep a written note of your chosen song links as a backup in case you switch laptops or clear browser data.',
    },
    {
      question: 'Does a free worship playlist tool replace a CCLI or PRS church licence?',
      answer: 'No. Worship Word Video is a free search and playlist-planning directory pointing to public YouTube uploads. Confirming music, performance, projection, recording and streaming permissions (such as CCLI, PRS or PPL) always remains each church’s own responsibility.',
    },
  ],
  '/guides/free-propresenter-alternative-for-small-churches/': [
    {
      question: 'Can Worship Word Video replace ProPresenter or EasyWorship in a small church?',
      answer: 'If your church has no live band and mainly needs to search playable worship lyric videos, arrange a Sunday running order, trim intros/outros and project cleanly onto a second screen without YouTube clutter, yes — Worship Word Video does that free in any browser with no installation or subscription. Churches with live worship bands who need custom multi-layer slides, stage confidence monitors or Scripture-slide decks may still prefer ProPresenter, EasyWorship or FreeShow.',
    },
    {
      question: 'Does Worship Word Video require installing software or creating a church account?',
      answer: 'No. Everything runs directly in Chrome, Edge, Safari or Firefox on your church laptop. Service plans and start/stop trim times are saved locally in your browser so volunteers can start immediately with zero login.',
    },
    {
      question: 'How does second-screen projection work without paid church presentation software?',
      answer: 'Plug your church projector or TV into your laptop in Extend mode, add songs to your service plan in one click, and press Present from start or Send to screen. Your congregation sees only the clean full-screen video while your running order and Next button stay private on your laptop.',
    },
  ],
  '/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/': [
    {
      question: 'What kind of hymn videos work best for care homes and dementia-friendly worship?',
      answer: 'Traditional, unhurried hymns with large, high-contrast lyrics on a calm background work best — especially familiar classics like Abide with Me, Amazing Grace, The Lord’s My Shepherd, All Things Bright and Beautiful and How Great Thou Art. Avoid fast camera cuts, flashing backgrounds or busy modern concert lighting.',
    },
    {
      question: 'Can care-home chaplains and activity coordinators save a reusable hymn playlist?',
      answer: 'Yes. Tap + on any hymn in Worship Word Video to build a named service playlist (for example, "Tuesday Care Home Hymns") saved on your laptop or tablet with no account needed, and trim any long spoken intros so singing starts smoothly.',
    },
    {
      question: 'Do care-home services still need to check music permissions?',
      answer: 'Yes. Worship Word Video is a free search and planning directory pointing to public YouTube uploads. Care homes and visiting chaplains should check any local PRS/PPL, CCLI or venue licensing requirements for public playback.',
    },
  ],
  '/guides/lent-and-holy-week-worship-lyric-videos/': [
    {
      question: 'Which worship lyric videos fit Ash Wednesday, Lent and Good Friday services?',
      answer: 'Reflective, unhurried hymns and cross-centred songs work especially well across Lent and Holy Week — including When I Survey the Wondrous Cross, There Is a Green Hill Far Away, My Song Is Love Unknown, Before the Throne of God Above and In Christ Alone.',
    },
    {
      question: 'How can small churches without an organist plan all of Holy Week in advance?',
      answer: 'Create separate named service plans in Worship Word Video for Palm Sunday, Maundy Thursday, Good Friday and Easter Sunday. Each plan saves locally on your laptop so volunteers can preview every verse, set tidy start/stop times and rehearse transitions days ahead.',
    },
    {
      question: 'Can we find Lent and Holy Week hymns by hymn-book number?',
      answer: 'Yes. Browse Worship Word Video’s 11 indexed church hymn books — including Ancient & Modern, Singing the Faith, Mission Praise and Songs of Fellowship — or search by hymn number directly from the homepage.',
    },
  ],
};

const WALKTHROUGH_VIDEO_SECTION = `<section class="seo-section"><h2>2-minute walkthrough: Worship Word Video in action</h2><p>Watch how Pastor Stephen Norcross uses Worship Word Video to search 73,000+ lyric videos, build a Sunday queue, and project cleanly onto a second church screen with no musicians or paid software required.</p><div class="seo-video-frame"><iframe src="https://www.youtube-nocookie.com/embed/UXrDVjIyy8k" title="Free Way to Project Worship Lyric Videos on a Second Screen in Church (No ProPresenter)" width="1280" height="720" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div><p style="margin-top:12px"><a class="seo-text-link" href="https://youtu.be/UXrDVjIyy8k" target="_blank" rel="noopener noreferrer">Watch on YouTube (@worshipwordvideo) →</a></p></section>`;

const HYMNALS_VIDEO_SECTION = `<section class="seo-section"><h2>1-minute guide: 11 hymn books for churches without musicians</h2><p>See how churches without an organist, pianist, or worship band can browse 11 numbered hymn books and ready-made funeral, wedding, and communion collections completely free.</p><div class="seo-video-frame"><iframe src="https://www.youtube-nocookie.com/embed/6JU8Xw1WAGI" title="Free Worship Lyric Videos for Churches Without Musicians (11 Numbered Hymn Books)" width="1280" height="720" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div><p style="margin-top:12px"><a class="seo-text-link" href="https://youtu.be/6JU8Xw1WAGI" target="_blank" rel="noopener noreferrer">Watch on YouTube (@worshipwordvideo) →</a></p></section>`;

const MULTILINGUAL_VIDEO_SECTION = `<section class="seo-section"><h2>1-minute guide: worship songs with English subtitles in 105+ languages</h2><p>Watch how multicultural and international churches use Worship Word Video to sing together across 105+ languages with English subtitles right on screen.</p><div class="seo-video-frame"><iframe src="https://www.youtube-nocookie.com/embed/M2FVnxAGwoc" title="Free Worship Songs with Lyrics &amp; English Subtitles in 105+ Languages (Multilingual Churches)" width="1280" height="720" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div><p style="margin-top:12px"><a class="seo-text-link" href="https://youtu.be/M2FVnxAGwoc" target="_blank" rel="noopener noreferrer">Watch on YouTube (@worshipwordvideo) →</a></p></section>`;

function walkthroughVideoSchema(pagePath: string, videoId = 'UXrDVjIyy8k'): Record<string, unknown> {
  const catalog: Record<string, { name: string; description: string; duration: string; uploadDate: string }> = {
    UXrDVjIyy8k: {
      name: 'Free Way to Project Worship Lyric Videos on a Second Screen in Church (No ProPresenter)',
      description: '2-minute walkthrough showing how churches without musicians or paid projection software can search 73,000+ worship lyric videos across 105+ languages and 11 hymn books and project them cleanly onto a second screen.',
      duration: 'PT1M59S',
      uploadDate: '2026-12-12T18:58:00Z',
    },
    '6JU8Xw1WAGI': {
      name: 'Free Worship Lyric Videos for Churches Without Musicians (11 Numbered Hymn Books)',
      description: '1-minute guide to browsing 11 numbered church hymn books — including Ancient & Modern, Songs of Fellowship, and Mission Praise — plus funeral, wedding, and communion collections for churches without musicians.',
      duration: 'PT1M17S',
      uploadDate: '2026-12-12T20:31:00Z',
    },
    M2FVnxAGwoc: {
      name: 'Free Worship Songs with Lyrics & English Subtitles in 105+ Languages (Multilingual Churches)',
      description: '1-minute walkthrough showing how international and bilingual churches can find worship lyric videos with English subtitles across 105+ languages completely free.',
      duration: 'PT1M19S',
      uploadDate: '2026-12-12T20:34:00Z',
    },
  };
  const meta = catalog[videoId] ?? catalog.UXrDVjIyy8k;
  return {
    '@type': 'VideoObject',
    '@id': `${SITE}${pagePath}#walkthrough-video-${videoId}`,
    name: meta.name,
    description: meta.description,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    uploadDate: meta.uploadDate,
    duration: meta.duration,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    contentUrl: `https://www.youtube.com/watch?v=${videoId}`,
    publisher: { '@id': `${SITE}/#organization` },
  };
}

const GUIDE_PAGE_DEFINITIONS: SeoPage[] = [
  {
    path: '/guides/worship-word-lyrics/',
    title: 'Worship Word Lyrics Videos for Churches | Free Finder',
    description: 'Find worship word lyrics videos, hymns with lyrics and multilingual worship songs with subtitles for church services, playlists and projection.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Worship word lyrics</span></nav><article class="seo-hero"><p class="seo-eyebrow">Church worship video finder</p><h1>Find worship word lyrics videos for church services</h1><p class="seo-lead">Search public YouTube worship videos that show the words people need to sing. The catalogue brings together English worship songs, traditional hymns and multilingual videos with on-screen lyrics or subtitles, without copying or republishing the lyrics.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Search worship videos</a><a class="seo-button seo-button--quiet" href="/languages/english/">Browse English worship videos</a></div></article><section class="seo-section"><h2>What are worship word lyrics videos?</h2><p>Church leaders use several names for the same practical resource: worship lyric videos, worship songs with words, YouTube worship videos with lyrics and church sing-along videos. Worship Word Video helps people find the original public uploads and compare whether an uploader identifies on-screen words, native-language lyrics, English subtitles or a bilingual presentation.</p><p>This is especially useful for churches without musicians every week, small congregations and service leaders who would otherwise spend hours opening unrelated YouTube results.</p></section><section class="seo-section"><h2>Search by song, hymn, language or worship style</h2><div class="seo-card-grid"><a class="seo-card" href="/arrangements/contemporary-worship/"><strong>Contemporary worship lyric videos</strong><span>Modern worship songs and familiar church music with words.</span></a><a class="seo-card" href="/arrangements/traditional-hymn/"><strong>Traditional hymns with lyrics</strong><span>Classic hymn videos prepared for congregational singing.</span></a><a class="seo-card" href="/arrangements/gospel/"><strong>Gospel worship videos</strong><span>Gospel praise and worship arrangements with words indicated.</span></a><a class="seo-card" href="/languages/"><strong>Multilingual worship songs</strong><span>Native words, English translations, subtitles and bilingual formats.</span></a></div></section><section class="seo-section"><h2>Prepare the video for a church service</h2><ol><li>Search the song title, artist, hymn number or language.</li><li>Preview the exact YouTube upload and check every visible word, verse and subtitle.</li><li>Choose an arrangement, key and tempo that your congregation can sing.</li><li>Place videos in a saved service order and set clean start or stop points; no account is required.</li><li>Use the separate projection screen so the congregation sees the video while the operator keeps the controls.</li></ol><p><a class="seo-text-link" href="/guides/church-youtube-lyric-videos/">Read the accuracy, suitability and church-licensing checklist →</a></p></section><section class="seo-section"><h2>English and multilingual worship</h2><p>The finder supports English-speaking churches as well as international congregations and churches where English is a second language. Presentation labels help distinguish native-language vocals with native words, English vocals with translated subtitles, native vocals with English subtitles and bilingual versions where the public uploader information supports that description.</p><p>Always ask a fluent speaker or trusted church leader to review translated words and theology before public use. A catalogue label helps narrow the search; it is not a linguistic or theological endorsement.</p><p><a class="seo-text-link" href="/guides/multilingual-worship/">Plan a clear, welcoming multilingual service →</a></p></section><section class="seo-section"><h2>Copyright and video availability</h2><p>Worship Word Video is a search and playlist-planning directory. It does not host recordings, download videos or reproduce song lyrics. Videos remain on YouTube and may be changed, restricted or removed by their uploaders. Churches should preview each video and confirm the music, words, performance, projection and streaming permissions needed for their own service.</p></section>`,
    schema: [
      {
        '@type': 'Article',
        '@id': `${SITE}/guides/worship-word-lyrics/#article`,
        headline: 'Find worship word lyrics videos for church services',
        description: 'A practical guide to finding worship lyric videos, hymns with lyrics and multilingual worship songs with subtitles for church services.',
        mainEntityOfPage: `${SITE}/guides/worship-word-lyrics/`,
        datePublished: '2026-08-19',
        dateModified: LAST_MODIFIED,
        image: `${SITE}/og-cover.png`,
        author: { '@id': `${SITE}/#organization` },
        publisher: { '@id': `${SITE}/#organization` },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE}/guides/` },
          { '@type': 'ListItem', position: 3, name: 'Worship word lyrics', item: `${SITE}/guides/worship-word-lyrics/` },
        ],
      },
    ],
  },
  {
    path: '/guides/worship-videos-for-churches-without-musicians/',
    title: 'Worship Videos for Churches Without Musicians | Guide',
    description: 'A practical guide to finding worship lyric videos, building a service playlist and projecting words when a church has no musicians available.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Churches without musicians</span></nav><article class="seo-hero"><p class="seo-eyebrow">Practical help for local churches</p><h1>Worship videos for churches without musicians</h1><p class="seo-lead">A small church, midweek gathering or occasional service can still help people sing together when no pianist, organist or worship band is available. A carefully checked worship lyric video provides the music and the words in one simple resource.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Find a worship video</a><a class="seo-button seo-button--quiet" href="/guides/worship-word-lyrics/">Worship lyrics guide</a></div></article>${WALKTHROUGH_VIDEO_SECTION}<section class="seo-section"><h2>A simple service workflow</h2><ol><li>Choose familiar songs that fit the congregation, theme and season.</li><li>Find videos with clear on-screen words and an arrangement people can comfortably sing.</li><li>Watch every video completely, checking spelling, verse order, theology, audio and distracting introductions.</li><li>Create a named service playlist, place songs in running order and set any useful start or stop points.</li><li>Connect the church display in extended-screen mode and rehearse the complete service.</li></ol></section><section class="seo-section"><h2>Choose congregational versions</h2><p>A polished performance video is not always easy for a congregation to follow. Prefer a steady tempo, singable key, clear lead vocal and predictable structure. Look for uploader wording such as “official lyric video”, “with lyrics”, “with words”, “karaoke” or “sing along”, but treat these as clues rather than guarantees.</p><div class="seo-card-grid"><a class="seo-card" href="/formats/english-worship-videos-with-lyrics/"><strong>English worship videos with lyrics</strong><span>English vocals and on-screen English words.</span></a><a class="seo-card" href="/arrangements/traditional-hymn/"><strong>Traditional hymns with words</strong><span>Familiar hymns and congregational arrangements.</span></a><a class="seo-card" href="/seasons/"><strong>Church-season worship</strong><span>Advent, Christmas, Lent, Easter and more.</span></a></div></section><section class="seo-section"><h2>Make projection reliable</h2><p>Use the separate church-screen window so the congregation sees only the video while the operator keeps the playlist controls. Turn off notifications, connect power and sound, use wired internet where practical and test autoplay behaviour. Keep a simple backup because a third-party YouTube upload can be changed or removed.</p><p><a class="seo-text-link" href="/guides/second-screen-church-projection/">Follow the second-screen projection guide →</a></p></section><section class="seo-section"><h2>Words, copyright and permissions</h2><p>Worship Word Video links to public YouTube uploads; it does not copy song lyrics or host recordings. The presence of a video on YouTube does not by itself grant every permission a church may need. Confirm the music, performance, projection, recording and streaming licences relevant to your country and service.</p><p><a class="seo-text-link" href="/guides/church-youtube-lyric-videos/">Use the complete video-selection and licensing checklist →</a></p></section>`,
    schema: [
      {
        '@type': 'Article',
        '@id': `${SITE}/guides/worship-videos-for-churches-without-musicians/#article`,
        headline: 'Worship videos for churches without musicians',
        description: 'A practical workflow for finding, checking, arranging and projecting worship lyric videos when a church has no musicians available.',
        mainEntityOfPage: `${SITE}/guides/worship-videos-for-churches-without-musicians/`,
        datePublished: '2026-08-19',
        dateModified: LAST_MODIFIED,
        image: `${SITE}/og-cover.png`,
        author: { '@id': `${SITE}/#organization` },
        publisher: { '@id': `${SITE}/#organization` },
      },
      walkthroughVideoSchema('/guides/worship-videos-for-churches-without-musicians/'),
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Guides', path: '/guides/' },
        { name: 'Churches without musicians', path: '/guides/worship-videos-for-churches-without-musicians/' },
      ]),
    ],
  },
  {
    path: '/guides/church-youtube-lyric-videos/',
    title: 'How to Choose YouTube Lyric Videos for Church Worship',
    description: 'A practical checklist for choosing clear, suitable and legally responsible YouTube worship videos with words for a church service.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Choosing word videos</span></nav><article class="seo-hero"><p class="seo-eyebrow">Practical church guide</p><h1>How to choose YouTube lyric videos for church worship</h1><p class="seo-lead">A clear on-screen-words video can help a congregation sing, but the title “lyrics” alone does not guarantee accuracy, suitability or permission for public use.</p><a class="seo-button" href="/#main-content">Open the free video finder</a></article><section class="seo-section"><h2>A five-point preview check</h2><ol><li><strong>Words:</strong> watch the whole video and check spelling, verse order and theological suitability.</li><li><strong>Audio:</strong> confirm the key, tempo, arrangement and recording quality work for congregational singing.</li><li><strong>Presentation:</strong> look for readable contrast, sensible timing and no distracting introductions, adverts or end screens.</li><li><strong>Language:</strong> for translations, ask a fluent speaker or trusted church leader to review both meaning and theology.</li><li><strong>Permissions:</strong> confirm the licences and permissions appropriate to your church, country, stream and venue.</li></ol></section><section class="seo-section"><h2>Prepare a clean service playlist</h2><p>Add chosen videos in service order. Use the start and stop fields to remove silence or spoken sections, then rehearse the whole sequence on the actual church internet connection and projection equipment. YouTube timing starts near a video keyframe, so allow a small margin rather than relying on frame-perfect cuts.</p><p>Keep a backup plan. Third-party uploads can be removed, made private, geo-blocked or interrupted by platform changes.</p></section><section class="seo-section"><h2>What Worship Word Video does</h2><p>The finder indexes public YouTube links and useful metadata; it does not host recordings or reproduce song lyrics. It provides search, playlist planning, timing and a clean second-screen projection window. The church remains responsible for previewing content and meeting its licensing duties.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/church-youtube-lyric-videos/#article`, headline: 'How to choose YouTube lyric videos for church worship', mainEntityOfPage: `${SITE}/guides/church-youtube-lyric-videos/`, datePublished: '2026-08-09', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Choosing word videos', path: '/guides/church-youtube-lyric-videos/' }]),
    ],
  },
  {
    path: '/guides/multilingual-worship/',
    title: 'Planning Multilingual Worship with Lyrics and Subtitles',
    description: 'Practical guidance for finding, checking and presenting worship songs in Farsi, Urdu, Portuguese, African and other languages.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Multilingual worship</span></nav><article class="seo-hero"><p class="seo-eyebrow">Inclusive worship guide</p><h1>Planning multilingual worship with lyrics and subtitles</h1><p class="seo-lead">Multilingual worship is strongest when people can understand what they hear, read and sing—not simply when another language appears on screen.</p><a class="seo-button" href="/languages/">Explore language collections</a></article>${MULTILINGUAL_VIDEO_SECTION}<section class="seo-section"><h2>Choose the right presentation format</h2><p>An English vocal with translated subtitles helps readers follow meaning while hearing a familiar recording. A native-language vocal with English subtitles helps an English-speaking congregation understand a local-language performance. Native vocals with native words support confident singing for fluent speakers. Bilingual videos can help a mixed congregation participate together.</p><p>Worship Word Video labels these formats separately where uploader metadata supports the distinction, so leaders can filter before previewing.</p></section><section class="seo-section"><h2>Review with people, not just software</h2><ol><li>Ask a fluent speaker to verify the visible words and natural phrasing.</li><li>Ask a trusted church leader to review theology and cultural context.</li><li>Check whether the song is a translation, adaptation or different composition with a similar title.</li><li>Rehearse transitions and explain unfamiliar language briefly and respectfully.</li></ol></section><section class="seo-section"><h2>Make participation easy</h2><p>Introduce one clear congregational response, chorus or repeated line rather than overwhelming people. Use readable subtitles, explain which language will be sung and make the English meaning available where helpful. Preview the exact video because public metadata can be incomplete or mistaken.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/multilingual-worship/#article`, headline: 'Planning multilingual worship with lyrics and subtitles', mainEntityOfPage: `${SITE}/guides/multilingual-worship/`, datePublished: '2026-08-09', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      walkthroughVideoSchema('/guides/multilingual-worship/', 'M2FVnxAGwoc'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Multilingual worship', path: '/guides/multilingual-worship/' }]),
    ],
  },
  {
    path: '/guides/second-screen-church-projection/',
    title: 'Project YouTube Worship Lyrics on a Second Screen in Church',
    description: 'Free step-by-step guide to projecting YouTube worship lyric videos on a church projector or TV in Extend mode — keeping controls private with no ProPresenter.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Second-screen projection</span></nav><article class="seo-hero"><p class="seo-eyebrow">Free church projection guide</p><h1>How to project YouTube worship lyrics on a second screen in church</h1><p class="seo-lead">Launch full-screen worship lyric videos straight onto your church projector or TV — with zero YouTube sidebars, no browser tabs, and no paid software — while keeping a private companion controller on your laptop.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Build a free service playlist</a><a class="seo-button seo-button--quiet" href="/guides/free-propresenter-alternative-for-small-churches/">Free ProPresenter alternative</a></div></article>${WALKTHROUGH_VIDEO_SECTION}<section class="seo-section"><h2>4-step setup (Windows &amp; Mac)</h2><ol><li><strong>Extend your display:</strong> Connect your HDMI cable to the church projector or TV and choose <strong>Extend</strong> (not Mirror/Duplicate) in Windows Display Settings (<code>Win + P</code>) or macOS Displays.</li><li><strong>Queue &amp; trim your songs:</strong> Tap <strong>+</strong> on any song in Worship Word Video to build your Sunday running order in one click, and trim off any chatty intros or loud endings.</li><li><strong>Launch the clean church screen:</strong> Click <strong>Present from start</strong> (or <strong>Send to screen</strong> on any single video). Worship Word Video launches full-screen directly on your external display while keeping a private companion controller on your laptop.</li><li><strong>Fallback window:</strong> If your browser does not support automatic multi-screen placement, drag the clean church-screen window onto the projector and press full screen.</li></ol></section><section class="seo-section"><h2>Why churches use this instead of mirroring YouTube</h2><div class="seo-card-grid"><div class="seo-card"><strong>Zero YouTube clutter</strong><span>No recommended videos, comment panels, browser tabs or laptop pop-ups on the church screen.</span></div><div class="seo-card"><strong>Private laptop controls</strong><span>Previous, Restart, Next, Blank Screen and Stop stay strictly on the operator’s screen.</span></div><div class="seo-card"><strong>£0 and zero install</strong><span>Runs in Chrome, Edge or Safari on any church laptop — no ProPresenter or EasyWorship subscription.</span></div></div></section><section class="seo-section"><h2>Before Sunday morning</h2><p>Test sound routing, HDMI resolution, Wi-Fi, autoplay behaviour and every video in your running order. Keep the laptop plugged into mains power, turn on Do Not Disturb, and use a wired Ethernet cable where available. Keep <strong>Auto-next</strong> off (the default) so the operator always controls pauses for prayers and readings.</p></section>`,
    schema: [
      { '@type': 'HowTo', '@id': `${SITE}/guides/second-screen-church-projection/#howto`, name: 'How to project YouTube worship lyrics on a second screen in church', description: 'Launch full-screen worship lyric videos on an external church projector while keeping a private companion controller on your laptop — free with no software to install.', image: `${SITE}/og-cover.png`, step: ['Connect HDMI and set Windows/Mac display to Extend mode', 'Add worship lyric videos to your service plan in one click and trim intros/outros', 'Click Present from start or Send to screen to launch the clean external display', 'Control Previous, Next, Restart, Blank Screen and Stop privately from the laptop'].map((text, index) => ({ '@type': 'HowToStep', position: index + 1, text })) },
      walkthroughVideoSchema('/guides/second-screen-church-projection/'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Second-screen projection', path: '/guides/second-screen-church-projection/' }]),
    ],
  },
  {
    path: '/guides/review-multilingual-worship-videos/',
    title: 'Help Review Multilingual Worship Videos | Churches',
    description: 'A careful review process for fluent speakers and church leaders checking multilingual worship videos, translations, subtitles and catalogue labels.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Language review</span></nav><article class="seo-hero"><p class="seo-eyebrow">Catalogue quality</p><h1>Help review multilingual worship videos</h1><p class="seo-lead">Automated checks can confirm a public video link and read uploader metadata, but only people can judge whether the language, translation, theology and cultural context are suitable for worship.</p><div class="seo-actions"><a class="seo-button" href="/languages/">Choose a language collection</a><a class="seo-button seo-button--quiet" href="mailto:${PUBLIC_CONTACT_EMAIL}?subject=Worship%20Word%20Video%20language%20review">Volunteer to review</a></div></article><section class="seo-section"><h2>Who should review?</h2><p>A useful review normally combines a fluent or native speaker with a trusted church or worship leader. Fluency helps with spelling, natural phrasing and subtitle meaning; church experience helps with theology, denominational context and whether the arrangement is practical for congregational singing.</p></section><section class="seo-section"><h2>A clear review checklist</h2><ol><li>Record the exact Worship Word Video page and YouTube URL so the correct upload is reviewed.</li><li>Watch the complete video, including introductions, spoken sections and ending screens.</li><li>Identify the sung language and the language of any visible words or subtitles separately.</li><li>Check whether it is a translation of the familiar song, an adaptation, or a different song with a similar title.</li><li>Check spelling, meaning, verse order, theology, readable timing, sound quality and suitability for congregational singing.</li><li>Report any concern without copying full copyrighted lyrics into the message.</li></ol></section><section class="seo-section"><h2>How review credits will work</h2><p>A reviewer can choose whether to be credited by name, church or organisation. No credit will be published without permission. A review describes the exact video and date checked; it does not guarantee that a third-party upload will remain unchanged or available.</p><p><a class="seo-text-link" href="mailto:${PUBLIC_CONTACT_EMAIL}?subject=Worship%20Word%20Video%20language%20review">Contact Worship Word Video about a language review →</a></p></section><section class="seo-section seo-help"><h2>What the catalogue currently means</h2><p>“Words indicated” means public uploader wording or maintained catalogue metadata signals lyrics, words or subtitles. It is not the same as a fluent-language review. Churches should continue to preview every exact upload before public use and confirm their own music, projection and streaming permissions.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/review-multilingual-worship-videos/#article`, headline: 'Help review multilingual worship videos', description: 'A practical review process for fluent speakers and church leaders checking multilingual worship videos.', mainEntityOfPage: `${SITE}/guides/review-multilingual-worship-videos/`, datePublished: '2026-08-19', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Language review', path: '/guides/review-multilingual-worship-videos/' }]),
    ],
  },
  {
    path: '/guides/christmas-carols-and-worship-lyric-videos/',
    title: 'Christmas Carols & Worship Lyric Videos for Church Services',
    description: 'Free Christmas carols and worship lyric videos with words on screen for church carol services, nativities and small congregations without musicians.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Christmas carols</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Seasonal church worship guide</p><h1>Christmas carols and worship lyric videos for church</h1><p class="seo-lead">Planning a carol service, nativity, Christingle or Christmas morning gathering without an organist or worship band? Use clear YouTube carol lyric videos with a clean second-screen playlist so everyone can sing together.</p><div class="seo-actions"><a class="seo-button" href="/seasons/christmas/">Browse Christmas lyric videos</a><a class="seo-button seo-button--quiet" href="/seasons/advent/">Browse Advent worship</a></div></article>
    <section class="seo-section"><h2>Practical tips for Christmas carol services</h2><ol><li><strong>Match the hymn book verses:</strong> traditional carols often omit or reorder verses online. Watch the entire upload and check it matches your service sheet or <a href="/hymnals/">indexed hymn book</a>.</li><li><strong>Mix traditional carols and modern nativity songs:</strong> pair familiar congregational carols with one clear modern Christmas worship song so visitors and regulars can both join in.</li><li><strong>Trim spoken intros and end screens:</strong> set start and stop points in your free service plan so the carol begins promptly after each Bible reading.</li><li><strong>Welcome international visitors:</strong> include a multilingual or subtitled carol from the <a href="/languages/">language collections</a> if your community celebrates in more than one language.</li></ol></section>
    <section class="seo-section"><h2>Prepare the projection screen before guests arrive</h2><p>Christmas services often bring extra visitors and volunteers. Connect the church projector in Extend mode, test every video on the venue Wi-Fi, keep the operator controls on the laptop via <a href="/guides/second-screen-church-projection/">second-screen projection</a>, and hold one backup upload per carol in case an uploader changes permissions.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/christmas-carols-and-worship-lyric-videos/#article`, headline: 'Christmas carols and worship lyric videos for church', description: 'Practical guide for running church Christmas carol services with YouTube lyric videos without musicians.', mainEntityOfPage: `${SITE}/guides/christmas-carols-and-worship-lyric-videos/`, datePublished: '2026-12-12', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Christmas carols', path: '/guides/christmas-carols-and-worship-lyric-videos/' }]),
    ],
  },
  {
    path: '/guides/easter-hymns-and-worship-lyric-videos/',
    title: 'Easter Hymns & Worship Lyric Videos for Church Services',
    description: 'Find free Easter hymns and worship lyric videos with words on screen for Palm Sunday, Good Friday and Easter Day services without an organist or band.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Easter hymns & worship</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Holy Week & Easter guide</p><h1>Easter hymns and worship lyric videos for church</h1><p class="seo-lead">From reflective Good Friday hymns to joyful Easter Sunday praise, a well-chosen lyric video supplies steady accompaniment and readable words for churches without live musicians.</p><div class="seo-actions"><a class="seo-button" href="/seasons/easter/">Browse Easter lyric videos</a><a class="seo-button seo-button--quiet" href="/seasons/lent-and-holy-week/">Browse Lent & Holy Week</a></div></article>
    <section class="seo-section"><h2>Choosing songs across Holy Week and Easter</h2><ul><li><strong>Palm Sunday &amp; Good Friday:</strong> look for unhurried choir, piano or traditional hymn settings of cross-centred hymns such as <em>When I Survey the Wondrous Cross</em> and <em>There Is a Green Hill Far Away</em>, checking <a href="/hymnals/">hymnal numbers</a> where helpful.</li><li><strong>Easter Sunday celebration:</strong> combine timeless resurrection hymns like <em>Thine Be the Glory</em> and <em>Christ the Lord Is Risen Today</em> with accessible contemporary anthems such as <a href="/songs/living-hope/">Living Hope</a> and <a href="/songs/in-christ-alone/">In Christ Alone</a>.</li><li><strong>Preview every detail:</strong> watch the full recording to check theology, key, tempo, readable contrast and any trailing announcements before saving it to your Easter service plan.</li></ul></section>
    <section class="seo-section"><h2>Rehearse transitions and confirm permissions</h2><p>Set start and stop points so reflective pauses are not broken by abrupt YouTube endings, project cleanly using the <a href="/guides/second-screen-church-projection/">second-screen window</a>, and confirm your church’s CCLI, PRS or local licensing cover for both in-room projection and any livestream.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/easter-hymns-and-worship-lyric-videos/#article`, headline: 'Easter hymns and worship lyric videos for church', description: 'Practical guide for finding and projecting Holy Week and Easter worship lyric videos in churches without musicians.', mainEntityOfPage: `${SITE}/guides/easter-hymns-and-worship-lyric-videos/`, datePublished: '2026-12-12', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Easter hymns & worship', path: '/guides/easter-hymns-and-worship-lyric-videos/' }]),
    ],
  },
  {
    path: '/guides/free-church-worship-playlist-maker/',
    title: 'Free Church Worship Playlist Maker & Lyric Video Projector',
    description: 'Build reusable church worship playlists with YouTube lyric videos, start and stop timing, and clean second-screen projection — free with no account.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Free playlist maker</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Free church worship software</p><h1>Free church worship playlist maker and lyric video projector</h1><p class="seo-lead">Small churches, midweek fellowships and volunteer AV teams do not always need complex paid presentation suites just to run a tidy worship set. Worship Word Video runs free in any modern browser with no subscription and no account.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Build a free service playlist</a><a class="seo-button seo-button--quiet" href="/top-songs/">See Top 10 most clicked videos</a></div></article>
    ${WALKTHROUGH_VIDEO_SECTION}
    <section class="seo-section"><h2>What you can do for free in one browser tab</h2><ol><li><strong>Search 73,000+ worship lyric videos:</strong> find songs by title, artist, <a href="/languages/">105+ languages</a>, <a href="/hymnals/">11 indexed hymn books</a>, church season or subtitle format.</li><li><strong>Save named service plans locally:</strong> create Sunday morning, evening or midweek playlists saved directly on your laptop with no login required.</li><li><strong>Trim intros and endings:</strong> set custom start and stop times on each video to skip long spoken intros, applause or unrelated end screens.</li><li><strong>Project cleanly on a second screen:</strong> send only the video player to your church projector while keeping your playlist queue and Next button private on your laptop.</li></ol></section>
    <section class="seo-section"><h2>Honest boundaries to keep in mind</h2><p>Because videos play through YouTube’s official embedded player, an internet connection is required and YouTube controls advert behaviour and upload availability. Always preview each song before Sunday, keep a backup option, and confirm your church’s own music and projection licences. Running a church website? You can also <a href="/embed-widget/">embed the free song finder widget</a> for your congregation.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/free-church-worship-playlist-maker/#article`, headline: 'Free church worship playlist maker and lyric video projector', description: 'How small churches and volunteer AV teams can plan reusable YouTube worship playlists and project cleanly for free with no subscription.', mainEntityOfPage: `${SITE}/guides/free-church-worship-playlist-maker/`, datePublished: '2026-12-12', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      walkthroughVideoSchema('/guides/free-church-worship-playlist-maker/'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Free playlist maker', path: '/guides/free-church-worship-playlist-maker/' }]),
    ],
  },
  {
    path: '/guides/free-propresenter-alternative-for-small-churches/',
    title: 'Free ProPresenter Alternative for Small Churches (No Install)',
    description: 'Looking for a free ProPresenter or EasyWorship alternative for a small church without a band? Search 73,000+ lyric videos and project on a second screen free.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Free ProPresenter alternative</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Small-church presentation guide</p><h1>Free ProPresenter alternative for small churches without a band</h1><p class="seo-lead">Full church presentation suites like ProPresenter and EasyWorship are built for multi-camera production teams and live bands — often costing hundreds of pounds a year and hours of volunteer training. If your congregation simply needs to sing hymns and worship songs with clear words on screen, you can run every Sunday free in one browser tab.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Open the free worship studio</a><a class="seo-button seo-button--quiet" href="/guides/second-screen-church-projection/">Second-screen setup guide</a></div></article>
    ${WALKTHROUGH_VIDEO_SECTION}
    <section class="seo-section"><h2>When Worship Word Video is the simplest free alternative</h2><ul><li><strong>No worship band or organist:</strong> every entry pairs singable music with readable on-screen words across <a href="/hymnals/">11 indexed church hymn books</a> and <a href="/languages/">105+ named languages</a>.</li><li><strong>Zero installation, zero login:</strong> volunteers open the website on any Windows, Mac or Chromebook laptop — no licence keys, dongles or software updates before Sunday morning.</li><li><strong>One-click Sunday queue &amp; trimming:</strong> click <strong>+</strong> on any song to build a service plan, trim long YouTube intros or trailing silence, and test the whole order in minutes.</li><li><strong>Clean second-screen church output:</strong> the projector displays only the clean full-screen video while your running order, Next button and Blank Screen control stay private on your laptop.</li></ul></section>
    <section class="seo-section"><h2>Honest comparison: when you still need a slide presenter</h2><p>Worship Word Video focuses on playable YouTube lyric videos rather than building custom PowerPoint-style sermon slides or live-band chord/confidence monitors. If your church runs live musicians and needs custom announcement slides alongside YouTube playback, open-source tools like FreeShow or WorshipTools Presenter pair well alongside <a href="/#main-content">Worship Word Video</a>. As always, preview every video completely and maintain your church’s CCLI, PRS or local music licences.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/free-propresenter-alternative-for-small-churches/#article`, headline: 'Free ProPresenter alternative for small churches without a band', description: 'How small churches without live musicians can search 73,000+ worship lyric videos and project cleanly on a second screen for free without ProPresenter or EasyWorship.', mainEntityOfPage: `${SITE}/guides/free-propresenter-alternative-for-small-churches/`, datePublished: '2026-12-22', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      walkthroughVideoSchema('/guides/free-propresenter-alternative-for-small-churches/'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Free ProPresenter alternative', path: '/guides/free-propresenter-alternative-for-small-churches/' }]),
    ],
  },
  {
    path: '/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/',
    title: 'Hymn Videos with Large Lyrics for Care Homes & Dementia Worship',
    description: 'Free traditional hymn lyric videos for care-home services, chaplains and dementia-friendly worship — calm pacing, readable words and 1-click playlists.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Care homes &amp; dementia worship</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Chaplaincy &amp; care-home worship</p><h1>Hymn videos with large lyrics for care homes and dementia-friendly services</h1><p class="seo-lead">Familiar hymns often unlock deep memory, comfort and joy for older residents and people living with dementia — even when a care home or visiting chaplain does not have a pianist available.</p><div class="seo-actions"><a class="seo-button" href="/arrangements/traditional-hymn/">Browse traditional hymns</a><a class="seo-button seo-button--quiet" href="/hymnals/">Browse 11 hymn books</a></div></article>
    ${HYMNALS_VIDEO_SECTION}
    <section class="seo-section"><h2>What makes a hymn video dementia-friendly?</h2><ol><li><strong>Large, high-contrast words:</strong> preview each upload on the lounge TV or projector first and pick calm backgrounds with clear white-on-dark or dark-on-light lettering.</li><li><strong>Unhurried, steady tempo:</strong> organ, piano or warm choral settings with a clear vocal lead are far easier for older voices to follow than fast concert arrangements.</li><li><strong>Timeless, well-loved hymns:</strong> start with deeply familiar songs such as <a href="/songs/amazing-grace/">Amazing Grace</a>, <em>Abide with Me</em>, <em>The Lord’s My Shepherd</em>, <em>All Things Bright and Beautiful</em>, <em>Love Divine, All Loves Excelling</em> and <a href="/songs/how-great-thou-art/">How Great Thou Art</a>.</li><li><strong>Tidy starts and calm endings:</strong> use Worship Word Video’s built-in trim controls to skip spoken YouTube introductions or loud promo endings before connecting to the lounge screen.</li></ol></section>
    <section class="seo-section"><h2>Save a reusable care-home service playlist in one click</h2><p>Tap <strong>+</strong> on four or five favourite hymns to build a reusable 20-minute service plan saved right in your browser (no login required). Connect a laptop via HDMI to the care-home television in Extend mode and click <strong>Present from start</strong> so residents see only the calm full-screen hymn words while you control pauses and transitions privately.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/#article`, headline: 'Hymn videos with large lyrics for care homes and dementia-friendly services', description: 'Practical guide for care-home chaplains and volunteers choosing calm, readable traditional hymn lyric videos and building 1-click playlists.', mainEntityOfPage: `${SITE}/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/`, datePublished: '2026-12-22', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      walkthroughVideoSchema('/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/', '6JU8Xw1WAGI'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Care homes & dementia worship', path: '/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/' }]),
    ],
  },
  {
    path: '/guides/lent-and-holy-week-worship-lyric-videos/',
    title: 'Lent, Ash Wednesday & Holy Week Worship Lyric Videos for Churches',
    description: 'Plan Ash Wednesday, Lent, Palm Sunday, Maundy Thursday and Good Friday services without musicians using free hymn and worship lyric videos.',
    openGraphType: 'article',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/guides/">Guides</a><span>›</span><span>Lent &amp; Holy Week</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Seasonal church worship guide</p><h1>Lent, Ash Wednesday and Holy Week worship lyric videos</h1><p class="seo-lead">Midweek Lent reflections, Ash Wednesday services and Good Friday meditations are often the hardest services to find an organist or worship band for. Prepare calm, reverent lyric videos in advance with one-click service playlists.</p><div class="seo-actions"><a class="seo-button" href="/seasons/lent-and-holy-week/">Browse Lent &amp; Holy Week videos</a><a class="seo-button seo-button--quiet" href="/guides/easter-hymns-and-worship-lyric-videos/">Easter hymns guide</a></div></article>
    <section class="seo-section"><h2>Song ideas across the Lent and Holy Week journey</h2><ul><li><strong>Ash Wednesday &amp; Sundays in Lent:</strong> reflective hymns of penitence and trust such as <em>Forty Days and Forty Nights</em>, <em>Lord Jesus, Think on Me</em>, <em>Just As I Am</em> and <em>Before the Throne of God Above</em>.</li><li><strong>Palm Sunday:</strong> celebratory processional hymns like <em>All Glory, Laud and Honour</em> and <em>Ride On, Ride On in Majesty</em>, searchable across <a href="/hymnals/">11 indexed church hymn books</a>.</li><li><strong>Maundy Thursday &amp; Good Friday:</strong> cross-centred hymns and calm acoustic or choral versions of <em>When I Survey the Wondrous Cross</em>, <em>There Is a Green Hill Far Away</em>, <em>My Song Is Love Unknown</em> and <a href="/songs/in-christ-alone/">In Christ Alone</a>.</li><li><strong>Multilingual Holy Week gatherings:</strong> explore <a href="/translations/">worship videos with English subtitles</a> so visitors and sanctuary communities can pray and sing together in their heart language.</li></ul></section>
    <section class="seo-section"><h2>Keep reflective moments distraction-free</h2><p>During quiet Holy Week services, nothing breaks the atmosphere faster than a loud YouTube end screen or visible browser tabs. Use the built-in trim editor to fade cleanly out at the end of the final amen, keep <strong>Auto-next</strong> switched off for space between readings, and project through the clean <a href="/guides/second-screen-church-projection/">second-screen window</a>.</p></section>`,
    schema: [
      { '@type': 'Article', '@id': `${SITE}/guides/lent-and-holy-week-worship-lyric-videos/#article`, headline: 'Lent, Ash Wednesday and Holy Week worship lyric videos', description: 'Practical guide for small churches planning Ash Wednesday, Lent, Palm Sunday and Good Friday services using free worship lyric videos.', mainEntityOfPage: `${SITE}/guides/lent-and-holy-week-worship-lyric-videos/`, datePublished: '2026-12-22', dateModified: LAST_MODIFIED, image: `${SITE}/og-cover.png`, author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }, { name: 'Lent & Holy Week', path: '/guides/lent-and-holy-week-worship-lyric-videos/' }]),
    ],
  },
];

/**
 * Append the visible FAQ block and its matching FAQPage schema to every guide
 * that has entries, so answer engines and readers see identical wording.
 */
const GUIDE_PAGES: SeoPage[] = GUIDE_PAGE_DEFINITIONS.map((page) => {
  const entries = GUIDE_FAQS[page.path];
  if (!entries?.length) return page;
  return {
    ...page,
    body: `${page.body}${faqSection(entries)}`,
    schema: [
      ...(Array.isArray(page.schema) ? page.schema : [page.schema]),
      faqSchema(page.path, entries),
    ],
  };
});

const TRANSLATION_HUB_LANGUAGES = new Set([
  'Spanish',
  'Yoruba',
  'Malayalam',
  'Portuguese',
  'Tamil',
  'French',
  'Arabic',
  'Mandarin Chinese',
  'Korean',
  'Hindi',
  'Tagalog / Filipino',
  'Swahili',
  'Persian / Farsi',
  'Twi',
]);

interface OccasionDefinition {
  slug: string;
  label: string;
  title: string;
  heading: string;
  description: string;
  eyebrow: string;
  lead: string;
  guidanceHeading: string;
  guidanceHtml: string;
  finderQuery: Record<string, string>;
  matcher: (song: WorshipSong) => boolean;
  faqs: FaqEntry[];
}

const CHURCH_OCCASIONS: OccasionDefinition[] = [
  {
    slug: 'funeral-and-memorial-hymns',
    label: 'Funeral & memorial hymns',
    title: 'Funeral & Memorial Hymns with Lyrics on Screen | Church',
    heading: 'Funeral and memorial hymns with lyrics on screen',
    description: 'Free Christian funeral and memorial hymns with words on screen — including The Lord’s My Shepherd, Abide with Me, Amazing Grace and Be Thou My Vision.',
    eyebrow: 'Pastoral & memorial worship',
    lead: 'Preparing a funeral, thanksgiving or memorial service without an organist or choir? Browse playable YouTube hymn lyric videos with steady accompaniment and clear on-screen words.',
    guidanceHeading: 'Choosing hymns for a funeral or thanksgiving service',
    guidanceHtml: '<p>Traditional favourites such as <em>The Lord’s My Shepherd</em> (Crimond), <em>Abide with Me</em>, <em>Amazing Grace</em>, <em>How Great Thou Art</em>, <em>Be Thou My Vision</em>, <em>It Is Well with My Soul</em> and <em>In Christ Alone</em> help grieving families and visitors sing together even without live musicians.</p><p>Watch each recording from beginning to end before the service to confirm the tune, verse order, calm pacing and clean ending, and set start/stop points in your free service plan so no abrupt end screens appear.</p>',
    finderQuery: { q: 'Abide with Me' },
    matcher: (song) => /\b(lord'?s my shepherd|abide with me|amazing grace|how great thou art|be thou my vision|in christ alone|dear lord and father|guide me,? o thou great|rock of ages|it is well with my soul|make me a channel|love divine|morning has broken|all things bright|great is thy faithfulness|precious lord|blessed assurance|crimond|the day thou gavest|nearer my god to thee|eternal father|immortal invisible)\b/i.test(`${song.title} ${song.englishTitle ?? ''}`),
    faqs: [
      {
        question: 'Can we play YouTube funeral hymns with lyrics when there is no organist available?',
        answer: 'Yes. Many parish churches, chapels and memorial venues use YouTube hymn videos with on-screen words to provide steady organ or choral accompaniment. Always preview the full upload beforehand, check the tune and verses against the order of service, and confirm venue licensing.',
      },
      {
        question: 'Which funeral hymns with words on screen are easiest for visitors to sing?',
        answer: 'Well-known traditional hymns with unhurried tempos — such as The Lord’s My Shepherd, Amazing Grace, Abide with Me, How Great Thou Art and All Things Bright and Beautiful — are widely recognised even by guests who rarely attend church.',
      },
    ],
  },
  {
    slug: 'wedding-hymns-and-songs',
    label: 'Wedding hymns & songs',
    title: 'Wedding Hymns & Worship Lyric Videos for Church Services',
    heading: 'Wedding hymns and worship lyric videos for church',
    description: 'Free church wedding hymns and worship lyric videos with words on screen — including Love Divine, One More Step, Be Thou My Vision and The Blessing.',
    eyebrow: 'Church wedding worship',
    lead: 'Find joyful, congregational wedding hymns and modern worship songs with readable words on screen for church weddings without an organist or band.',
    guidanceHeading: 'Planning music for a church wedding without live musicians',
    guidanceHtml: '<p>Classic wedding hymns like <em>Love Divine, All Loves Excelling</em>, <em>One More Step Along the World I Go</em>, <em>Be Thou My Vision</em>, <em>Morning Has Broken</em>, <em>Make Me a Channel of Your Peace</em> and <em>Praise, My Soul, the King of Heaven</em> pair naturally with contemporary songs such as <em>The Blessing</em> and <em>Goodness of God</em>.</p><p>Rehearse the exact playlist on the church sound system and projector beforehand, using the clean <a href="/guides/second-screen-church-projection/">second-screen window</a> so guests see only the hymn words.</p>',
    finderQuery: { q: 'Love Divine' },
    matcher: (song) => /\b(love divine|one more step|be thou my vision|morning has broken|make me a channel|give me joy in my heart|come down,? o love divine|lord of all hopefulness|king of love my shepherd|all things bright|praise,? my soul,? the king|amazing grace|the blessing|goodness of god|10,?000 reasons|jerusalem|o perfect love|for the beauty of the earth|joyful,? joyful)\b/i.test(`${song.title} ${song.englishTitle ?? ''}`),
    faqs: [
      {
        question: 'Can a small church run wedding hymns using YouTube lyric videos?',
        answer: 'Yes. Choosing clear choir or organ lyric recordings allows the congregation to sing enthusiastically even without an organist. Build the wedding playlist in advance, trim spoken intros or silence, and test audio levels in the empty church before guests arrive.',
      },
      {
        question: 'How do we check hymn verses match our printed wedding order of service?',
        answer: 'Watch the complete YouTube upload while reading your printed hymn sheet line by line. Many online recordings omit verse 3 or use a different tune, so verifying the exact upload prevents confusion during the ceremony.',
      },
    ],
  },
  {
    slug: 'communion-and-lords-supper',
    label: 'Communion & Lord’s Supper',
    title: 'Communion & Lord’s Supper Worship Lyric Videos | Church',
    heading: 'Communion and Lord’s Supper worship lyric videos',
    description: 'Find reflective Communion and Eucharist hymns and worship lyric videos with words on screen — including Here Is Love, Behold the Lamb and In Christ Alone.',
    eyebrow: 'Communion & Eucharist worship',
    lead: 'Explore reflective hymns and worship lyric videos centred on the cross, grace and the Lord’s Table — ready to preview and add to a free church service plan.',
    guidanceHeading: 'Selecting reflective songs for Communion',
    guidanceHtml: '<p>Unhurried acoustic, piano or choral settings of <em>Here Is Love</em>, <em>Behold the Lamb</em>, <em>When I Survey the Wondrous Cross</em>, <em>How Deep the Father’s Love for Us</em>, <em>In Christ Alone</em> and <em>Yet Not I But Through Christ in Me</em> create space for reflection during the Eucharist or Lord’s Supper.</p><p>Use start and stop points to avoid sudden loud endings, and preview audio volume so the accompaniment supports quiet singing.</p>',
    finderQuery: { q: 'When I Survey' },
    matcher: (song) => /\b(here is love|behold the lamb|in christ alone|when i survey|how deep the father'?s love|broken for you|let us break bread|sweet sacrament|jesus paid it all|nothing but the blood|old rugged cross|man of sorrows|yet not i|worthy is the lamb|at the cross|lead me to the cross|just as i am|remember me|o sacred head|bread of heaven)\b/i.test(`${song.title} ${song.englishTitle ?? ''}`),
    faqs: [
      {
        question: 'What style of worship video works best during Holy Communion?',
        answer: 'Calm acoustic, piano, choral or traditional hymn videos with clear lettering and steady volume work best during Communion, avoiding abrupt concert applause or loud transitions.',
      },
    ],
  },
  {
    slug: 'children-and-all-age-worship',
    label: 'Children’s & all-age worship',
    title: 'Children’s & All-Age Church Worship Lyric Videos | Free',
    heading: 'Children’s and all-age worship lyric videos for church',
    description: 'Free children’s, Sunday school, Messy Church and all-age worship lyric videos with words on screen — including Our God Is a Great Big God and My Lighthouse.',
    eyebrow: 'All-age, kids & family worship',
    lead: 'Find upbeat, readable children’s and all-age worship songs with words on screen for family services, Messy Church, Sunday school and assemblies.',
    guidanceHeading: 'Making all-age worship work with lyric videos',
    guidanceHtml: '<p>Accessible songs such as <em>Our God Is a Great Big God</em>, <em>My Lighthouse</em>, <em>Give Me Joy in My Heart</em>, <em>One More Step Along the World I Go</em> and <em>All Things Bright and Beautiful</em> let children and adults sing together immediately.</p><p>Look for large, high-contrast words on screen and simple actions or choruses, and preview each video completely to ensure age-appropriate visuals and audio.</p>',
    finderQuery: { arrangement: 'Children / family' },
    matcher: (song) => inferWorshipArrangement(song) === 'Children / family'
      || /\b(great big god|my lighthouse|give me joy in my heart|one more step|all things bright|this little light|jesus loves me|whole world in his hands|build your kingdom here|king of me|superhero|deep and wide|zacchaeus|father abraham)\b/i.test(`${song.title} ${song.englishTitle ?? ''}`),
    faqs: [
      {
        question: 'Are these children’s worship videos safe to show directly in Sunday school or family church?',
        answer: 'Worship Word Video links to public YouTube uploads and uses the official privacy-enhanced embed player, which does not automatically remove YouTube adverts or third-party edits. Always preview the full video beforehand and keep an operator at the controls using the clean second-screen window.',
      },
    ],
  },
];

function occasionPage(occasion: OccasionDefinition, songs: WorshipSong[]): SeoPage {
  const count = songs.length;
  const examples = songs.slice(0, 18);
  const listed = [...songs]
    .sort((left, right) => {
      const leftWatch = Number(WATCH_PAGE_PATHS.has(left.youtubeId));
      const rightWatch = Number(WATCH_PAGE_PATHS.has(right.youtubeId));
      return rightWatch - leftWatch
        || (left.ccliUkRank ?? 999) - (right.ccliUkRank ?? 999)
        || left.title.localeCompare(right.title, 'en', { sensitivity: 'base' });
    })
    .slice(0, 120)
    .sort((left, right) => left.title.localeCompare(right.title, 'en', { sensitivity: 'base' }));
  const arrangements = countBy(songs, inferWorshipArrangement);
  const languages = countBy(songs, (song) => song.language ?? 'English');
  const query = new URLSearchParams(occasion.finderQuery);
  const otherOccasions = CHURCH_OCCASIONS
    .filter((item) => item.slug !== occasion.slug)
    .map((item) => `<a href="/occasions/${item.slug}/">${escapeHtml(item.label)}</a>`)
    .join('');
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/occasions/">Church occasions</a><span>›</span><span>${escapeHtml(occasion.label)}</span></nav>
  <article class="seo-hero">
    <p class="seo-eyebrow">${escapeHtml(occasion.eyebrow)}</p>
    <h1>${escapeHtml(occasion.heading)}</h1>
    <p class="seo-lead">${escapeHtml(occasion.lead)}</p>
    <div class="seo-actions"><a class="seo-button" href="${finderUrl(query)}">Open in the free finder</a><a class="seo-button seo-button--quiet" href="/hymnals/">Browse 11 indexed hymn books</a></div>
    <div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-print>Print / Save PDF song list</button><button type="button" class="seo-utility-btn" data-seo-share>Share this collection</button></div>
  </article>
  <section class="seo-stats" aria-label="Collection summary">
    <div><strong>${count.toLocaleString('en-GB')}</strong><span>playable videos</span></div>
    <div><strong>${arrangements.length}</strong><span>musical styles</span></div>
    <div><strong>${languages.length}</strong><span>languages represented</span></div>
  </section>
  <section class="seo-section"><h2>${escapeHtml(occasion.guidanceHeading)}</h2>${occasion.guidanceHtml}<p><a class="seo-text-link" href="/guides/second-screen-church-projection/">Learn how to project YouTube worship lyrics cleanly on a church screen →</a></p></section>
  <section class="seo-section"><h2>Example ${escapeHtml(occasion.label.toLowerCase())} with lyrics</h2><ul class="seo-song-list">${songRows(examples, undefined, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="${finderUrl(query)}">Search more in the free finder →</a></p></section>
  <section class="seo-section" id="song-list"><h2>Selected ${escapeHtml(occasion.label.toLowerCase())} list (${listed.length} of ${count.toLocaleString('en-GB')})</h2><ol class="seo-title-list">${listed.map((song) => {
    const watchPath = WATCH_PAGE_PATHS.get(song.youtubeId);
    const label = escapeHtml(song.title);
    return `<li>${watchPath ? `<a href="${watchPath}">${label}</a>` : label}<span> · ${escapeHtml(song.artist)}</span></li>`;
  }).join('')}</ol></section>
  ${faqSection(occasion.faqs)}
  <section class="seo-section"><h2>Explore other church occasions</h2><div class="seo-link-grid">${otherOccasions}</div></section>`;

  return {
    path: `/occasions/${occasion.slug}/`,
    title: occasion.title,
    description: occasion.description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/occasions/${occasion.slug}/#page`,
        url: `${SITE}/occasions/${occasion.slug}/`,
        name: occasion.heading,
        description: occasion.description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: examples.map((song, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: song.title,
            ...(WATCH_PAGE_PATHS.get(song.youtubeId) ? { url: canonicalUrl(WATCH_PAGE_PATHS.get(song.youtubeId)!) } : {}),
          })),
        },
      },
      faqSchema(`/occasions/${occasion.slug}/`, occasion.faqs),
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Church occasions', path: '/occasions/' },
        { name: occasion.label, path: `/occasions/${occasion.slug}/` },
      ]),
    ],
  };
}

function translationHubPage(language: string, songs: WorshipSong[], siblingLanguages: string[]): SeoPage {
  const slug = slugify(language);
  const count = songs.length;
  const englishSubCount = songs.filter((song) => /English subtitles/i.test(inferLanguagePresentation(song))).length;
  const bilingualCount = songs.filter((song) => /Bilingual/i.test(inferLanguagePresentation(song))).length;
  const query = new URLSearchParams({ language, presentation: 'Native-language vocal with English subtitles' });
  const baseTitle = `${language} Worship Songs with English Subtitles & Lyrics`;
  const title = baseTitle.length <= 65
    ? baseTitle
    : `${language} Worship with English Subtitles`;
  const description = truncateAtWord(
    `Free list of ${count.toLocaleString('en-GB')} ${language} worship songs with English subtitles, translations or bilingual lyrics for multicultural church services.`,
    164,
  );
  const examples = songs.slice(0, 18);
  const listed = [...songs]
    .sort((left, right) => left.title.localeCompare(right.title, 'en', { sensitivity: 'base' }))
    .slice(0, 200);
  const otherLinks = siblingLanguages
    .filter((item) => item !== language)
    .map((item) => `<a href="/translations/${slugify(item)}/">${escapeHtml(item)} with English subtitles</a>`)
    .join('');
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/translations/">English subtitles</a><span>›</span><span>${escapeHtml(language)}</span></nav>
  <article class="seo-hero">
    <p class="seo-eyebrow">Multilingual worship with English understanding</p>
    <h1>${escapeHtml(language)} worship songs with English subtitles and translation</h1>
    <p class="seo-lead">Browse ${count.toLocaleString('en-GB')} playable ${escapeHtml(language)} Christian worship and gospel videos with English subtitles (${englishSubCount.toLocaleString('en-GB')}) or bilingual lyrics (${bilingualCount.toLocaleString('en-GB')}), helping mixed-language congregations worship together.</p>
    <div class="seo-actions"><a class="seo-button" href="${finderUrl(query)}">Filter ${escapeHtml(language)} + English subtitles</a><a class="seo-button seo-button--quiet" href="/languages/${slug}/">All ${escapeHtml(language)} worship videos</a></div>
    <div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-print>Print / Save PDF list</button><button type="button" class="seo-utility-btn" data-seo-share>Share this collection</button></div>
  </article>
  <section class="seo-stats" aria-label="Translation summary">
    <div><strong>${count.toLocaleString('en-GB')}</strong><span>subtitled or bilingual videos</span></div>
    <div><strong>${englishSubCount.toLocaleString('en-GB')}</strong><span>with English subtitles</span></div>
    <div><strong>${bilingualCount.toLocaleString('en-GB')}</strong><span>bilingual presentations</span></div>
  </section>
  <section class="seo-section"><h2>Example ${escapeHtml(language)} and English worship videos</h2><ul class="seo-song-list">${songRows(examples, language, WATCH_PAGE_PATHS)}</ul><p><a class="seo-text-link" href="/languages/${slug}/">Explore the full ${escapeHtml(language)} collection →</a></p></section>
  <section class="seo-section" id="song-list"><h2>${listed.length === count ? `Complete list of ${count.toLocaleString('en-GB')}` : `First ${listed.length} of ${count.toLocaleString('en-GB')}`} ${escapeHtml(language)} worship songs with English subtitles or bilingual words</h2><ol class="seo-title-list">${listed.map((song) => {
    const href = WATCH_PAGE_PATHS.get(song.youtubeId) ?? escapeHtml(videoFinderUrl(song.youtubeId, language));
    const label = escapeHtml(song.title);
    return `<li><a href="${href}">${label}</a><span> · ${escapeHtml(song.artist)}</span></li>`;
  }).join('')}</ol></section>
  <section class="seo-section seo-help"><h2>Review translations with a fluent speaker</h2><p>Subtitle and bilingual labels come from uploader metadata and conservative catalogue checks. Ask a fluent ${escapeHtml(language)} speaker to watch the exact video before projecting it in church.</p></section>
  <section class="seo-section"><h2>Other languages with English subtitles</h2><div class="seo-link-grid">${otherLinks}</div></section>`;

  return {
    path: `/translations/${slug}/`,
    title,
    description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/translations/${slug}/#page`,
        url: `${SITE}/translations/${slug}/`,
        name: `${language} worship songs with English subtitles and translation`,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: examples.map((song, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: song.title,
            ...(WATCH_PAGE_PATHS.get(song.youtubeId) ? { url: canonicalUrl(WATCH_PAGE_PATHS.get(song.youtubeId)!) } : {}),
          })),
        },
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'English subtitles', path: '/translations/' },
        { name: language, path: `/translations/${slug}/` },
      ]),
    ],
  };
}

function hymnNumberSortKey(number: string): [number, string] {
  const numeric = Number.parseInt(number, 10);
  return [Number.isFinite(numeric) ? numeric : 99_999, number.toLowerCase()];
}

interface HymnalEntryRow {
  number: string;
  tune?: string;
  song: WorshipSong;
}

function hymnalPage(
  hymnal: (typeof HYMNAL_COLLECTION_OPTIONS)[number],
  rows: HymnalEntryRow[],
  siblings: Array<(typeof HYMNAL_COLLECTION_OPTIONS)[number]>,
): SeoPage {
  const slug = slugify(hymnal.name);
  const sorted = [...rows].sort((left, right) => {
    const [leftNum, leftStr] = hymnNumberSortKey(left.number);
    const [rightNum, rightStr] = hymnNumberSortKey(right.number);
    return leftNum - rightNum || leftStr.localeCompare(rightStr);
  });
  const count = sorted.length;
  const listed = sorted.slice(0, 350);
  const listIsComplete = listed.length === count;
  const baseTitle = `${hymnal.name} Hymn List & Lyric Videos`;
  const title = baseTitle.length <= 65
    ? baseTitle
    : `${truncateAtWord(hymnal.name, 42)} | Hymn Lyric Videos`;
  const description = truncateAtWord(
    `Free index of ${count.toLocaleString('en-GB')} numbered hymns from ${hymnal.name} (${hymnal.shortName}) with playable YouTube lyric videos for churches without an organist.`,
    164,
  );
  const exampleSongs = sorted.slice(0, 18).map((row) => row.song);
  const otherBooks = siblings
    .filter((item) => item.code !== hymnal.code)
    .map((item) => `<a href="/hymnals/${slugify(item.name)}/">${escapeHtml(item.name)} (${escapeHtml(item.shortName)})</a>`)
    .join('');
  const sampleQuery = new URLSearchParams({ q: `${hymnal.shortName} ${sorted[0]?.number ?? '1'}` });
  const body = `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/hymnals/">Hymn books</a><span>›</span><span>${escapeHtml(hymnal.name)}</span></nav>
  <article class="seo-hero">
    <p class="seo-eyebrow">${escapeHtml(hymnal.tradition)} hymn book index</p>
    <h1>${escapeHtml(hymnal.name)} hymn list with lyric videos</h1>
    <p class="seo-lead">Search ${count.toLocaleString('en-GB')} numbered hymns from <strong>${escapeHtml(hymnal.name)}</strong> (short code <strong>${escapeHtml(hymnal.shortName)}</strong>) with playable YouTube videos showing words on screen — ideal for services without an organist or choir.</p>
    <div class="seo-actions"><a class="seo-button" href="${finderUrl(sampleQuery)}">Try searching “${escapeHtml(hymnal.shortName)} ${escapeHtml(sorted[0]?.number ?? '1')}”</a><a class="seo-button seo-button--quiet" href="/#main-content">Open the free finder</a></div>
    <div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-print>Print / Save PDF hymn list</button><button type="button" class="seo-utility-btn" data-seo-share>Share this hymn book</button></div>
  </article>
  <section class="seo-stats" aria-label="Hymn book summary">
    <div><strong>${count.toLocaleString('en-GB')}</strong><span>playable hymns</span></div>
    <div><strong>${escapeHtml(hymnal.shortName)}</strong><span>search prefix</span></div>
    <div><strong>${escapeHtml(hymnal.tradition)}</strong><span>church tradition</span></div>
  </section>
  <section class="seo-section">
    <h2>How to look up ${indefiniteArticle(hymnal.shortName)} ${escapeHtml(hymnal.shortName)} hymn number</h2>
    <p>Type the short code and hymn number straight into the Worship Word Video finder — for example <strong>${escapeHtml(hymnal.shortName)} ${escapeHtml(sorted[0]?.number ?? '1')}</strong>${sorted[1] ? ` or <strong>${escapeHtml(hymnal.shortName)} ${escapeHtml(sorted[1].number)}</strong>` : ''} — or filter by <strong>${escapeHtml(hymnal.name)}</strong> under Filters → Hymn book. Always preview the exact YouTube upload before a service to confirm tune, verse order and church licensing.</p>
    <p><a class="seo-text-link" href="/guides/second-screen-church-projection/">Project hymn videos cleanly onto your church screen in Extend mode →</a></p>
  </section>
  <section class="seo-section" id="hymn-list">
    <h2>${listIsComplete
      ? `Complete list of ${count.toLocaleString('en-GB')} ${escapeHtml(hymnal.name)} hymns`
      : `Numbered ${escapeHtml(hymnal.name)} hymns: first ${listed.length.toLocaleString('en-GB')} of ${count.toLocaleString('en-GB')}`}</h2>
    <p>${listIsComplete
      ? `Every playable ${escapeHtml(hymnal.name)} entry in numerical order, with tune name where recorded. Select any hymn to preview it in the free finder.`
      : `The first ${listed.length.toLocaleString('en-GB')} playable hymns in numerical order — select any hymn to open its lyric video. <a class="seo-text-link" href="/#main-content">Search all ${count.toLocaleString('en-GB')} numbers in the finder →</a>`}</p>
    <ol class="seo-title-list">${listed.map((row) => {
      const href = WATCH_PAGE_PATHS.get(row.song.youtubeId) ?? escapeHtml(videoFinderUrl(row.song.youtubeId, row.song.language));
      const label = `#${escapeHtml(row.number)} ${escapeHtml(row.song.title)}`;
      return `<li><a href="${href}">${label}</a>${row.tune ? `<span> · ${escapeHtml(row.tune)}</span>` : ''}</li>`;
    }).join('')}</ol>
  </section>
  <section class="seo-section"><h2>Explore other indexed hymn books</h2><div class="seo-link-grid">${otherBooks}</div></section>`;

  return {
    path: `/hymnals/${slug}/`,
    title,
    description,
    body,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/hymnals/${slug}/#page`,
        url: `${SITE}/hymnals/${slug}/`,
        name: `${hymnal.name} hymn list with lyric videos`,
        description,
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: count,
          itemListElement: exampleSongs.map((song, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: song.title,
            ...(WATCH_PAGE_PATHS.get(song.youtubeId) ? { url: canonicalUrl(WATCH_PAGE_PATHS.get(song.youtubeId)!) } : {}),
          })),
        },
      },
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Hymn books', path: '/hymnals/' },
        { name: hymnal.name, path: `/hymnals/${slug}/` },
      ]),
    ],
  };
}

async function writeEmbedWidget(): Promise<void> {
  const embedDir = resolve(PUBLIC_DIR, 'embed');
  await mkdir(embedDir, { recursive: true });
  const quickLangs = [
    ['English', 'english'],
    ['Luganda', 'luganda'],
    ['Chichewa', 'chichewa'],
    ['Fijian', 'fijian'],
    ['Twi', 'twi'],
    ['Igbo', 'igbo'],
    ['Punjabi', 'punjabi'],
    ['Persian / Farsi', 'persian-farsi'],
    ['Spanish', 'spanish'],
    ['Portuguese', 'portuguese'],
  ] as const;
  const html = `<!doctype html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, follow">
  <title>Worship Word Video — Free Church Song Finder Widget</title>
  <style>
    *{box-sizing:border-box}body{margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f7fafc;color:#111c27}
    .w{max-width:680px;margin:0 auto;padding:18px;border:1px solid #d5e2ec;border-radius:14px;background:#fff}
    .w h1{margin:0 0 6px;font-size:1.05rem;color:#0039a6}
    .w p{margin:0 0 12px;font-size:.84rem;color:#53657a;line-height:1.45}
    .f{display:flex;gap:8px;flex-wrap:wrap}
    .f input{flex:1 1 200px;min-height:40px;padding:8px 12px;border:1px solid #b9c8dc;border-radius:9px;font:inherit;font-size:.9rem}
    .f button{min-height:40px;padding:8px 16px;border:0;border-radius:9px;background:#087f77;color:#fff;font:inherit;font-size:.88rem;font-weight:700;cursor:pointer}
    .f button:hover{background:#066861}
    .langs{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
    .langs a{padding:4px 9px;border-radius:999px;background:#e8f6fc;color:#0039a6;font-size:.74rem;font-weight:700;text-decoration:none}
    .langs a:hover{background:#d4eef9}
    .foot{margin-top:12px;padding-top:10px;border-top:1px solid #e7eef4;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:.76rem;color:#5f7186}
    .foot a{color:#0039a6;font-weight:700;text-decoration:none}
  </style>
</head>
<body>
  <div class="w">
    <h1>Find Free Worship Lyric Videos</h1>
    <p>Search 73,000+ playable YouTube worship songs and hymns with words on screen in 110+ languages.</p>
    <form class="f" id="wwv-embed-form">
      <input type="search" id="wwv-q" placeholder="Search song, hymn number (e.g. AM 55) or language…" aria-label="Search worship lyric videos">
      <button type="submit">Search free</button>
    </form>
    <div class="langs" aria-label="Popular worship languages">${quickLangs.map(([label, slug]) => `<a href="${SITE}/languages/${slug}/" target="_blank" rel="noopener">${escapeHtml(label)}</a>`).join('')}</div>
    <div class="foot"><span>No account required · Free for churches</span><a href="${SITE}/" target="_blank" rel="noopener">Powered by Worship Word Video →</a></div>
  </div>
  <script>document.getElementById('wwv-embed-form').addEventListener('submit',function(e){e.preventDefault();var q=(document.getElementById('wwv-q').value||'').trim();var u='${SITE}/'+(q?'#q='+encodeURIComponent(q):'#main-content');window.open(u,'_blank','noopener');});</script>
</body>
</html>`;
  await writeFile(resolve(embedDir, 'index.html'), html, 'utf8');
}

const LASTMOD_MANIFEST = resolve(process.cwd(), 'src', 'data', 'seoLastModified.json');

interface LastModifiedRecord {
  hash: string;
  lastModified: string;
}

/**
 * A sitemap `lastmod` is only useful to a crawler if it marks a real content
 * change. Stamping every build date on all 400 URLs tells Google the whole site
 * changed daily, so it learns to ignore the signal. Instead, fingerprint each
 * page's own content and keep the stored date until that fingerprint moves.
 */
function semanticBodyForFingerprint(body: string): string {
  return body
    // Strip interactive utility chrome and inline scripts so shared template tweaks
    // do not bump every URL's sitemap lastmod date when semantic page content is unchanged.
    .replace(/<div class="seo-utility-actions">[\s\S]*?<\/div>/g, '')
    .replace(/<script>[\s\S]*?<\/script>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function resolveLastModified(pages: PageFingerprint[]): Promise<Map<string, string>> {
  let stored: Record<string, LastModifiedRecord> = {};
  try {
    stored = JSON.parse(await readFile(LASTMOD_MANIFEST, 'utf8')) as Record<string, LastModifiedRecord>;
  } catch {
    stored = {};
  }
  const next: Record<string, LastModifiedRecord> = {};
  const dates = new Map<string, string>();
  for (const page of pages) {
    // Hash only the page's meaningful content, not utility chrome or scripts, so
    // layout tweaks do not invalidate sitemap lastmod dates across the whole site.
    const semanticBody = semanticBodyForFingerprint(page.body);
    const hash = createHash('sha1').update(`${page.title}\n${page.description}\n${semanticBody}`).digest('hex');
    const previous = stored[page.path];
    const lastModified = previous?.hash === hash ? previous.lastModified : LAST_MODIFIED;
    next[page.path] = { hash, lastModified };
    dates.set(page.path, lastModified);
  }
  const ordered = Object.fromEntries(Object.entries(next).sort(([left], [right]) => left.localeCompare(right)));
  await writeFile(LASTMOD_MANIFEST, `${JSON.stringify(ordered, null, 2)}\n`, 'utf8');
  return dates;
}

async function writePage(page: SeoPage, lastModified: string): Promise<void> {
  const directory = resolve(PUBLIC_DIR, page.path.replace(/^\//, ''));
  await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, 'index.html'), pageShell(page, lastModified), 'utf8');
}

async function removeStaleGeneratedDirectories(parent: string, expectedNames: Set<string>): Promise<void> {
  const directory = resolve(PUBLIC_DIR, parent);
  await mkdir(directory, { recursive: true });
  const entries = await readdir(directory, { withFileTypes: true });
  await Promise.all(entries
    .filter((entry) => entry.isDirectory() && !expectedNames.has(entry.name))
    .map((entry) => rm(resolve(directory, entry.name), { recursive: true, force: true })));
}

async function removeDuplicateIndexFiles(parent: string): Promise<void> {
  const directory = resolve(PUBLIC_DIR, parent);
  await mkdir(directory, { recursive: true });
  const entries = await readdir(directory, { withFileTypes: true });
  await Promise.all(entries
    .filter((entry) => entry.isFile() && /^index \d+\.html$/.test(entry.name))
    .map((entry) => rm(resolve(directory, entry.name), { force: true })));
}

async function generate(): Promise<void> {
  const playableSongs = PLAYABLE_SONGS;
  const publicSongs = playableSongs.map((song) => ({
    ...song,
    wordsIndicated: hasPublicWordEvidence(song),
    catalogueReview: song.catalogueReview ?? (WORSHIP_VIDEO_AUDIT[song.youtubeId] && hasPublicWordEvidence(song)
      ? 'Word evidence and embed checked'
      : undefined),
    qualityCheckedOn: song.qualityCheckedOn ?? WORSHIP_VIDEO_AUDIT[song.youtubeId]?.auditedAt,
  }));
  await mkdir(resolve(PUBLIC_DIR, 'catalogue'), { recursive: true });
  await writeFile(
    resolve(PUBLIC_DIR, 'catalogue', 'worship-songs.json'),
    JSON.stringify(buildCompactCatalogue(publicSongs)),
    'utf8',
  );
  await writeFile(
    resolve(PUBLIC_DIR, 'catalogue', 'worship-songs-starter.json'),
    JSON.stringify(buildCompactCatalogue(starterCatalogue(publicSongs))),
    'utf8',
  );
  await writeFile(
    resolve(PUBLIC_DIR, 'catalogue', 'familiar-song-families.json'),
    JSON.stringify(SONG_FAMILIES),
    'utf8',
  );
  // Emit compact per-language shards so visitors arriving from /languages/<slug>/
  // load only their chosen language (~10–250 KB) instead of the full 11 MB catalogue.
  const shardDir = resolve(PUBLIC_DIR, 'catalogue', 'languages');
  await rm(shardDir, { recursive: true, force: true });
  await mkdir(shardDir, { recursive: true });
  const publicSongsByLanguage = new Map<string, WorshipSong[]>();
  for (const song of publicSongs) {
    const lang = song.language ?? 'English';
    if (lang === 'Language not stated') continue;
    const bucket = publicSongsByLanguage.get(lang);
    if (bucket) bucket.push(song);
    else publicSongsByLanguage.set(lang, [song]);
  }
  await Promise.all([...publicSongsByLanguage.entries()]
    .filter(([, bucket]) => bucket.length >= MIN_LANGUAGE_PAGE_VIDEOS)
    .map(([lang, bucket]) => writeFile(
      resolve(shardDir, `${slugify(lang)}.json`),
      JSON.stringify(buildCompactCatalogue(bucket)),
      'utf8',
    )));
  const uniquePlayableVideos = UNIQUE_PLAYABLE_VIDEOS;
  const namedLanguageCount = NAMED_LANGUAGE_COUNT;
  const languageGroups = new Map<string, WorshipSong[]>();
  const arrangementGroups = new Map<string, WorshipSong[]>();
  for (const song of playableSongs) {
    const language = song.language ?? 'English';
    languageGroups.set(language, [...(languageGroups.get(language) ?? []), song]);
    const arrangement = inferWorshipArrangement(song);
    arrangementGroups.set(arrangement, [...(arrangementGroups.get(arrangement) ?? []), song]);
  }

  // Group songs into familiar-song families before the language pages are built,
  // so each language page can name the well-known songs it actually carries and
  // link to those collections. Only families that get their own page are linked.
  const songsByFamily = new Map<string, WorshipSong[]>();
  for (const song of playableSongs) {
    if (!hasPublicWordEvidence(song) || !hasNamedLanguage(song)) continue;
    const family = songFamilyForSong(song);
    if (!family) continue;
    const familySongs = songsByFamily.get(family.slug) ?? [];
    familySongs.push(song);
    songsByFamily.set(family.slug, familySongs);
  }
  const songFamilies = SONG_FAMILIES
    .map((family) => [family, songsByFamily.get(family.slug) ?? []] as const)
    .filter(([, songs]) => new Set(songs.map((song) => song.language ?? 'English')).size >= 2);
  const publishedFamilies = songFamilies.map(([family]) => family);

  const languages = [...languageGroups.entries()]
    .filter(([language, songs]) => language !== 'Language not stated' && songs.length >= MIN_LANGUAGE_PAGE_VIDEOS)
    .sort((left, right) => right[1].length - left[1].length || left[0].localeCompare(right[0]));
  const languageNames = languages.map(([language]) => language);
  const languageAreas = new Map(languages.map(([language, songs]) => [language, dominantArea(songs)]));
  const languagePages = languages.map(([language, songs], index) => {
    // Point each collection at its regional neighbours first — someone reading
    // the Luganda page is far likelier to want Swahili than whichever language
    // happens to sit next to it by catalogue size — then top up by size so every
    // page still carries a full set of links.
    const area = languageAreas.get(language);
    const neighbours = area
      ? languageNames.filter((name) => name !== language && languageAreas.get(name) === area)
      : [];
    const filler = Array.from(
      { length: Math.max(0, languageNames.length - 1) },
      (_, offset) => languageNames[(index + offset + 1) % languageNames.length],
    ).filter((name) => name !== language && !neighbours.includes(name));
    const related = [...neighbours, ...filler].slice(0, 8);
    return languagePage(language, songs, related, publishedFamilies);
  });
  const publishedLanguageSlugs = new Set(languagePages.map((page) => page.path.split('/').filter(Boolean).at(-1)!));

  const arrangements = [...arrangementGroups.entries()]
    .filter(([arrangement]) => arrangement !== 'Arrangement not stated')
    .sort((left, right) => right[1].length - left[1].length || left[0].localeCompare(right[0]));
  const arrangementNames = arrangements.map(([arrangement]) => arrangement);
  const arrangementPages = arrangements.map(([arrangement, songs]) => arrangementPage(arrangement, songs, arrangementNames));

  const seasons = WORSHIP_SEASONS
    .map((season) => [season, playableSongs.filter((song) => inferWorshipSeasons(song).includes(season))] as const)
    .filter(([, songs]) => songs.length >= 3);
  const seasonNames = seasons.map(([season]) => season);
  const seasonPages = seasons.map(([season, songs]) => seasonPage(season, songs, seasonNames));

  const presentations = LANGUAGE_PRESENTATIONS
    .map((presentation) => [presentation, playableSongs.filter((song) => inferLanguagePresentation(song) === presentation)] as const)
    .filter(([, songs]) => songs.length >= 3);
  const presentationNames = presentations.map(([presentation]) => presentation);
  const presentationPages = presentations.map(([presentation, songs]) => presentationPage(presentation, songs, presentationNames));

  const songById = new Map<string, WorshipSong>();
  for (const song of playableSongs) {
    if (!songById.has(song.youtubeId)) songById.set(song.youtubeId, song);
  }
  const songFamilyPages = songFamilies.map(([family, songs]) => songFamilyPage(family, songs));
  const videoPages = VIDEO_WATCH_PAGES.map((video) => videoWatchPage(video, VIDEO_WATCH_PAGES, {
    songById,
    languageGroups,
    songsByFamily,
    publishedLanguageSlugs,
  }));

  // Build indexed hymn-book collections from the playable catalogue.
  const hymnalGroups = new Map<string, HymnalEntryRow[]>();
  for (const song of playableSongs) {
    for (const ref of songHymnalReferences(song)) {
      const list = hymnalGroups.get(ref.hymnal) ?? [];
      list.push({ number: ref.number, tune: ref.tune, song });
      hymnalGroups.set(ref.hymnal, list);
    }
  }
  const activeHymnals = HYMNAL_COLLECTION_OPTIONS.filter((hymnal) => (hymnalGroups.get(hymnal.code)?.length ?? 0) >= 3);
  const hymnalPages = activeHymnals.map((hymnal) => hymnalPage(hymnal, hymnalGroups.get(hymnal.code) ?? [], activeHymnals));

  const occasionGroups = CHURCH_OCCASIONS.map((occasion) => [
    occasion,
    playableSongs.filter((song) => occasion.matcher(song)),
  ] as const);
  const occasionPages = occasionGroups.map(([occasion, songs]) => occasionPage(occasion, songs));
  const occasionIndex: SeoPage = {
    path: '/occasions/',
    title: 'Worship Lyric Videos by Church Occasion | Funerals & Weddings',
    description: 'Browse free church worship lyric videos and hymns by occasion: funerals and memorials, weddings, Holy Communion, and children’s or all-age services.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Church occasions</span></nav><article class="seo-hero"><p class="seo-eyebrow">Pastoral &amp; special services</p><h1>Worship lyric videos by church occasion</h1><p class="seo-lead">Find dependable YouTube hymns and worship songs with words on screen for funerals, weddings, Holy Communion and all-age services — free with no account.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Open the free song finder</a><a class="seo-button seo-button--quiet" href="/seasons/">Browse church seasons</a></div></article><section class="seo-section"><div class="seo-card-grid">${occasionGroups.map(([occasion, songs]) => `<a class="seo-card" href="/occasions/${occasion.slug}/"><strong>${escapeHtml(occasion.label)}</strong><span>${songs.length.toLocaleString('en-GB')} playable lyric videos · view list</span></a>`).join('')}</div></section>`,
    schema: [
      {
        '@type': 'CollectionPage',
        name: 'Worship lyric videos by church occasion',
        url: `${SITE}/occasions/`,
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: occasionPages.length,
          itemListElement: occasionPages.map((page, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: canonicalUrl(page.path),
            name: page.title,
          })),
        },
      },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Church occasions', path: '/occasions/' }]),
    ],
  };

  const translationEntries = [...TRANSLATION_HUB_LANGUAGES]
    .map((language) => [
      language,
      (languageGroups.get(language) ?? []).filter((song) => /English subtitles|Bilingual/i.test(inferLanguagePresentation(song))),
    ] as const)
    .filter(([, songs]) => songs.length >= 10)
    .sort((left, right) => right[1].length - left[1].length || left[0].localeCompare(right[0]));
  const translationLanguages = translationEntries.map(([language]) => language);
  const translationPages = translationEntries.map(([language, songs]) => translationHubPage(language, songs, translationLanguages));
  const translationIndex: SeoPage = {
    path: '/translations/',
    title: 'Multilingual Worship Songs with English Subtitles | Free',
    description: `Browse ${translationPages.length} major languages of Christian worship songs with English subtitles and bilingual lyrics — including Spanish, Twi, Yoruba, Arabic, Farsi and Tamil.`,
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>English subtitles</span></nav><article class="seo-hero"><p class="seo-eyebrow">Sing together across languages</p><h1>Multilingual worship songs with English subtitles and translations</h1><p class="seo-lead">Find native-language Christian worship videos carrying English subtitles or bilingual lyrics across ${translationPages.length} major collections so mixed-language churches can understand every verse together.</p><div class="seo-actions"><a class="seo-button" href="/formats/native-worship-english-subtitles/">Browse all English-subtitled videos</a><a class="seo-button seo-button--quiet" href="/guides/multilingual-worship/">Multilingual worship guide</a></div></article><section class="seo-section"><div class="seo-card-grid">${translationEntries.map(([language, songs]) => `<a class="seo-card" href="/translations/${slugify(language)}/"><strong>${escapeHtml(language)} + English</strong><span>${songs.length.toLocaleString('en-GB')} subtitled or bilingual videos</span></a>`).join('')}</div></section>${MULTILINGUAL_VIDEO_SECTION}`,
    schema: [
      {
        '@type': 'CollectionPage',
        name: 'Multilingual worship songs with English subtitles',
        url: `${SITE}/translations/`,
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: translationPages.length,
          itemListElement: translationPages.map((page, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: canonicalUrl(page.path),
            name: page.title,
          })),
        },
      },
      walkthroughVideoSchema('/translations/', 'M2FVnxAGwoc'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'English subtitles', path: '/translations/' }]),
    ],
  };
  const hymnalIndex: SeoPage = {
    path: '/hymnals/',
    title: 'Indexed Church Hymn Books with Lyric Videos | Free Finder',
    description: `Browse ${activeHymnals.length} indexed hymn books — including Ancient & Modern 2013, Songs of Fellowship, Redemption Songs, English Hymnal and Church Hymnary 4 — with lyric videos.`,
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Hymn books</span></nav><article class="seo-hero"><p class="seo-eyebrow">Hymn book cross-reference</p><h1>Indexed church hymn books with lyric videos</h1><p class="seo-lead">Look up hymns by book and number across ${activeHymnals.length} classic and modern hymnals, then open a playable YouTube lyric video for churches without an organist or choir.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Search by hymn number</a><a class="seo-button seo-button--quiet" href="/guides/worship-videos-for-churches-without-musicians/">Churches without musicians guide</a></div></article><section class="seo-section"><div class="seo-card-grid">${activeHymnals.map((hymnal) => `<a class="seo-card" href="/hymnals/${slugify(hymnal.name)}/"><strong>${escapeHtml(hymnal.name)} (${escapeHtml(hymnal.shortName)})</strong><span>${(hymnalGroups.get(hymnal.code)?.length ?? 0).toLocaleString('en-GB')} playable hymns · ${escapeHtml(hymnal.tradition)}</span></a>`).join('')}</div></section>${HYMNALS_VIDEO_SECTION}<section class="seo-section seo-help"><h2>Check tune, verses and licensing</h2><p>Hymn-book numbers help you find matching titles quickly, but different editions and YouTube uploads can vary in tune or verse selection. Always watch the exact upload before your service and confirm your church's music and projection licences.</p></section>`,
    schema: [
      {
        '@type': 'CollectionPage',
        name: 'Indexed church hymn books with lyric videos',
        url: `${SITE}/hymnals/`,
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: hymnalPages.length,
          itemListElement: hymnalPages.map((page, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: canonicalUrl(page.path),
            name: page.title,
          })),
        },
      },
      walkthroughVideoSchema('/hymnals/', '6JU8Xw1WAGI'),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Hymn books', path: '/hymnals/' }]),
    ],
  };

  const embedSnippet = `<iframe src="${SITE}/embed/" title="Worship Word Video — Free Church Song Finder" width="100%" height="260" style="border:0;border-radius:14px;max-width:680px;" loading="lazy"></iframe>\n<p><a href="${SITE}/">Free worship lyric videos powered by Worship Word Video</a></p>`;
  const embedWidgetPage: SeoPage = {
    path: '/embed-widget/',
    title: 'Embed Free Worship Lyric Video Finder on Your Church Site',
    description: 'Add a free, lightweight worship lyric video search box to your church or ministry website with three lines of HTML. No account, no tracking, no cost.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Embed widget</span></nav><article class="seo-hero"><p class="seo-eyebrow">Free church website tool</p><h1>Embed the free worship lyric video finder on your church website</h1><p class="seo-lead">Help congregation members, small-group leaders and bilingual worshippers search 73,000+ YouTube worship songs and hymns directly from your parish or ministry website — free, lightweight and with no sign-up.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Open the full finder</a><a class="seo-button seo-button--quiet" href="/about/">How the catalogue is checked</a></div></article><section class="seo-section"><h2>Live preview</h2><p>Here is how the embedded finder looks on a church resource page. Searches open in a new tab on Worship Word Video so visitors never lose their place on your site.</p><div class="seo-embed-preview"><iframe src="/embed/" title="Live preview of the Worship Word Video embeddable finder" loading="lazy"></iframe></div></section><section class="seo-section"><h2>Copy and paste into your website</h2><p>Paste this HTML snippet into WordPress (Custom HTML block), Squarespace, Wix, ChurchSuite, or any plain HTML page:</p><pre class="seo-code-box" id="embed-snippet">${escapeHtml(embedSnippet)}</pre><div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-copy="embed-snippet">Copy embed code</button><button type="button" class="seo-utility-btn" data-seo-share>Share this page</button></div></section><section class="seo-section seo-help"><h2>Privacy and independence</h2><p>The embed widget loads no third-party advertising or tracking cookies and requires no account. Worship Word Video links to public YouTube uploads and does not host recordings or grant church music licences.</p></section>`,
    schema: [
      {
        '@type': 'WebPage',
        '@id': `${SITE}/embed-widget/#page`,
        url: `${SITE}/embed-widget/`,
        name: 'Embed Free Worship Lyric Video Finder on Your Church Site',
        description: 'Add a free worship lyric video search box to any church or ministry website.',
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
      },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Embed widget', path: '/embed-widget/' }]),
    ],
  };

  const languageIndex: SeoPage = {
    path: '/languages/',
    title: `Worship Songs with Lyrics in ${languagePages.length} Languages | Free Finder`,
    description: `Explore worship and hymn videos with words across ${languagePages.length} substantial language collections for international and multilingual churches.`,
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Languages</span></nav><article class="seo-hero"><p class="seo-eyebrow">International worship</p><h1>Worship videos by language</h1><p class="seo-lead">Browse ${languagePages.length} language collections with playable Christian worship and hymn videos. Each page explains the available vocal, lyrics and subtitle formats and links into the free filtered finder.</p><a class="seo-button" href="/#main-content">Search the complete catalogue</a></article><section class="seo-section"><div class="seo-card-grid">${languages.map(([language, songs]) => `<a class="seo-card" href="/languages/${slugify(language)}/"><strong>${escapeHtml(language)}</strong><span>${songs.length.toLocaleString('en-GB')} playable videos</span></a>`).join('')}</div></section>`,
    schema: [
      { '@type': 'CollectionPage', name: 'Worship videos by language', url: `${SITE}/languages/`, mainEntity: { '@type': 'ItemList', numberOfItems: languagePages.length, itemListElement: languagePages.map((page, index) => ({ '@type': 'ListItem', position: index + 1, url: canonicalUrl(page.path), name: page.title })) } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Languages', path: '/languages/' }]),
    ],
  };

  const arrangementIndex: SeoPage = {
    path: '/arrangements/',
    title: 'Worship Videos by Style | Contemporary, Gospel, Choir & Hymns',
    description: 'Browse worship videos with words by musical style, including contemporary worship, gospel, choir, traditional hymns, acoustic and live versions.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Worship styles</span></nav><article class="seo-hero"><p class="seo-eyebrow">Find the right arrangement</p><h1>Worship videos by musical style</h1><p class="seo-lead">Choose the sound and presentation that fits your congregation, then preview the exact video before adding it to a service playlist.</p></article><section class="seo-section"><div class="seo-card-grid">${arrangements.map(([arrangement, songs]) => `<a class="seo-card" href="/arrangements/${slugify(arrangement)}/"><strong>${escapeHtml(arrangement)}</strong><span>${songs.length.toLocaleString('en-GB')} playable videos</span></a>`).join('')}</div></section>`,
    schema: [
      { '@type': 'CollectionPage', name: 'Worship videos by musical style', url: `${SITE}/arrangements/` },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Worship styles', path: '/arrangements/' }]),
    ],
  };

  const seasonIndex: SeoPage = {
    path: '/seasons/',
    title: 'Church Season Worship Videos | Christmas, Easter & More',
    description: 'Browse worship songs and hymns with lyrics for Advent, Christmas, Lent and Holy Week, Easter, Pentecost, Harvest and Thanksgiving.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Church seasons</span></nav><article class="seo-hero"><p class="seo-eyebrow">Seasonal worship planning</p><h1>Worship videos for the church year</h1><p class="seo-lead">Find playable worship songs and hymns with words for Advent, Christmas, Lent and Holy Week, Easter, Pentecost, Harvest and Thanksgiving. Open any collection directly in the finder, then preview the exact video before church use.</p></article><section class="seo-section"><div class="seo-card-grid">${seasons.map(([season, songs]) => `<a class="seo-card" href="/seasons/${slugify(season)}/"><strong>${escapeHtml(season)}</strong><span>${songs.length.toLocaleString('en-GB')} playable videos with words or subtitles</span></a>`).join('')}</div></section><section class="seo-section seo-help"><h2>Use seasonal labels carefully</h2><p>Seasonal matches come from song titles, familiar hymn names and public catalogue metadata. Review every choice for the readings, theology and tradition of your own church service.</p></section>`,
    schema: [
      { '@type': 'CollectionPage', name: 'Worship videos for the church year', url: `${SITE}/seasons/`, mainEntity: { '@type': 'ItemList', numberOfItems: seasonPages.length, itemListElement: seasonPages.map((page, index) => ({ '@type': 'ListItem', position: index + 1, url: canonicalUrl(page.path), name: page.title })) } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Church seasons', path: '/seasons/' }]),
    ],
  };

  const presentationIndex: SeoPage = {
    path: '/formats/',
    title: 'Worship Videos by Lyrics & Subtitle Format | Churches',
    description: 'Browse worship videos by vocal, lyrics and subtitle format, including English words, translated subtitles, native-language words and bilingual videos.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Lyrics & subtitle formats</span></nav><article class="seo-hero"><p class="seo-eyebrow">Know what people will hear and read</p><h1>Worship videos by lyrics and subtitle format</h1><p class="seo-lead">Choose whether your congregation needs English words, translated subtitles, a native-language vocal with English subtitles, native-language words or a bilingual presentation.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Search the complete catalogue</a><a class="seo-button seo-button--quiet" href="/guides/multilingual-worship/">Plan multilingual worship</a></div></article><section class="seo-section"><div class="seo-card-grid">${presentations.map(([presentation, songs]) => { const details = PRESENTATION_PAGE_DETAILS[presentation]; return `<a class="seo-card" href="/formats/${details.slug}/"><strong>${escapeHtml(details.heading)}</strong><span>${songs.length.toLocaleString('en-GB')} playable videos</span></a>`; }).join('')}</div></section><section class="seo-section seo-help"><h2>What the labels can and cannot tell you</h2><p>Labels are based on public uploader metadata and conservative catalogue checks. They make searching faster, but they do not replace a complete preview or review by a fluent speaker and trusted church leader.</p></section>`,
    schema: [
      { '@type': 'CollectionPage', name: 'Worship videos by lyrics and subtitle format', url: `${SITE}/formats/`, mainEntity: { '@type': 'ItemList', numberOfItems: presentationPages.length, itemListElement: presentationPages.map((page, index) => ({ '@type': 'ListItem', position: index + 1, url: canonicalUrl(page.path), name: page.title })) } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Lyrics and subtitle formats', path: '/formats/' }]),
    ],
  };

  const songFamilyIndex: SeoPage = {
    path: '/songs/',
    title: 'Familiar Worship Songs in Different Languages | Churches',
    description: 'Compare 100 familiar modern worship songs and hymns in multiple languages, with clear vocal, lyrics, translation and subtitle labels for church services.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Songs across languages</span></nav><article class="seo-hero"><p class="seo-eyebrow">Familiar songs, more languages</p><h1>100 familiar worship songs in different languages</h1><p class="seo-lead">Start with a familiar modern worship song or hymn, then compare native-language covers, translated subtitles, English subtitles and bilingual versions. Every result opens in the same simple finder so you can preview the exact YouTube upload before church use.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Search the complete catalogue</a><a class="seo-button seo-button--quiet" href="/guides/multilingual-worship/">Plan multilingual worship</a></div></article><section class="seo-section"><div class="seo-card-grid">${songFamilies.map(([family, songs]) => { const languageCount = new Set(songs.map((song) => song.language ?? 'English')).size; return `<a class="seo-card" href="/songs/${family.slug}/"><strong>${escapeHtml(family.title)}</strong><span>${songs.length.toLocaleString('en-GB')} playable versions across ${languageCount.toLocaleString('en-GB')} languages</span></a>`; }).join('')}</div></section><section class="seo-section seo-help"><h2>Why these collections are selective</h2><p>Every song in this collection has word-video evidence in at least two named languages. The site does not create empty pages for song titles without useful multilingual results, and it does not reproduce copyrighted lyrics.</p></section>`,
    schema: [
      { '@type': 'CollectionPage', name: 'Well-known worship songs in different languages', url: `${SITE}/songs/`, mainEntity: { '@type': 'ItemList', numberOfItems: songFamilyPages.length, itemListElement: songFamilyPages.map((page, index) => ({ '@type': 'ListItem', position: index + 1, url: canonicalUrl(page.path), name: page.title })) } },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Songs across languages', path: '/songs/' }]),
    ],
  };

  const videoLanguageGroups = [...new Map(VIDEO_WATCH_PAGES.map((video) => [
    video.language,
    VIDEO_WATCH_PAGES
      .filter((candidate) => candidate.language === video.language)
      .sort((left, right) => left.catalogueTitle.localeCompare(right.catalogueTitle)),
  ])).entries()].sort((left, right) => {
    if (left[0] === 'English') return -1;
    if (right[0] === 'English') return 1;
    return right[1].length - left[1].length || left[0].localeCompare(right[0]);
  });
  const videoLanguageNavigation = videoLanguageGroups.map(([language, videos]) => `<a class="seo-card" href="#${slugify(language)}"><strong>${escapeHtml(language)}</strong><span>${videos.length} verified ${videos.length === 1 ? 'video' : 'videos'}</span></a>`).join('');
  const videoLanguageSections = videoLanguageGroups.map(([language, videos]) => {
    const languageSlug = slugify(language);
    const languagePath = publishedLanguageSlugs.has(languageSlug) ? `/languages/${languageSlug}/` : '/languages/';
    return `<section class="seo-section"><h2 id="${languageSlug}">${escapeHtml(language)} worship watch pages</h2><p>${videos.length === 1 ? 'One current featured video is' : `${videos.length} current featured videos are`} available in this verified collection. <a href="${languagePath}">Explore ${escapeHtml(language)} and other language collections</a> for more searchable versions.</p><div class="seo-video-grid">${verifiedVideoCards(videos)}</div></section>`;
  }).join('');

  const videoIndex: SeoPage = {
    path: '/videos/',
    title: 'Featured Worship Lyric Videos | Verified Watch Pages',
    description: `Watch ${videoPages.length} curated English and multilingual YouTube worship videos with words, verified embeds and clear language and presentation labels.`,
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Featured videos</span></nav><article class="seo-hero"><p class="seo-eyebrow">Dedicated worship watch pages</p><h1>Featured worship lyric videos</h1><p class="seo-lead">Watch ${videoPages.length} carefully selected English and multilingual worship videos on dedicated pages. Every featured embed was checked as playable, and its original YouTube publication date was verified for accurate video search data.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Search the complete catalogue</a><a class="seo-button seo-button--quiet" href="/languages/">Browse every language collection</a><a class="seo-button seo-button--quiet" href="/about/">How videos are checked</a></div></article><section class="seo-stats"><div><strong>${videoPages.length}</strong><span>verified watch pages</span></div><div><strong>${videoLanguageGroups.length}</strong><span>languages represented</span></div><div><strong>${VIDEO_WATCH_PAGES.filter((video) => video.familySlug).length}</strong><span>familiar-song versions</span></div></section><section class="seo-section"><h2>Browse verified videos by language</h2><div class="seo-card-grid">${videoLanguageNavigation}</div></section>${videoLanguageSections}<section class="seo-section seo-help"><h2>Why the watch-page collection is selective</h2><p>The complete finder contains tens of thousands of searchable links. This smaller collection is reserved for videos whose current YouTube embed and original publication date could both be verified. That keeps the video sitemap and structured data accurate instead of making unsupported claims for every catalogue result.</p><p><a class="seo-text-link" href="/about/">Read the catalogue and editorial method →</a></p></section>`,
    schema: [
      {
        '@type': 'CollectionPage',
        name: 'Featured worship lyric video watch pages',
        url: `${SITE}/videos/`,
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: videoPages.length,
          itemListElement: VIDEO_WATCH_PAGES.map((video, index) => ({
            '@type': 'ListItem', position: index + 1, url: canonicalUrl(video.path), name: video.videoTitle,
          })),
        },
      },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Featured videos', path: '/videos/' }]),
    ],
  };

  const guideIndex: SeoPage = {
    path: '/guides/',
    title: 'Practical Worship Video Guides for Churches',
    description: 'Free practical guides for selecting worship word videos, planning multilingual services and using a second church projection screen.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Guides</span></nav><article class="seo-hero"><p class="seo-eyebrow">Church worship resources</p><h1>Practical worship video guides</h1><p class="seo-lead">Short, responsible guidance for choosing videos, welcoming multilingual congregations and running a clean projection screen.</p></article><section class="seo-section"><div class="seo-card-grid">${GUIDE_PAGES.map((page) => `<a class="seo-card" href="${page.path}"><strong>${escapeHtml(page.title)}</strong><span>${escapeHtml(page.description)}</span></a>`).join('')}</div></section>`,
    schema: [
      { '@type': 'CollectionPage', name: 'Practical worship video guides for churches', url: `${SITE}/guides/` },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/guides/' }]),
    ],
  };

  const aboutPage: SeoPage = {
    path: '/about/',
    title: 'About Worship Word Video | Catalogue & Review Method',
    description: 'Learn who created Worship Word Video, how its multilingual YouTube worship catalogue is checked, and what churches must review before using a video.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>About</span></nav><article class="seo-hero"><p class="seo-eyebrow">Purpose, people and catalogue quality</p><h1>About Worship Word Video</h1><p class="seo-lead">Stephen Norcross created Worship Word Video to save church leaders hours of searching for YouTube worship videos with readable words, especially in churches without musicians and congregations where people worship in more than one language.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Open the worship finder</a><a class="seo-button seo-button--quiet" href="/videos/">Browse verified watch pages</a></div></article><section class="seo-stats"><div><strong>${uniquePlayableVideos.toLocaleString('en-GB')}</strong><span>unique searchable videos</span></div><div><strong>${namedLanguageCount}</strong><span>named languages</span></div><div><strong>${VIDEO_WATCH_PAGES.length}</strong><span>verified watch pages</span></div></section><section class="seo-section"><h2>Meet the creator</h2><p>I live in Lancashire with my wife, our three children, and a blue whippet, and I am currently a full-time trainee vicar (Church of England ordinand) at Emmanuel Theological College.</p><p>Before starting full-time training, I spent seven years as senior pastor of a multicultural, multilingual church and years working on the frontline with refugees and asylum seekers, including helping co-found a local refugee housing charity. Music and words have also run through my whole life — from studying Popular Music and teaching music to leading worship and writing liturgy.</p><p>Worship Word Video grew straight out of those years, combined with my love of problem-solving and tinkering with computers. Time and again, I saw churchwardens and volunteers in small churches without musicians spend hours trawling YouTube for hymns with clear words on screen — and I watched refugees’ and asylum seekers’ faces light up the moment they could finally sing worship in their own heart language. This free site exists to take that quiet headache away, helping ordinary churches love God, welcome their neighbours, and sing together.</p></section><section class="seo-section"><h2>Why the tool exists</h2><p>Many churches do not have a pianist, organist or worship band available for every service. Finding an appropriate video can take much longer than expected: the recording needs a singable arrangement, clear on-screen words, suitable language, accurate subtitles and an ending that works in public worship. This directory brings those practical search needs into one place.</p><p>The English catalogue remains central. Multilingual collections also help churches include people who worship most naturally in Persian/Farsi, Urdu, Arabic, Portuguese, Italian and many other heart languages.</p></section><section class="seo-section"><h2>How catalogue entries are checked</h2><ol><li><strong>Words evidence:</strong> an entry needs public uploader wording or maintained catalogue evidence indicating lyrics, words or subtitles.</li><li><strong>Useful labels:</strong> language, vocal/subtitle format and arrangement are recorded from uploader metadata where possible and otherwise inferred conservatively.</li><li><strong>Verified watch pages:</strong> the smaller featured collection is checked for current YouTube playback, embedding, title, uploader, duration and original publication date.</li><li><strong>Corrections:</strong> unavailable, misleading or unsuitable entries can be reported and removed from public results.</li></ol><p>The catalogue is intentionally transparent about the boundary of these checks. Automated playback and metadata checks cannot confirm translation accuracy, theology or congregational suitability.</p></section><section class="seo-section"><h2>What churches still need to review</h2><p>Watch the complete upload before a service. Check every visible word, translation, spoken introduction, verse order, key, tempo, sound level and ending. For multilingual material, ask a fluent speaker and a trusted church leader to review the exact version. Churches remain responsible for the music, projection, recording and streaming permissions relevant to their service and country.</p><p><a class="seo-text-link" href="/guides/church-youtube-lyric-videos/">Use the complete church video checklist →</a></p></section><section class="seo-section"><h2>YouTube, copyright and independence</h2><p>Worship Word Video is a search and playlist-planning directory. It does not host recordings, download videos or reproduce full song lyrics. Videos remain hosted by YouTube and can be changed, restricted or removed by their uploaders. Worship Word Video is not YouTube and does not claim ownership of third-party music, recordings, translations or video artwork.</p></section><section class="seo-section"><h2>Kairos Housing</h2><p>Stephen previously worked for and helped co-found Kairos Housing, a charity supporting people seeking sanctuary and people at risk of homelessness — <strong>Rebuilding lives with dignity</strong>. Use of the worship finder is not conditional on a donation. People who choose to support the charity can give through Kairos Housing's own secure donation page.</p><p><a class="seo-text-link" href="https://operations.kairoshousing.org.uk/donate" rel="noopener noreferrer">Support Kairos Housing →</a></p></section><section class="seo-section seo-help"><h2>Contact, corrections and language review</h2><p>Email <a href="mailto:${PUBLIC_CONTACT_EMAIL}?subject=Worship%20Word%20Video%20enquiry">${PUBLIC_CONTACT_EMAIL}</a> with a question, broken-video report or correction. Fluent speakers and church leaders can also <a href="/guides/review-multilingual-worship-videos/">help review a language collection</a>. Please identify the exact page and video without copying full copyrighted lyrics into the message.</p></section>`,
    schema: [
      {
        '@type': 'AboutPage',
        '@id': `${SITE}/about/#page`,
        url: `${SITE}/about/`,
        name: 'About Worship Word Video',
        description: 'Purpose, creator and catalogue review method for Worship Word Video.',
        isPartOf: { '@id': `${SITE}/#website` },
        about: { '@id': `${SITE}/#organization` },
        dateModified: LAST_MODIFIED,
      },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'About', path: '/about/' }]),
    ],
  };

  const legalPage: SeoPage = {
    path: '/legal/',
    title: 'Terms, Privacy & Church Copyright Guidance | Worship Word Video',
    description: 'Terms of use, privacy and cookies notice, church music licensing boundaries (CCLI, PRS, PPL), content-reporting route and Kairos Housing charity details.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Terms, privacy &amp; copyright</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Legal, privacy &amp; licensing clarity</p><h1>Terms, privacy and church copyright guidance</h1><p class="seo-lead">Worship Word Video is a free directory and playlist-planning tool pointing to public YouTube uploads. It does not host recordings, reproduce copyrighted lyrics or grant church music licences.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Open the free finder</a><a class="seo-button seo-button--quiet" href="/about/">About &amp; catalogue method</a></div></article>
    <section class="seo-section"><h2>Copyright and church licensing</h2><p><strong>Using Worship Word Video does not grant permission to copy lyrics, perform music publicly, project words, record worship or livestream a service.</strong> Music, lyrics, recordings and videos can have separate rights holders. Each church remains responsible for its own licences and reporting (such as CCLI, PPL PRS, publisher or platform permissions).</p><p>Worship Word Video stores video identifiers and public uploader metadata and embeds YouTube's official privacy-enhanced player (<code>youtube-nocookie.com</code>). It is not affiliated with YouTube or CCLI and does not claim ownership of third-party songs, recordings or artwork.</p></section>
    <section class="seo-section"><h2>Terms of use</h2><p>The service is provided free of charge and “as available”. We do not guarantee uninterrupted playback, lyrical accuracy, theological suitability or that a third-party YouTube upload will remain public or ad-free. Always watch every video from start to finish before a service and keep a separate backup of important service plans. These terms are governed by the law of England and Wales.</p></section>
    <section class="seo-section"><h2>Privacy and cookies</h2><p>No user account is required or offered. Service playlists and trim timings are stored locally in your own browser storage. Anonymous aggregate usage counts (page visits, searches, previews, playlist additions, projection launches and per-video Top 10 click totals) use a random page-lifetime session identifier with no IP addresses, account IDs, search terms or playlist names, and expire after 13 months. We also use cookie-free Vercel Web Analytics to measure aggregate page views, referring sites, countries and device types without cookies or cross-site tracking.</p><p>Playing a video loads YouTube's privacy-enhanced embed player, which sends technical requests to Google/YouTube under YouTube's own privacy notice. Hosting and anonymous metrics are delivered via Vercel and Supabase.</p></section>
    <section class="seo-section"><h2>Optional charity support (Kairos Housing)</h2><p>Use of Worship Word Video is completely free and never conditional on a donation. An optional footer link sends visitors directly to Kairos Housing's own donation page (<a href="https://operations.kairoshousing.org.uk/donate" rel="noopener noreferrer">operations.kairoshousing.org.uk/donate</a>); Worship Word Video does not process donations or handle payment details.</p></section>
    <section class="seo-section seo-help"><h2>Reporting a copyright or content concern</h2><p>Rights holders and church leaders can email <a href="mailto:${PUBLIC_CONTACT_EMAIL}?subject=Worship%20Word%20Video%20content%20report">${PUBLIC_CONTACT_EMAIL}</a> with the exact page or YouTube video ID and reason for concern. Disputed entries can be hidden or removed promptly from this directory (note that removal here does not delete the video from YouTube).</p></section>`,
    schema: [
      {
        '@type': 'WebPage',
        '@id': `${SITE}/legal/#page`,
        url: `${SITE}/legal/`,
        name: 'Terms, privacy and church copyright guidance',
        description: 'Terms of use, privacy notice, church copyright licensing guidance and content reporting for Worship Word Video.',
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        dateModified: LAST_MODIFIED,
      },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Terms, privacy & copyright', path: '/legal/' }]),
    ],
  };

  const featuredTopIds = [
    '-f4MUUMWMV4', 'DXDGE_lRI0E', 'DFGDU3XZmms', '7PPJMrjXEJY', 'FC9X1YNvN9Q',
    'n1pYR5jjF5Q', '8Jy04FBDacM', '5P4TAOvqTwU', '90Yk0RjGV7g', 'gvotZJGCbRc',
  ];
  const watchById = new Map(VIDEO_WATCH_PAGES.map((video) => [video.youtubeId, video]));
  const topChartVideos = featuredTopIds
    .map((id) => watchById.get(id))
    .filter((video): video is VideoWatchPageRecord => Boolean(video));
  const watchLookupPayload = JSON.stringify(Object.fromEntries(
    VIDEO_WATCH_PAGES.map((video) => [
      video.youtubeId,
      [video.catalogueTitle, video.language, video.presentation, video.channel, video.path, video.thumbnailUrl],
    ]),
  )).replace(/</g, '\\u003c');
  const topSongsPage: SeoPage = {
    path: '/top-songs/',
    title: 'Top Worship Lyric Videos for Churches | Most Clicked Chart',
    description: 'See the most clicked English and multilingual worship lyric videos on Worship Word Video, ranked from anonymous 30-day church usage plus verified picks.',
    body: `<nav class="seo-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><span>Top worship songs</span></nav>
    <article class="seo-hero"><p class="seo-eyebrow">Community usage &amp; verified picks</p><h1>Top worship lyric videos for churches</h1><p class="seo-lead">Explore the worship lyric videos churches are clicking and previewing most on Worship Word Video, combining anonymous 30-day click rankings with verified English and multilingual watch pages.</p><div class="seo-actions"><a class="seo-button" href="/#main-content">Open live Top 10 in the finder</a><a class="seo-button seo-button--quiet" href="/videos/">Browse all ${videoPages.length} verified watch pages</a></div><div class="seo-utility-actions"><button type="button" class="seo-utility-btn" data-seo-share>Share this chart</button></div></article>
    <section class="seo-section"><h2>Featured &amp; most-clicked worship lyric videos</h2><p id="top-songs-live-note">Showing featured verified worship lyric videos across English and top church languages. Live 30-day click counts load automatically when available.</p><div class="seo-video-grid" id="top-songs-grid">${topChartVideos.map((video, index) => `<a class="seo-video-card" data-yt-id="${video.youtubeId}" href="${video.path}"><img src="${video.thumbnailUrl}" width="480" height="360" loading="lazy" alt="${escapeHtml(`${video.catalogueTitle} (${video.language} worship lyric video)`)}"><span><strong>#${index + 1} · ${escapeHtml(video.catalogueTitle)}</strong><small>${escapeHtml(video.language)} · ${escapeHtml(video.presentation)}</small><small class="seo-live-clicks">Uploaded by ${escapeHtml(video.channel)}</small></span></a>`).join('')}</div><script>(function(){var W=${watchLookupPayload};var F=${JSON.stringify(featuredTopIds)};function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}fetch('/api/popular/?days=30&limit=10').then(function(r){return r.ok?r.json():null;}).then(function(d){if(!d||!d.totalClicks||!Array.isArray(d.items)||!d.items.length)return;var note=document.getElementById('top-songs-live-note');if(note)note.textContent='Live anonymous rankings updated from '+d.totalClicks.toLocaleString()+' church video clicks across the last '+d.windowDays+' days.';var grid=document.getElementById('top-songs-grid');if(!grid)return;var used={},rows=[];d.items.forEach(function(it){if(rows.length<10&&it&&it.youtubeId&&!used[it.youtubeId]){used[it.youtubeId]=1;rows.push({id:it.youtubeId,clicks:it.clicks});}});F.forEach(function(id){if(rows.length<10&&!used[id]){used[id]=1;rows.push({id:id,clicks:0});}});grid.innerHTML=rows.map(function(row,i){var m=W[row.id];var href=m?m[4]:'/#main-content?video='+encodeURIComponent(row.id);var thumb=m?m[5]:'https://i.ytimg.com/vi/'+encodeURIComponent(row.id)+'/hqdefault.jpg';var title=m?m[0]:'Popular worship video ('+row.id+')';var meta=m?(m[1]+' · '+m[2]):'Community pick · open in finder';var sub=row.clicks>0?(row.clicks.toLocaleString()+' clicks in last '+d.windowDays+' days'):(m?'Uploaded by '+m[3]:'Featured worship pick');return '<a class="seo-video-card" data-yt-id="'+esc(row.id)+'" href="'+esc(href)+'"><img src="'+esc(thumb)+'" width="480" height="360" loading="lazy" alt="'+esc(title)+' thumbnail"><span><strong>#'+(i+1)+' · '+esc(title)+'</strong><small>'+esc(meta)+'</small><small class="seo-live-clicks">'+esc(sub)+'</small></span></a>';}).join('');}).catch(function(){});})();</script></section>
    <section class="seo-section seo-help"><h2>How the Top 10 chart works</h2><p>Every time a church previews a video in the finder, an anonymous click count is recorded (at most once per video per browser session, with zero personal data, accounts or IP addresses stored). Want to explore beyond the Top 10? Browse by <a href="/languages/">language</a>, <a href="/hymnals/">hymn book</a>, <a href="/seasons/">church season</a> or <a href="/songs/">well-known songs across languages</a>.</p></section>`,
    schema: [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}/top-songs/#page`,
        url: `${SITE}/top-songs/`,
        name: 'Top worship lyric videos for churches',
        description: 'Most clicked English and multilingual worship lyric videos on Worship Word Video.',
        isPartOf: { '@id': `${SITE}/#website` },
        inLanguage: 'en-GB',
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: topChartVideos.length,
          itemListElement: topChartVideos.map((video, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: video.catalogueTitle,
            url: canonicalUrl(video.path),
          })),
        },
      },
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Top worship songs', path: '/top-songs/' }]),
    ],
  };

  const pages = [
    languageIndex,
    ...languagePages,
    arrangementIndex,
    ...arrangementPages,
    seasonIndex,
    ...seasonPages,
    presentationIndex,
    ...presentationPages,
    songFamilyIndex,
    ...songFamilyPages,
    hymnalIndex,
    ...hymnalPages,
    occasionIndex,
    ...occasionPages,
    translationIndex,
    ...translationPages,
    topSongsPage,
    videoIndex,
    ...videoPages,
    guideIndex,
    ...GUIDE_PAGES,
    embedWidgetPage,
    aboutPage,
    legalPage,
  ];
  await Promise.all([
    removeStaleGeneratedDirectories('languages', new Set(languagePages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('arrangements', new Set(arrangementPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('seasons', new Set(seasonPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('formats', new Set(presentationPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('songs', new Set(songFamilyPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('hymnals', new Set(hymnalPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('occasions', new Set(occasionPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('translations', new Set(translationPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('videos', new Set(videoPages.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeStaleGeneratedDirectories('guides', new Set(GUIDE_PAGES.map((page) => page.path.split('/').filter(Boolean).at(-1)!))),
    removeDuplicateIndexFiles('languages'),
    removeDuplicateIndexFiles('arrangements'),
    removeDuplicateIndexFiles('seasons'),
    removeDuplicateIndexFiles('formats'),
    removeDuplicateIndexFiles('songs'),
    removeDuplicateIndexFiles('hymnals'),
    removeDuplicateIndexFiles('occasions'),
    removeDuplicateIndexFiles('translations'),
    removeDuplicateIndexFiles('top-songs'),
    removeDuplicateIndexFiles('videos'),
    removeDuplicateIndexFiles('guides'),
    removeDuplicateIndexFiles('embed-widget'),
    removeDuplicateIndexFiles('about'),
    removeDuplicateIndexFiles('legal'),
    writeEmbedWidget(),
  ]);
  const urls = [`${SITE}/`, ...pages.map((page) => canonicalUrl(page.path))];
  const homepageSource = await Promise.all([
    readFile(resolve(process.cwd(), 'index.html'), 'utf8'),
    readFile(resolve(process.cwd(), 'src', 'App.tsx'), 'utf8'),
    readFile(resolve(process.cwd(), 'src', 'App.css'), 'utf8'),
    readFile(resolve(process.cwd(), 'src', 'components', 'Header.tsx'), 'utf8'),
    readFile(resolve(process.cwd(), 'src', 'components', 'SongLibraryDashboard.tsx'), 'utf8'),
    readFile(resolve(process.cwd(), 'src', 'components', 'SeoDiscoverySection.tsx'), 'utf8'),
  ]);
  const homepageFingerprint: PageFingerprint = {
    path: '/',
    title: 'Worship Word Video homepage',
    description: 'Public application shell and search discovery content',
    body: homepageSource.join('\n'),
  };
  const lastModifiedByPath = await resolveLastModified([homepageFingerprint, ...pages]);
  await Promise.all(pages.map((page) => writePage(page, lastModifiedByPath.get(page.path) ?? LAST_MODIFIED)));

  const homeLastModified = lastModifiedByPath.get('/') ?? LAST_MODIFIED;
  const lastModifiedByUrl = new Map<string, string>([[`${SITE}/`, homeLastModified]]);
  for (const page of pages) {
    lastModifiedByUrl.set(canonicalUrl(page.path), lastModifiedByPath.get(page.path) ?? LAST_MODIFIED);
  }
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${escapeHtml(url)}</loc><lastmod>${lastModifiedByUrl.get(url) ?? LAST_MODIFIED}</lastmod></url>`).join('\n')}\n</urlset>\n`;
  await writeFile(resolve(PUBLIC_DIR, 'sitemap.xml'), sitemap, 'utf8');
  const videoSitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n${VIDEO_WATCH_PAGES.map((video) => `  <url>
    <loc>${escapeHtml(canonicalUrl(video.path))}</loc>
    <video:video>
      <video:thumbnail_loc>${escapeHtml(video.thumbnailUrl)}</video:thumbnail_loc>
      <video:title>${escapeHtml(truncateAtWord(video.videoTitle, 100))}</video:title>
      <video:description>${escapeHtml(videoDescription(video))}</video:description>
      <video:player_loc>${escapeHtml(`https://www.youtube-nocookie.com/embed/${video.youtubeId}`)}</video:player_loc>
      <video:duration>${video.durationSeconds}</video:duration>
      <video:publication_date>${escapeHtml(video.uploadDate)}</video:publication_date>
      <video:family_friendly>yes</video:family_friendly>
      <video:requires_subscription>no</video:requires_subscription>
    </video:video>
  </url>`).join('\n')}\n</urlset>\n`;
  await writeFile(resolve(PUBLIC_DIR, 'video-sitemap.xml'), videoSitemap, 'utf8');
  // The complete catalogue is a multi-megabyte runtime payload for the finder widget, and
  // the app requests it whenever a URL carries a finder query. Crawling it added
  // over a gigabyte of download for no indexable content, since every public page
  // is pre-rendered and the smaller starter payload still populates the finder.
  await writeFile(resolve(PUBLIC_DIR, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /*?projection=1\nDisallow: /*?controller=\nDisallow: /*&controller=\nDisallow: /*?legal=\nDisallow: /*&legal=\nDisallow: /*?stats=\nDisallow: /*&stats=\nDisallow: /*?q=\nDisallow: /*&q=\nDisallow: /*?language=\nDisallow: /*&language=\nDisallow: /*?season=\nDisallow: /*&season=\nDisallow: /*?arrangement=\nDisallow: /*&arrangement=\nDisallow: /*?presentation=\nDisallow: /*&presentation=\nDisallow: /catalogue/worship-songs.json$\nDisallow: /catalogue/languages/\n\nSitemap: ${SITE}/sitemap.xml\nSitemap: ${SITE}/video-sitemap.xml\n`, 'utf8');
  await writeFile(resolve(PUBLIC_DIR, 'seo-urls.json'), `${JSON.stringify(urls, null, 2)}\n`, 'utf8');
  await writeFile(resolve(PUBLIC_DIR, 'indexnow-key.txt'), `${INDEXNOW_KEY}\n`, 'utf8');
  await writeFile(resolve(PUBLIC_DIR, 'llms.txt'), `# Worship Word Video\n\n> A search and playlist-planning tool that saves churches time finding YouTube worship and hymn videos with on-screen words or subtitles. It is designed for English-speaking and multilingual churches, including congregations without musicians.\n\nThe catalogue contains ${playableSongs.length.toLocaleString('en-GB')} searchable entries and ${uniquePlayableVideos.toLocaleString('en-GB')} unique playable YouTube videos across ${namedLanguageCount} named languages. Public features include song, artist, language and hymn-number search; presentation and arrangement labels; church-season filters; reusable service playlists saved on the user's device; start and stop timing; and clean second-screen projection. No account is required.\n\n## Important public collections\n\n- [Worship word lyrics guide](${SITE}/guides/worship-word-lyrics/): How churches can find and review worship videos with words on screen.\n- [Churches without musicians guide](${SITE}/guides/worship-videos-for-churches-without-musicians/): Practical help for services using carefully prepared videos.\n- [Top worship lyric videos chart](${SITE}/top-songs/): Most clicked English and multilingual worship lyric videos on Worship Word Video.\n- [Well-known songs across languages](${SITE}/songs/): Familiar worship songs with versions in multiple languages.\n- [Indexed church hymn books](${SITE}/hymnals/): Numbered hymn lists across ${activeHymnals.length} classic and modern hymnals with playable lyric videos.\n- [Church occasions](${SITE}/occasions/): Funeral hymns, wedding hymns, Holy Communion and all-age/children’s worship lyric videos.\n- [Multilingual worship with English subtitles](${SITE}/translations/): Native-language worship videos carrying English subtitles or bilingual words across ${translationPages.length} major languages.\n- [Languages](${SITE}/languages/): Dedicated collections for languages with at least ${MIN_LANGUAGE_PAGE_VIDEOS} playable videos.\n- [Lyrics and subtitle formats](${SITE}/formats/): Native-language words, translated subtitles and bilingual formats.\n- [Church seasons](${SITE}/seasons/): Worship videos for Christmas, Easter and other church seasons.\n- [Worship arrangements](${SITE}/arrangements/): Contemporary, choral, acoustic and other musical treatments.\n- [Church guides](${SITE}/guides/): Planning, projection, copyright and multilingual-review guidance.\n- [Embed on your church website](${SITE}/embed-widget/): Free copy-paste worship song search widget for parish and ministry websites.\n- [About and catalogue method](${SITE}/about/): Creator, purpose, verification method, review boundaries and corrections.\n\n## Site information\n\n- [Worship Word Video](${SITE}/): Canonical homepage and public song finder.\n- [Verified video watch pages](${SITE}/videos/): Dedicated, current YouTube embeds with accurate video metadata.\n- [Terms, privacy and copyright guidance](${SITE}/legal/): Important guidance for churches using third-party YouTube videos.\n- [XML sitemap](${SITE}/sitemap.xml): Current index of canonical public pages.\n\nThe site is a directory and does not host recordings or reproduce lyrics. Videos remain on YouTube. Catalogue labels are based on public uploader metadata and must be previewed before church use. Contact: ${PUBLIC_CONTACT_EMAIL}.\n`, 'utf8');

  const feedItems = GUIDE_PAGES.map((page) => {
    const pageDate = lastModifiedByPath.get(page.path) ?? LAST_MODIFIED;
    const pubDate = new Date(`${pageDate}T00:00:00Z`).toUTCString();
    return `<item><title>${escapeHtml(page.title)}</title><link>${canonicalUrl(page.path)}</link><guid>${canonicalUrl(page.path)}</guid><description>${escapeHtml(page.description)}</description><pubDate>${pubDate}</pubDate></item>`;
  }).join('');
  await writeFile(resolve(PUBLIC_DIR, 'feed.xml'), `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Worship Word Video Guides</title><link>${SITE}/guides/</link><description>Practical worship video guidance for churches.</description><language>en-gb</language>${feedItems}</channel></rss>`, 'utf8');

  console.log(JSON.stringify({ generatedPages: pages.length, languagePages: languagePages.length, arrangementPages: arrangementPages.length, seasonPages: seasonPages.length, presentationPages: presentationPages.length, songFamilyPages: songFamilyPages.length, videoPages: videoPages.length, videoLanguages: new Set(VIDEO_WATCH_PAGES.map((video) => video.language)).size, guidePages: GUIDE_PAGES.length, sitemapUrls: urls.length }, null, 2));
}

await generate();
