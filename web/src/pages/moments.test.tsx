import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JournalContext } from '@/components/journal/journal-context';
import type { JournalState } from '@/lib/journal/types';
import { auth, helps, localMode } from '@/lib/services';
import { fakeJournal } from '@/test/fake-journal';
import { me } from '@/test/test-support';
import { renderPage } from '@/test/test-utils';
import MomentsPage from './moments';

vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account') },
  };
});

const note = {
  date: '2026-10-30',
  text: 'Rough start.\n\nMoment 21:15 · Too much / overloaded · Strong → Light\nWhat set it off: A long meeting\nWhat helped: tea',
  mood: null,
};

function open(state: JournalState, encrypted: boolean) {
  auth.me.set({ ...me, journal: { ...me.journal, encrypted } });
  const journal = fakeJournal({ state, notes: [note] });
  renderPage(
    '/moments',
    () => (
      <JournalContext value={journal}>
        <MomentsPage />
      </JournalContext>
    ),
    '/moments',
  );
  return journal;
}

describe('MomentsPage', () => {
  afterEach(() => {
    auth.me.set(null);
    helps.items.set(null);
    localMode.mode.set('account');
  });

  it('lists the reflections from the plaintext day notes while Private mode is off', async () => {
    helps.items.set([]);
    const journal = open('off', false);

    expect(await screen.findByText('A long meeting')).toBeInTheDocument();
    expect(screen.getByText('Too much / overloaded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to What helps me: “tea”' })).toBeInTheDocument();
    expect(journal.notes).toHaveBeenCalledWith('2025-11-01', '2026-11-01');
    expect(screen.queryByText(/read on this device only/)).toBeNull();
  });

  it('offers the unlock instead of reading notes while Private mode is locked', () => {
    const journal = open('locked', true);
    expect(
      screen.getByText('Private mode is locked on this device. Unlock it to see your moments.'),
    ).toBeInTheDocument();
    expect(journal.notes).not.toHaveBeenCalled();
  });

  it('waits for a turn-off to finish without reading notes', () => {
    auth.me.set({ ...me, journal: { ...me.journal, encrypted: true, turningOff: true } });
    const journal = fakeJournal({ state: 'unlocked', notes: [note] });
    journal.turningOff.set(true);
    renderPage(
      '/moments',
      () => (
        <JournalContext value={journal}>
          <MomentsPage />
        </JournalContext>
      ),
      '/moments',
    );
    expect(
      screen.getByText(/Private mode is turning off\. Once that's finished/),
    ).toBeInTheDocument();
    expect(journal.notes).not.toHaveBeenCalled();
  });
});
