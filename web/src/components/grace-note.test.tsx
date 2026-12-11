import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { auth } from '@/lib/services';
import { me } from '@/test/test-support';
import { GraceNote } from './grace-note';

afterEach(() => auth.me.set(null));

describe('GraceNote', () => {
  it('says how many days a week the account keeps, singular and plural', () => {
    auth.me.set({ ...me, graceDaysPerWeek: 1 });
    render(<GraceNote />);
    expect(
      screen.getByText(
        "Grace day: 1 day a week without a check-in won't break a streak. You can change this in Settings.",
      ),
    ).toBeInTheDocument();

    act(() => auth.me.set({ ...me, graceDaysPerWeek: 2 }));
    expect(screen.getByText(/^Grace days: 2 days a week without a check-in/)).toBeInTheDocument();
  });

  it('says nothing with no grace days', () => {
    auth.me.set({ ...me, graceDaysPerWeek: 0 });
    const { container } = render(<GraceNote />);
    expect(container).toBeEmptyDOMElement();
  });
});
