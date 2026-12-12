import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectionScreen } from '../components/ProjectionScreen';
import type { ProjectionScreenInfo } from './projection';

const stageId = 'church-video-stage';
export const isPresenting = () => document.fullscreenElement?.id === stageId;

// Chrome permits a targeted fullscreen request followed by a companion popup
// in the same gesture. The reverse order consumes the gesture too early.
export async function presentOnDisplay(target: ProjectionScreenInfo, features: string, plan: boolean) {
  const stage = document.createElement('div');
  stage.id = stageId;
  stage.style.background = 'black';
  document.body.append(stage);
  try {
    await stage.requestFullscreen({ screen: target, navigationUI: 'hide' } as FullscreenOptions);
  } catch {
    stage.remove();
    return undefined;
  }
  const url = new URL(window.location.href);
  url.searchParams.set('controller', plan ? 'plan' : 'songs');
  let controls: Window | null;
  try {
    controls = window.open(url.toString(), '_blank', features);
  } catch {
    controls = null;
  }
  if (!controls || controls === window) {
    if (isPresenting()) await document.exitFullscreen();
    stage.remove();
    return null;
  }
  const root = createRoot(stage);
  const focus = window.setTimeout(() => {
    if (!controls.closed) controls.focus();
  }, 900);
  // Let the initiating action publish the chosen song before mounting a player.
  const mount = window.setTimeout(() => {
    if (isPresenting()) root.render(createElement(ProjectionScreen, { embedded: true }));
  }, 0);
  const finish = () => {
    if (isPresenting()) return;
    document.removeEventListener('fullscreenchange', finish);
    window.clearInterval(check);
    window.clearTimeout(focus);
    window.clearTimeout(mount);
    root.unmount();
    stage.remove();
    try {
      if (!controls.closed && controls.location.origin === window.location.origin
        && new URL(controls.location.href).searchParams.has('controller')) controls.close();
    } catch { /* The operator navigated away. */ }
    window.dispatchEvent(new Event('projection-return'));
  };
  const check = window.setInterval(() => {
    if (controls.closed && isPresenting()) void document.exitFullscreen();
  }, 500);
  document.addEventListener('fullscreenchange', finish);
  controls.focus();
  return controls;
}

export function companionActive() {
  try {
    return Boolean(new URLSearchParams(window.location.search).has('controller')
      && window.opener?.document.fullscreenElement?.id === stageId);
  } catch {
    return false;
  }
}
