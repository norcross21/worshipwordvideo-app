import { describe, expect, it } from 'vitest';
import { buildTopTenEntries, detectSearchEngine, FEATURED_TOP_10_IDS } from './popularVideos';
import type { WorshipSong } from '../data/worshipSongs';

const sampleSong = (youtubeId: string, title: string): WorshipSong => ({
  id: `test-${youtubeId}`,
  title,
  artist: 'Test Choir',
  category: 'Contemporary worship',
  youtubeId,
  language: 'English',
  wordsIndicated: true,
});

describe('public Top 10 popular videos ranking', () => {
  it('places live most-clicked videos first and tops up to 10 without duplicates', () => {
    const songs = [
      sampleSong('abc12345678', 'Custom Clicked Song'),
      sampleSong(FEATURED_TOP_10_IDS[0], 'Goodness of God'),
    ];
    const entries = buildTopTenEntries(songs, [
      { youtubeId: 'abc12345678', clicks: 42 },
      { youtubeId: FEATURED_TOP_10_IDS[0], clicks: 19 },
    ], 10);

    expect(entries).toHaveLength(10);
    expect(entries[0]).toMatchObject({ rank: 1, clicks: 42 });
    expect(entries[0].song.youtubeId).toBe('abc12345678');
    expect(entries[1]).toMatchObject({ rank: 2, clicks: 19 });
    expect(entries[1].song.youtubeId).toBe(FEATURED_TOP_10_IDS[0]);
    expect(entries[2].clicks).toBe(0);
    expect(new Set(entries.map((entry) => entry.song.youtubeId)).size).toBe(10);
  });

  it('defaults to curated verified watch-page picks rather than Holy Forever when no live clicks exist', () => {
    const entries = buildTopTenEntries([], [], 10);
    expect(entries).toHaveLength(10);
    expect(entries[0].song.youtubeId).toBe(FEATURED_TOP_10_IDS[0]);
    expect(entries[0].watchPath).toMatch(/^\/videos\//);
    expect(entries.every((entry) => entry.clicks === 0)).toBe(true);
  });

  it('identifies Google, Bing, and other search engine referrers accurately', () => {
    expect(detectSearchEngine('https://www.google.co.uk/')).toBe('google');
    expect(detectSearchEngine('https://www.google.com/search?q=worship')).toBe('google');
    expect(detectSearchEngine('https://www.bing.com/')).toBe('bing');
    expect(detectSearchEngine('https://duckduckgo.com/')).toBe('other_search');
    expect(detectSearchEngine('https://www.worshipwordvideo.org/languages/twi/')).toBeNull();
    expect(detectSearchEngine('')).toBeNull();
  });
});
