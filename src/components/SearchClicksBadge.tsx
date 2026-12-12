import { useEffect, useState } from 'react';
import { Globe2 } from 'lucide-react';
import {
  fetchPopularVideos,
  VERIFIED_SEARCH_CLICKS_BASELINE,
  type SearchClickTotals,
} from '../lib/popularVideos';

export function SearchClicksBadge() {
  const [counts, setCounts] = useState<SearchClickTotals>(VERIFIED_SEARCH_CLICKS_BASELINE);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPopularVideos(30, 10).then((data) => {
      if (!active || !data.searchClicks) return;
      setCounts(data.searchClicks);
    });
    return () => { active = false; };
  }, []);

  const combinedGoogleBing = counts.google + counts.bing;
  const breakdownLabel = counts.other > 0
    ? `Google: ${counts.google.toLocaleString()} · Bing: ${counts.bing.toLocaleString()} · Other search: ${counts.other.toLocaleString()}`
    : `Google: ${counts.google.toLocaleString()} · Bing: ${counts.bing.toLocaleString()}`;

  return (
    <aside className="search-clicks-badge" aria-label="Combined Google and Bing search clicks">
      {expanded && (
        <div className="search-clicks-badge__popover" role="status">
          <strong>Search visits to Worship Word Video</strong>
          <div className="search-clicks-badge__rows">
            <span>Google</span>
            <strong>{counts.google.toLocaleString()}</strong>
            <span>Bing</span>
            <strong>{counts.bing.toLocaleString()}</strong>
            {counts.other > 0 && (
              <>
                <span>Other search</span>
                <strong>{counts.other.toLocaleString()}</strong>
              </>
            )}
          </div>
          <small>Verified Search Console &amp; Bing Webmaster totals + live anonymous search arrivals.</small>
        </div>
      )}
      <button
        type="button"
        className="search-clicks-badge__pill"
        title={breakdownLabel}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="search-clicks-badge__dot" aria-hidden="true" />
        <Globe2 size={13} aria-hidden="true" />
        <span className="search-clicks-badge__count">{combinedGoogleBing.toLocaleString()}</span>
        <span className="search-clicks-badge__label">Google &amp; Bing clicks</span>
      </button>
    </aside>
  );
}
