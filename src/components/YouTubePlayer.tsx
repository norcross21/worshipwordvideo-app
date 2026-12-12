import { useEffect, useRef, useState } from 'react';
import {
  loadYouTubeIframeApi,
  YOUTUBE_PLAYER_ENDED,
  type YouTubePlayerInstance,
} from '../lib/youtubeIframeApi';

import type { PlaybackStatus } from '../data/projection';

interface YouTubePlayerProps {
  onPlayback?: (status: PlaybackStatus) => void;
  onPlayer?: (instance: YouTubePlayerInstance | null) => void;
  videoId: string;
  title: string;
  autoplay?: boolean;
  className?: string;
  startSeconds?: number;
  endSeconds?: number;
  controls?: boolean;
  onEnded?: () => void;
}

interface PlayerFrameProps extends Omit<YouTubePlayerProps, 'className' | 'onEnded'> {
  loading?: 'eager' | 'lazy';
}

function playerParameters({ autoplay = false, startSeconds, endSeconds, controls = true }: PlayerFrameProps) {
  const params = new URLSearchParams({
    autoplay: autoplay ? '1' : '0',
    rel: '0',
    playsinline: '1',
    origin: window.location.origin,
    controls: controls ? '1' : '0',
  });
  if (startSeconds != null && startSeconds > 0) params.set('start', String(Math.floor(startSeconds)));
  if (endSeconds != null && endSeconds > 0 && (startSeconds == null || endSeconds > startSeconds)) params.set('end', String(Math.floor(endSeconds)));
  return params;
}

function NativeYouTubeFrame({ videoId, title, autoplay = false, startSeconds, endSeconds, controls = true, loading }: PlayerFrameProps) {
  const params = playerParameters({ videoId, title, autoplay, startSeconds, endSeconds, controls });
  return (
    <iframe
      src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`}
      title={title}
      loading={loading ?? (autoplay ? 'eager' : 'lazy')}
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      referrerPolicy="strict-origin-when-cross-origin"
      allowFullScreen
    />
  );
}

function LightweightYouTubePreview(props: PlayerFrameProps) {
  const { videoId, title } = props;
  const [activated, setActivated] = useState(false);

  if (activated) return <NativeYouTubeFrame {...props} autoplay loading="eager" />;

  return (
    <button
      type="button"
      className="youtube-player__preview"
      aria-label={`Play ${title}`}
      onClick={() => setActivated(true)}
    >
      <img
        src={`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`}
        alt=""
        loading="lazy"
        decoding="async"
      />
      <span className="youtube-player__preview-play" aria-hidden="true"><span /></span>
      <span className="youtube-player__preview-label">Play video</span>
    </button>
  );
}

function EventAwareYouTubePlayer({
  videoId,
  title,
  autoplay = false,
  startSeconds,
  endSeconds,
  controls = true,
  onEnded, onPlayback, onPlayer,
}: YouTubePlayerProps) {
  const callbacks = useRef({ onPlayback, onPlayer });
  callbacks.current = { onPlayback, onPlayer };
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayerInstance | null>(null);
  const endedHandlerRef = useRef(onEnded);
  const [playerUnavailable, setPlayerUnavailable] = useState(false);
  const [ready, setReady] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  endedHandlerRef.current = onEnded;

  useEffect(() => {
    if (playerUnavailable) {
      callbacks.current.onPlayer?.(null);
      callbacks.current.onPlayback?.('fallback');
    }
  }, [playerUnavailable]);

  useEffect(() => {
    let disposed = false;
    let player: YouTubePlayerInstance | null = null;
    setPlayerUnavailable(false);
    setReady(false);
    setAutoplayBlocked(false);

    void loadYouTubeIframeApi()
      .then((api) => {
        if (disposed || !hostRef.current) return;
        const mount = document.createElement('div');
        hostRef.current.replaceChildren(mount);
        const playerVars: Record<string, string | number> = {
          autoplay: autoplay ? 1 : 0,
          controls: controls ? 1 : 0,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
        };
        if (startSeconds != null && startSeconds > 0) playerVars.start = Math.floor(startSeconds);
        if (endSeconds != null && endSeconds > 0 && (startSeconds == null || endSeconds > startSeconds)) playerVars.end = Math.floor(endSeconds);
        player = new api.Player(mount, {
          videoId,
          host: 'https://www.youtube-nocookie.com',
          playerVars,
          events: {
            onReady: ({ target }) => {
              if (disposed) return;
              callbacks.current.onPlayer?.(target);
              setReady(true);
            },
            onAutoplayBlocked: () => {
              if (disposed) return;
              setAutoplayBlocked(true);
              callbacks.current.onPlayback?.('blocked');
            },
            onStateChange: (event) => {
              if (disposed) return;
              if (event.data === 1) {
                setAutoplayBlocked(false);
                callbacks.current.onPlayback?.('playing');
              } else if (event.data === 2) callbacks.current.onPlayback?.('paused');
              else if (event.data === YOUTUBE_PLAYER_ENDED) endedHandlerRef.current?.();
            },
            onError: () => {
              if (!disposed) setPlayerUnavailable(true);
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (!disposed) setPlayerUnavailable(true);
      });

    return () => {
      disposed = true;
      try {
        player?.destroy();
      } catch {
        // YouTube may already have removed its iframe during navigation.
      }
      callbacks.current.onPlayer?.(null);
      playerRef.current = null;
    };
  }, [autoplay, controls, endSeconds, startSeconds, videoId]);

  return (
    <>
      <div ref={hostRef} hidden={playerUnavailable} />
      {playerUnavailable ? (
        <>
          <NativeYouTubeFrame videoId={videoId} title={title} autoplay={autoplay} startSeconds={startSeconds} endSeconds={endSeconds} controls={controls} loading="eager" />
          <span className="youtube-player__notice" role="status">Automatic next-video playback is unavailable for this upload. Use Next when it finishes.</span>
        </>
      ) : autoplayBlocked ? (
        <button type="button" className="youtube-player__start" onClick={() => {
          playerRef.current?.playVideo();
          setAutoplayBlocked(false);
        }}>
          Start video
        </button>
      ) : !ready ? <span className="youtube-player__loading" role="status">Preparing playback…</span> : null}
    </>
  );
}

/**
 * Privacy-enhanced YouTube embed. Catalogue previews remain lightweight; active
 * service playback opts into YouTube's event API so it can detect a true finish.
 */
export function YouTubePlayer(props: YouTubePlayerProps) {
  const { className, onEnded } = props;
  return (
    <div className={`youtube-player ${onEnded ? 'is-event-aware' : ''} ${className ?? ''}`.trim()}>
      {onEnded
        ? <EventAwareYouTubePlayer {...props} />
        : props.autoplay
          ? <NativeYouTubeFrame {...props} />
          : <LightweightYouTubePreview key={props.videoId} {...props} />}
    </div>
  );
}
