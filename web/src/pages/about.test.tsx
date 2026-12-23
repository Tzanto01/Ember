import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { inGerman, renderPage } from '@/test/test-utils';
import AboutPage from './about';

describe('AboutPage', () => {
  it('explains Ember in English, links the product site in a new tab and gives the 112 line', () => {
    renderPage('/about', AboutPage, '/about');

    expect(screen.getByRole('heading', { level: 1, name: 'About Ember' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'When a moment gets too big' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your data' })).toBeInTheDocument();
    expect(screen.getByText(/In an emergency, call 112/)).toBeInTheDocument();
    const site = screen.getByRole('link', { name: /Visit the Ember website/ });
    expect(site).toHaveAttribute('href', 'https://ember.nicowoellnitz.de');
    expect(site).toHaveAttribute('target', '_blank');
    expect(site).toHaveAccessibleName(/Visit the Ember website.*opens in a new tab/);
  });

  it('reads in German with the same site link and the 112 line', async () => {
    await inGerman();
    renderPage('/about', AboutPage, '/about');

    expect(screen.getByRole('heading', { level: 1, name: 'Über Ember' })).toBeInTheDocument();
    expect(screen.getByText(/Im Notfall ruf die 112 an/)).toBeInTheDocument();
    const site = screen.getByRole('link', { name: /Zur Ember-Website/ });
    expect(site).toHaveAttribute('href', 'https://ember.nicowoellnitz.de');
    expect(screen.queryByText(/When a moment gets too big/)).toBeNull();
  });

  it('says in both languages that the guide voices are computer-generated and credits the models', async () => {
    renderPage('/about', AboutPage, '/about');
    expect(
      screen.getByText(
        /Kokoro-82M by hexgrad.*thorsten-medium.*Both voices are computer-generated/,
      ),
    ).toBeInTheDocument();
  });

  it('says it in German too', async () => {
    await inGerman();
    renderPage('/about', AboutPage, '/about');
    expect(
      screen.getByText(
        /Kokoro-82M von hexgrad.*thorsten-medium.*Beide Stimmen sind computergeneriert/,
      ),
    ).toBeInTheDocument();
  });

  it('credits the word lists of the passphrase check with links to their sources and licences', async () => {
    renderPage('/about', AboutPage, '/about');
    const credit = within(screen.getByText(/^Word lists for the passphrase check/));
    expect(credit.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['OpenSubtitles (opens in a new tab)', 'https://www.opensubtitles.org/'],
      ['OPUS (opens in a new tab)', 'https://opus.nlpl.eu/'],
      ['ODC-BY 1.0 (opens in a new tab)', 'https://opendatacommons.org/licenses/by/1-0/'],
      [
        'Electronic Frontier Foundation’s passphrase word list (opens in a new tab)',
        'https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases',
      ],
      ['CC BY 4.0 (opens in a new tab)', 'https://creativecommons.org/licenses/by/4.0/'],
    ]);
  });

  it('offers the moment door and a way back', async () => {
    const router = renderPage('/about', AboutPage, '/about');

    expect(screen.getByRole('link', { name: /need a moment/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Back to Ember' }));
    expect(router.state.location.pathname).toBe('/');
  });
});
