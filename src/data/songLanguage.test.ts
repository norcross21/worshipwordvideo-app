import { describe, expect, it } from 'vitest';
import { canonicaliseSongLanguage } from './songLanguage';
import type { WorshipSong } from './worshipSongs';

function song(overrides: Partial<WorshipSong>): WorshipSong {
  return {
    id: 'test-song',
    title: 'Sample Worship Song',
    artist: 'Sample Church',
    category: 'Contemporary worship',
    youtubeId: 'dQw4w9WgXcQ',
    language: 'English',
    ...overrides,
  };
}

describe('canonicaliseSongLanguage', () => {
  it('reclassifies substring false positives in Twi, Ewe, Odia, Akan and Luganda', () => {
    expect(canonicaliseSongLanguage(song({
      title: 'God Did It For Me Twin Lyrics',
      artist: 'Twin Lyrics',
      language: 'Twi',
    })).language).toBe('English');

    expect(canonicaliseSongLanguage(song({
      title: 'GIHIGUGMA KO SI KRISTO (Bisaya Song) w/ English Subtitles | TwinVoice of Hope',
      artist: 'Pinoy Music with English Subtitles',
      language: 'Twi',
    })).language).toBe('Language not stated');

    expect(canonicaliseSongLanguage(song({
      title: 'Holy Forever | Powerful Bethel Style Worship Song Video Lyric',
      artist: 'MELODIAA',
      language: 'Odia',
    })).language).toBe('English');

    expect(canonicaliseSongLanguage(song({
      title: 'Autumn Days When the Grass is Jewelled (School assembly song with lyrics)',
      artist: 'St Laurence Church',
      language: 'Ewe',
    })).language).toBe('English');

    expect(canonicaliseSongLanguage(song({
      title: 'Wastahili wewe Bwana kupokea utukufu (Lyrics)',
      artist: 'Uweponi Music',
      language: 'Ewe',
    })).language).toBe('Swahili');

    expect(canonicaliseSongLanguage(song({
      title: 'ADUA KE\'O | OLD NIGERIAN PRAYER PSALM LYRICS',
      artist: 'Sounds of the secret place',
      language: 'Luganda',
    })).language).toBe('Language not stated');

    expect(canonicaliseSongLanguage(song({
      title: 'OSUBA RE lyrics Video with English translation (Yoruba Gospel song)',
      artist: 'by Jo',
      language: 'Hausa',
    })).language).toBe('Yoruba');
  });

  it('preserves genuine Twi, Luganda, Odia and Ewe songs', () => {
    expect(canonicaliseSongLanguage(song({
      title: 'Pour Out Afresh | Powerful Ghanaian Twi Gospel Worship Lyrics',
      artist: 'translate worship project',
      language: 'Twi',
    })).language).toBe('Twi');

    expect(canonicaliseSongLanguage(song({
      title: 'HYMN 242 Mujje eri Yesu temurwawo | Luganda Church Of Uganda Lyrics',
      artist: 'SHIELD OF FAITH',
      language: 'Luganda',
    })).language).toBe('Luganda');

    expect(canonicaliseSongLanguage(song({
      title: 'Diana Asamoah Hymn Lyrics (Soro Aduan) Pentecost soree nnwom',
      artist: 'Mr Amazing Studio',
      language: 'Akan',
    })).language).toBe('Akan');
  });
});
