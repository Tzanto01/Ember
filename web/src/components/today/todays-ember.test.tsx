import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EmberLine } from './todays-ember';

describe('EmberLine', () => {
  it('says nothing is checked in yet at zero on an ordinary day', () => {
    render(<EmberLine count={0} lowDay={false} />);

    expect(screen.getByText('Nothing checked in yet today')).toBeInTheDocument();
  });
});
