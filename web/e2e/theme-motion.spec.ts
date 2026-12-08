import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHabit, createWebUser } from './support/accounts';
import { markTipSeen } from './support/tips';
import { seedLocalMode, settled, visualNow } from './support/visual';

test.use({
  viewport: { width: 390, height: 844 },
  locale: 'en-US',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
});

type Rgb = [number, number, number];
type Theme = 'hearthlight' | 'tidepool' | 'marigold';
type Scheme = 'light' | 'dark';

interface Composite {
  /** The pixel the user sees at the element: page, translucent ancestors, then the element's own background. */
  with: Rgb;
  /** The same without the element's own background layer. */
  without: Rgb;
}

/**
 * What the user sees at an element: walks up to the first ancestor with an opaque background, paints it, then every
 * translucent layer down to the element's own, on a 1x1 canvas.
 */
function composite(locator: Locator): Promise<Composite> {
  return locator.evaluate((element): Composite => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const pixel = (): Rgb => {
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!];
    };
    const alphaOf = (color: string): number => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3]!;
    };

    const layers: string[] = [];
    for (let node: Element | null = element.parentElement; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      const alpha = alphaOf(color);
      if (alpha === 0) continue;
      layers.unshift(color);
      if (alpha === 255) break;
    }

    context.clearRect(0, 0, 1, 1);
    for (const color of layers) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    const without = pixel();
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return { with: pixel(), without };
  });
}

const luminance = ([r, g, b]: Rgb): number => {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
};

const contrast = (a: Rgb, b: Rgb): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

function record(label: string, value: string): void {
  test.info().annotations.push({ type: label, description: value });
}

async function chooseTheme(page: Page, theme: Theme, scheme: Scheme): Promise<void> {
  await page.addInitScript(
    ([name, mode]) => {
      localStorage.setItem('ember.theme', name!);
      localStorage.setItem('ember.colorScheme', mode!);
    },
    [theme, scheme],
  );
}

async function openLocalToday(page: Page): Promise<void> {
  await page.clock.setFixedTime(visualNow);
  await seedLocalMode(page);
  await page.goto('/today');
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await settled(page);
}

const scrim = (page: Page): Locator => page.getByTestId('sheet-scrim');

async function expectScrimDarkens(page: Page): Promise<void> {
  await expect(scrim(page)).toBeVisible();
  const { with: dimmed, without: page_ } = await composite(scrim(page));
  record(
    'scrim luminance',
    `page ${luminance(page_).toFixed(4)} -> with scrim ${luminance(dimmed).toFixed(4)}`,
  );
  expect(luminance(dimmed), 'the page is darker behind an open sheet').toBeLessThan(
    luminance(page_),
  );
}

test.describe('sheet scrim', () => {
  const cases: [Theme, Scheme][] = [
    ['hearthlight', 'light'],
    ['hearthlight', 'dark'],
    ['tidepool', 'dark'],
  ];

  for (const [theme, scheme] of cases) {
    test(`the guide dims the page behind it in ${theme} ${scheme}`, async ({ page }) => {
      await chooseTheme(page, theme, scheme);
      await openLocalToday(page);
      await page.getByRole('button', { name: 'How this works' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectScrimDarkens(page);
    });
  }

  test('the note sheet dims the page behind it in hearthlight dark', async ({ page }) => {
    await chooseTheme(page, 'hearthlight', 'dark');
    await openLocalToday(page);
    await page.getByRole('button', { name: 'Options for Morning walk' }).click();
    await page.getByRole('menuitem', { name: 'Note' }).click();
    await expect(page.getByRole('dialog', { name: 'Morning walk' })).toBeVisible();
    await expectScrimDarkens(page);
  });
});

test.describe('ghost buttons with text on touch', () => {
  test.use({ hasTouch: true });

  /** A tap leaves :hover on its target and the hover wash fades over a transition; measure only the resting look. */
  async function atRest(page: Page, button: Locator): Promise<Composite> {
    await page.mouse.move(0, 0);
    expect(
      await button.evaluate((element) => element.matches(':hover')),
      'the button is not hovered',
    ).toBe(false);
    await expect.poll(() => button.evaluate((element) => element.getAnimations().length)).toBe(0);
    return composite(button);
  }

  const cases: [Theme, Scheme][] = [
    ['hearthlight', 'light'],
    ['hearthlight', 'dark'],
    ['marigold', 'light'],
    ['marigold', 'dark'],
  ];

  for (const [theme, scheme] of cases) {
    test(`are visible buttons at rest in ${theme} ${scheme}, icon buttons stay bare`, async ({
      page,
    }) => {
      await chooseTheme(page, theme, scheme);
      await openLocalToday(page);

      const mark = page.locator('#mark-low-day');
      const onPage = await atRest(page, mark);
      const markContrast = contrast(onPage.with, onPage.without);
      record(`${theme} ${scheme} Mark today as a low day`, markContrast.toFixed(3));

      const options = page.getByRole('button', { name: 'Options for Morning walk' });
      const icon = await atRest(page, options);
      const iconContrast = contrast(icon.with, icon.without);
      record(`${theme} ${scheme} Options icon button`, iconContrast.toFixed(3));

      await mark.tap();
      const clear = page.locator('#clear-low-day');
      await expect(clear).toBeVisible();
      await settled(page);
      const inNotice = await atRest(page, clear);
      const clearContrast = contrast(inNotice.with, inNotice.without);
      record(`${theme} ${scheme} Clear low day`, clearContrast.toFixed(3));

      expect(markContrast, 'Mark today as a low day paints a box').toBeGreaterThanOrEqual(1.1);
      expect(clearContrast, 'Clear low day paints a box inside the notice').toBeGreaterThanOrEqual(
        1.1,
      );
      expect(iconContrast, 'an icon button has no resting background').toBeLessThan(1.02);
    });
  }
});

test.describe('idle motion', () => {
  test.use({ reducedMotion: 'no-preference' });

  const friend = {
    id: 7,
    name: 'Mara',
    asking: false,
    checkedInToday: null,
    muted: false,
    shareFlame: false,
    renamedFrom: null,
    joinedViaMyCode: false,
    canSendWarmth: true,
  };
  const fireside = {
    enabled: true,
    name: 'Nia',
    notify: false,
    askingUntil: null,
    code: null,
    friends: [friend],
    warmth: [
      { id: 5, friendId: 7, name: 'Mara', message: 'proud', sentAt: '2026-11-18T08:00:00Z' },
    ],
    consentVersion: '2026-11',
    consentGiven: true,
  };
  const habits = ['Water', 'Read', 'Stretch'];

  interface Running {
    selector: string;
    infinite: boolean;
    endTime: number;
    transform: boolean;
  }

  async function openToday(page: Page): Promise<void> {
    await createWebUser(page);
    await markTipSeen(page, 'streaks');
    await markTipSeen(page, 'routines');
    await page.route('**/api/fireside', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: fireside }) : route.fallback(),
    );
    for (const name of habits) await createHabit(page, name);
    await page.goto('/today');
    await expect(page.getByTestId('fireside-warmth')).toBeVisible();
    await expect(page.getByRole('region', { name: 'For today', exact: true })).toBeVisible();
  }

  async function checkIn(page: Page, name: string): Promise<void> {
    const button = page.getByRole('button', { name: `Check in ${name} for today` });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }

  /** Every animation running in the element's subtree, as the browser reports it. */
  function running(locator: Locator): Promise<Running[]> {
    return locator.evaluate((element): Running[] =>
      element.getAnimations({ subtree: true }).map((animation) => {
        const effect = animation.effect as KeyframeEffect;
        const target = effect.target as Element;
        const endTime = effect.getComputedTiming().endTime as number;
        return {
          selector: `${target.tagName.toLowerCase()}.${[...target.classList].join('.')}`,
          infinite: !Number.isFinite(endTime),
          endTime,
          transform: effect.getKeyframes().some((keyframe) => 'transform' in keyframe),
        };
      }),
    );
  }

  const fire = (page: Page): Locator => page.locator('[data-fire-state]:visible');

  function describe(list: Running[]): string {
    return list
      .map(
        (a) =>
          `${a.selector} ${a.infinite ? 'infinite' : `${a.endTime}ms`}${a.transform ? ' transform' : ''}`,
      )
      .join('; ');
  }

  test('the header, the door and the warmth banner never animate at rest', async ({ page }) => {
    await openToday(page);

    const parts: [string, Locator][] = [
      ['header', page.getByRole('banner')],
      ['door', page.getByRole('link', { name: 'I need a moment' })],
      ['warmth banner', page.getByTestId('fireside-warmth')],
    ];
    for (const [name, locator] of parts) {
      const list = await running(locator);
      record(`animations in ${name}`, `${list.length} [${describe(list)}]`);
      expect.soft(list, `${name} runs no animation`).toEqual([]);
    }
  });

  /** The campfire's tongues settle within 22 s; only coals and the embers glow may loop. */
  function expectSettling(list: Running[]): void {
    expect(list.length, 'the fire is animated').toBeGreaterThan(0);
    for (const animation of list.filter((a) => a.transform)) {
      expect.soft(animation.endTime, `${animation.selector} stops moving`).toBeLessThanOrEqual(22_000);
    }
  }

  test('a kindled fire keeps one loop and its tongues stop', async ({ page }) => {
    await openToday(page);
    await checkIn(page, habits[0]!);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'kindled');

    const list = await running(fire(page));
    record(
      'kindled fire animations',
      `${list.length}, infinite ${list.filter((a) => a.infinite).length} [${describe(list)}]`,
    );
    expectSettling(list);
    expect.soft(list.filter((a) => a.infinite).length).toBeLessThanOrEqual(1);
  });

  test('an embers fire keeps its glow and one coal, nothing else loops', async ({ page }) => {
    await openToday(page);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'embers');

    const list = await running(fire(page));
    record(
      'embers fire animations',
      `${list.length}, infinite ${list.filter((a) => a.infinite).length} [${describe(list)}]`,
    );
    const infinite = list.filter((a) => a.infinite);
    expect.soft(infinite.length).toBeLessThanOrEqual(2);
    const looping = infinite.filter((a) => a.transform);
    expect.soft(looping.length).toBeLessThanOrEqual(1);
    for (const animation of looping) expect.soft(animation.selector).toContain('fire-glow');
    for (const animation of list.filter((a) => a.transform && !a.selector.includes('fire-glow'))) {
      expect.soft(animation.endTime).toBeLessThanOrEqual(22_000);
    }
  });

  test('a full fire stops its tongues, sides and sparks within 22 seconds', async ({ page }) => {
    await openToday(page);
    for (const name of habits) await checkIn(page, name);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');

    const list = await running(fire(page));
    record(
      'full fire animations',
      `${list.length}, infinite ${list.filter((a) => a.infinite).length} [${describe(list)}]`,
    );
    expectSettling(list);
    expect.soft(list.filter((a) => a.infinite).length).toBeLessThanOrEqual(2);
  });

  test('a tab switch arrives within 450 ms', async ({ page }) => {
    await page.clock.setFixedTime(visualNow);
    await seedLocalMode(page);
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await settled(page);

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Settings', exact: true })
      .click();
    const ends = await page.waitForFunction(() => {
      const main = document.querySelector('main[data-arrive]');
      if (!main) return null;
      const timings = [...main.querySelectorAll(':scope > :last-child > *')].flatMap((block) =>
        block
          .getAnimations()
          .map((animation) => animation.effect!.getComputedTiming().endTime as number),
      );
      return timings.length > 0 ? timings : null;
    });
    const endTimes = (await ends.jsonValue()) as number[];
    record('arrival end times', endTimes.map((t) => `${t}ms`).join(', '));
    expect(Math.max(...endTimes), 'the last arriving block has landed').toBeLessThanOrEqual(450);
  });
});
