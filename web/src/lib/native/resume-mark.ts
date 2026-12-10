import { diagnosticsAvailable, markResume, type ResumeMark } from './diagnostics';

/** How long a return waits for the page's next frame before it marks `frame: false`. */
export const frameWaitMs = 1000;

/**
 * In the Android app, marks in the launch log what the page showed after each return from the background (Capacitor's
 * `resume`): whether it drew a frame within {@link frameWaitMs}, whether `<main>` had content, and whether the page was
 * visible. Leaving the app or a newer return cancels a mark still waiting for its frame, so each return gets its own
 * full wait and a mark never lands on a later return. Nothing on the web or on iOS.
 */
export function startResumeMark(): void {
  if (!diagnosticsAvailable()) return;
  let waiting: FrameRace | undefined;
  void import('@capacitor/app')
    .then(({ App }) => {
      void App.addListener('pause', () => waiting?.cancel());
      return App.addListener('resume', () => {
        waiting?.cancel();
        const race = nextFrameWithin(frameWaitMs);
        waiting = race;
        void race.frame.then((frame) => {
          if (waiting === race) waiting = undefined;
          void markResume(read(frame)).catch(() => undefined);
        });
      });
    })
    .catch(() => undefined);
}

interface FrameRace {
  /** True when the page draws a frame within the wait; never settles once cancelled. */
  frame: Promise<boolean>;
  cancel: () => void;
}

/** Races the page's next frame against `ms`; the loser, or both on cancel, is cancelled. */
function nextFrameWithin(ms: number): FrameRace {
  let request = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    cancelAnimationFrame(request);
    clearTimeout(timer);
  };
  const frame = new Promise<boolean>((resolve) => {
    const settle = (drew: boolean) => {
      cancel();
      resolve(drew);
    };
    request = requestAnimationFrame(() => settle(true));
    timer = setTimeout(() => settle(false), ms);
  });
  return { frame, cancel };
}

function read(frame: boolean): ResumeMark {
  const main = document.getElementById('main');
  return {
    frame,
    main: main === null ? 'none' : main.childElementCount > 0 ? 'filled' : 'empty',
    visible: document.visibilityState === 'visible',
  };
}
