import { afterEach, describe, expect, it, vi } from 'vitest';
import { presentOnDisplay } from './fullscreenStage';
import {
  chooseProjectionScreen,
  openProjectionWindow,
  projectionEndedTransition,
  projectionPopupFeatures,
  projectionReceiverAvailable,
  projectionScreenKey,
  projectionScreenOptions,
  publishProjectionState,
  readProjectionState,
  subscribeToProjectionCommands,
  type ProjectionState,
  type ProjectionScreenInfo,
} from './projection';

const laptop: ProjectionScreenInfo = {
  availLeft: 0,
  availTop: 0,
  availWidth: 1440,
  availHeight: 900,
  isPrimary: true,
  isInternal: true,
};

const projector: ProjectionScreenInfo = {
  availLeft: 1440,
  availTop: 0,
  availWidth: 1920,
  availHeight: 1080,
  isPrimary: false,
  isInternal: false,
};

const presentationState: ProjectionState = {
  queue: [
    { id: 'one', title: 'First song', artist: 'Artist', youtubeId: 'video-one' },
    { id: 'two', title: 'Second song', artist: 'Artist', youtubeId: 'video-two' },
  ],
  playingIndex: 0,
  playbackRevision: 1,
  stopped: false,
  autoAdvance: true,
  launchId: 'service-session',
  updatedAt: 1,
};

describe('projection window helpers', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('places the projection on the external screen rather than the dashboard screen', () => {
    expect(chooseProjectionScreen({ screens: [laptop, projector], currentScreen: laptop })).toBe(projector);
  });

  it('chooses the other screen even when the dashboard is not on the primary display', () => {
    expect(chooseProjectionScreen({ screens: [laptop, projector], currentScreen: projector })).toBe(laptop);
  });

  it('returns no target when only the dashboard screen is available', () => {
    expect(chooseProjectionScreen({ screens: [laptop], currentScreen: laptop })).toBeNull();
  });

  it('offers every external display in a predictable order for the controller', () => {
    const sideProjector: ProjectionScreenInfo = {
      label: 'Side screen',
      availLeft: -1920,
      availTop: 0,
      availWidth: 1920,
      availHeight: 1080,
      isPrimary: false,
      isInternal: false,
    };
    const mainProjector = { ...projector, label: 'Main projector' };

    expect(projectionScreenOptions({
      screens: [laptop, mainProjector, sideProjector],
      currentScreen: laptop,
    })).toEqual([sideProjector, mainProjector]);
  });

  it('ignores delayed duplicate pause commands after resume', () => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const received = vi.fn();
    const unsubscribe = subscribeToProjectionCommands(received);
    for (const type of ['pause', 'resume', 'pause']) {
      target.dispatchEvent(Object.assign(new Event('storage'), {
        key: 'worship_word_video_projection_command_v1',
        newValue: JSON.stringify({ id: type, type, launchId: 'test' }),
      }));
    }
    unsubscribe();
    expect(received.mock.calls.map(([command]) => command.type)).toEqual(['pause', 'resume']);
  });

  it('never treats a saved service alone as a connected receiver', () => {
    const signal = { type: 'heartbeat', launchId: presentationState.launchId, issuedAt: Date.now() };
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(signal) });
    expect(projectionReceiverAvailable(presentationState)).toBe(true);
    signal.issuedAt -= 60_000;
    expect(projectionReceiverAvailable(presentationState)).toBe(false);
    signal.issuedAt = Date.now();
    signal.type = 'closed';
    expect(projectionReceiverAvailable(presentationState)).toBe(false);
  });

  it('does not move the dashboard if the popup is blocked or resolves to itself', async () => {
    const open = vi.fn();
    const controller = { screen: laptop, open, moveTo: vi.fn(), close: vi.fn() };
    vi.stubGlobal('window', controller);
    open.mockReturnValueOnce(null).mockReturnValueOnce(controller);
    for (let i = 0; i < 2; i++) {
      expect((await openProjectionWindow(new URL('https://example.test/'))).result).toBe('blocked');
    }
    expect(controller.moveTo).not.toHaveBeenCalled();
    expect(controller.close).not.toHaveBeenCalled();
  });

  it('requests fullscreen on Sidecar before opening controls and recovers if blocked', async () => {
    const ipad = { ...projector, availLeft: 1512, availTop: 90, availWidth: 1116, availHeight: 712 };
    const stage = { id: '', style: {}, requestFullscreen: vi.fn(), remove: vi.fn() };
    const open = vi.fn().mockReturnValue(null);
    const exitFullscreen = vi.fn();
    vi.stubGlobal('window', { location: { href: 'https://example.test/' }, open });
    vi.stubGlobal('document', {
      createElement: () => stage, body: { append: vi.fn() }, fullscreenElement: stage, exitFullscreen,
    });
    const features = projectionPopupFeatures(laptop);
    expect(await presentOnDisplay(ipad, features, true)).toBeNull();
    expect(stage.requestFullscreen).toHaveBeenCalledWith({ screen: ipad, navigationUI: 'hide' });
    expect(stage.requestFullscreen.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
    expect(open).toHaveBeenCalledWith('https://example.test/?controller=plan', '_blank', features);
    expect(exitFullscreen).toHaveBeenCalledOnce();
    expect(stage.remove).toHaveBeenCalledOnce();
  });

  it('targets an extended Sidecar display to the left of the laptop', () => {
    const ipad = { ...projector, availLeft: -1116, availWidth: 1116, availHeight: 742 };
    const target = chooseProjectionScreen({ screens: [ipad, laptop], currentScreen: laptop });
    expect(target).toBe(ipad);
    const features = projectionPopupFeatures(ipad);
    expect(features).toContain('left=-1116');
    expect(features).toContain('width=1116');
    expect(features).toContain('height=742');
  });

  it('requests a minimal correctly positioned popup', () => {
    const features = projectionPopupFeatures(projector);
    expect(features).toContain('popup=yes');
    expect(features).toContain('toolbar=no');
    expect(features).toContain('left=1440');
    expect(features).toContain('width=1920');
    expect(features).toContain('height=1080');
  });

  it('moves only a clean popup to the chosen display and remembers its position', async () => {
    const values = new Map<string, string>();
    const popup = {
      closed: false,
      close: vi.fn(),
      document: { title: '', body: { style: { cssText: '' }, textContent: '' } },
      focus: vi.fn(),
      location: { origin: 'https://example.test', href: 'about:blank', replace: vi.fn() },
      moveTo: vi.fn(),
      resizeTo: vi.fn(),
    };
    const open = vi.fn().mockReturnValue(popup);
    const getScreenDetails = vi.fn().mockResolvedValue({ screens: [laptop, projector], currentScreen: laptop });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    vi.stubGlobal('window', {
      getScreenDetails,
      open,
      screen: laptop,
      screenX: 0,
      screenY: 0,
      location: { origin: 'https://example.test' },
      setTimeout: vi.fn(),
    });

    const launch = await openProjectionWindow(new URL('https://example.test/?projection=1'), {
      preferredScreenKey: projectionScreenKey(projector),
    });

    expect(launch.result).toBe('placed');
    expect(getScreenDetails.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[0]);
    expect(popup.location.replace).toHaveBeenCalledWith(expect.stringContaining('projection=1'));
    expect(popup.moveTo).toHaveBeenCalledWith(1440, 0);
    expect(popup.resizeTo).toHaveBeenCalledWith(1920, 1080);
    expect(open.mock.calls[0][2]).toContain('left=1440');
    expect(open.mock.calls[0][2]).toContain('width=1920');

    getScreenDetails.mockRejectedValueOnce(new Error('permission unavailable'));
    const rememberedLaunch = await openProjectionWindow(new URL('https://example.test/?projection=1'));
    expect(rememberedLaunch.result).toBe('placed');
    expect(open.mock.calls[1]?.[2]).toContain('left=1440');
    expect(open.mock.calls[1]?.[2]).toContain('width=1920');
  });

  it('keeps the receiver launch id while the controller changes videos', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    vi.stubGlobal('window', { location: { origin: 'https://example.test' } });

    publishProjectionState({ queue: [], playingIndex: null, playbackRevision: 1, launchId: 'screen-session', stopped: true, autoAdvance: true });
    const changed = publishProjectionState({ queue: [], playingIndex: null, playbackRevision: 2 });

    expect(changed.launchId).toBe('screen-session');
    expect(changed.stopped).toBe(true);
    expect(changed.autoAdvance).toBe(true);
    expect(readProjectionState().playbackRevision).toBe(2);
  });

  it('advances a playlist centrally when auto-next is on', () => {
    expect(projectionEndedTransition(presentationState)).toEqual({
      playingIndex: 1,
      stopped: false,
      autoAdvance: true,
      completed: false,
    });
  });

  it('stops at the final playlist video and turns auto-next off', () => {
    expect(projectionEndedTransition({ ...presentationState, playingIndex: 1 })).toEqual({
      playingIndex: 1,
      stopped: true,
      autoAdvance: false,
      completed: true,
    });
  });

  it('does not auto-advance a single video or an opted-out playlist', () => {
    expect(projectionEndedTransition({ ...presentationState, queue: presentationState.queue.slice(0, 1) })).toEqual({
      playingIndex: 0,
      stopped: true,
      autoAdvance: false,
      completed: true,
    });
    expect(projectionEndedTransition({ ...presentationState, autoAdvance: false })).toBeNull();
  });

  it('upgrades projection state saved by the older receiver', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ queue: [], playingIndex: null, playbackRevision: 7, updatedAt: 12 }),
    });

    expect(readProjectionState()).toMatchObject({
      launchId: '',
      playbackRevision: 7,
      stopped: false,
      autoAdvance: false,
      updatedAt: 12,
    });
  });
});
