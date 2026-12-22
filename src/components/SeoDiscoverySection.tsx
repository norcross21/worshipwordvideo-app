import { BookOpenCheck, Globe2, MonitorPlay, Music2 } from 'lucide-react';

const popularLanguages = [
  ['English', 'english'],
  ['Luganda', 'luganda'],
  ['Chichewa', 'chichewa'],
  ['Fijian', 'fijian'],
  ['Twi', 'twi'],
  ['Igbo', 'igbo'],
  ['Punjabi', 'punjabi'],
  ['Yoruba', 'yoruba'],
  ['Hausa', 'hausa'],
  ['Amharic', 'amharic'],
  ['Kinyarwanda', 'kinyarwanda'],
  ['Javanese', 'javanese'],
  ['Persian / Farsi', 'persian-farsi'],
  ['Portuguese', 'portuguese'],
  ['Arabic', 'arabic'],
  ['Tamil', 'tamil'],
] as const;

const featuredCollections = [
  ['Christmas worship', '/seasons/christmas/'],
  ['Advent worship', '/seasons/advent/'],
  ['Easter worship', '/seasons/easter/'],
  ['Harvest & Thanksgiving', '/seasons/harvest-and-thanksgiving/'],
  ['Funeral & memorial hymns', '/occasions/funeral-and-memorial-hymns/'],
  ['Wedding hymns', '/occasions/wedding-hymns-and-songs/'],
  ['Communion worship', '/occasions/communion-and-lords-supper/'],
  ['Children & all-age worship', '/occasions/children-and-all-age-worship/'],
  ['English subtitles by language', '/translations/'],
  ['Traditional hymns', '/arrangements/traditional-hymn/'],
  ['Contemporary worship', '/arrangements/contemporary-worship/'],
  ['Gospel', '/arrangements/gospel/'],
  ['Choir & choral', '/arrangements/choir-choral/'],
  ['A cappella', '/arrangements/a-cappella/'],
  ['Acoustic & unplugged', '/arrangements/acoustic-unplugged/'],
  ['Native worship with English subtitles', '/formats/native-worship-english-subtitles/'],
  ['Bilingual worship videos', '/formats/bilingual-worship-videos/'],
] as const;

const homeFaqs = [
  {
    question: 'Are the worship lyric videos free to use in church?',
    answer: 'Worship Word Video is completely free and needs no account. You can search 73,000+ playable YouTube worship songs and hymns with words on screen, build reusable service playlists on your device, set start and stop times, and project on a second screen. Each church remains responsible for its own music, projection and streaming licences such as CCLI, PRS or PPL.',
  },
  {
    question: 'Which languages are included in the worship lyric video catalogue?',
    answer: 'The catalogue covers English plus over 100 named languages including Luganda, Chichewa, Fijian, Twi, Igbo, Yoruba, Hausa, Punjabi, Amharic, Kinyarwanda, Javanese, Persian/Farsi, Portuguese, Spanish, Arabic, Tamil, Hindi, Urdu, Swahili and Burmese. You can filter by native-language words, English subtitles or bilingual formats.',
  },
  {
    question: 'How can churches without musicians project worship videos cleanly?',
    answer: 'Add your chosen songs to a service plan, trim any long intros or endings, connect your projector in extended-screen mode, and click Send to screen or Present on second screen. The congregation sees only the clean video player while your controls stay private on your laptop.',
  },
  {
    question: 'How is the Top 10 most clicked worship videos list created?',
    answer: 'The homepage Top 10 ranks worship lyric videos using anonymous aggregate click counts from the last 30 days, with curated verified watch pages filling any remaining slots. No personal data, IP addresses or accounts are tracked.',
  },
] as const;

export function SeoDiscoverySection() {
  return (
    <section className="discovery-section" aria-labelledby="discover-worship-heading">
      <div className="discovery-section__intro">
        <span>Made for local churches</span>
        <h2 id="discover-worship-heading">Worship videos people can understand and sing</h2>
        <p>
          Many English-speaking and multilingual <a href="/guides/worship-videos-for-churches-without-musicians/">churches do not have musicians every week</a> and spend hours searching YouTube for dependable worship videos with words.
          Search the catalogue, preview the exact upload, build a service order, tidy its start and ending, save it on this device and open a clean projection screen. No account is required.
        </p>
      </div>

      <div className="discovery-section__features">
        <a href="/languages/">
          <Globe2 size={22} />
          <span><strong>Browse by language</strong><small>International vocals, words and subtitle formats</small></span>
        </a>
        <a href="/arrangements/">
          <Music2 size={22} />
          <span><strong>Browse by worship style</strong><small>Contemporary, gospel, choir, hymns and more</small></span>
        </a>
        <a href="/guides/second-screen-church-projection/">
          <MonitorPlay size={22} />
          <span><strong>Simple church projection</strong><small>Keep controls private on a second screen</small></span>
        </a>
        <a href="/guides/worship-word-lyrics/">
          <BookOpenCheck size={22} />
          <span><strong>Find worship word lyrics</strong><small>Lyric videos, hymns, subtitles and useful search tips</small></span>
        </a>
      </div>

      <div className="discovery-group">
        <p className="discovery-group__label">Popular languages &amp; church hubs</p>
        <nav className="discovery-section__languages" aria-label="Popular worship video languages">
          {popularLanguages.map(([label, slug]) => <a key={slug} href={`/languages/${slug}/`}>{label}</a>)}
          <a href="/top-songs/">Top 10 chart →</a>
          <a href="/languages/">All languages →</a>
          <a href="/hymnals/">11 Hymn books →</a>
          <a href="/guides/free-propresenter-alternative-for-small-churches/">Free ProPresenter alternative →</a>
          <a href="/guides/hymn-videos-for-care-homes-and-dementia-friendly-services/">Care-home &amp; dementia hymns →</a>
          <a href="/guides/lent-and-holy-week-worship-lyric-videos/">Lent &amp; Holy Week guide →</a>
          <a href="/guides/easter-hymns-and-worship-lyric-videos/">Easter hymns guide →</a>
          <a href="/guides/free-church-worship-playlist-maker/">Free playlist maker →</a>
          <a href="/songs/">Well-known songs →</a>
          <a href="/videos/">Verified videos →</a>
          <a href="/embed-widget/">Embed on church site →</a>
          <a href="/guides/multilingual-worship/">Multilingual worship guide →</a>
          <a href="/about/">How videos are checked →</a>
        </nav>
      </div>

      <div className="discovery-group">
        <p className="discovery-group__label">Seasons, occasions &amp; worship styles</p>
        <nav className="discovery-section__collections" aria-label="Church seasons, worship styles and subtitle formats">
          {featuredCollections.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
        </nav>
      </div>

      <section className="home-faq" aria-labelledby="home-faq-heading">
        <h2 id="home-faq-heading">Common questions</h2>
        {homeFaqs.map((faq) => (
          <details key={faq.question} className="home-faq__item">
            <summary>{faq.question}</summary>
            <p>{faq.answer}</p>
          </details>
        ))}
      </section>
    </section>
  );
}
