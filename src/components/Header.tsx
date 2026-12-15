import { useEffect, useState } from 'react';
import { ListMusic, Moon, Search, Sun } from 'lucide-react';

interface HeaderProps {
  activeTab: 'all' | 'playlist';
  onSelectTab: (tab: 'all' | 'playlist') => void;
  playlistCount: number;
  activeServiceTitle: string | null;
}

function readInitialTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('wwv-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function Header({ activeTab, onSelectTab, playlistCount, activeServiceTitle }: HeaderProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>(readInitialTheme);

  useEffect(() => {
    if (theme === 'light') {
      document.documentElement.dataset.theme = 'light';
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem('wwv-theme', theme);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [theme]);

  return (
    <header className="app-header">
      <div className="app-header__container">
        <button type="button" className="app-header__brand" onClick={() => onSelectTab('all')} aria-label="Worship Word Video home">
          <span className="app-header__logo" aria-hidden="true">
            <img src="/worship-word-video-logo.svg" alt="" />
          </span>
          <div className="app-header__brand-copy">
            <span className="app-header__title"><span>Worship</span>{' '}Word Video</span>
            <p className="app-header__subtitle">Find the words. Plan the service. Press play.</p>
          </div>
        </button>

        <nav className="app-header__nav" aria-label="Main navigation">
          <button
            type="button"
            className="theme-toggle"
            onClick={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to daylight mode' : 'Switch to studio dark mode'}
            title={theme === 'dark' ? 'Switch to daylight mode' : 'Switch to studio dark mode'}
          >
            {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={`nav-tab nav-tab--playlist ${activeTab === 'playlist' ? 'is-active' : ''}`}
            onClick={() => onSelectTab(activeTab === 'playlist' ? 'all' : 'playlist')}
            aria-label={activeTab === 'playlist' ? 'Find songs' : activeServiceTitle ? `Service plan: ${activeServiceTitle}` : 'Service plan'}
          >
            {activeTab === 'playlist' ? <Search size={17} /> : <ListMusic size={17} />}
            <span className="nav-tab__label">{activeTab === 'playlist' ? 'Find songs' : 'Service plan'}</span>
            {activeTab !== 'playlist' && playlistCount > 0 && <span className="playlist-badge">{playlistCount}</span>}
          </button>
        </nav>
      </div>
    </header>
  );
}
