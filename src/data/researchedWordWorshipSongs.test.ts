import { describe, expect, it } from 'vitest';
import {
  RESEARCHED_WORD_COUNTS,
  RESEARCHED_WORD_VIDEO_IDS,
  RESEARCHED_WORD_WORSHIP_SONGS,
} from './researchedWordWorshipSongs';

describe('researched worship word videos', () => {
  it('adds a large, uniquely linked, metadata-checked expansion', () => {
    expect(RESEARCHED_WORD_COUNTS.total).toBeGreaterThanOrEqual(25_000);
    expect(RESEARCHED_WORD_VIDEO_IDS.size).toBe(RESEARCHED_WORD_WORSHIP_SONGS.length);
    expect(RESEARCHED_WORD_COUNTS.languages).toBeGreaterThanOrEqual(100);
  });

  it('retains exact source evidence and clear format labels', () => {
    const now = Date.now();
    const invalid: string[] = [];
    for (const song of RESEARCHED_WORD_WORSHIP_SONGS) {
      if (!/^[A-Za-z0-9_-]{11}$/.test(song.youtubeId)) invalid.push(`${song.id}: invalid youtubeId`);
      if (song.title.trim().length <= 3) invalid.push(`${song.id}: short title`);
      if (!song.sourceChannel?.trim()) invalid.push(`${song.id}: missing sourceChannel`);
      if ((song.wordEvidence?.trim().length ?? 0) <= 2) invalid.push(`${song.id}: missing wordEvidence`);
      if (!song.qualityCheckedOn || !/^\d{4}-\d{2}-\d{2}$/.test(song.qualityCheckedOn)) {
        invalid.push(`${song.id}: invalid qualityCheckedOn`);
      } else {
        const reviewedAt = Date.parse(`${song.qualityCheckedOn}T00:00:00Z`);
        if (Number.isNaN(reviewedAt) || reviewedAt > now) invalid.push(`${song.id}: future/invalid reviewedAt`);
      }
      if (!song.arrangement) invalid.push(`${song.id}: missing arrangement`);
      if (!song.languagePresentation) invalid.push(`${song.id}: missing languagePresentation`);
      if (invalid.length >= 10) break;
    }
    expect(invalid).toEqual([]);
  });
});
