import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import {
  type JournalApi,
  LinkCodeError,
  LinkGoneError,
  LinkKeyError,
  type LinkReceiver,
  type LinkSender,
  LinkTakenError,
} from '@/lib/journal/types';
import { ApiError } from '@/lib/problem';
import { Store } from '@/lib/store';
import { me } from '@/test/test-support';
import { JournalSettings } from './journal-settings';
import { UnlockForm } from './journal-forms';
import { frameReader } from './qr-frame';

vi.mock('./qr-frame', () => ({ frameReader: vi.fn() }));

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const linkText = 'ember-link:1:c3ludGhldGljLWxpbmstaWQ:synthetic-public-key';

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: new Date('2026-12-18T10:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('Unlock with another device', () => {
  function receiver(): LinkReceiver & {
    status: ReturnType<typeof vi.fn<LinkReceiver['status']>>;
    accept: ReturnType<typeof vi.fn<LinkReceiver['accept']>>;
    cancel: ReturnType<typeof vi.fn<LinkReceiver['cancel']>>;
  } {
    return {
      qrText: linkText,
      expiresAt: minutes(5),
      status: vi.fn<LinkReceiver['status']>().mockResolvedValue({ state: 'waiting' }),
      accept: vi.fn<LinkReceiver['accept']>().mockResolvedValue('waiting'),
      cancel: vi.fn<LinkReceiver['cancel']>().mockResolvedValue(undefined),
    };
  }

  async function open(first = receiver()) {
    const journal = {
      ...fakeJournal({ state: 'locked' }),
      receiveLink: vi.fn<JournalApi['receiveLink']>().mockResolvedValue(first),
    };
    const onUnlocked = vi.fn();
    const view = renderWithJournal(<UnlockForm onUnlocked={onUnlocked} />, journal);
    await flush();
    click('Unlock with another device');
    await flush();
    return { journal, onUnlocked, link: first, view };
  }

  async function atCode(link = receiver()) {
    link.status.mockResolvedValue({ state: 'code', code: '123456' });
    const opened = await open(link);
    await flush(2000);
    return opened;
  }

  it('locks the controls on "Same code" at once and never runs a second accept alongside the first', async () => {
    const link = receiver();
    link.accept.mockReturnValue(new Promise(() => undefined));
    await atCode(link);

    click('Same code');
    expect(screen.queryByRole('button', { name: 'Different code' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Remember on this device' })).toBeNull();
    await flush(6000);
    expect(link.accept).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['LinkGoneError', new LinkGoneError(), 'This code expired or was cancelled. Nothing was unlocked.'],
    ['LinkKeyError', new LinkKeyError(), /didn't open Private mode here, so nothing was kept/],
  ])('says what happened and unlocks nothing when accept rejects with %s', async (_name, error, text) => {
    const link = receiver();
    link.accept.mockRejectedValue(error);
    const { onUnlocked } = await atCode(link);

    click('Same code');
    await flush();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show a new code' })).toBeInTheDocument();
    await flush(4000);
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it('ends the link on "Unlock another way" and when the panel goes away', async () => {
    const first = await open();
    click('Unlock another way');
    await flush();
    expect(first.link.cancel).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    first.view.unmount();

    const second = await open();
    second.view.unmount();
    await flush();
    expect(second.link.cancel).toHaveBeenCalled();
  });

  it('shows the QR code, then the check code, and accepts only after "Same code" until the key arrives', async () => {
    const { link, onUnlocked } = await open();
    expect(screen.getByRole('img', { name: 'QR code to link this device' })).toBeInTheDocument();

    link.status.mockResolvedValue({ state: 'code', code: '123456' });
    await flush(2000);
    expect(screen.getByText('123 456')).toBeInTheDocument();
    expect(screen.getByText('1 2 3 4 5 6')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'QR code to link this device' })).toBeNull();
    await flush(6000);
    expect(link.accept).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Remember on this device' }));
    click('Same code');
    await flush();
    expect(link.accept).toHaveBeenCalledWith(true);
    expect(onUnlocked).not.toHaveBeenCalled();

    link.accept.mockResolvedValue('unlocked');
    await flush(2000);
    expect(onUnlocked).toHaveBeenCalledWith(false);
  });

  it('"Different code" ends the link without accepting and offers a new code', async () => {
    const { link, journal } = await open();
    link.status.mockResolvedValue({ state: 'code', code: '123456' });
    await flush(2000);

    click('Different code');
    await flush(4000);
    expect(link.cancel).toHaveBeenCalled();
    expect(link.accept).not.toHaveBeenCalled();
    expect(screen.getByText(/Nothing was unlocked\. The codes need to match/)).toBeInTheDocument();

    click('Show a new code');
    await flush();
    expect(journal.receiveLink).toHaveBeenCalledTimes(2);
  });

  it('says a gone link expired and makes a new one on "Show a new code"', async () => {
    const { link, journal } = await open();
    const next = { ...receiver(), qrText: `${linkText}-2` };
    journal.receiveLink.mockResolvedValue(next);

    link.status.mockResolvedValue({ state: 'gone' });
    await flush(2000);
    expect(screen.getByText('This code expired or was cancelled. Nothing was unlocked.')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'QR code to link this device' })).toBeNull();

    click('Show a new code');
    await flush();
    expect(journal.receiveLink).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('img', { name: 'QR code to link this device' })).toBeInTheDocument();
  });

  it('stays live past its expiresAt while the server still answers, and ends only on the server saying gone', async () => {
    const { link } = await open();
    await flush(6 * 60_000);
    expect(screen.getByRole('img', { name: 'QR code to link this device' })).toBeInTheDocument();
    expect(screen.queryByText('This code expired or was cancelled. Nothing was unlocked.')).toBeNull();

    link.status.mockResolvedValue({ state: 'gone' });
    await flush(2000);
    expect(screen.getByText('This code expired or was cancelled. Nothing was unlocked.')).toBeInTheDocument();
  });

  it('keeps polling through a network error instead of treating it as gone', async () => {
    const { link } = await open();
    link.status.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue({ state: 'code', code: '000042' });
    await flush(2000);
    expect(screen.getByRole('img', { name: 'QR code to link this device' })).toBeInTheDocument();
    await flush(2000);
    expect(screen.getByText('000 042')).toBeInTheDocument();
  });

  it('shows no QR code when the link cannot start', async () => {
    const journal = {
      ...fakeJournal({ state: 'locked' }),
      receiveLink: vi.fn<JournalApi['receiveLink']>().mockRejectedValue(new Error('boom')),
    };
    renderWithJournal(<UnlockForm onUnlocked={vi.fn()} />, journal);
    await flush();
    click('Unlock with another device');
    await flush();
    expect(screen.getByText('Something went wrong on this device. You can try again.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('is not offered while Private mode is turning off', async () => {
    const journal = { ...fakeJournal({ state: 'locked' }), turningOff: new Store(true) };
    renderWithJournal(<UnlockForm onUnlocked={vi.fn()} />, journal);
    await flush();
    expect(screen.queryByRole('button', { name: 'Unlock with another device' })).toBeNull();
  });
});

describe('Link a new device', () => {
  function sender(): LinkSender & {
    status: ReturnType<typeof vi.fn<LinkSender['status']>>;
    confirm: ReturnType<typeof vi.fn<LinkSender['confirm']>>;
    cancel: ReturnType<typeof vi.fn<LinkSender['cancel']>>;
  } {
    return {
      expiresAt: minutes(5),
      status: vi.fn<LinkSender['status']>().mockResolvedValue({ state: 'code', code: '654321' }),
      confirm: vi.fn<LinkSender['confirm']>().mockResolvedValue(undefined),
      cancel: vi.fn<LinkSender['cancel']>().mockResolvedValue(undefined),
    };
  }

  function camera(getUserMedia: () => Promise<MediaStream>) {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn(getUserMedia) }, configurable: true });
    return navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
  }

  function stream() {
    const track = { stop: vi.fn() };
    return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
  }

  function scans(...texts: string[]) {
    vi.mocked(frameReader).mockResolvedValue(() => texts.shift() ?? null);
  }

  async function open({ canLink = true, remembered = false } = {}) {
    const journal = {
      ...fakeJournal({ state: 'unlocked' }),
      canLink: new Store(canLink),
      remembered: new Store(remembered),
      hasPassphrase: vi.fn<JournalApi['hasPassphrase']>().mockResolvedValue(true),
      unlock: vi.fn<JournalApi['unlock']>(),
      sendLink: vi.fn<JournalApi['sendLink']>(),
    };
    view = renderWithJournal(<JournalSettings me={{ ...me, journal: { ...me.journal, encrypted: true } }} />, journal);
    await flush();
    click('Link a new device');
    await flush();
    return journal;
  }
  let view: ReturnType<typeof renderWithJournal>;

  it('stops every camera track on "Cancel" and on unmount', async () => {
    const first = stream();
    camera(() => Promise.resolve(first.stream));
    scans();
    await open();
    expect(screen.getByLabelText('Camera view')).toBeInTheDocument();
    click('Cancel');
    await flush();
    expect(first.track.stop).toHaveBeenCalled();

    const second = stream();
    camera(() => Promise.resolve(second.stream));
    click('Link a new device');
    await flush();
    expect(second.track.stop).not.toHaveBeenCalled();
    view.unmount();
    expect(second.track.stop).toHaveBeenCalled();
  });

  it('ends an offer that resolves after the panel was closed', async () => {
    camera(() => Promise.resolve(stream().stream));
    scans(linkText);
    const link = sender();
    let resolve: (value: LinkSender) => void = () => undefined;
    const journal = await open();
    journal.sendLink.mockReturnValue(new Promise((done) => (resolve = done)));
    await flush(250);
    expect(journal.sendLink).toHaveBeenCalledWith(linkText);

    click('Cancel');
    await flush();
    resolve(link);
    await flush();
    expect(link.cancel).toHaveBeenCalled();
  });

  it('moves focus to the camera status on "Try again"', async () => {
    const getUserMedia = camera(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    await open();
    getUserMedia.mockReturnValue(new Promise(() => undefined));
    click('Try again');
    expect(document.activeElement).toHaveTextContent('Starting the camera…');
  });

  it('keeps the code step after a network error on "Same code" so it can be retried, and ends on a gone link', async () => {
    const link = sender();
    link.confirm.mockRejectedValueOnce(new ApiError(0, null)).mockRejectedValueOnce(new LinkGoneError());
    await scanned(link);

    click('Same code');
    await flush();
    expect(screen.getByText('654 321')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    click('Same code');
    await flush();
    expect(link.confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/This code expired or was cancelled\. Nothing was sent\./)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeInTheDocument();
  });

  it('says when this device has no camera, and points to the passphrase or recovery code', async () => {
    await open();
    expect(screen.getByText(/This device has no camera Ember can use/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Camera view')).toBeNull();
  });

  it('says when camera access was refused', async () => {
    camera(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    await open();
    expect(screen.getByText(/Camera access was refused/)).toBeInTheDocument();
  });

  async function scanned(link = sender()) {
    camera(() => Promise.resolve(stream().stream));
    scans(linkText);
    const journal = await open();
    journal.sendLink.mockResolvedValue(link);
    await flush(250);
    await flush(2000);
    return { journal, link };
  }

  it('keeps scanning past a foreign code, stops the camera on a link code, waits for the code and sends only after "Same code"', async () => {
    const { track, stream: media } = stream();
    camera(() => Promise.resolve(media));
    scans('https://example.test/not-a-link', linkText);
    const link = sender();
    link.status.mockResolvedValue({ state: 'waiting' });
    const journal = await open();
    journal.sendLink.mockImplementation((text) =>
      text === linkText ? Promise.resolve(link) : Promise.reject(new LinkCodeError()),
    );

    await flush(250);
    expect(screen.getByText(/That isn't an Ember link code/)).toBeInTheDocument();
    expect(track.stop).not.toHaveBeenCalled();

    await flush(250);
    expect(journal.sendLink).toHaveBeenLastCalledWith(linkText);
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByText('Waiting for the new device…')).toBeInTheDocument();
    await flush(4000);
    expect(screen.queryByRole('button', { name: 'Same code' })).toBeNull();

    link.status.mockResolvedValue({ state: 'code', code: '654321' });
    await flush(2000);
    expect(screen.getByText('654 321')).toBeInTheDocument();
    expect(screen.getByText('6 5 4 3 2 1')).toBeInTheDocument();
    await flush(6000);
    expect(link.confirm).not.toHaveBeenCalled();

    click('Same code');
    await flush();
    expect(link.confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Sent. Confirm the code on the new device too.')).toBeInTheDocument();

    link.status.mockResolvedValue({ state: 'gone' });
    await flush(2000);
    expect(screen.getByText(/This link is finished/)).toBeInTheDocument();
    expect(screen.queryByText('654 321')).toBeNull();
  });

  it('"Cancel" before "Same code" ends the link', async () => {
    const { link } = await scanned();
    click('Cancel');
    await flush();
    expect(screen.queryByText('654 321')).toBeNull();
    expect(link.cancel).toHaveBeenCalled();
    expect(link.confirm).not.toHaveBeenCalled();
  });

  it('"Done" after "Same code" closes the panel without ending the link', async () => {
    const { link } = await scanned();
    click('Same code');
    await flush();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    click('Done');
    await flush();
    expect(screen.queryByText('654 321')).toBeNull();
    expect(link.cancel).not.toHaveBeenCalled();
  });

  it('"Different code" cancels and sends nothing', async () => {
    const { link } = await scanned();

    click('Different code');
    await flush(4000);
    expect(link.cancel).toHaveBeenCalled();
    expect(link.confirm).not.toHaveBeenCalled();
    expect(screen.getByText(/Nothing was sent\. The codes need to match/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeInTheDocument();
  });

  it('ends without sending when the revealed key fails the QR code commitment', async () => {
    const link = sender();
    link.status.mockRejectedValue(new LinkCodeError());
    await scanned(link);

    expect(screen.getByText(/the codes can't be trusted/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Same code' })).toBeNull();
    expect(link.confirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeInTheDocument();
  });

  it('keeps waiting through a network error instead of ending the link', async () => {
    const link = sender();
    link.status.mockRejectedValueOnce(new TypeError('offline'));
    await scanned(link);
    expect(screen.getByText('Waiting for the new device…')).toBeInTheDocument();
    await flush(2000);
    expect(screen.getByText('654 321')).toBeInTheDocument();
  });

  it('says when another device answered first, with a way to scan again', async () => {
    camera(() => Promise.resolve(stream().stream));
    scans(linkText);
    const journal = await open();
    journal.sendLink.mockRejectedValue(new LinkTakenError());
    await flush(250);
    expect(screen.getByText(/Another device already answered this code.*Don't confirm any code on the new device/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeInTheDocument();
  });

  it('asks for the passphrase first when this device cannot send its key, keeping the remembered choice', async () => {
    const getUserMedia = camera(() => Promise.resolve(stream().stream));
    scans();
    const journal = await open({ canLink: false, remembered: true });
    journal.unlock.mockImplementation(async () => {
      journal.canLink.set(true);
      return { needsNewPassphrase: false };
    });
    expect(screen.queryByRole('checkbox', { name: 'Remember on this device' })).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Passphrase'), { target: { value: 'synthetic quiet lamp' } });
    click('Continue');
    await flush();
    expect(journal.unlock).toHaveBeenCalledWith({ passphrase: 'synthetic quiet lamp' }, true);
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });
    expect(screen.getByLabelText('Camera view')).toBeInTheDocument();
  });
});
