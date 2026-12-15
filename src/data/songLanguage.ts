import type { WorshipSong } from './worshipSongs';

const LANGUAGE_ALIASES: Record<string, string> = {
  Burmese: 'Burmese / Myanmar',
  Farsi: 'Persian / Farsi',
  Persian: 'Persian / Farsi',
  Filipino: 'Tagalog / Filipino',
  Tagalog: 'Tagalog / Filipino',
  'Ukrainian / Russian': 'Ukrainian and Russian (mixed)',
  'Urdu / Punjabi': 'Urdu and Punjabi (mixed)',
};

/** Keep equivalent language names together without guessing ambiguous metadata. */
export function canonicalLanguageName(language?: string): string {
  const value = language?.trim() || 'English';
  return LANGUAGE_ALIASES[value] ?? value;
}

/**
 * Corrects provable substring/channel misclassifications from automated discovery
 * (for example "Twin Lyrics" matched as Twi, "MELODIAA" matched as Odia,
 * "Jewel"/"Renewed"/"Wewe" matched as Ewe, or non-Luganda tracks uploaded on
 * Ugandan channels). Only fires on unambiguous evidence; never guesses.
 */
function correctedLanguageForSong(song: WorshipSong, language: string): string {
  const title = song.title ?? '';
  const artist = song.artist ?? '';
  const combined = `${title} ${artist}`;

  if (language === 'Odia') {
    if (!/[\u0B00-\u0B7F]|\b(?:odia|oriya)\b/i.test(combined) && /\bmelodiaa\b/i.test(combined)) {
      return 'English';
    }
  }

  if (language === 'Twi') {
    const hasTwiSignal = /\b(?:twi|ghana(?:ian)?|akan|asante|nyame|awurade|medaase|ayeyi|nnwom|asamoah)\b/i.test(combined);
    if (!hasTwiSignal) {
      if (/\b(?:bisaya|cebuano)\b/i.test(combined)) return 'Language not stated';
      if (/\b(?:zaboor|leo\s+twins)\b/i.test(combined)) return 'Urdu';
      if (/\buganda\b/i.test(combined) && /\btwix\b/i.test(combined)) return 'Language not stated';
      if (/\b(?:twin\s+lyrics|vautier\s+twins|twila\s+paris|she\s+who\s+prays\s+twice|wowowee\s+twins|twige\s+neza)\b/i.test(combined)) {
        if (/\babinci\s+alheri\b/i.test(title)) return 'Hausa';
        return 'English';
      }
    }
  }

  if (language === 'Ewe') {
    if (!/\bewe\b/i.test(combined)) {
      if (/[\u1200-\u137F]|\b(?:ethiopian|silewededen)\b/i.test(combined)) return 'Amharic';
      if (/\b(?:wewe|wastahili|ushirika|wimbo\s+wa\s+kusifu)\b/i.test(combined)) return 'Swahili';
      if (/\bliebesbeweis\b/i.test(combined)) return 'German';
      if (/\b(?:nyishi|galo)\b/i.test(combined)) return 'Language not stated';
      if (/\b(?:jewel(?:led)?|reweaken|drewett|renewed)\b/i.test(combined)) return 'English';
    }
  }

  if (language === 'Akan') {
    const hasAkanSignal = /\b(?:akan|twi|ghana(?:ian)?|asante|nnwom|nyame|awurade)\b/i.test(combined);
    if (!hasAkanSignal) {
      if (/\bmengecewakan\b/i.test(combined)) return 'Indonesian';
      if (/\b(?:kagalakan|hawakan)\b/i.test(combined)) return 'Tagalog / Filipino';
      if (/\b(?:apne\s+hatho|shreyakant)\b/i.test(combined)) return 'Hindi';
      if (/\b(?:akantoorana|runyankole|rukiga|akanam\s+nkwe|garo|a\.chik|bisdak|akandinakira)\b/i.test(combined)) {
        return 'Language not stated';
      }
    }
  }

  if (language === 'Luganda') {
    const hasLugandaSignal = /\b(?:luganda|katonda|mukama|ennyimba|enyimba|omwoyo|omusaalaba|bulijjo|tweyanziza|olwazi|yezu|yeezu|ekitiibwa|ekitibwa|anjagala|tukutendereza)\b/i.test(combined);
    if (!hasLugandaSignal) {
      if (/\b(?:runyankole|rukiga|runyankore|lusoga|nigerian|south\s+african)\b/i.test(title)) {
        return 'Language not stated';
      }
      if (/\b(?:tunakuwabudu|tunakuabudu)\b/i.test(title)) return 'Swahili';
      if (/\b(?:ray\s+boltz|worship\s+circle|sinach|english\s+hymns?\s+list|as\s+for\s+me\s+and\s+my\s+house|hallelujah\s+christ\s+will\s+lead\s+me\s+home|let\s+your\s+living\s+water)\b/i.test(title)) {
        return 'English';
      }
    }
  }

  if (language === 'Hausa' && /\byoruba\b/i.test(title) && !/\bhausa\b/i.test(combined)) {
    return 'Yoruba';
  }

  if (language === 'Yoruba' && !/\byoruba\b/i.test(combined) && /\belevation\s+worship\b/i.test(title)) {
    return 'English';
  }

  if (language === 'Thai' && !/[\u0E00-\u0E7F]/.test(combined)) {
    if (/[\u1000-\u109F]/.test(title)) return 'Burmese / Myanmar';
    if (!/\bthai(?:land)?\b/i.test(combined) && /\b(?:mara\s+gospel|rongmei\s+gospel)\b/i.test(title)) {
      return 'Language not stated';
    }
  }

  return language;
}

export function canonicaliseSongLanguage(song: WorshipSong): WorshipSong {
  const canonical = canonicalLanguageName(song.language);
  const language = correctedLanguageForSong(song, canonical);
  if (language === (song.language ?? 'English')) return song;
  return { ...song, language };
}

