import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeMark } from './diagnostics';
import { frameWaitMs, startResumeMark } from './resume-mark';

const native = vi.hoisted(() => ({
  available: true,
  listeners: new Map<string, () => void>(),
  marks: [] as ResumeMark[],
  answer: (): Promise<void> => Promise.resolve(),
}));

vi.mock('./diagnostics', () => ({
  diagnosticsAvailable: () => native.available,
  markResume: (mark: ResumeMark) => {
    native.marks.push(mark);
    return native.answer();
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (event: string, listener: () => void) => {
      native.listeners.set(event, listener);
      return { remove: async () => undefined };
    },
  },
}));

/** Starts the mark and waits until it listens for Capacitor's `resume`. */
async function start() {
  startResumeMark();
  await vi.waitFor(() => expect(native.listeners.has('resume')).toBe(true));
}

/** The app comes back from the background, and the page then gets `ms` of time. */
async function resume(ms: number) {
  native.listeners.get('resume')!();
  await vi.advanceTimersByTimeAsync(ms);
}

describe('startResumeMark', () => {
  beforeEach(() => {
    native.available = true;
    native.listeners.clear();
    native.marks = [];
    native.answer = () => Promise.resolve();
    document.body.innerHTML = '<main id="main"><h1>Today</h1></main>';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('marks each return with the frame, what main held and whether the page was visible', async () => {
    await start();
    vi.useFakeTimers();

    await resume(20);
    document.getElementById('main')!.replaceChildren();
    await resume(20);
    document.body.innerHTML = '';
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await resume(20);

    expect(native.marks).toEqual([
      { frame: true, main: 'filled', visible: true },
      { frame: true, main: 'empty', visible: true },
      { frame: true, main: 'none', visible: false },
    ]);
  });

  it('marks frame false when no frame comes within the wait, and a late frame sends nothing more', async () => {
    let lateFrame: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      lateFrame = callback;
      return 1;
    });
    await start();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await resume(frameWaitMs);
    lateFrame!(0);
    await vi.advanceTimersByTimeAsync(frameWaitMs);

    expect(native.marks).toEqual([{ frame: false, main: 'filled', visible: true }]);
  });

  it('gives each return its own wait: a newer return replaces a waiting mark', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    await start();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await resume(frameWaitMs / 2);
    await resume(frameWaitMs / 2);
    expect(native.marks).toEqual([]);
    await vi.advanceTimersByTimeAsync(frameWaitMs / 2);

    expect(native.marks).toEqual([{ frame: false, main: 'filled', visible: true }]);
  });

  it('drops a waiting mark when the app leaves, so it never lands on the next return', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    await start();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    await resume(frameWaitMs / 2);
    native.listeners.get('pause')!();
    await vi.advanceTimersByTimeAsync(frameWaitMs);

    expect(native.marks).toEqual([]);
  });

  it('keeps marking when the shell rejects or never answers', async () => {
    await start();
    vi.useFakeTimers();

    native.answer = () =>
      Promise.reject(new Error('"EmberDiagnostics.markResume()" is not implemented on android'));
    await resume(20);
    native.answer = () => new Promise(() => undefined);
    await resume(20);
    await resume(20);

    expect(native.marks).toHaveLength(3);
  });

  it('does nothing on the web or in the iOS shell', async () => {
    native.available = false;

    startResumeMark();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(native.listeners.size).toBe(0);
  });
});
