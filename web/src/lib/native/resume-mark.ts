import { diagnosticsAvailable, markResume, type ResumeMark } from './diagnostics';

/** How long a return waits for the page's next frame before it marks `frame: false`. */
export const frameWaitMs = 1000;

/**
 * In the Android app, marks in the launch log what the page showed after each return from the background (Capacitor's
 * `resume`): whether it drew a frame within {@link frameWaitMs}, whether `<main>` had content, and whether the page was
 * visible. A return while one mark still waits for its frame is ignored. Nothing on the web or on iOS.
 */
export function startResumeMark(): void {
  if (!diagnosticsAvailable()) return;
  let waiting = false;
  void import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('resume', () => {
        if (waiting) return;
        waiting = true;
        void nextFrameWithin(frameWaitMs).then((frame) => {
          try {
            void markResume(read(frame)).catch(() => undefined);
          } finally {
            waiting = false;
          }
        });
      }),
    )
    .catch(() => undefined);
}

/** True when the page draws a frame within `ms`; the loser of the race is cancelled. */
function nextFrameWithin(ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (frame: boolean) => {
      cancelAnimationFrame(request);
      clearTimeout(timer);
      resolve(frame);
    };
    const request = requestAnimationFrame(() => settle(true));
    const timer = setTimeout(() => settle(false), ms);
  });
}

function read(frame: boolean): ResumeMark {
  const main = document.getElementById('main');
  return {
    frame,
    main: main === null ? 'none' : main.childElementCount > 0 ? 'filled' : 'empty',
    visible: document.visibilityState === 'visible',
  };
}
