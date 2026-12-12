import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Habit } from '@/lib/models';
import { auth } from '@/lib/services';
import { calmMode } from '@/lib/theme';
import { habit, me, uid } from '@/test/test-support';
import { HabitPictureControl } from './habit-picture';
import type { PillChange } from './shared';

const water: Habit = {
  ...habit,
  name: 'Drink water',
  timesPerDay: 8,
  picture: 'bottle',
  portionAmount: 250,
  portionUnit: 'ml',
  today: { ...habit.today, state: 'partial', count: 5 },
};

function show(subject: Habit, busy = false) {
  const onSetCount = vi.fn<(count: number) => void>();
  const onSetSlots = vi.fn<(slots: number[], change: PillChange) => void>();
  const view = render(
    <HabitPictureControl
      habit={subject}
      busy={busy}
      onSetCount={onSetCount}
      onSetSlots={onSetSlots}
    />,
  );
  return { onSetCount, onSetSlots, view };
}

afterEach(() => {
  vi.useRealTimers();
  auth.clearSession();
  calmMode.set(false);
});

describe('Bottle', () => {
  it('names the habit, its progress and what a tap adds, and shows the total', () => {
    show(water);

    expect(
      screen.getByRole('button', { name: 'Drink water, 5 of 8 glasses. Add 250 ml.' }),
    ).toBeInTheDocument();
    expect(screen.getByText('5 of 8, 1.25 L')).toHaveAttribute('aria-live', 'polite');
  });

  it('shows the total in fluid ounces for an imperial account, converted once from the whole amount', () => {
    auth.setMe({ ...me, units: 'imperial' });
    show({ ...water, today: { ...water.today, count: 4 } });

    expect(screen.getByText('4 of 8, 34 fl oz')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Drink water, 4 of 8 glasses. Add 8 fl oz.' }),
    ).toBeInTheDocument();
  });

  it('adds one portion per tap and sends nothing once the bottle is full', async () => {
    const { onSetCount, view } = show(water);
    await userEvent.click(screen.getByRole('button', { name: /^Drink water, 5 of 8/ }));
    expect(onSetCount).toHaveBeenCalledWith(6);

    onSetCount.mockClear();
    view.rerender(
      <HabitPictureControl
        habit={{ ...water, today: { ...water.today, state: 'done', count: 8 } }}
        busy={false}
        onSetCount={onSetCount}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Drink water, 8 of 8 glasses. All done for today.' }),
    );
    expect(onSetCount).not.toHaveBeenCalled();
  });

  it('offers only the amounts that still fit after a press and hold, and one choice sends one count', () => {
    vi.useFakeTimers();
    const { onSetCount } = show({ ...water, today: { ...water.today, count: 6 } });
    const bottle = screen.getByRole('button', { name: /^Drink water, 6 of 8/ });

    fireEvent.pointerDown(bottle, { button: 0, clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerUp(bottle);
    fireEvent.click(bottle);

    const choices = screen.getByRole('group', { name: 'Amounts for Drink water' });
    expect(Array.from(choices.querySelectorAll('button'), (b) => b.textContent)).toEqual([
      '+250 ml',
      '+500 ml',
      'Close',
    ]);
    expect(onSetCount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '+500 ml' }));
    expect(onSetCount).toHaveBeenCalledExactlyOnceWith(8);
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('a short press is a plain tap and opens nothing', () => {
    vi.useFakeTimers();
    const { onSetCount } = show(water);
    const bottle = screen.getByRole('button', { name: /^Drink water, 5 of 8/ });

    fireEvent.pointerDown(bottle, { button: 0, clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    fireEvent.pointerUp(bottle);
    fireEvent.click(bottle);
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(onSetCount).toHaveBeenCalledExactlyOnceWith(6);
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('opens the amounts from the keyboard with "More", and Escape closes them and returns focus', async () => {
    const { onSetCount } = show(water);
    const more = screen.getByRole('button', { name: 'More for Drink water' });
    more.focus();
    await userEvent.keyboard('{Enter}');

    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '+250 ml' })).toHaveFocus();
    expect(screen.getByRole('button', { name: '+750 ml' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('group')).toBeNull();
    expect(more).toHaveFocus();
    expect(onSetCount).not.toHaveBeenCalled();
  });
});

describe('Bottle picker focus', () => {
  it('closes when Tab moves focus past its last button, and leaves focus where it went', async () => {
    render(
      <>
        <HabitPictureControl habit={water} busy={false} onSetCount={() => {}} />
        <button type="button">Next on the page</button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'More for Drink water' }));
    expect(screen.getByRole('button', { name: '+250 ml' })).toHaveFocus();

    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();

    expect(screen.getByRole('button', { name: 'Next on the page' })).toHaveFocus();
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('stays open while focus moves back to its opener, and Escape there still closes it', async () => {
    show(water);
    const more = screen.getByRole('button', { name: 'More for Drink water' });
    await userEvent.click(more);

    await userEvent.tab({ shift: true });
    expect(more).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Amounts for Drink water' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('group')).toBeNull();
    expect(more).toHaveFocus();
  });
});

describe('Zero total', () => {
  it('shows only the count at zero, and the total from the first check-in on', () => {
    const { view, onSetCount } = show({
      ...water,
      today: { ...water.today, state: 'pending', count: 0 },
    });
    expect(screen.getByText('0 of 8')).toHaveAttribute('aria-live', 'polite');
    expect(
      screen.getByRole('button', { name: 'Drink water, 0 of 8 glasses. Add 250 ml.' }),
    ).toBeInTheDocument();

    view.rerender(
      <HabitPictureControl
        habit={{ ...water, today: { ...water.today, count: 1 } }}
        busy={false}
        onSetCount={onSetCount}
      />,
    );
    expect(screen.getByText('1 of 8, 250 ml')).toBeInTheDocument();
  });

  it('shows no zero minutes or meters on an empty shelf or trail', () => {
    show({
      ...water,
      name: 'Read',
      timesPerDay: 3,
      picture: 'shelf',
      portionAmount: 15,
      portionUnit: 'min',
      today: { ...water.today, count: 0 },
    });
    show({
      ...water,
      id: uid(2),
      name: 'Walk',
      timesPerDay: 2,
      picture: 'trail',
      portionAmount: 1000,
      portionUnit: 'm',
      today: { ...water.today, count: 0 },
    });

    expect(screen.getByText('0 of 3')).toBeInTheDocument();
    expect(screen.getByText('0 of 2')).toBeInTheDocument();
  });
});

describe('Pills', () => {
  const tablets: Habit = {
    ...habit,
    name: 'Take tablets',
    timesPerDay: 3,
    picture: 'pills',
    today: { ...habit.today, state: 'partial', count: 2 },
  };

  it('labels the slots with their own times, and names the next one in the progress line', () => {
    show({
      ...tablets,
      reminderTimes: ['08:00', '13:00', '20:00'],
      pillSlots: ['08:00', '13:00', '20:00'].map((time) => ({ name: '', note: '', time })),
    });

    expect(screen.getByRole('button', { name: 'Take tablets, 8:00 AM' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Take tablets, 8:00 PM' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByText('Next: 8:00 PM')).not.toHaveAttribute('aria-live');
  });

  it('labels a named slot with its name, shows its note under it and reads the note in its name', () => {
    show({
      ...tablets,
      reminderTimes: ['08:00', '13:00', '20:00'],
      pillSlots: [
        { name: 'Morning', note: '', time: '08:00' },
        { name: '', note: '', time: '13:00' },
        { name: 'Bedtime', note: 'Vitamin D and magnesium', time: '20:00' },
      ],
    });

    const morning = screen.getByRole('button', { name: 'Take tablets, 8:00 AM, Morning' });
    expect(morning).toHaveAttribute('aria-pressed', 'true');
    expect(morning).toHaveTextContent('8:00 AM, Morning');
    expect(screen.getByRole('button', { name: 'Take tablets, 1:00 PM' })).toBeInTheDocument();
    const bedtime = screen.getByRole('button', {
      name: 'Take tablets, 8:00 PM, Bedtime, Vitamin D and magnesium',
    });
    expect(bedtime).toHaveTextContent('8:00 PM, Bedtime Vitamin D and magnesium');
    expect(screen.getByText('Next: 8:00 PM, Bedtime')).toBeInTheDocument();
  });

  it('sits under the row at full width, unlike a picture that goes beside the check button', () => {
    const { view } = show(tablets);
    expect(view.container.querySelector('[data-picture="pills"]')).not.toHaveAttribute(
      'data-picture-beside',
    );

    view.rerender(<HabitPictureControl habit={water} busy={false} onSetCount={vi.fn()} />);
    expect(view.container.querySelector('[data-picture="bottle"]')).toHaveAttribute(
      'data-picture-beside',
    );
  });

  it('outlines only the next open slot, and says all taken once every slot is', () => {
    const { view } = show({ ...tablets, today: { ...tablets.today, count: 1 } });
    const marked = () =>
      screen
        .getAllByRole('button')
        .filter((button) => button.hasAttribute('data-next'))
        .map((button) => button.getAttribute('aria-label'));
    expect(marked()).toEqual(['Take tablets, 2nd']);
    expect(screen.getByText('Next: 2nd')).toBeInTheDocument();
    expect(screen.queryByText(/1 of 3/)).toBeNull();

    view.rerender(
      <HabitPictureControl
        habit={{ ...tablets, today: { ...tablets.today, state: 'done', count: 3 } }}
        busy={false}
        onSetCount={vi.fn()}
      />,
    );
    expect(marked()).toEqual([]);
    expect(screen.getByText('All taken')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button').every((b) => b.getAttribute('aria-pressed') === 'true'),
    ).toBe(true);
  });

  it('keeps six slots in two rows of three', () => {
    const { view } = show({ ...tablets, timesPerDay: 6 });
    expect(screen.getAllByRole('button')).toHaveLength(6);
    expect(view.container.querySelector('ul')).toHaveStyle({
      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    });
  });

  it('labels the slots 1st, 2nd, 3rd otherwise, and 1., 2., 3. in German', async () => {
    show({ ...tablets, reminderTimes: ['08:00'] });
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Take tablets, 1st',
      'Take tablets, 2nd',
      'Take tablets, 3rd',
    ]);

    expect(screen.getByRole('button', { name: 'Take tablets, 2nd' })).toHaveTextContent('2nd');

    const { default: i18n } = await import('@/lib/i18n');
    await act(() => i18n.changeLanguage('de'));
    expect(screen.getByRole('button', { name: 'Take tablets, 3.' })).toBeInTheDocument();
    expect(screen.getByText('Als Nächstes: 3.')).toBeInTheDocument();
  });

  it('gives a lone slot no ordinal and no visible label, only a name for its button', () => {
    const { onSetSlots } = show({
      ...tablets,
      timesPerDay: 1,
      today: { ...tablets.today, count: 0 },
    });

    const slot = screen.getByRole('button', { name: "Take tablets, Today's pill" });
    expect(slot).toHaveTextContent('');
    expect(screen.getByText("Next: Today's pill")).toBeInTheDocument();

    fireEvent.click(slot);
    expect(onSetSlots).toHaveBeenCalledWith([0], { kind: 'take', slot: "Today's pill" });
  });

  it('takes the next slot and takes back only the last one taken', async () => {
    const { onSetSlots } = show({ ...tablets, today: { ...tablets.today, slots: [0, 1] } });

    await userEvent.click(screen.getByRole('button', { name: 'Take tablets, 3rd' }));
    expect(onSetSlots).toHaveBeenLastCalledWith([0, 1, 2], { kind: 'take', slot: '3rd' });
    await userEvent.click(screen.getByRole('button', { name: 'Take tablets, 2nd' }));
    expect(onSetSlots).toHaveBeenLastCalledWith([0], { kind: 'takeBack', slot: '2nd' });
  });

  it('changes nothing on the first slot of a day with two taken, and says why', async () => {
    const { onSetSlots } = show({
      ...tablets,
      today: { ...tablets.today, slots: [0, 1] },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Take tablets, 1st' }));

    expect(onSetSlots).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Nothing changed. Only the last slot taken, 2nd, can be taken back.',
      ),
    );
  });

  it('changes nothing on Evening while Morning is open, and names the slot to take first', async () => {
    const { onSetSlots } = show({
      ...tablets,
      pillSlots: [
        { name: 'Morning', note: '', time: null },
        { name: 'Noon', note: '', time: null },
        { name: 'Evening', note: '', time: null },
      ],
      today: { ...tablets.today, state: 'pending', count: 0, slots: [] },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Take tablets, Evening' }));

    expect(onSetSlots).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Nothing changed. Take Morning first.'),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Take tablets, Evening' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Nothing changed. Take Morning first.'),
    );
  });

  it('shows the slots the day ticked, not the first ones', () => {
    show({ ...tablets, today: { ...tablets.today, count: 1, slots: [2] } });

    expect(
      screen
        .getAllByRole('button')
        .map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]),
    ).toEqual([
      ['Take tablets, 1st', 'false'],
      ['Take tablets, 2nd', 'false'],
      ['Take tablets, 3rd', 'true'],
    ]);
  });

  it('ignores slot taps while the last one is still saving', async () => {
    const { onSetCount } = show(tablets, true);

    await userEvent.click(screen.getByRole('button', { name: 'Take tablets, 3rd' }));
    expect(onSetCount).not.toHaveBeenCalled();
  });
});

describe('Kindling', () => {
  it('adds one log per tap and says what a tap does', async () => {
    const { onSetCount } = show({
      ...habit,
      name: 'Stretch',
      timesPerDay: 3,
      picture: 'kindling',
      today: { ...habit.today, count: 1 },
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Stretch, 1 of 3 logs. Add a log to the fire.' }),
    );
    expect(onSetCount).toHaveBeenCalledWith(2);
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
  });

  it('ignores taps while the last one is still saving', async () => {
    const { onSetCount } = show(
      { ...habit, name: 'Stretch', timesPerDay: 3, picture: 'kindling' },
      true,
    );

    await userEvent.click(screen.getByRole('button', { name: /^Stretch/ }));
    expect(onSetCount).not.toHaveBeenCalled();
  });
});

describe('Shelf and trail', () => {
  const reading: Habit = {
    ...habit,
    name: 'Read',
    timesPerDay: 3,
    picture: 'shelf',
    portionAmount: 15,
    portionUnit: 'min',
    today: { ...habit.today, state: 'partial', count: 2 },
  };

  it('shows reading time or pages read, and adds one session per tap', async () => {
    const { onSetCount, view } = show(reading);
    expect(screen.getByText('2 of 3, 30 min')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Read, 2 of 3 books. Add 15 min.' }));
    expect(onSetCount).toHaveBeenCalledWith(3);

    view.rerender(
      <HabitPictureControl
        habit={{ ...reading, portionAmount: 20, portionUnit: 'pages' }}
        busy={false}
        onSetCount={onSetCount}
      />,
    );
    expect(screen.getByText('2 of 3, 40 pages')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Read, 2 of 3 books. Add 20 pages.' }),
    ).toBeInTheDocument();
  });

  it('shows a walked distance in km, or in miles for an imperial account', () => {
    const walk: Habit = {
      ...reading,
      name: 'Walk',
      timesPerDay: 2,
      picture: 'trail',
      portionAmount: 1500,
      portionUnit: 'm',
      today: { ...habit.today, state: 'partial', count: 1 },
    };
    const { view } = show(walk);
    expect(screen.getByText('1 of 2, 1.5 km')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Walk, 1 of 2 stops. Add 1.5 km.' }),
    ).toBeInTheDocument();
    view.unmount();

    auth.setMe({ ...me, units: 'imperial' });
    show(walk);
    expect(screen.getByText('1 of 2, 0.93 mi')).toBeInTheDocument();
  });
});

describe('HabitPictureControl', () => {
  it('turns the fill transition off in calm mode and on otherwise', () => {
    const { view } = show(water);
    expect(view.container.querySelector('[data-picture-motion]')).not.toBeNull();

    act(() => calmMode.set(true));
    expect(view.container.querySelector('[data-picture-motion]')).toBeNull();
  });

  it('turns the fill transition off when the device asks for reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addEventListener() {},
      removeEventListener() {},
    }));
    try {
      const { view } = show(water);
      expect(view.container.querySelector('[data-picture]')).not.toBeNull();
      expect(view.container.querySelector('[data-picture-motion]')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows no picture for a paused habit or one that has not started', () => {
    const paused = show({
      ...water,
      pausedToday: true,
      today: { ...water.today, state: 'paused' },
    });
    expect(paused.view.container).toBeEmptyDOMElement();
    paused.view.unmount();

    const later = show({ ...water, today: { ...water.today, state: 'beforestart' } });
    expect(later.view.container).toBeEmptyDOMElement();
  });
});
