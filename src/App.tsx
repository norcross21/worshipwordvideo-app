import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { LegalModal } from './components/LegalModal';
import {
  getActiveServiceId,
  getWorshipQueue,
  addToWorshipQueue,
  WORSHIP_QUEUE_LIMIT,
  saveActiveServiceId,
  saveWorshipQueue,
  worshipQueueItem,
  type WorshipQueueItem,
} from './data/worshipQueue';
import {
  createSavedService,
  loadSavedServices,
  upsertSavedService,
  type SavedService,
} from './data/localServices';
import type { WorshipSong } from './data/worshipSongs';
import './App.css';
import './styles/sanctuary.css';
import { ProjectionScreen } from './components/ProjectionScreen';
import { ServiceWorkspaceBar } from './components/ServiceWorkspaceBar';
import { ProjectionControllerDock } from './components/ProjectionControllerDock';
import { SeoDiscoverySection } from './components/SeoDiscoverySection';
import { SearchClicksBadge } from './components/SearchClicksBadge';
import { configureUsageAnalytics, recordUsageEvent } from './lib/usageAnalytics';
import { recordSearchReferral } from './lib/popularVideos';
import { openProjectionWindow, publishProjectionCommand, publishProjectionState, readProjectionState } from './data/projection';
import { PUBLIC_CONTACT_EMAIL, contactMailto } from './data/contact';

const SongLibraryDashboard = lazy(() => import('./components/SongLibraryDashboard').then((module) => ({ default: module.SongLibraryDashboard })));
const WorshipQueue = lazy(() => import('./components/WorshipQueue').then((module) => ({ default: module.WorshipQueue })));
const SavedPlaylistsModal = lazy(() => import('./components/SavedPlaylistsModal').then((module) => ({ default: module.SavedPlaylistsModal })));

interface PlanningState {
  services: SavedService[];
  activeService: SavedService | null;
  queue: WorshipQueueItem[];
}

function currentServices(services = loadSavedServices()): SavedService[] {
  return services.filter((service) => !service.archived_at);
}

function restorePlanningState(): PlanningState {
  const services = currentServices();
  const activeServiceId = getActiveServiceId();
  const activeService = activeServiceId ? services.find((service) => service.id === activeServiceId) ?? null : null;
  if (activeServiceId && !activeService) saveActiveServiceId(null);
  return {
    services,
    activeService,
    queue: activeService?.items ?? getWorshipQueue(),
  };
}

function defaultSundayServiceInput(): { title: string; serviceDate: string } {
  const now = new Date();
  const daysUntilSunday = (7 - now.getDay()) % 7;
  const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilSunday);
  const label = sunday.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const iso = `${sunday.getFullYear()}-${String(sunday.getMonth() + 1).padStart(2, '0')}-${String(sunday.getDate()).padStart(2, '0')}`;
  return { title: `Sunday Service (${label})`, serviceDate: iso };
}

function LoadingPanel({ label = 'Loading Worship Word Video…' }: { label?: string }) {
  return <div className="app-loading" role="status">{label}</div>;
}

function MainApp() {
  const [initialPlanning] = useState(restorePlanningState);
  const initialParams = new URLSearchParams(window.location.search);
  const controller = initialParams.get('controller');
  const showSearchStats = initialParams.get('stats') === '1';
  const [activeTab, setActiveTab] = useState<'all' | 'playlist'>(controller === 'plan' ? 'playlist' : 'all');
  const [queue, setQueue] = useState<WorshipQueueItem[]>(initialPlanning.queue);
  const [activeService, setActiveService] = useState<SavedService | null>(initialPlanning.activeService);
  const [availableServices, setAvailableServices] = useState<SavedService[]>(initialPlanning.services);
  const [serviceSaveState, setServiceSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [pendingPlaylistItem, setPendingPlaylistItem] = useState<WorshipQueueItem | null>(null);
  const [toastMessage, setToastMessage] = useState('');
  const [toastShowPlanAction, setToastShowPlanAction] = useState(false);
  const [showSavedPlaylistsModal, setShowSavedPlaylistsModal] = useState(false);
  const [serviceModalMode, setServiceModalMode] = useState<'create' | 'manage'>('manage');
  const [showLegalModal, setShowLegalModal] = useState(() => new URLSearchParams(window.location.search).get('legal') === '1');
  const activeServiceRef = useRef(activeService);
  const savedStateTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    configureUsageAnalytics({ accessToken: null, suppressed: false });
    if (controller) return;
    recordUsageEvent('visit', 'page');
    recordSearchReferral();
  }, [controller]);

  useEffect(() => {
    const restore = () => {
      const current = readProjectionState();
      if (current.launchId) publishProjectionCommand('closed', current.launchId);
      if (current.launchId.startsWith('test-') && !current.stopped) {
        publishProjectionState({ ...current, stopped: true });
      }
      const latest = restorePlanningState();
      activeServiceRef.current = latest.activeService;
      setActiveService(latest.activeService);
      setAvailableServices(latest.services);
      setQueue(latest.queue);
    };
    window.addEventListener('projection-return', restore);
    return () => window.removeEventListener('projection-return', restore);
  }, []);

  useEffect(() => {
    activeServiceRef.current = activeService;
  }, [activeService]);

  useEffect(() => () => {
    if (savedStateTimerRef.current) window.clearTimeout(savedStateTimerRef.current);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    saveWorshipQueue(queue);
    const current = activeServiceRef.current;
    if (!current || JSON.stringify(current.items) === JSON.stringify(queue)) return;

    setServiceSaveState('saving');
    const updated = { ...current, items: queue, updated_at: new Date().toISOString() };
    if (savedStateTimerRef.current) window.clearTimeout(savedStateTimerRef.current);
    let stored: SavedService[];
    try {
      stored = upsertSavedService(updated);
    } catch {
      setServiceSaveState('error');
      return;
    }
    activeServiceRef.current = updated;
    setActiveService(updated);
    setAvailableServices(currentServices(stored));
    setServiceSaveState('saved');
    if (savedStateTimerRef.current) window.clearTimeout(savedStateTimerRef.current);
    savedStateTimerRef.current = window.setTimeout(() => setServiceSaveState('idle'), 1_800);
  }, [queue]);

  const showToast = (message: string, duration = 3_200, showPlanAction = false) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToastMessage(message);
    setToastShowPlanAction(showPlanAction);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage('');
      setToastShowPlanAction(false);
    }, duration);
  };

  const handleAddToPlaylist = (song: WorshipSong) => {
    if (!song.youtubeId) {
      window.alert('This song does not have a video link yet. Please choose a playable YouTube video.');
      return;
    }

    const item = worshipQueueItem(song);
    if (!activeService) {
      // One-click simplicity: automatically use the latest saved service or start this Sunday's service immediately.
      const baseService = availableServices[0] ?? createSavedService(defaultSundayServiceInput());
      let items = Array.isArray(baseService.items) ? [...baseService.items] : [];
      const alreadyIn = items.some((entry) => entry.youtubeId === item.youtubeId);
      if (!alreadyIn && items.length >= WORSHIP_QUEUE_LIMIT) {
        showToast('Your latest service is full. Create a new service to add more videos.');
        setPendingPlaylistItem(item);
        setServiceModalMode('create');
        setShowSavedPlaylistsModal(true);
        return;
      }
      items = addToWorshipQueue(items, item);
      const nextService: SavedService = {
        ...baseService,
        items,
        updated_at: new Date().toISOString(),
      };
      try {
        const stored = upsertSavedService(nextService);
        activeServiceRef.current = nextService;
        setActiveService(nextService);
        setAvailableServices(currentServices(stored));
        setQueue(items);
        saveWorshipQueue(items);
        saveActiveServiceId(nextService.id);
        setServiceSaveState('saved');
        if (!alreadyIn) recordUsageEvent('playlist_add');
        showToast(
          alreadyIn
            ? `“${song.title}” is already in ${nextService.title}`
            : `✓ Added “${song.title}” to ${nextService.title}`,
          3_800,
          true,
        );
      } catch {
        setServiceSaveState('error');
        showToast('Could not save your service on this device. Check browser storage.');
      }
      return;
    }

    if (queue.length >= WORSHIP_QUEUE_LIMIT && !queue.some(entry => entry.youtubeId === item.youtubeId)) {
      showToast('This plan is full. Remove a video or start another service.');
      return;
    }
    const nextQueue = addToWorshipQueue(queue, item);
    setQueue(nextQueue);
    if (nextQueue.length > queue.length) recordUsageEvent('playlist_add');
    showToast(
      nextQueue.length === queue.length
        ? `“${song.title}” is already in ${activeService.title}`
        : `✓ Added “${song.title}” to ${activeService.title}`,
      3_600,
      true,
    );
  };

  const handleRemoveFromPlaylist = (youtubeId: string, title: string) => {
    const nextQueue = queue.filter((entry) => entry.youtubeId !== youtubeId);
    if (nextQueue.length === queue.length) return;
    setQueue(nextQueue);
    showToast(`Removed “${title}” from ${activeService?.title ?? 'service plan'}`);
  };

  const handleActivateService = async (playlist: SavedService) => {
    let items = Array.isArray(playlist.items) ? playlist.items : [];
    const recoveredItems = activeService ? [] : queue;
    for (const recoveredItem of recoveredItems) items = addToWorshipQueue(items, recoveredItem);
    const alreadyAdded = pendingPlaylistItem && items.some(item => item.youtubeId === pendingPlaylistItem.youtubeId);
    if (pendingPlaylistItem && !alreadyAdded && items.length >= WORSHIP_QUEUE_LIMIT) {
      throw new Error('Service full');
    }
    if (pendingPlaylistItem) items = addToWorshipQueue(items, pendingPlaylistItem);

    const nextService = {
      ...playlist,
      items,
      updated_at: JSON.stringify(items) === JSON.stringify(playlist.items) ? playlist.updated_at : new Date().toISOString(),
    };
    const stored = upsertSavedService(nextService);
    if (pendingPlaylistItem && !alreadyAdded) recordUsageEvent('playlist_add');
    activeServiceRef.current = nextService;
    setActiveService(nextService);
    setAvailableServices(currentServices(stored));
    setQueue(items);
    saveWorshipQueue(items);
    saveActiveServiceId(playlist.id);
    setPendingPlaylistItem(null);
    setServiceSaveState('saved');
    showToast(alreadyAdded ? `This video is already in ${playlist.title}.` : pendingPlaylistItem
      ? `✓ Added “${pendingPlaylistItem.title}” to ${playlist.title}`
      : recoveredItems.length
        ? `✓ Opened ${playlist.title} and recovered ${recoveredItems.length} video${recoveredItems.length === 1 ? '' : 's'}`
        : `✓ ${playlist.title} is now your active service`);
  };

  const handleServiceDeleted = (serviceId: string) => {
    setAvailableServices((current) => current.filter((service) => service.id !== serviceId));
    if (activeService?.id !== serviceId) return;
    activeServiceRef.current = null;
    setActiveService(null);
    setQueue([]);
    saveWorshipQueue([]);
    saveActiveServiceId(null);
  };

  const handleServiceUpsert = (service: SavedService) => {
    if (service.archived_at) return;
    setAvailableServices((current) => [service, ...current.filter((item) => item.id !== service.id)]);
    if (activeService?.id === service.id) {
      activeServiceRef.current = service;
      setActiveService(service);
    }
  };

  const handlePresentSingleVideo = async (song: WorshipSong) => {
    if (!song.youtubeId) return false;
    const item = worshipQueueItem(song);
    const playbackRevision = Date.now();
    const launchId = `single-${playbackRevision}`;
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('projection', '1');
    url.searchParams.set('launch', launchId);
    url.hash = '';
    const launch = await openProjectionWindow(url);
    if (launch.result === 'blocked') {
      showToast('Your browser blocked the presentation window. Allow pop-ups for this site, then try again.', 4_000);
      return false;
    }
    if (launch.result === 'single-screen') {
      showToast('Connect a second display and choose Extend, then try Send to screen again.', 4_000);
      return false;
    }
    recordUsageEvent('projection_open');
    publishProjectionState({
      queue: [item],
      playingIndex: 0,
      playbackRevision,
      launchId,
      stopped: false,
      autoAdvance: false,
    });
    showToast(launch.result === 'placed'
      ? `Opening “${song.title}” on the second screen.`
      : `Opening “${song.title}” in the linked church-screen window.`);
    return true;
  };

  return (
    <div className="app-layout">
      <a className="skip-link" href="#main-content">Skip to the song finder</a>
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        playlistCount={queue.length}
        activeServiceTitle={activeService?.title ?? null}
      />

      <ProjectionControllerDock showTest={activeTab === 'playlist'} />

      {toastMessage && (
        <div className="toast-notification" role="status">
          <span>{toastMessage}</span>
          {toastShowPlanAction && activeTab !== 'playlist' && (
            <button
              type="button"
              className="toast-notification__action"
              onClick={() => {
                setActiveTab('playlist');
                setToastMessage('');
                setToastShowPlanAction(false);
              }}
            >
              View plan →
            </button>
          )}
        </div>
      )}

      <main className="app-main" id="main-content">
        <ServiceWorkspaceBar
          services={availableServices}
          activeService={activeService}
          saveState={serviceSaveState}
          showViewPlan={activeTab !== 'playlist'}
          onViewPlan={() => setActiveTab('playlist')}
          onSelectService={(service) => handleActivateService(service).catch(() => showToast('Could not switch service. Check browser storage.'))}
          onCreateService={() => {
            if (serviceSaveState === 'error') return showToast('Retry saving your changes before creating a service.');
            setPendingPlaylistItem(null);
            setServiceModalMode('create');
            setShowSavedPlaylistsModal(true);
          }}
          onManageServices={() => {
            if (serviceSaveState === 'error') return showToast('Retry saving your changes before changing service.');
            setPendingPlaylistItem(null);
            setServiceModalMode('manage');
            setShowSavedPlaylistsModal(true);
          }}
        />

        <Suspense fallback={<LoadingPanel />}>
          {serviceSaveState === 'error' && (
            <p role="alert" className="planner-warning">Changes not saved. Keep this tab open and check browser storage.
              <button className="btn-secondary" onClick={() => setQueue([...queue])}>Retry save</button>
            </p>
          )}
          {activeTab === 'playlist' && (
            <WorshipQueue
              key={activeService?.id ?? 'no-service'}
              queue={queue}
              onChange={setQueue}
              activeService={activeService}
              onOpenSavedPlaylists={() => {
                setServiceModalMode('create');
                setShowSavedPlaylistsModal(true);
              }}
              onBrowseSongs={() => setActiveTab('all')}
            />
          )}
          <div hidden={activeTab !== 'all'}>
              <SongLibraryDashboard
                visible={activeTab === 'all'}
                plannedVideos={queue.map(item => item.youtubeId)}
                onViewPlan={() => setActiveTab('playlist')}
                initialFilter="all"
                onAddToPlaylist={handleAddToPlaylist}
                onRemoveFromPlaylist={handleRemoveFromPlaylist}
                activeServiceTitle={activeService?.title ?? null}
                onPresentVideo={handlePresentSingleVideo}
              />
              <SeoDiscoverySection />
          </div>
        </Suspense>
      </main>

      {showSavedPlaylistsModal && (
        <Suspense fallback={null}>
          <SavedPlaylistsModal
            activePlaylistId={activeService?.id ?? null}
            activePlaylist={activeService}
            pendingItem={pendingPlaylistItem}
            initialMode={serviceModalMode}
            onActivatePlaylist={handleActivateService}
            onPlaylistUpsert={handleServiceUpsert}
            onPlaylistDeleted={handleServiceDeleted}
            onClose={() => {
              setPendingPlaylistItem(null);
              setShowSavedPlaylistsModal(false);
            }}
          />
        </Suspense>
      )}

      {showLegalModal && <LegalModal onClose={() => setShowLegalModal(false)} />}

      <footer className="app-footer">
        <div className="app-footer__container">
          <p>© {new Date().getFullYear()} Worship Word Video (<a href="https://www.worshipwordvideo.org/">worshipwordvideo.org</a>) — UK Hymn &amp; Worship Lyric Video Finder for Churches.</p>
          <p className="app-footer__sub">The catalogue is available without charge. Videos are provided by YouTube and remain subject to YouTube's own terms.</p>
          <p className="app-footer__kairos">Optional charity support: <a href="https://operations.kairoshousing.org.uk/donate" target="_blank" rel="noreferrer">Kairos Housing — Rebuilding lives with dignity</a></p>
          <div className="app-footer__legal-links">
            <a href="/top-songs/">Top 10 chart</a>
            <a href="/videos/">Featured videos</a>
            <a href="/hymnals/">Hymn books</a>
            <a href="/occasions/">Church occasions</a>
            <a href="/translations/">English subtitles</a>
            <a href="/languages/">Languages</a>
            <a href="/formats/">Lyrics &amp; subtitles</a>
            <a href="/songs/">Songs across languages</a>
            <a href="/seasons/">Church seasons</a>
            <a href="/arrangements/">Worship styles</a>
            <a href="/guides/">Church guides</a>
            <a href="/embed-widget/">Embed on church site</a>
            <a href="/about/">About &amp; catalogue method</a>
            <a href="/legal/">Legal &amp; copyright</a>
            <a href="https://www.youtube.com/@worshipwordvideo" target="_blank" rel="noreferrer">YouTube channel</a>
            <a href={contactMailto('enquiry')}>Contact: {PUBLIC_CONTACT_EMAIL}</a>
            <button type="button" onClick={() => setShowLegalModal(true)}>Terms, Privacy &amp; Copyright</button>
            <a href={contactMailto('content report')}>Report a content concern</a>
          </div>
          {showSearchStats && <SearchClicksBadge />}
        </div>
      </footer>
    </div>
  );
}

export function App() {
  if (new URLSearchParams(window.location.search).get('projection') === '1') return <ProjectionScreen />;
  return <MainApp />;
}

export default App;
