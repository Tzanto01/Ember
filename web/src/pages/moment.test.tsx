import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';
import { fakeJournal } from '@/test/fake-journal';
import { JournalContext } from '@/components/journal/journal-context';
import type { JournalState } from '@/lib/journal/types';
import { deviceToday } from '@/lib/guards';
import { dayClock } from '@/lib/local-date';
import type { HelpItem } from '@/lib/helps/types';
import { api, auth, deviceSync, helps, localMode, offlineQueue } from '@/lib/services';
import { me } from '@/test/test-support';
import { setVoiceOn } from '@/lib/moment/voice';
import { fakeSpeech, inGerman, renderPage } from '@/test/test-utils';
import MomentPage from './moment';

vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account') },
    offlineQueue: { pending: new Store(0) },
    deviceSync: { sync: vi.fn(async () => undefined) },
  };
});

function open(state: JournalState) {
  const journal = fakeJournal({ state });
  const router = renderPage(
    '/moment',
    () => (
      <JournalContext value={journal}>
        <MomentPage />
      </JournalContext>
    ),
    '/moment',
  );
  return { journal, router };
}

async function heading(name: string | RegExp) {
  const h1 = await screen.findByRole('heading', { level: 1, name });
  expect(h1).toHaveFocus();
  return h1;
}

function announced(): string[] {
  return [...document.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent ?? '');
}

async function quickToReflect() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Just breathe with me' }));
  await heading(/Slow breathing, step 1 of 5/);
  await user.click(screen.getByRole('button', { name: 'Skip to the end' }));
  await heading('How is it now?');
  await user.click(screen.getByRole('button', { name: 'Skip' }));
  await heading("That's it for now.");
  await user.click(screen.getByRole('button', { name: 'Reflect on it' }));
  await heading('Reflect, if you like');
  return user;
}

describe('MomentPage', () => {
  afterEach(() => {
    auth.me.set(null);
    helps.items.set(null);
    localMode.mode.set('account');
    offlineQueue.pending.set(0);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('walks Catch, Name, intensity and every practice step, saves the reflection and leaves', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { journal, router } = open('unlocked');
    const user = userEvent.setup();

    expect(
      screen.getByRole('heading', { level: 1, name: "You're here. That's enough for now." }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "Name what's happening" }));
    await heading("What's happening?");
    await user.click(screen.getByRole('button', { name: 'Too much, overloaded' }));
    await heading('How strong is it?');
    await user.click(screen.getByRole('radio', { name: 'Strong' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    for (let step = 1; step <= 5; step++) {
      await heading(new RegExp(`^Slow breathing, step ${step} of 5`));
      if (step === 3) expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: step === 5 ? 'Finish' : 'Next' }));
    }

    await heading('How is it now?');
    await user.click(screen.getByRole('radio', { name: 'Noticeable' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await heading("That's it for now.");
    await user.click(screen.getByRole('button', { name: 'Reflect on it' }));
    await heading('Reflect, if you like');

    expect(screen.getByRole('radio', { name: 'Slow breathing' })).toBeChecked();
    expect(screen.getByRole('radiogroup', { name: 'How it is now' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Noticeable', checked: true })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: /What set it off/ }), 'A long day');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
    expect(journal.appendReflection).toHaveBeenCalledTimes(1);
    const [date, block] = journal.appendReflection.mock.calls[0]!;
    expect(date).toBe(deviceToday(dayClock(me)));
    expect(block).toMatch(
      /^Moment \d\d:\d\d · Too much \/ overloaded · Strong → Noticeable\nWhat set it off: A long day\nWhat helped: Slow breathing$/,
    );

    await user.click(screen.getByRole('button', { name: 'Done for now' }));
    expect(router.state.location.pathname).toBe('/');
  }, 15_000);

  it('offers the craving tile and starts urge surfing for it, without an account', async () => {
    localMode.mode.set('local');
    open('off');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: "Name what's happening" }));
    await heading("What's happening?");
    await user.click(screen.getByRole('button', { name: 'Craving, a strong urge' }));
    await heading('How strong is it?');
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await heading(/^Surf the urge, step 1 of 7/);
  });

  it('keeps the draft and explains when saving fails offline', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { journal } = open('unlocked');
    journal.appendReflection.mockRejectedValueOnce(new Error('Offline.'));
    const user = await quickToReflect();
    const box = screen.getByRole('textbox', { name: /What set it off/ });
    await user.type(box, 'The bus');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText("You're offline, so nothing was saved. Your words are still here."),
    ).toBeInTheDocument();
    expect(box).toHaveValue('The bus');
  });

  it('with the plain journal says the server can read it, links to Journal & reflections and saves to the day note', async () => {
    auth.me.set(me);
    const { journal } = open('off');
    const user = await quickToReflect();
    expect(
      screen.getByText(
        "Saving adds this to today's note. Private mode is off, so Ember's server can read it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Journal & reflections' })).toHaveAttribute(
      'href',
      '/settings/journal',
    );
    await user.type(screen.getByRole('textbox', { name: /What set it off/ }), 'The bus');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText("Saved to today's note.")).toBeInTheDocument();
    expect(screen.queryByText("Saved to today's private note.")).toBeNull();
    expect(journal.appendReflection).toHaveBeenCalledTimes(1);
    const [date, block] = journal.appendReflection.mock.calls[0]!;
    expect(date).toBe(deviceToday(dayClock(me)));
    expect(block).toContain('What set it off: The bus');
  });

  it('offers no Save when signed out', async () => {
    open('off');
    await quickToReflect();
    expect(screen.getByText('Nothing from this moment was saved.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('shows the unlock form for a locked private journal and offers Save after unlocking', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { journal } = open('locked');
    (journal.unlock as Mock).mockImplementation(async () => {
      journal.state.set('unlocked');
      return { needsNewPassphrase: false };
    });
    const user = await quickToReflect();

    expect(screen.getByLabelText('Passphrase')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Passphrase'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    const box = await screen.findByRole('textbox', { name: /What set it off/ });
    expect(box).toHaveFocus();
    await user.type(box, 'Noise');
    await user.click(await screen.findByRole('button', { name: 'Save' }));

    expect(journal.unlock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
    expect(journal.appendReflection).toHaveBeenCalledTimes(1);
    expect(journal.appendReflection.mock.calls[0]![1]).toContain('What set it off: Noise');
  }, 15_000);

  it.each([
    ['consent not given', { given: false, policyVersion: null, currentPolicyVersion: '1' }],
    ['an outdated policy version', { given: true, policyVersion: '0', currentPolicyVersion: '1' }],
  ])('offers no Save and explains consent when %s', async (_name, consent) => {
    auth.me.set({
      ...me,
      journal: { ...me.journal, encrypted: true },
      consent: consent as typeof me.consent,
    });
    const { journal } = open('unlocked');
    const user = await quickToReflect();
    await user.type(screen.getByRole('textbox', { name: /What do you need right now\?/ }), 'Rest');
    expect(screen.getByText(/needs your consent to the privacy policy/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review consent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(journal.appendReflection).not.toHaveBeenCalled();
  });

  it('offers no Save while the private journal is turning off', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { journal } = open('unlocked');
    journal.turningOff.set(true);
    await quickToReflect();
    expect(screen.getByText(/Private mode is turning off, so this can't be saved right now/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Journal & reflections' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(journal.appendReflection).not.toHaveBeenCalled();
  });

  it('offers no Save without an account', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    localMode.mode.set('local');
    const { journal } = open('unlocked');
    await quickToReflect();
    expect(screen.getByText('Nothing from this moment was saved.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(journal.appendReflection).not.toHaveBeenCalled();
  });

  it('makes no network call and writes no storage across a full run until Save', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const idb = globalThis.indexedDB ? vi.spyOn(globalThis.indexedDB, 'open') : undefined;
    const { journal } = open('unlocked');
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: "Name what's happening" }));
    await heading("What's happening?");
    await user.click(screen.getByRole('button', { name: 'Too much, overloaded' }));
    await heading('How strong is it?');
    await user.click(screen.getByRole('radio', { name: 'Strong' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    for (let step = 1; step <= 5; step++) {
      await heading(new RegExp(`^Slow breathing, step ${step} of 5`));
      await user.click(screen.getByRole('button', { name: step === 5 ? 'Finish' : 'Next' }));
    }
    await heading('How is it now?');
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await heading("That's it for now.");
    await user.click(screen.getByRole('button', { name: 'Reflect on it' }));
    await heading('Reflect, if you like');
    await user.type(screen.getByRole('textbox', { name: /What do you need right now\?/ }), 'Rest');
    await user.click(screen.getByRole('button', { name: 'Another question' }));
    await user.click(screen.getByRole('button', { name: 'Skip the questions' }));
    await user.type(screen.getByRole('textbox', { name: /What set it off/ }), 'Unsent words');

    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(journal.appendReflection).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    if (idb) expect(idb).not.toHaveBeenCalled();
  }, 15_000);

  it('opens the crisis lines in place and keeps the flow where it was', async () => {
    open('off');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: "Name what's happening" }));
    await heading("What's happening?");
    const toggle = screen.getByRole('button', { name: 'Urgent help' });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Ember isn.t a crisis service/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: "What's happening?" }),
    ).toBeInTheDocument();
  });

  it('writes to the device day past midnight and leaves out "What helped" for Nothing really', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T23:30:00Z'));
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { journal } = open('unlocked');
    const user = await quickToReflect();
    await user.click(screen.getByRole('radio', { name: 'Nothing really' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
    expect(journal.appendReflection).toHaveBeenCalledWith('2026-11-02', 'Moment 00:30');
  });

  it('syncs queued edits before saving and keeps the draft when they stay queued', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    offlineQueue.pending.set(2);
    const { journal } = open('unlocked');
    const user = await quickToReflect();
    const box = screen.getByRole('textbox', { name: /What set it off/ });
    await user.type(box, 'Late train');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText("You're offline, so nothing was saved. Your words are still here."),
    ).toBeInTheDocument();
    expect(deviceSync.sync).toHaveBeenCalled();
    expect(journal.appendReflection).not.toHaveBeenCalled();
    expect(box).toHaveValue('Late train');

    vi.mocked(deviceSync.sync).mockImplementationOnce(async () => offlineQueue.pending.set(0));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
    expect(journal.appendReflection).toHaveBeenCalledTimes(1);
  });

  it('announces the character limit only at its thresholds', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    open('unlocked');
    const user = await quickToReflect();
    const box = screen.getByRole('textbox', { name: /What set it off/ });
    await user.click(box);
    await user.paste('x'.repeat(279));
    expect(screen.getByText('21 characters left')).toBeInTheDocument();
    expect(announced()).not.toContain('21 characters left');
    await user.type(box, 'xx');
    expect(announced()).toContain('20 characters left');
    expect(announced()).not.toContain('19 characters left');
    await user.paste('x'.repeat(19));
    expect(announced()).toContain('Limit reached');
  });

  it('clears the earlier "How is it now?" answer when trying another practice', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { journal } = open('unlocked');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Just breathe with me' }));
    await heading(/Slow breathing, step 1 of 5/);
    await user.click(screen.getByRole('button', { name: 'Skip to the end' }));
    await heading('How is it now?');
    await user.click(screen.getByRole('radio', { name: 'Strong' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await heading("That's it for now.");
    await user.click(screen.getByRole('button', { name: 'Try another' }));
    await heading(/^A kind voice, step 1 of 5/);
    await user.click(screen.getByRole('button', { name: 'Skip to the end' }));
    await heading('How is it now?');
    expect(screen.queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await heading("That's it for now.");
    await user.click(screen.getByRole('button', { name: 'Reflect on it' }));
    await heading('Reflect, if you like');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
    expect(journal.appendReflection.mock.calls[0]![1]).not.toContain('→');
  }, 15_000);

  it('pauses the breathing player silently while urgent help is open', async () => {
    open('off');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Just breathe with me' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await heading(/^Slow breathing, step 3 of 5/);
    expect(screen.getByRole('button', { name: 'Next' })).toHaveClass('bg-secondary');
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(announced()).toContain('Round 1 of 6. Breathe in, 4');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Just breathe along\.$/);
    expect(screen.getByRole('button', { name: 'Next' })).not.toHaveClass('bg-secondary');
    await user.click(screen.getByRole('button', { name: 'Urgent help' }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    expect(
      screen.getByText('Breathe in, 4', { selector: 'p:not([aria-live])' }),
    ).toBeInTheDocument();
    expect(announced()).toContain('Round 1 of 6. Breathe in, 4');
    expect(announced()).not.toContain('Paused');
  });

  describe('voice guidance', () => {
    afterEach(() => setVoiceOn(false));

    it('offers the switch only with an offline voice in the app language, off until turned on, and remembers it', async () => {
      const { spoken } = fakeSpeech('en-US');
      open('off');
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Just breathe with me' }));
      const toggle = await screen.findByRole('switch', { name: 'Guide me by voice' });
      expect(toggle).not.toBeChecked();
      expect(spoken).toEqual([]);

      await user.click(toggle);
      expect(toggle).toBeChecked();
      expect(localStorage.getItem('ember.momentVoice')).toBe('on');
      expect(spoken).toEqual([
        { text: 'Sit or stand in a way that feels okay. Your eyes can stay open.', lang: 'en-US' },
      ]);

      await act(inGerman);
      await user.click(screen.getByRole('button', { name: 'Weiter' }));
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
      expect(spoken).toHaveLength(1);
    });

    it('speaks each practice step as it appears and stops at once on leaving the flow', async () => {
      const { spoken, cancel } = fakeSpeech('en-US');
      setVoiceOn(true);
      open('off');
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Just breathe with me' }));
      await heading(/^Slow breathing, step 1 of 5/);
      await user.click(screen.getByRole('button', { name: 'Next' }));
      await heading(/^Slow breathing, step 2 of 5/);
      expect(spoken.at(-1)?.text).toBe(
        "We'll breathe in for 4 and out for 6, a little longer on the way out.",
      );
      cancel.mockClear();
      cleanup();
      expect(cancel).toHaveBeenCalled();
    });
  });

  describe('what helped before', () => {
    const help = (id: string, text: string, practiceId?: string): HelpItem => ({
      id,
      text,
      ...(practiceId ? { practiceId } : {}),
      addedAt: '2026-11-01T10:00:00.000Z',
    });

    it('offers at most three chips from the list in memory, and reads nothing from the server', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const getHelps = vi.spyOn(api, 'getHelps');
      helps.items.set([help('1', 'Cold water'), help('2', 'Call Sam'), help('3', 'Stretch'), help('4', 'Fourth one')]);
      open('off');

      const section = screen.getByRole('region', { name: 'What helped before' });
      expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Cold water',
        'Call Sam',
        'Stretch',
      ]);
      expect(getHelps).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('shows no chips and no heading while the list is not in memory or is empty', () => {
      open('off');
      expect(screen.queryByText('What has helped before')).toBeNull();
      cleanup();

      helps.items.set([]);
      open('off');
      expect(screen.queryByText('What has helped before')).toBeNull();
    });

    it('opens the practice for a chip that has one', async () => {
      helps.items.set([help('1', 'My breathing', 'paced-breathing')]);
      open('off');

      await userEvent.setup().click(screen.getByRole('button', { name: 'My breathing' }));

      await heading(/Slow breathing, step 1 of 5/);
    });

    it('shows the reminder text for a chip without a practice, and goes on to naming or back', async () => {
      helps.items.set([help('1', 'Cold water on my wrists')]);
      open('off');
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Cold water on my wrists' }));
      await heading(/Something that helped before.*Cold water on my wrists/);
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await heading(/./);
      expect(screen.getByRole('button', { name: 'Cold water on my wrists' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Cold water on my wrists' }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await heading("What's happening?");
    });
  });

  describe('reflect questions', () => {
    const questions = [
      'What do you need right now?',
      'What good thing could you do for yourself now?',
      'What feels even a little bit okay right now?',
      'What would you like to say to yourself right now?',
      'What would you like to take with you from this moment?',
    ];
    const shown = () => questions.filter((question) => screen.queryByText(question));
    const answerBox = (question: string) =>
      screen.getByRole('textbox', { name: (name) => name.startsWith(question) });

    it('shows one question at a time, announces the next one and goes back to the first after the last', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      open('unlocked');
      const user = await quickToReflect();
      expect(
        screen.getByRole('region', { name: 'A question to think about, if you like' }),
      ).toBeInTheDocument();
      expect(shown()).toEqual([questions[0]]);
      for (const question of [...questions.slice(1), questions[0]!]) {
        await user.click(screen.getByRole('button', { name: 'Another question' }));
        expect(shown()).toEqual([question]);
        expect(announced()).toContain(question);
      }
    });

    it('hides the questions on Skip, returns focus to the heading and saves the same block as before', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      const { journal } = open('unlocked');
      const user = await quickToReflect();
      await user.type(answerBox(questions[0]!), 'Rest');
      await user.click(screen.getByRole('button', { name: 'Skip the questions' }));
      expect(shown()).toEqual([]);
      expect(screen.queryByRole('textbox', { name: /What do you need/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Another question' })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Reflect, if you like' })).toHaveFocus();
      await user.type(screen.getByRole('textbox', { name: /What set it off/ }), 'A long day');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
      expect(journal.appendReflection.mock.calls[0]![1]).toMatch(
        /^Moment \d\d:\d\d\nWhat set it off: A long day\nWhat helped: Slow breathing$/,
      );
    });

    it('saves no question text when the note and the answers are left empty or blank', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      const { journal } = open('unlocked');
      const user = await quickToReflect();
      await user.type(answerBox(questions[0]!), '   ');
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
      expect(journal.appendReflection.mock.calls[0]![1]).toMatch(
        /^Moment \d\d:\d\d\nWhat helped: Slow breathing$/,
      );
    });
    it('saves an answer as its own part, labelled with the question', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      const { journal } = open('unlocked');
      const user = await quickToReflect();
      await user.type(answerBox(questions[0]!), '  An early night  ');
      await user.type(screen.getByRole('textbox', { name: /What set it off/ }), 'A long day');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
      expect(journal.appendReflection.mock.calls[0]![1]).toMatch(
        /^Moment \d\d:\d\d\nWhat set it off: A long day\nWhat helped: Slow breathing\nWhat do you need right now\? An early night$/,
      );
    });

    it('saves every answered question in question order and leaves out the unanswered one', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      const { journal } = open('unlocked');
      const user = await quickToReflect();
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      await user.type(answerBox(questions[2]!), 'The tea');
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      await user.type(answerBox(questions[0]!), 'Quiet');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText("Saved to today's private note.")).toBeInTheDocument();
      const block = journal.appendReflection.mock.calls[0]![1];
      expect(block).toMatch(
        /^Moment \d\d:\d\d\nWhat helped: Slow breathing\nWhat do you need right now\? Quiet\nWhat feels even a little bit okay right now\? The tea$/,
      );
    });

    it('keeps what was typed for each question when moving on and coming back', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      open('unlocked');
      const user = await quickToReflect();
      await user.type(answerBox(questions[0]!), 'Some rest');
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      expect(answerBox(questions[1]!)).toHaveValue('');
      await user.type(answerBox(questions[1]!), 'A walk');
      for (let step = 0; step < 4; step++) {
        await user.click(screen.getByRole('button', { name: 'Another question' }));
      }
      expect(answerBox(questions[0]!)).toHaveValue('Some rest');
      await user.click(screen.getByRole('button', { name: 'Another question' }));
      expect(answerBox(questions[1]!)).toHaveValue('A walk');
    });

    it('asks before leaving with only an answer typed', async () => {
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      const { router } = open('unlocked');
      const user = await quickToReflect();
      await user.type(answerBox(questions[0]!), 'Rest');
      await user.click(screen.getByRole('button', { name: 'Leave' }));
      expect(screen.getByText('Leave without saving this note?')).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/moment');
    });

    it('saves the answer under the question in the language shown', async () => {
      await inGerman();
      auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
      const { journal } = open('unlocked');
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Einfach mit mir atmen' }));
      await user.click(await screen.findByRole('button', { name: 'Zum Ende springen' }));
      await user.click(await screen.findByRole('button', { name: 'Überspringen' }));
      await user.click(await screen.findByRole('button', { name: 'Darüber nachdenken' }));
      await user.type(
        await screen.findByRole('textbox', { name: /^Was brauchst du gerade\?/ }),
        'Ruhe',
      );
      await user.click(screen.getByRole('button', { name: 'Speichern' }));
      expect(await screen.findByText('In deiner privaten Notiz von heute gespeichert.')).toBeInTheDocument();
      expect(journal.appendReflection.mock.calls[0]![1]).toMatch(
        /\nWas brauchst du gerade\? Ruhe$/,
      );
    });
  });
});

describe('MomentPage leaving a reflection with typed text', () => {
  const question = 'Leave without saving this note?';
  const confirm = () => screen.getByRole('group', { name: question });

  afterEach(() => {
    auth.me.set(null);
    helps.items.set(null);
    localMode.mode.set('account');
    offlineQueue.pending.set(0);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function reflectWithText(journalPatch: Partial<typeof me.journal> = { encrypted: true }) {
    auth.me.set({ ...me, journal: { ...me.journal, ...journalPatch } });
    const opened = open(journalPatch.encrypted ? 'unlocked' : 'off');
    const user = await quickToReflect();
    await user.type(screen.getByRole('textbox', { name: /What set it off/ }), 'A long day');
    return { ...opened, user };
  }

  it('asks before "Done for now" leaves and keeps the text and the page', async () => {
    const { router, user } = await reflectWithText();

    await user.click(screen.getByRole('button', { name: 'Done for now' }));

    expect(confirm()).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/moment');
    expect(screen.getByRole('textbox', { name: /What set it off/ })).toHaveValue('A long day');
  });

  it('closes the question on "Keep writing" and puts focus back on "Done for now"', async () => {
    const { user } = await reflectWithText();
    await user.click(screen.getByRole('button', { name: 'Done for now' }));

    await user.click(within(confirm()).getByRole('button', { name: 'Keep writing' }));

    expect(screen.queryByRole('group', { name: question })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done for now' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: /What set it off/ })).toHaveValue('A long day');
  });

  it('closes the question on Escape and puts focus back on "Done for now"', async () => {
    const { user } = await reflectWithText();
    await user.click(screen.getByRole('button', { name: 'Done for now' }));

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('group', { name: question })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done for now' })).toHaveFocus();
  });

  it('moves focus back to the open question when its way out is used again', async () => {
    const { user } = await reflectWithText();
    const done = screen.getByRole('button', { name: 'Done for now' });
    await user.click(done);
    done.focus();

    await user.click(done);
    expect(confirm()).toHaveFocus();

    const [headerLeave] = screen.getAllByRole('button', { name: 'Leave' });
    await user.click(headerLeave!);
    headerLeave!.focus();

    await user.click(headerLeave!);
    expect(confirm()).toHaveFocus();
  });

  it('leaves the page when "Leave" is chosen after "Done for now"', async () => {
    const { router, user } = await reflectWithText();
    await user.click(screen.getByRole('button', { name: 'Done for now' }));

    await user.click(within(confirm()).getByRole('button', { name: 'Leave' }));

    expect(router.state.location.pathname).toBe('/');
  });

  it('leaves at once with "Done for now" when nothing was typed', async () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true } });
    const { router } = open('unlocked');
    const user = await quickToReflect();

    await user.click(screen.getByRole('button', { name: 'Done for now' }));

    expect(router.state.location.pathname).toBe('/');
    expect(screen.queryByRole('group', { name: question })).toBeNull();
  });

  it('shows one question when the header\'s "Leave" was open before "Done for now"', async () => {
    const { user } = await reflectWithText();
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(screen.getAllByRole('group', { name: question })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Done for now' }));

    expect(screen.getAllByRole('group', { name: question })).toHaveLength(1);
  });

  it('asks before "Open Journal & reflections" leaves, then follows the link on "Leave"', async () => {
    const { router, user } = await reflectWithText({ encrypted: false });

    await user.click(screen.getByRole('link', { name: 'Open Journal & reflections' }));

    expect(confirm()).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/moment');
    await user.click(within(confirm()).getByRole('button', { name: 'Leave' }));
    expect(router.state.location.pathname).toBe('/settings/journal');
  });

  it('asks before "Review consent" leaves, then follows the link on "Leave"', async () => {
    auth.me.set({
      ...me,
      journal: { ...me.journal, encrypted: true },
      consent: { given: false, policyVersion: null, currentPolicyVersion: '1' } as typeof me.consent,
    });
    const { router } = open('unlocked');
    const user = await quickToReflect();
    await user.type(screen.getByRole('textbox', { name: /What do you need right now\?/ }), 'Rest');

    await user.click(screen.getByRole('link', { name: 'Review consent' }));

    expect(confirm()).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/moment');
    await user.click(within(confirm()).getByRole('button', { name: 'Leave' }));
    expect(router.state.location.pathname).toBe('/consent');
    expect(router.state.location.search).toBe('?returnUrl=/today');
  });

  it('drops an open question once the text is cleared, so typing again keeps focus in the field', async () => {
    const { user } = await reflectWithText();
    await user.click(screen.getByRole('button', { name: 'Done for now' }));
    const field = screen.getByRole('textbox', { name: /What set it off/ });

    await user.clear(field);
    await user.type(field, 'B');

    expect(screen.queryByRole('group', { name: question })).toBeNull();
    expect(field).toHaveFocus();
    expect(field).toHaveValue('B');
  });

  it('opens no question for a ctrl-click on a notice link', async () => {
    await reflectWithText({ encrypted: false });

    const proceeded = fireEvent.click(screen.getByRole('link', { name: 'Open Journal & reflections' }), {
      ctrlKey: true,
    });

    expect(proceeded).toBe(true);
    expect(screen.queryByRole('group', { name: question })).toBeNull();
  });
});
