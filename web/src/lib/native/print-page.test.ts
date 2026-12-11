import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../env';
import { printPage } from './print-page';

const print = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ print }) }));
vi.mock('../env', () => ({ env: { native: false } }));

describe('printPage', () => {
  beforeEach(() => {
    document.title = 'Export as PDF · Ember';
    print.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prints with the generic title on the web and puts the page title back after printing', async () => {
    env.native = false;
    let titleWhilePrinting = '';
    vi.stubGlobal('print', () => {
      titleWhilePrinting = document.title;
    });

    await printPage('Ember export 2026-11-01 to 2026-11-30');

    expect(titleWhilePrinting).toBe('Ember export 2026-11-01 to 2026-11-30');
    expect(document.title).toBe('Ember export 2026-11-01 to 2026-11-30');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.title).toBe('Export as PDF · Ember');
  });

  it('hands the job name to the native plugin and restores the title', async () => {
    env.native = true;
    print.mockResolvedValue(undefined);
    const webPrint = vi.fn();
    vi.stubGlobal('print', webPrint);

    await printPage('Ember export 2026-11-01 to 2026-11-30');

    expect(print).toHaveBeenCalledWith({ jobName: 'Ember export 2026-11-01 to 2026-11-30' });
    expect(webPrint).not.toHaveBeenCalled();
    expect(document.title).toBe('Export as PDF · Ember');
  });

  it('restores the title and rejects when the native plugin cannot print', async () => {
    env.native = true;
    print.mockRejectedValue(new Error('Printing is not available'));

    await expect(printPage('Ember export')).rejects.toThrow('Printing is not available');

    expect(document.title).toBe('Export as PDF · Ember');
  });
});
