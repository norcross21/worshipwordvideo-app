import { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  BadgeCheck,
  ListPlus,
  ExternalLink,
  BookOpen,
  Sparkles,
  Music,
  Globe2,
  CalendarDays,
  SlidersHorizontal,
  MonitorUp,
  Flame,
  Share2,
  RefreshCw,
  Play,
  Plus,
  Check,
} from 'lucide-react';
import {
  loadRuntimeSongLibrary,
  loadRuntimeStarterLibrary,
  loadRuntimeLanguageLibrary,
  languageFilterOptionsForSongs,
  languageFiltersForSongs,
  getApprovedRuntimeVideos,
  isWellKnownSong,
  songMatchesSearch,
  songHymnalReferences,
  songMusicStyle,
  sortSongResults,
  type MusicStyle,
  HYMNAL_COLLECTION_OPTIONS,
  MUSIC_STYLES,
} from '../data/songLibraryRuntime';
import type { WorshipSong } from '../data/worshipSongs';
import {
  LANGUAGE_PRESENTATIONS,
  WORSHIP_ARRANGEMENTS,
  inferLanguagePresentation,
  inferWorshipArrangement,
  shortPresentationLabel,
} from '../data/songPresentation';
import { inferWorshipSeasons, WORSHIP_SEASONS, type WorshipSeason } from '../data/songSeason';
import { finderParameter, videoFinderUrl } from '../data/finderLocation';
import { YouTubePlayer } from './YouTubePlayer';
import { youtubeWatchUrl } from '../data/youtube';
import { firstPlayableSong } from '../data/songSelection';
import { SONG_FAMILIES, songBelongsToFamily, songFamilyForQuery } from '../data/songFamilies';
import { recordUsageEvent } from '../lib/usageAnalytics';
import {
  buildTopTenEntries,
  fetchPopularVideos,
  recordVideoClick,
  WATCH_PATH_BY_ID,
  type PopularVideoCount,
} from '../lib/popularVideos';

interface SongLibraryDashboardProps {
  visible: boolean;
  plannedVideos: string[];
  onViewPlan: () => void;
  initialFilter?: 'all' | 'ccli' | 'hymnals' | 'verified';
  onAddToPlaylist: (song: WorshipSong) => void;
  onRemoveFromPlaylist?: (youtubeId: string, title: string) => void;
  activeServiceTitle?: string | null;
  onPresentVideo?: (song: WorshipSong) => Promise<boolean>;
  onVisitorEngaged?: () => void;
}

const seasonsBySongId = new Map<string, WorshipSeason[]>();
const MOBILE_CATALOGUE_QUERY = '(max-width: 900px)';
const MOBILE_RESULT_BATCH = 18;
const DESKTOP_RESULT_BATCH = 50;

function initialResultBatchSize(): number {
  return window.matchMedia(MOBILE_CATALOGUE_QUERY).matches ? MOBILE_RESULT_BATCH : DESKTOP_RESULT_BATCH;
}

function seasonsForSong(song: WorshipSong): WorshipSeason[] {
  const cached = seasonsBySongId.get(song.id);
  if (cached) return cached;
  const seasons = inferWorshipSeasons(song);
  seasonsBySongId.set(song.id, seasons);
  return seasons;
}

function initialQueryParameter(name: string): string {
  return finderParameter(window.location.search, window.location.hash, name);
}

const initialSearchQuery = initialQueryParameter('q');
const requestedVideo = initialQueryParameter('video');
const requestedLanguage = initialQueryParameter('language');
const initialLanguage = requestedLanguage || 'all';
const requestedSeason = initialQueryParameter('season');
const initialSeason = WORSHIP_SEASONS.includes(requestedSeason as WorshipSeason) ? requestedSeason as WorshipSeason : 'all';
const requestedArrangement = initialQueryParameter('arrangement');
const initialArrangement = WORSHIP_ARRANGEMENTS.includes(requestedArrangement as (typeof WORSHIP_ARRANGEMENTS)[number]) ? requestedArrangement : 'all';
const requestedPresentation = initialQueryParameter('presentation');
const initialPresentation = LANGUAGE_PRESENTATIONS.includes(requestedPresentation as (typeof LANGUAGE_PRESENTATIONS)[number]) ? requestedPresentation : 'all';
const hasInitialFinderRequest = Boolean(
  initialSearchQuery || requestedVideo
  || initialLanguage !== 'all'
  || initialSeason !== 'all'
  || initialArrangement !== 'all'
  || initialPresentation !== 'all',
);

export function SongLibraryDashboard({
  visible, plannedVideos, onViewPlan,
  initialFilter = 'all',
  onAddToPlaylist,
  onRemoveFromPlaylist,
  activeServiceTitle = null,
  onPresentVideo,
  onVisitorEngaged,
}: SongLibraryDashboardProps) {
  const [songs, setSongs] = useState<WorshipSong[]>([]);
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [catalogueHydrating, setCatalogueHydrating] = useState(false);
  const [catalogueComplete, setCatalogueComplete] = useState(false);
  const [catalogueError, setCatalogueError] = useState('');
  const [catalogueReloadToken, setCatalogueReloadToken] = useState(0);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [selectedCategory, setSelectedCategory] = useState<'All' | 'Well-known' | MusicStyle>('All');
  const [selectedHymnal, setSelectedHymnal] = useState('all');
  const [selectedLanguage, setSelectedLanguage] = useState(initialLanguage);
  const [selectedSeason, setSelectedSeason] = useState<'all' | WorshipSeason>(initialSeason);
  const [selectedArrangement, setSelectedArrangement] = useState(initialArrangement);
  const [selectedPresentation, setSelectedPresentation] = useState(initialPresentation);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(
    initialSeason !== 'all' || initialArrangement !== 'all' || initialPresentation !== 'all',
  );
  const [onlyVerifiedWords, setOnlyVerifiedWords] = useState(initialFilter === 'verified');
  const [onlyCcliTop100, setOnlyCcliTop100] = useState(initialFilter === 'ccli');
  
  const [selectedSong, setSelectedSong] = useState<WorshipSong | null>(null);
  const [approvedVideoIds] = useState<Set<string>>(getApprovedRuntimeVideos);
  const [visibleSongCount, setVisibleSongCount] = useState(initialResultBatchSize);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [browseAllCatalogue, setBrowseAllCatalogue] = useState(Boolean(requestedVideo));
  const [linkedVideo, setLinkedVideo] = useState(requestedVideo);
  const [popularItems, setPopularItems] = useState<PopularVideoCount[]>([]);
  const [popularWindowDays, setPopularWindowDays] = useState(30);
  const [popularTotalClicks, setPopularTotalClicks] = useState(0);
  const [shareFeedback, setShareFeedback] = useState('');
  const mobileBackRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!visible || event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      event.preventDefault();
      event.stopPropagation();
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [visible]);
  const [compact, setCompact] = useState(() => window.matchMedia(MOBILE_CATALOGUE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(MOBILE_CATALOGUE_QUERY);
    const update = () => setCompact(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const mountedRef = useRef(false);
  const fullCatalogueRequestedRef = useRef(false);
  const fullCatalogueLoadedRef = useRef(false);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const isSearchPending = searchQuery !== deferredSearchQuery;
  const languageFilters = useMemo(() => languageFiltersForSongs(songs), [songs]);
  const activeSongFamily = useMemo(() => songFamilyForQuery(deferredSearchQuery), [deferredSearchQuery]);
  const activeFamilyStats = useMemo(() => {
    if (!activeSongFamily) return null;
    const familySongs = songs.filter((song) => songBelongsToFamily(song, activeSongFamily));
    return {
      videos: familySongs.length,
      languages: new Set(familySongs.map((song) => song.language ?? 'English').filter((language) => language !== 'Language not stated')).size,
    };
  }, [activeSongFamily, songs]);
  const advancedFilterCount = Number(selectedSeason !== 'all')
    + Number(selectedCategory !== 'All')
    + Number(selectedArrangement !== 'all')
    + Number(selectedPresentation !== 'all')
    + Number(selectedHymnal !== 'all')
    + Number(onlyVerifiedWords)
    + Number(onlyCcliTop100);

  // Sync initial tab changes
  useEffect(() => {
    if (initialFilter === 'ccli') {
      setOnlyCcliTop100(true);
      setOnlyVerifiedWords(false);
    } else if (initialFilter === 'verified') {
      setOnlyVerifiedWords(true);
      setOnlyCcliTop100(false);
    } else {
      setOnlyCcliTop100(false);
      setOnlyVerifiedWords(false);
    }
  }, [initialFilter]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPopularVideos(30, 10).then((data) => {
      if (!active) return;
      setPopularItems(data.items);
      setPopularWindowDays(data.windowDays);
      setPopularTotalClicks(data.totalClicks);
    });
    return () => { active = false; };
  }, []);

  const requestFullCatalogue = useCallback(() => {
    if (fullCatalogueRequestedRef.current || fullCatalogueLoadedRef.current) return;
    fullCatalogueRequestedRef.current = true;
    setCatalogueHydrating(true);
    setCatalogueError('');
    void loadRuntimeSongLibrary()
      .then((library) => {
        if (!mountedRef.current) return;
        fullCatalogueLoadedRef.current = true;
        startTransition(() => {
          setSongs(library);
          setCatalogueLoading(false);
          setCatalogueHydrating(false);
          setCatalogueComplete(true);
        });
      })
      .catch(() => {
        fullCatalogueRequestedRef.current = false;
        if (mountedRef.current) {
          setCatalogueHydrating(false);
          setCatalogueError('The full catalogue could not load. Check your connection and try again.');
        }
      });
  }, []);

  useEffect(() => {
    let active = true;
    setCatalogueLoading(true);
    setCatalogueHydrating(false);
    setCatalogueError('');
    const starterRequest = loadRuntimeStarterLibrary();
    const languageShardRequest = initialLanguage !== 'all'
      ? loadRuntimeLanguageLibrary(initialLanguage).catch(() => null)
      : Promise.resolve(null);
    void Promise.all([starterRequest, languageShardRequest])
      .then(([starter, shard]) => {
        if (!active) return;
        let combined = starter;
        if (shard && shard.length > 0) {
          const seen = new Set(shard.map((song) => song.id));
          combined = [...shard, ...starter.filter((song) => !seen.has(song.id))];
        }
        if (!fullCatalogueLoadedRef.current) {
          startTransition(() => {
            setSongs(combined);
            setCatalogueLoading(false);
            setCatalogueComplete(false);
          });
        }
        const linkedVideoInLoaded = !requestedVideo || combined.some((song) => song.youtubeId === requestedVideo);
        const needsFullImmediately = (
          initialFilter !== 'all'
          || (hasInitialFinderRequest && (!shard || !linkedVideoInLoaded || Boolean(initialSearchQuery)))
        );
        if (needsFullImmediately) requestFullCatalogue();
      })
      .catch(() => {
        if (!active || fullCatalogueLoadedRef.current) return;
        setCatalogueLoading(false);
        setCatalogueError('The worship catalogue could not be loaded. Check your connection and try again.');
      });
    return () => { active = false; };
  }, [catalogueReloadToken, initialFilter, requestFullCatalogue]);

  const showSong = (song: WorshipSong) => {
    onVisitorEngaged?.();
    recordUsageEvent('video_preview');
    if (song.youtubeId) {
      recordVideoClick(song.youtubeId);
      setPopularItems((current) => {
        const existing = current.find((item) => item.youtubeId === song.youtubeId);
        if (existing) {
          return current.map((item) => (
            item.youtubeId === song.youtubeId ? { ...item, clicks: item.clicks + 1 } : item
          )).sort((left, right) => right.clicks - left.clicks);
        }
        return current;
      });
    }
    setSelectedSong(song);
    setMobileDetailOpen(true);
    if (window.matchMedia(MOBILE_CATALOGUE_QUERY).matches) {
      window.requestAnimationFrame(() => {
        mobileBackRef.current?.focus();
        document.querySelector('.music-dashboard__grid')?.scrollIntoView({ block: 'start' });
      });
    }
  };

  const clearFilters = () => {
    setSelectedCategory('All');
    setSelectedHymnal('all');
    setSelectedSeason('all');
    setSelectedArrangement('all');
    setSelectedPresentation('all');
    setOnlyVerifiedWords(false);
    setOnlyCcliTop100(false);
  };

  const showResults = () => {
    setMobileDetailOpen(false);
    if (window.matchMedia(MOBILE_CATALOGUE_QUERY).matches) {
      window.requestAnimationFrame(() => {
        const result = document.querySelector<HTMLButtonElement>('.song-card[aria-pressed="true"]');
        result?.focus({ preventScroll: true });
        (result ?? document.querySelector('.music-dashboard__toolbar'))?.scrollIntoView({ block: 'center' });
      });
    }
  };

  // Apply every active search option except language first. Language counts are
  // derived from this list, so people can see how many results each language
  // would produce without their current language choice hiding alternatives.
  const songsMatchingOtherFilters = useMemo(() => {
    return songs.filter((song) => {
      // 1. Search Query
      if (activeSongFamily ? !songBelongsToFamily(song, activeSongFamily) : deferredSearchQuery.trim() && !songMatchesSearch(song, deferredSearchQuery)) {
        return false;
      }
      // 2. Music Style / Category
      if (selectedCategory !== 'All') {
        const style = songMusicStyle(song);
        if (selectedCategory === 'Well-known' && !isWellKnownSong(song)) {
          return false;
        } else if (selectedCategory !== 'Well-known' && style !== selectedCategory) {
          return false;
        }
      }
      if (selectedSeason !== 'all' && !seasonsForSong(song).includes(selectedSeason)) return false;
      if (selectedArrangement !== 'all' && inferWorshipArrangement(song) !== selectedArrangement) return false;
      if (selectedPresentation !== 'all' && inferLanguagePresentation(song) !== selectedPresentation) return false;
      // 3. Hymnal Collection Filter
      if (selectedHymnal !== 'all') {
        const refs = songHymnalReferences(song);
        if (!refs.some((r) => r.hymnal === selectedHymnal)) {
          return false;
        }
      }
      // 4. CCLI Top 100 Filter
      if (onlyCcliTop100) {
        if (song.ccliUkRank == null) return false;
      }
      // 5. Videos whose uploader identifies lyrics, words or subtitles
      if (onlyVerifiedWords) {
        const isApproved = approvedVideoIds.has(song.youtubeId);
        const isWordVideo = song.wordsIndicated === true || isApproved;
        if (!isWordVideo) return false;
      }

      return true;
    });
  }, [songs, deferredSearchQuery, activeSongFamily, selectedCategory, selectedHymnal, selectedSeason, selectedArrangement, selectedPresentation, onlyCcliTop100, onlyVerifiedWords, approvedVideoIds]);

  const languageCounts = useMemo(() => new Map(
    languageFilterOptionsForSongs(songsMatchingOtherFilters).map(({ language, count }) => [language, count]),
  ), [songsMatchingOtherFilters]);

  // Filtered song list
  const filteredSongs = useMemo(() => {
    const matches = selectedLanguage === 'all'
      ? songsMatchingOtherFilters
      : songsMatchingOtherFilters.filter((song) => (song.language ?? 'English') === selectedLanguage);
    // The generated catalogue is already ordered with familiar, reviewed videos
    // first. Avoid re-sorting all 72,000+ rows until a query needs relevance
    // ranking; this keeps the first search interaction responsive.
    const sorted = deferredSearchQuery.trim() ? sortSongResults(matches, deferredSearchQuery) : matches;
    if (!activeSongFamily) return sorted;
    return sorted.sort((left, right) => {
      const leftLanguage = left.language ?? 'English';
      const rightLanguage = right.language ?? 'English';
      if (leftLanguage === 'English' && rightLanguage !== 'English') return -1;
      if (rightLanguage === 'English' && leftLanguage !== 'English') return 1;
      return leftLanguage.localeCompare(rightLanguage)
        || inferLanguagePresentation(left).localeCompare(inferLanguagePresentation(right));
    });
  }, [songsMatchingOtherFilters, deferredSearchQuery, activeSongFamily, selectedLanguage]);

  const isTopTenView = !browseAllCatalogue
    && !deferredSearchQuery.trim()
    && selectedLanguage === 'all'
    && advancedFilterCount === 0;

  const topTenEntries = useMemo(
    () => buildTopTenEntries(songs, popularItems, 10),
    [songs, popularItems],
  );

  // If live popular counts reference a song outside the starter subset, load the full library.
  useEffect(() => {
    if (!popularItems.length || catalogueComplete || !songs.length) return;
    const loadedIds = new Set(songs.map((song) => song.youtubeId));
    if (popularItems.some((item) => !loadedIds.has(item.youtubeId))) {
      requestFullCatalogue();
    }
  }, [popularItems, catalogueComplete, songs, requestFullCatalogue]);

  const activeSongList = useMemo(
    () => {
      if (isTopTenView) return topTenEntries.map((entry) => entry.song);
      if (!linkedVideo) return filteredSongs;
      const index = filteredSongs.findIndex((song) => song.youtubeId === linkedVideo);
      if (index < 0) return catalogueComplete || catalogueError ? filteredSongs : [];
      return [filteredSongs[index], ...filteredSongs.slice(0, index), ...filteredSongs.slice(index + 1)];
    },
    [isTopTenView, topTenEntries, filteredSongs, linkedVideo, catalogueComplete, catalogueError],
  );

  // Only close the mobile detail view and reset pagination when the user changes
  // their search query, filters, or Top 10 vs full-catalogue mode — NEVER when
  // background catalogue hydration or a live click-count increment updates the list.
  const resultIndex = compact && mobileDetailOpen && selectedSong
    ? activeSongList.findIndex(song => song.id === selectedSong.id) : -1;
  const moveResult = (step: number) => {
    const index = resultIndex + step;
    if (resultIndex < 0 || !activeSongList[index]) return;
    setVisibleSongCount(old => Math.max(old, index + 1));
    showSong(activeSongList[index]);
  };

  const previousFilterKeyRef = useRef<string | null>(null);
  const filterKey = JSON.stringify([
    browseAllCatalogue,
    deferredSearchQuery.trim(),
    selectedLanguage,
    selectedCategory,
    selectedHymnal,
    selectedSeason,
    selectedArrangement,
    selectedPresentation,
    onlyVerifiedWords,
    onlyCcliTop100,
  ]);

  useLayoutEffect(() => {
    const filterChanged = previousFilterKeyRef.current !== null && previousFilterKeyRef.current !== filterKey;
    previousFilterKeyRef.current = filterKey;
    if (filterChanged) {
      setLinkedVideo('');
      setVisibleSongCount(initialResultBatchSize());
      setMobileDetailOpen(false);
    }
  }, [filterKey]);

  useLayoutEffect(() => {
    if (linkedVideo && activeSongList[0]?.youtubeId === linkedVideo) setMobileDetailOpen(true);
  }, [linkedVideo, activeSongList]);

  useLayoutEffect(() => {
    setSelectedSong((current) => {
      if (current && activeSongList.some((song) => song.id === current.id)) {
        return current;
      }
      if (current && mobileDetailOpen) {
        return current;
      }
      return firstPlayableSong(activeSongList);
    });
  }, [activeSongList, mobileDetailOpen]);

  const selectedHymnalReferences = useMemo(
    () => selectedSong ? songHymnalReferences(selectedSong) : [],
    [selectedSong],
  );

  const alternativeVersion = useMemo(() => {
    if (!selectedSong) return null;
    const baseTitle = (selectedSong.englishTitle || selectedSong.title).toLowerCase().replace(/\([^)]*\)/g, '').trim();
    const targetLang = selectedSong.language ?? 'English';
    const sameTitle = songs.find((candidate) => (
      candidate.youtubeId
      && candidate.youtubeId !== selectedSong.youtubeId
      && (candidate.language ?? 'English') === targetLang
      && (candidate.englishTitle || candidate.title).toLowerCase().includes(baseTitle.slice(0, 18))
    ));
    return sameTitle ?? null;
  }, [selectedSong, songs]);

  const handleShareSong = async (song: WorshipSong) => {
    const watchPath = WATCH_PATH_BY_ID.get(song.youtubeId);
    const shareUrl = watchPath
      ? `https://www.worshipwordvideo.org${watchPath}`
      : `https://www.worshipwordvideo.org${videoFinderUrl(song.youtubeId, song.language)}`;
    const shareTitle = `${song.title} — Worship Word Video`;
    const shareText = `Watch “${song.title}” (${song.language ?? 'English'} worship lyric video) on Worship Word Video:`;

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: shareTitle, text: shareText, url: shareUrl });
        setShareFeedback('Shared!');
      } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setShareFeedback('Link copied!');
      } else {
        setShareFeedback(shareUrl);
      }
    } catch {
      // User dismissed native share sheet; do nothing.
      return;
    }
    window.setTimeout(() => setShareFeedback(''), 2_400);
  };

  return (
    <div className={`music-dashboard${compact && mobileDetailOpen ? ' viewing-recording' : ''}`}>
      <section className="library-intro">
        <div>
          <span className="library-intro__eyebrow">
            <span className="library-intro__dot" aria-hidden="true" />
            73,000+ lyric videos · 120+ languages · Free for churches
          </span>
          <h1>Find worship lyric videos for church services</h1>
          <p>Search by song, artist, language or hymn number — preview instantly and project cleanly to your congregation.</p>
        </div>
      </section>

      {/* Top Filter & Toolbar */}
      <div className="music-dashboard__toolbar">
        <div className="search-box">
          <Search size={18} className="search-box__icon" />
          <input
            ref={searchInputRef}
            type="search"
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !isSearchPending && activeSongList[0]) {
                showSong(activeSongList[0]);
                event.currentTarget.blur();
              }
            }}
            className="search-box__input"
            aria-label="Search songs, artists, languages, or hymn numbers"
            enterKeyHint="search"
            placeholder={compact ? "Song, artist or hymn number" : "Search songs, artists, languages or hymn numbers…"}
            value={searchQuery}
            onFocus={requestFullCatalogue}
            onChange={(event) => {
              requestFullCatalogue();
              setSearchQuery(event.target.value);
              if (event.target.value.trim()) {
                onVisitorEngaged?.();
                recordUsageEvent('search', 'first-search');
              }
            }}
          />
          {searchQuery ? (
            <button type="button" className="search-box__clear" onClick={() => setSearchQuery('')} aria-label="Clear search">✕</button>
          ) : !compact ? (
            <kbd className="search-box__kbd" aria-hidden="true">/</kbd>
          ) : null}
        </div>

        <div className="toolbar-actions">
          <label className="language-select">
            <Globe2 size={16} />
            <span className="sr-only">Language</span>
            <select value={selectedLanguage} onFocus={requestFullCatalogue} onChange={(event) => {
              setSelectedLanguage(event.target.value);
              if (event.target.value !== 'all') {
                onVisitorEngaged?.();
                recordUsageEvent('language_filter');
              }
            }} aria-label="Filter by language">
              <option value="all">
                {catalogueLoading && songs.length === 0
                  ? 'All languages'
                  : `All languages (${songsMatchingOtherFilters.length.toLocaleString()}${catalogueComplete ? '' : '+'})`}
              </option>
              {languageFilters.map((language) => (
                <option key={language} value={language}>
                  {language} ({(languageCounts.get(language) ?? 0).toLocaleString()}{catalogueComplete ? '' : '+'})
                </option>
              ))}
            </select>
          </label>
          <label className={`known-song-control ${activeSongFamily ? 'is-active' : ''}`}>
            <Sparkles size={15} />
            <span className="sr-only">Familiar song in other languages</span>
            <select
              value={activeSongFamily?.title ?? ''}
              onFocus={requestFullCatalogue}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setSelectedLanguage('all');
                if (event.target.value) onVisitorEngaged?.();
              }}
              aria-label="Browse a familiar worship song across languages"
            >
              <option value="">Known song in other languages…</option>
              {SONG_FAMILIES.map((family) => <option key={family.slug} value={family.title}>{family.title}</option>)}
            </select>
          </label>
          <button type="button" className="btn-secondary" aria-expanded={showAdvancedFilters} onClick={() => {
            requestFullCatalogue();
            setShowAdvancedFilters((value) => !value);
          }}>
            <SlidersHorizontal size={15} /> Filters {advancedFilterCount > 0 ? <span className="filter-count">{advancedFilterCount}</span> : null}
          </button>
        </div>
      </div>

      {/* One-Click Quick-Pick Chips */}
      <div className="quick-picks" role="group" aria-label="One-click worship filters">
        {(searchQuery.trim() || selectedLanguage !== 'all' || advancedFilterCount > 0 || browseAllCatalogue) && (
          <button
            type="button"
            className="quick-pick quick-pick--reset"
            onClick={() => {
              setSearchQuery('');
              setSelectedLanguage('all');
              setBrowseAllCatalogue(false);
              clearFilters();
            }}
          >
            Reset ✕
          </button>
        )}
        <button
          type="button"
          className={`quick-pick ${isTopTenView ? 'is-active' : ''}`}
          aria-pressed={isTopTenView}
          onClick={() => {
            setSearchQuery('');
            setSelectedLanguage('all');
            setBrowseAllCatalogue(false);
            clearFilters();
          }}
        >
          <Flame size={13} aria-hidden="true" /> Top 10
        </button>
        <button
          type="button"
          className={`quick-pick ${onlyVerifiedWords ? 'is-active' : ''}`}
          aria-pressed={onlyVerifiedWords}
          onClick={() => {
            requestFullCatalogue();
            setOnlyVerifiedWords((value) => !value);
            onVisitorEngaged?.();
          }}
        >
          <BadgeCheck size={13} aria-hidden="true" /> Words on screen
        </button>
        <button
          type="button"
          className={`quick-pick ${onlyCcliTop100 ? 'is-active' : ''}`}
          aria-pressed={onlyCcliTop100}
          onClick={() => {
            requestFullCatalogue();
            setOnlyCcliTop100((value) => !value);
            onVisitorEngaged?.();
          }}
        >
          <Sparkles size={13} aria-hidden="true" /> CCLI Top 100
        </button>
        <button
          type="button"
          className={`quick-pick ${selectedCategory === 'Traditional hymn' ? 'is-active' : ''}`}
          aria-pressed={selectedCategory === 'Traditional hymn'}
          onClick={() => {
            requestFullCatalogue();
            setSelectedCategory((value) => value === 'Traditional hymn' ? 'All' : 'Traditional hymn');
            onVisitorEngaged?.();
          }}
        >
          Hymns
        </button>
        <button
          type="button"
          className={`quick-pick ${selectedCategory === 'Contemporary worship' ? 'is-active' : ''}`}
          aria-pressed={selectedCategory === 'Contemporary worship'}
          onClick={() => {
            requestFullCatalogue();
            setSelectedCategory((value) => value === 'Contemporary worship' ? 'All' : 'Contemporary worship');
            onVisitorEngaged?.();
          }}
        >
          Contemporary
        </button>
        <button
          type="button"
          className={`quick-pick ${selectedCategory === 'Children and family' ? 'is-active' : ''}`}
          aria-pressed={selectedCategory === 'Children and family'}
          onClick={() => {
            requestFullCatalogue();
            setSelectedCategory((value) => value === 'Children and family' ? 'All' : 'Children and family');
            onVisitorEngaged?.();
          }}
        >
          Kids
        </button>
        <button
          type="button"
          className={`quick-pick ${selectedSeason === 'Christmas' ? 'is-active' : ''}`}
          aria-pressed={selectedSeason === 'Christmas'}
          onClick={() => {
            requestFullCatalogue();
            setSelectedSeason((value) => value === 'Christmas' ? 'all' : 'Christmas');
            onVisitorEngaged?.();
          }}
        >
          Christmas
        </button>
        <button
          type="button"
          className={`quick-pick ${selectedSeason === 'Easter' ? 'is-active' : ''}`}
          aria-pressed={selectedSeason === 'Easter'}
          onClick={() => {
            requestFullCatalogue();
            setSelectedSeason((value) => value === 'Easter' ? 'all' : 'Easter');
            onVisitorEngaged?.();
          }}
        >
          Easter
        </button>
        {(['English', 'Luganda', 'Spanish', 'Swahili', 'Twi'] as const).map((lang) => (
          <button
            key={lang}
            type="button"
            className={`quick-pick ${selectedLanguage === lang ? 'is-active' : ''}`}
            aria-pressed={selectedLanguage === lang}
            onClick={() => {
              requestFullCatalogue();
              const next = selectedLanguage === lang ? 'all' : lang;
              setSelectedLanguage(next);
              if (next !== 'all') {
                onVisitorEngaged?.();
                recordUsageEvent('language_filter');
              }
            }}
          >
            {lang}
          </button>
        ))}
      </div>

      {advancedFilterCount > 0 && <div className="finder-refine">
        <span>{[selectedSeason, selectedCategory, selectedArrangement, selectedPresentation, selectedHymnal,
          onlyVerifiedWords && 'Words on screen', onlyCcliTop100 && 'CCLI UK Top 100']
          .filter(value => value && value !== 'all' && value !== 'All').join(' · ')}</span>
        <button type="button" onClick={clearFilters}>Clear filters</button>
      </div>}
      {showAdvancedFilters && <div className="filter-bar">
        <div className="filter-bar__grid">
          <label className="filter-field">
            <span><CalendarDays size={13} /> Church season</span>
            <select value={selectedSeason} onChange={(event) => setSelectedSeason(event.target.value as 'all' | WorshipSeason)} aria-label="Filter by church season">
              <option value="all">Any season</option>
              {WORSHIP_SEASONS.map((season) => <option key={season} value={season}>{season}</option>)}
            </select>
          </label>

          <label className="filter-field">
            <span><Music size={13} /> Worship style</span>
            <select value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value as 'All' | 'Well-known' | MusicStyle)} aria-label="Filter by worship style">
              <option value="All">All styles</option>
              <option value="Well-known">Well-known songs</option>
              {MUSIC_STYLES.map((style) => <option key={style} value={style}>{style}</option>)}
            </select>
          </label>

          <label className="filter-field">
            <span><SlidersHorizontal size={13} /> Arrangement</span>
            <select value={selectedArrangement} onChange={(event) => setSelectedArrangement(event.target.value)} aria-label="Filter by musical arrangement">
              <option value="all">Any arrangement</option>
              {WORSHIP_ARRANGEMENTS.map((arrangement) => <option key={arrangement} value={arrangement}>{arrangement}</option>)}
            </select>
          </label>

          <label className="filter-field">
            <span><Globe2 size={13} /> Words and language</span>
            <select value={selectedPresentation} onChange={(event) => setSelectedPresentation(event.target.value)} aria-label="Filter by vocal and subtitle format">
              <option value="all">Any word or subtitle format</option>
              {LANGUAGE_PRESENTATIONS.map((presentation) => <option key={presentation} value={presentation}>{presentation}</option>)}
            </select>
          </label>

          <label className="filter-field">
            <span><BookOpen size={13} /> Hymn book</span>
            <select
              value={selectedHymnal}
              onChange={(e) => setSelectedHymnal(e.target.value)}
            >
              <option value="all">Any hymn book</option>
              {HYMNAL_COLLECTION_OPTIONS.map((h) => (
                <option key={h.code} value={h.code}>{h.shortName} ({h.name})</option>
              ))}
            </select>
          </label>

          <div className="filter-options" aria-label="Quick filter options">
            <label className="checkbox-pill">
              <input type="checkbox" checked={onlyVerifiedWords} onChange={(e) => setOnlyVerifiedWords(e.target.checked)} />
              <BadgeCheck size={14} /> Words on screen
            </label>
            <label className="checkbox-pill">
              <input type="checkbox" checked={onlyCcliTop100} onChange={(e) => setOnlyCcliTop100(e.target.checked)} />
              <Sparkles size={14} /> CCLI UK Top 100
            </label>
          </div>
        </div>
      </div>}

      {activeSongFamily && activeFamilyStats && <p className="known-song-summary"><strong>{activeSongFamily.title}</strong> · {activeFamilyStats.videos.toLocaleString()} videos across {activeFamilyStats.languages.toLocaleString()} languages</p>}

      {/* Main Grid: Left List (35%) & Right Detail (65%) */}
      <div className={`music-dashboard__grid ${mobileDetailOpen ? 'is-mobile-detail' : ''}`}>
        {/* Left Side: Song Catalog List */}
        <div className={`song-list-panel ${catalogueLoading ? 'is-loading' : ''}`}>
          <div className="song-list-panel__header">
            {isTopTenView ? (
              <>
                <h2 className="song-list-panel__top-title"><Flame size={16} aria-hidden="true" /> Top 10 most clicked</h2>
                <span className="song-count-badge" aria-live="polite">
                  {popularTotalClicks > 0
                    ? `Last ${popularWindowDays} days`
                    : 'Most popular picks'}
                </span>
              </>
            ) : (
              <>
                <h2>Results</h2>
                <span className="song-count-badge" aria-live="polite">{catalogueLoading ? 'Loading…' : catalogueHydrating ? <>{filteredSongs.length.toLocaleString()}+ <span className="song-count-label">videos · adding full library</span></> : isSearchPending ? 'Searching…' : <>{filteredSongs.length.toLocaleString()}{catalogueComplete ? '' : '+'} <span className="song-count-label">videos</span>{!catalogueComplete && <span className="sr-only"> ready; search or filter to load the complete library</span>}</>}</span>
              </>
            )}
          </div>

          <div className="song-list-panel__scroll">
            {(catalogueLoading || (linkedVideo && catalogueHydrating && !activeSongList.length)) && !isTopTenView ? (
              <div className="catalogue-loading-state" role="status"><span aria-hidden="true" /><strong>Loading the worship catalogue…</strong><small>Your service planner remains ready while the finder opens.</small></div>
            ) : catalogueError && !isTopTenView ? (
              <div className="empty-search-state" role="alert">
                <Music size={32} />
                <p>{catalogueError}</p>
                <button type="button" className="btn-secondary" onClick={() => setCatalogueReloadToken((value) => value + 1)}>Try again</button>
              </div>
            ) : isTopTenView ? (
              <>
                <p className="top-ten-banner">
                  {popularTotalClicks > 0
                    ? `Ranked from anonymous clicks across the last ${popularWindowDays} days. Search above to explore all 73,000+ lyric videos.`
                    : 'Featured across English and multilingual churches — rankings update automatically as worship videos are clicked.'}
                </p>
                {topTenEntries.map((entry) => {
                  const { song, rank, clicks } = entry;
                  const isSelected = selectedSong?.id === song.id;
                  const isPlanned = Boolean(song.youtubeId && plannedVideos.includes(song.youtubeId));
                  const hymnalRefs = songHymnalReferences(song);
                  return (
                    <div key={song.id} className={`song-card-row ${isSelected ? 'is-selected' : ''}`}>
                      <button
                        type="button"
                        className={`song-card song-card--ranked ${isSelected ? 'is-selected' : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => showSong(song)}
                      >
                        <div className="song-card__top-row">
                          {song.youtubeId ? (
                            <div className="song-card__thumb" aria-hidden="true">
                              <img
                                src={`https://i.ytimg.com/vi/${song.youtubeId}/mqdefault.jpg`}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                width={96}
                                height={54}
                              />
                              <span className={`song-card__rank ${rank <= 3 ? 'is-podium' : ''}`}>#{rank}</span>
                              <span className="song-card__play-badge">
                                {isSelected ? (
                                  <span className="song-card__eq">
                                    <i /><i /><i />
                                  </span>
                                ) : (
                                  <Play size={12} fill="currentColor" />
                                )}
                              </span>
                            </div>
                          ) : (
                            <span className={`song-card__rank ${rank <= 3 ? 'is-podium' : ''}`} aria-label={`Rank ${rank}`}>#{rank}</span>
                          )}
                          <div className="song-card__main">
                            <span className="song-card__title">{song.title}</span>
                            {song.englishTitle && song.englishTitle !== song.title && <p className="song-card__translation">{song.englishTitle}</p>}
                            <p className="song-card__artist">{song.artist}</p>
                          </div>
                        </div>

                        <div className="song-card__meta">
                          <span className={`badge-popularity ${clicks > 0 ? 'is-live' : ''}`}>
                            {clicks > 0 ? `${clicks.toLocaleString()} ${clicks === 1 ? 'click' : 'clicks'}` : 'Featured pick'}
                          </span>
                          {song.language && <span className="badge-language"><Globe2 size={11} /> {song.language}</span>}
                          <span className="badge-presentation">{shortPresentationLabel(inferLanguagePresentation(song))}</span>
                          {hymnalRefs.length > 0 && (
                            <span className="badge-hymnal">
                              {hymnalRefs[0].shortName || hymnalRefs[0].hymnal} #{hymnalRefs[0].number}
                            </span>
                          )}
                        </div>
                      </button>
                      {song.youtubeId && (
                        <button
                          type="button"
                          className={`song-card__quick-add ${isPlanned ? 'is-added' : ''}`}
                          aria-label={isPlanned ? `Remove ${song.title} from service plan` : `Add ${song.title} to service plan`}
                          title={isPlanned ? 'In service plan (click to remove)' : 'Quick-add to service plan'}
                          onClick={() => {
                            if (isPlanned && onRemoveFromPlaylist) {
                              onRemoveFromPlaylist(song.youtubeId, song.title);
                            } else {
                              onAddToPlaylist({
                                ...song,
                                wordsIndicated: song.wordsIndicated || approvedVideoIds.has(song.youtubeId),
                              });
                            }
                          }}
                        >
                          {isPlanned ? <Check size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="btn-load-more"
                  onClick={() => {
                    requestFullCatalogue();
                    setBrowseAllCatalogue(true);
                  }}
                >
                  Browse all 73,000+ worship lyric videos
                </button>
              </>
            ) : filteredSongs.length === 0 ? (
              <div className="empty-search-state">
                <Music size={32} />
                <p>No songs match your criteria.</p>
                <button type="button" className="btn-secondary" onClick={() => {
                  setBrowseAllCatalogue(false);
                  setSearchQuery('');
                  setSelectedLanguage('all');
                  clearFilters();
                }}>
                  Back to Top 10
                </button>
              </div>
            ) : (
              <>
              {browseAllCatalogue && !deferredSearchQuery.trim() && selectedLanguage === 'all' && advancedFilterCount === 0 && (
                <button
                  type="button"
                  className="btn-back-top-ten"
                  onClick={() => setBrowseAllCatalogue(false)}
                >
                  <Flame size={14} aria-hidden="true" /> Show Top 10 most clicked
                </button>
              )}
              {linkedVideo && catalogueComplete && activeSongList[0]?.youtubeId !== linkedVideo && (
                <p role="status">That video is no longer listed. Browse other videos below.</p>
              )}
              {activeSongList.slice(0, visibleSongCount).map((song) => {
                const isSelected = selectedSong?.id === song.id;
                const isPlanned = Boolean(song.youtubeId && plannedVideos.includes(song.youtubeId));
                const hymnalRefs = songHymnalReferences(song);
                return (
                  <div key={song.id} className={`song-card-row ${isSelected ? 'is-selected' : ''}`}>
                    <button
                      type="button"
                      className={`song-card ${isSelected ? 'is-selected' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => showSong(song)}
                    >
                      <div className="song-card__top-row">
                        {song.youtubeId && (
                          <div className="song-card__thumb" aria-hidden="true">
                            <img
                              src={`https://i.ytimg.com/vi/${song.youtubeId}/mqdefault.jpg`}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              width={96}
                              height={54}
                            />
                            <span className="song-card__play-badge">
                              {isSelected ? (
                                <span className="song-card__eq">
                                  <i /><i /><i />
                                </span>
                              ) : (
                                <Play size={12} fill="currentColor" />
                              )}
                            </span>
                          </div>
                        )}
                        <div className="song-card__main">
                          <span className="song-card__title">{song.title}</span>
                          {song.englishTitle && song.englishTitle !== song.title && <p className="song-card__translation">{song.englishTitle}</p>}
                          <p className="song-card__artist">{song.artist}</p>
                        </div>
                      </div>

                      <div className="song-card__meta">
                        {song.language && <span className="badge-language"><Globe2 size={11} /> {song.language}</span>}
                        <span className="badge-arrangement">{inferWorshipArrangement(song)}</span>
                        <span className="badge-presentation">{shortPresentationLabel(inferLanguagePresentation(song))}</span>
                        {hymnalRefs.length > 0 && (
                          <span className="badge-hymnal">
                            {hymnalRefs[0].shortName || hymnalRefs[0].hymnal} #{hymnalRefs[0].number}
                          </span>
                        )}
                      </div>
                    </button>
                    {song.youtubeId && (
                      <button
                        type="button"
                        className={`song-card__quick-add ${isPlanned ? 'is-added' : ''}`}
                        aria-label={isPlanned ? `Remove ${song.title} from service plan` : `Add ${song.title} to service plan`}
                        title={isPlanned ? 'In service plan (click to remove)' : 'Quick-add to service plan'}
                        onClick={() => {
                          if (isPlanned && onRemoveFromPlaylist) {
                            onRemoveFromPlaylist(song.youtubeId, song.title);
                          } else {
                            onAddToPlaylist({
                              ...song,
                              wordsIndicated: song.wordsIndicated || approvedVideoIds.has(song.youtubeId),
                            });
                          }
                        }}
                      >
                        {isPlanned ? <Check size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
                      </button>
                    )}
                  </div>
                );
              })}
              {filteredSongs.length > visibleSongCount && (
                <button
                  type="button"
                  className="btn-load-more"
                  onClick={() => {
                    requestFullCatalogue();
                    setVisibleSongCount((count) => count + initialResultBatchSize());
                  }}
                >
                  Show {Math.min(initialResultBatchSize(), filteredSongs.length - visibleSongCount)} more ({filteredSongs.length - visibleSongCount} remaining)
                </button>
              )}
              </>
            )}
          </div>
        </div>

        {/* Right Side: Detail & Embedded Player */}
        <div className="song-detail-panel">
          {selectedSong?.youtubeId && (
            <div
              className="song-detail-panel__ambient"
              aria-hidden="true"
              style={{ backgroundImage: `url(https://i.ytimg.com/vi/${selectedSong.youtubeId}/hqdefault.jpg)` }}
            />
          )}
          {selectedSong ? (
            <>
              {compact && <div className="mobile-result-navigation">
                <button ref={mobileBackRef} type="button" className="mobile-results-back" onClick={showResults}>
                  <ArrowLeft size={17} /> Results
                </button>
                {resultIndex >= 0 && <div>
                  <button type="button" aria-label="Previous result" disabled={resultIndex === 0} onClick={() => moveResult(-1)}><ChevronLeft size={20} /></button>
                  <span role="status">{resultIndex + 1} / {activeSongList.length.toLocaleString()}</span>
                  <button type="button" aria-label="Next result" disabled={resultIndex + 1 >= activeSongList.length} onClick={() => moveResult(1)}><ChevronRight size={20} /></button>
                </div>}
              </div>}
              <div className="song-detail-panel__header">
                <div>
                  <h2 className="song-detail__title">{selectedSong.title}</h2>
                  <p className="song-detail__artist">
                    <strong>By:</strong> {selectedSong.artist}
                    {selectedSong.language && <> · <strong>Language:</strong> {selectedSong.language}</>}
                    {selectedSong.region && <> · <strong>Region:</strong> {selectedSong.region}</>}
                  </p>
                  {selectedSong.sourceChannel && selectedSong.sourceChannel !== selectedSong.artist && <p className="song-detail__source">YouTube channel: {selectedSong.sourceChannel}</p>}
                  {selectedSong.englishTitle && selectedSong.englishTitle !== selectedSong.title && <p className="song-detail__translation">English: {selectedSong.englishTitle}</p>}
                  <div className="song-detail__format" aria-label="Video format">
                    <span><Music size={13} /> {inferWorshipArrangement(selectedSong)}</span>
                    <span><Globe2 size={13} /> {shortPresentationLabel(inferLanguagePresentation(selectedSong))}</span>
                    <span className={`catalogue-confidence ${selectedSong.metadataConfidence === 'Uploader-stated' ? 'is-uploader' : selectedSong.catalogueReview ? 'is-checked' : 'is-unreviewed'}`}>
                      <BadgeCheck size={13} /> {selectedSong.metadataConfidence === 'Uploader-stated' ? 'Uploader identified' : selectedSong.catalogueReview ? 'Catalogue checked' : 'Preview carefully'}
                    </span>
                  </div>
                  {selectedSong.catalogueReview && (
                    <details className="song-detail__review-note">
                      <summary>Before using this video in church</summary>
                      YouTube link and uploader wording checked{selectedSong.qualityCheckedOn ? ` on ${selectedSong.qualityCheckedOn}` : ''}; this is not a fluent-language or theological review. Preview the complete video before using it in church.
                    </details>
                  )}
                </div>

                <div className="song-detail__actions">
                  {onPresentVideo && selectedSong.youtubeId && (
                    <button
                      type="button"
                      className="btn-present-single"
                      disabled={sending}
                      onClick={async () => {
                        setSending(true);
                        try {
                          const opened = await onPresentVideo({
                            ...selectedSong,
                            wordsIndicated: selectedSong.wordsIndicated || approvedVideoIds.has(selectedSong.youtubeId),
                          });
                          // Reset the local iframe so two copies cannot play over each other.
                          if (opened) setPreviewRevision((value) => value + 1);
                        } finally {
                          setSending(false);
                        }
                      }}
                    >
                      <MonitorUp size={16} /> {sending ? 'Opening screen…' : 'Send to screen'}
                    </button>
                  )}
                  {activeServiceTitle && plannedVideos.includes(selectedSong.youtubeId) ? (
                    <button type="button" className="btn-add-playlist is-in-plan" onClick={onViewPlan}>
                      <Check size={16} /> In service · View plan
                    </button>
                  ) : <button
                    type="button"
                    className="btn-add-playlist"
                    onClick={() => onAddToPlaylist({
                      ...selectedSong,
                      wordsIndicated: selectedSong.wordsIndicated || approvedVideoIds.has(selectedSong.youtubeId),
                    })}
                  >
                    <ListPlus size={16} /> Add to service
                  </button>}
                </div>
              </div>

              {/* Hymnal References Banner */}
              {selectedHymnalReferences.length > 0 && (
                <div className="hymnal-refs-banner">
                  <strong><BookOpen size={14} /> Hymnal References:</strong>
                  {selectedHymnalReferences.map((ref, idx) => (
                    <span key={idx} className="hymnal-ref-pill">
                      {ref.hymnalName} #{ref.number}
                    </span>
                  ))}
                </div>
              )}

              {/* YouTube Video Player Embed */}
              {selectedSong.youtubeId ? (
                <>
                  <div className="video-player-wrapper">
                    {visible && (!compact || mobileDetailOpen) && <YouTubePlayer
                      key={previewRevision}
                      videoId={selectedSong.youtubeId}
                      title={`${selectedSong.title} - ${selectedSong.artist}`}
                      autoplay={false}
                    />}
                  </div>
                  <div className="video-fallback-links">
                    <a className="video-fallback-link" href={youtubeWatchUrl(selectedSong.youtubeId)} target="_blank" rel="noreferrer">
                      Open directly on YouTube <ExternalLink size={13} />
                    </a>
                    {WATCH_PATH_BY_ID.get(selectedSong.youtubeId) && (
                      <a className="video-fallback-link" href={WATCH_PATH_BY_ID.get(selectedSong.youtubeId)}>
                        Open verified watch page →
                      </a>
                    )}
                    <button
                      type="button"
                      className="video-fallback-action"
                      onClick={() => void handleShareSong(selectedSong)}
                    >
                      <Share2 size={13} aria-hidden="true" /> {shareFeedback || 'Share song'}
                    </button>
                    {alternativeVersion && (
                      <button
                        type="button"
                        className="video-fallback-action"
                        onClick={() => {
                          requestFullCatalogue();
                          showSong(alternativeVersion);
                        }}
                      >
                        <RefreshCw size={13} aria-hidden="true" /> Video unavailable? Try another version
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="no-video-placeholder">
                  <Music size={40} />
                  <h3>No Video Linked Yet</h3>
                  <p>There is no default lyric video linked for this song yet. You can find and save one in seconds!</p>
                  <button
                    type="button"
                    className="btn-youtube-search"
                    onClick={() => {
                      window.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(selectedSong.title + ' ' + selectedSong.artist + ' lyric video')}`, '_blank');
                    }}
                  >
                    <Search size={14} /> Search YouTube for Lyric Video
                  </button>
                </div>
              )}

            </>
          ) : (
            <div className="no-song-selected">
              <Music size={48} />
              <h3>Select a Song</h3>
              <p>Choose a hymn or worship song from the catalogue to preview its video and check the words. Add videos to a reusable service plan whenever you are ready.</p>
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
