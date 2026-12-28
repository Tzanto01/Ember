import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHabit, createWebUser } from './support/accounts';
import { markTipSeen } from './support/tips';
import { dates, localData, seedHabit, seedLocalMode, settled, visualNow } from './support/visual';

test.use({
  viewport: { width: 412, height: 915 },
  locale: 'en-US',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
});

type Language = 'en' | 'de';

const text = {
  en: { today: 'Today', forToday: 'For today', madeIt: /^Made it today/, slipped: /^I slipped/ },
  de: {
    today: 'Heute',
    forToday: 'Für heute',
    madeIt: /^Heute geschafft/,
    slipped: /^Ausgerutscht/,
  },
} as const;

const streakDays = (to: string, length: number): string[] => {
  const end = Date.parse(`${to}T00:00:00Z`);
  return dates(new Date(end - (length - 1) * 86_400_000).toISOString().slice(0, 10), [
    ...Array(length).keys(),
  ]);
};

const dailyLogs = (habitId: number, days: string[], count = 1) =>
  days.map((date) => ({ habitId, date, completed: true, count }));

const streakOf49 = streakDays('2026-11-17', 49);

/** Device data on the browser's fixed day (2026-11-18), with the given habits and routines instead of the default three. */
function deviceData(habits: object[], logs: object[], routines: object[] = []) {
  const base = localData();
  return {
    ...base,
    profile: { ...base.profile, nextIds: { habit: 20, routine: 5, mood: 1 } },
    habits,
    logs,
    routines,
  };
}

/** A routine "Morning" holding a 3-count habit started today (1 of 3) that has a 49-day streak. */
function routineData() {
  return deviceData(
    [
      {
        ...seedHabit,
        id: 1,
        name: 'Morning stretches',
        timesPerDay: 3,
        routineId: 1,
        routinePosition: 0,
      },
    ],
    [
      ...dailyLogs(1, streakOf49, 3),
      { habitId: 1, date: '2026-11-18', completed: false, count: 1 },
    ],
    [{ id: 1, name: 'Morning', reminderTime: null, reminderChannels: [] }],
  );
}

async function openLocalToday(
  page: Page,
  data?: object,
  language: Language = 'en',
  now = visualNow,
): Promise<void> {
  if (language === 'de') {
    await page.addInitScript(() => localStorage.setItem('ember.language', 'de'));
  }
  await page.clock.setFixedTime(now);
  await seedLocalMode(page, data);
  await page.goto('/today');
  await expect(page.getByRole('heading', { level: 1, name: text[language].today })).toBeVisible();
  await settled(page);
}

async function openRoutine(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Morning', exact: true });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await settled(page);
}

const habitRow = (page: Page, name: string): Locator =>
  page
    .locator('li[id^="habit-row-"]')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });

const header = (page: Page): Locator =>
  page.getByRole('heading', { level: 1 }).locator('xpath=ancestor::header[1]');

const firstRow = (page: Page, language: Language = 'en'): Locator =>
  page.getByRole('region', { name: text[language].forToday }).locator('li').first();

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  expect(found, 'the element has a box').not.toBeNull();
  return found!;
}

/** How many lines of text the element's own words fill. */
function lineCount(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const tops = new Set<number>();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of Array.from(range.getClientRects())) tops.add(Math.round(rect.top));
    }
    return tops.size;
  });
}

async function lineHeight(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const parsed = parseFloat(style.lineHeight);
    return Number.isNaN(parsed) ? parseFloat(style.fontSize) * 1.5 : parsed;
  });
}

const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: typeof a,
): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe('Today layout: the first habit near the top', () => {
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
      { id: 5, friendId: 7, name: 'Mara', message: 'easy', sentAt: '2026-11-18T08:00:00Z' },
    ],
    consentVersion: '2026-11',
    consentGiven: true,
  };

  /** Today with one warmth waiting, carrying the longest English message. */
  async function openWithWarmth(page: Page): Promise<Locator> {
    await createWebUser(page);
    await markTipSeen(page, 'streaks');
    await markTipSeen(page, 'routines');
    await markTipSeen(page, 'private-journal');
    await page.route('**/api/fireside', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: fireside }) : route.fallback(),
    );
    await page.route('**/api/fireside/warmth/*/dismiss', (route) => route.fulfill({ status: 204 }));
    for (const name of ['Water', 'Read', 'Stretch']) await createHabit(page, name);

    await page.goto('/today');
    await expect(page.getByTestId('fireside-warmth')).toBeVisible();
    await expect(page.getByText('Go easy on yourself today')).toBeVisible();
    const row = firstRow(page);
    await expect(row).toBeVisible();
    await settled(page);
    return row;
  }

  test('with one warmth waiting, the first habit starts within 470px of the top of a phone', async ({
    page,
  }) => {
    const row = await openWithWarmth(page);

    const { y } = await box(row);
    expect(y, `the first For today row starts ${y}px from the top`).toBeLessThanOrEqual(470);

    for (const name of ['Okay, from Mara', 'Send some back']) {
      const { width, height } = await box(page.getByRole('button', { name }));
      expect(width, `${name} is ${width}px wide`).toBeGreaterThanOrEqual(44);
      expect(height, `${name} is ${height}px tall`).toBeGreaterThanOrEqual(44);
    }
  });

  test.describe('on a 360px phone', () => {
    test.use({ viewport: { width: 360, height: 800 } });

    test('the dismiss button keeps its own height beside a wrapping message', async ({ page }) => {
      await openWithWarmth(page);

      const { height } = await box(page.getByRole('button', { name: 'Okay, from Mara' }));
      expect(height, `the dismiss button is ${height}px tall`).toBeLessThanOrEqual(48);
    });
  });
});

test.describe('Today layout: header and ember', () => {
  const checkButton = (page: Page, name: string): Locator =>
    page.getByRole('button', { name: new RegExp(`^Check in ${name} for today`) });

  /** The first row's top and the header's height, measured with the page scrolled to the top. */
  async function measure(page: Page): Promise<{ row: number; header: number }> {
    await page.evaluate(() => window.scrollTo(0, 0));
    return { row: (await box(firstRow(page))).y, header: (await box(header(page))).height };
  }

  async function checkIn(page: Page, name: string): Promise<void> {
    const button = checkButton(page, name);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await settled(page);
  }

  test('guard: no check-in moves the first row, and a low day leaves the header height alone', async ({ page }) => {
    await openLocalToday(page);
    const start = await measure(page);

    await checkIn(page, 'Morning walk');
    expect(await measure(page)).toEqual(start);

    await checkIn(page, 'Read ten pages');
    await checkIn(page, 'Stretch');
    await expect(page.getByText("That's everything for today.").first()).toBeVisible();
    expect(await measure(page)).toEqual(start);

    await page.getByRole('button', { name: 'Mark today as a low day' }).click();
    await expect(page.getByText('Today is a low day')).toBeVisible();
    await settled(page);
    expect((await measure(page)).header).toBe(start.header);

    await page.getByRole('button', { name: 'Clear low day' }).click();
    await expect(page.getByText('Today is a low day')).toHaveCount(0);
    await settled(page);
    expect(await measure(page)).toEqual(start);
  });

  test('guard: marking and clearing a low day keeps the button where it was tapped', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 600 });
    await openLocalToday(page);
    const toggle = page.locator('#low-day-toggle');
    await toggle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await settled(page);
    const top = () => toggle.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const start = await top();

    for (const name of ['Clear low day', 'Mark today as a low day']) {
      await toggle.click();
      await expect(toggle).toHaveText(name);
      await expect(toggle).toBeFocused();
      await settled(page);
      expect(Math.abs((await top()) - start), name).toBeLessThanOrEqual(2);
    }
  });

  for (const [language, now] of [
    ['en', '2026-09-30T12:00:00Z'],
    ['de', '2026-09-24T12:00:00Z'],
  ] as const) {
    test(`guard, ${language} 320px Tidepool: the longest date stays on one line beside the fire`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 915 });
      await page.addInitScript(() => localStorage.setItem('ember.theme', 'tidepool'));
      await openLocalToday(page, undefined, language, now);

      await expect(header(page).locator('svg[data-fire-state]')).toBeVisible();
      const date = header(page).locator('p > span').first();
      expect(await lineCount(date)).toBe(1);
    });
  }
});

test.describe('Today layout: the sky behind the header', () => {
  test('on a phone it reaches the top edge without a brand bar, and gives way to the bar while a change waits to sync', async ({
    page,
    context,
  }) => {
    await createWebUser(page);
    for (const name of ['Water', 'Read', 'Walk']) await createHabit(page, name);
    await page.goto('/today');
    const brand = page.getByRole('banner').getByRole('link', { name: 'Ember' });
    await expect(firstRow(page)).toBeVisible();
    await expect(brand).toBeHidden();
    const sky = await box(header(page));
    expect(sky.x).toBe(0);
    expect(sky.y).toBe(0);
    expect(sky.width).toBe(412);
    await expect(page.getByRole('button', { name: 'How this works' })).toBeVisible();

    await context.setOffline(true);
    const check = page.getByRole('button', { name: 'Check in Water for today' });
    await check.hover();
    const before = await box(check);
    await check.click();
    await expect(page.getByText(/saved on this device/)).toBeVisible();
    await expect.poll(async () => Math.abs((await box(check)).y - before.y)).toBeLessThanOrEqual(1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(brand).toBeVisible();
    const bar = await box(page.getByRole('banner'));
    expect((await box(header(page))).y).toBeGreaterThanOrEqual(bar.y + bar.height);
  });

  test('in the Android app the header without a bar leaves what is under it to tap', async ({ page }) => {
    await openLocalToday(page);
    await page.goto('/routines');
    await page.locator('.app-shell').evaluate((shell) => shell.toggleAttribute('data-native', true));
    await expect(page.getByRole('banner').getByRole('link', { name: 'Ember' })).toBeHidden();

    const back = await box(page.getByRole('main').getByRole('link').first());
    expect(back.y).toBeLessThan(56);
    await page.mouse.click(back.x + 20, back.y + 6);
    await expect(page).toHaveURL(/\/today$/);
    await page.getByRole('button', { name: 'How this works' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});

test.describe('Today layout: streak pill and heading in a routine', () => {
  const pill = (row: Locator): Locator => row.locator('span:has(> svg.lucide-flame)').first();

  for (const language of ['en', 'de'] as const) {
    for (const width of [320, 360, 412]) {
      test(`${language} ${width}px: the 49-day pill stays on one line inside its card`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 915 });
        await openLocalToday(page, routineData(), language);
        await openRoutine(page);

        const row = habitRow(page, 'Morning stretches');
        const badge = pill(row);
        await expect(badge).toBeVisible();
        const pillBox = await box(badge);
        const card = await box(row.locator(':scope > *').first());

        expect(pillBox.height).toBeLessThan(1.5 * (await lineHeight(badge)));
        expect(pillBox.x).toBeGreaterThanOrEqual(card.x);
        expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(card.x + card.width);
        expect(pillBox.y).toBeGreaterThanOrEqual(card.y);
        expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(card.y + card.height);
      });
    }

    for (const [width, floor] of [
      [320, 90],
      [412, 160],
    ] as const) {
      test(`guard, ${language} ${width}px: the heading keeps ${floor}px and no action overlaps it`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 915 });
        await openLocalToday(page, routineData(), language);
        await openRoutine(page);

        const row = habitRow(page, 'Morning stretches');
        const heading = await box(
          row.getByRole('heading', { name: 'Morning stretches', exact: true }),
        );
        expect(heading.width).toBeGreaterThanOrEqual(floor);
        const actions = row.getByRole('link').or(row.locator('button:not([aria-pressed])'));
        await expect(actions).toHaveCount(2);
        for (const action of await actions.all()) {
          await expect(action).toBeVisible();
          expect(overlaps(heading, await box(action)), 'an action sits on the heading').toBe(false);
        }
      });
    }
  }
});

test.describe('Today layout: a check-in leaves the row height alone', () => {
  const rowsData = () =>
    deviceData(
      [
        { ...seedHabit, id: 1, name: 'Quiet reading', createdAt: '2026-11-10T08:00:00Z' },
        { ...seedHabit, id: 2, name: 'Evening walk' },
        { ...seedHabit, id: 3, name: 'Water', timesPerDay: 3, createdAt: '2026-11-10T08:00:00Z' },
        { ...seedHabit, id: 4, name: 'Weekly review', frequency: 'weekly', weeklyTarget: 3 },
      ],
      dailyLogs(2, streakOf49),
    );

  const check = (row: Locator) => row.getByRole('button', { name: /^Check in / });

  async function heightAfter(
    page: Page,
    row: Locator,
    act: () => Promise<void>,
    ready: () => Promise<void>,
  ): Promise<number> {
    await act();
    await ready();
    await expect(check(row)).not.toHaveAttribute('aria-disabled', 'true');
    await settled(page);
    return (await box(row)).height;
  }

  test('single-count habits with and without a streak keep their height through a check-in and an undo', async ({
    page,
  }) => {
    await openLocalToday(page, rowsData());
    for (const name of ['Quiet reading', 'Evening walk']) {
      const row = habitRow(page, name);
      const before = (await box(row)).height;
      const checked = await heightAfter(
        page,
        row,
        () => check(row).click(),
        () => expect(check(row)).toHaveAttribute('aria-pressed', 'true'),
      );
      expect.soft(checked, `${name} after the check-in`).toBeCloseTo(before, 0);
      const undone = await heightAfter(
        page,
        row,
        () => check(row).click(),
        () => expect(check(row)).toHaveAttribute('aria-pressed', 'false'),
      );
      expect.soft(undone, `${name} after the undo`).toBeCloseTo(before, 0);
    }
  });

  test('a multi-count habit keeps its height from 0 to 3 of 3 and back one', async ({ page }) => {
    await openLocalToday(page, rowsData());
    const row = habitRow(page, 'Water');
    const before = (await box(row)).height;

    for (const done of [1, 2, 3]) {
      const height = await heightAfter(
        page,
        row,
        () => check(row).click(),
        () => expect(check(row)).toHaveAccessibleName(new RegExp(`${done}/3 done`)),
      );
      expect.soft(height, `Water at ${done} of 3`).toBeCloseTo(before, 0);
    }
    const back = await heightAfter(
      page,
      row,
      () => row.getByRole('button', { name: 'Take one check-in off Water' }).click(),
      () => expect(check(row)).toHaveAccessibleName(/2\/3 done/),
    );
    expect.soft(back, 'Water back at 2 of 3').toBeCloseTo(before, 0);
  });

  test('a multi-count habit in a routine keeps its height with a long streak beside its count', async ({ page }) => {
    const data = routineData();
    await openLocalToday(page, { ...data, logs: data.logs.slice(0, -1) });
    await openRoutine(page);
    const row = habitRow(page, 'Morning stretches');
    const before = (await box(row)).height;
    for (const done of [1, 2, 3]) {
      const height = await heightAfter(
        page,
        row,
        () => check(row).click(),
        () => expect(check(row)).toHaveAccessibleName(new RegExp(`${done}/3 done`)),
      );
      expect.soft(height, `Morning stretches at ${done} of 3`).toBeCloseTo(before, 0);
    }
  });

  test('a weekly habit keeps its height through a check-in', async ({ page }) => {
    await openLocalToday(page, rowsData());
    const row = habitRow(page, 'Weekly review');
    const before = (await box(row)).height;

    const checked = await heightAfter(
      page,
      row,
      () => check(row).click(),
      () => expect(check(row)).toHaveAttribute('aria-pressed', 'true'),
    );
    expect.soft(checked, 'Weekly review after the check-in').toBeCloseTo(before, 0);
  });
});

test.describe('Today layout: the let-go card', () => {
  const letGoData = () => {
    const base = localData();
    return {
      ...base,
      profile: { ...base.profile, nextIds: { habit: 5, routine: 1, mood: 1 } },
      habits: [
        ...base.habits,
        { ...seedHabit, id: 4, name: 'Cola', kind: 'letGo', createdAt: '2026-10-01T08:00:00Z' },
      ],
    };
  };

  for (const language of ['en', 'de'] as const) {
    test(`${language}: "Made it today" leads and "I slipped" follows on the same line, each on one line`, async ({
      page,
    }) => {
      await openLocalToday(page, letGoData(), language);

      const madeIt = page.getByRole('button', { name: text[language].madeIt });
      const slipped = page.getByRole('button', { name: text[language].slipped });
      await expect(madeIt).toBeVisible();
      const first = await box(madeIt);
      const second = await box(slipped);

      expect(second.y, 'both buttons share a line').toBeCloseTo(first.y, 0);
      expect(first.x + first.width).toBeLessThanOrEqual(second.x);
      expect(await lineCount(madeIt)).toBe(1);
      expect(await lineCount(slipped)).toBe(1);
    });
  }
});

test.describe('Today layout: folding a let-go card', () => {
  /** The routine "Morning" with one member, and one free let-go habit, on the device. */
  const foldData = (name: string) =>
    deviceData(
      [
        { ...seedHabit, id: 1, name: 'Morning stretches', routineId: 1, routinePosition: 0 },
        { ...seedHabit, id: 2, name, kind: 'letGo', createdAt: '2026-10-01T08:00:00Z' },
      ],
      [],
      [{ id: 1, name: 'Morning', reminderTime: null, reminderChannels: [] }],
    );

  const centreX = (b: { x: number; width: number }) => b.x + b.width / 2;
  const inside = (p: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) =>
    p.x > b.x && p.x < b.x + b.width && p.y > b.y && p.y < b.y + b.height;

  for (const [language, width, height, name] of [
    ['en', 412, 915, 'Cola'],
    ['en', 360, 800, 'Cola'],
    ['de', 360, 800, 'Abendliche Süßigkeiten'],
  ] as const) {
    test(`${language} ${width}px: the card folds from its status line, not from its actions row, and keeps its top rows in place`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => localStorage.setItem('ember.theme', 'hearthlight'));
      await openLocalToday(page, foldData(name), language);

      const toggle = page.getByRole('button', { name, exact: true });
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const card = page
        .locator('li')
        .filter({ has: page.getByRole('heading', { name, exact: true }) })
        .locator(':scope > *')
        .first();
      const parts = {
        heading: card.getByRole('heading', { name, exact: true }),
        status: card.locator('[id^="letgo-status-"]'),
        menu: card.getByRole('button', { name: /^(Options for|Optionen für)/ }),
        chevron: card.locator('svg.lucide-chevron-down'),
      };
      const actions = card.locator('[id^="letgo-actions-"]');
      const madeIt = page.getByRole('button', { name: text[language].madeIt });
      const slipped = page.getByRole('button', { name: text[language].slipped });

      const routineChevron = page
        .locator('section[aria-labelledby^="routine-"]')
        .locator('svg.lucide-chevron-down')
        .first();
      expect(Math.abs(centreX(await box(parts.chevron)) - centreX(await box(routineChevron)))).toBeLessThanOrEqual(1);

      await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      const hits = (point: { x: number; y: number }) =>
        card.evaluate((element, p) => element.contains(document.elementFromPoint(p.x, p.y)), point);

      const unfolded = await box(card);
      const offsets = async () => {
        const top = (await box(card)).y;
        return Promise.all(Object.values(parts).map(async (part) => (await box(part)).y - top));
      };
      const before = await offsets();

      const first = await box(madeIt);
      const second = await box(slipped);
      const row = await box(actions);
      const gap =
        Math.abs(second.y - first.y) < 1
          ? { x: (first.x + first.width + second.x) / 2, y: first.y + first.height / 2 }
          : { x: second.x + second.width + 8, y: second.y + second.height / 2 };
      expect(inside(gap, row), 'the gap tap lands inside the actions row').toBe(true);
      expect(inside(gap, first) || inside(gap, second), 'the gap tap misses both buttons').toBe(false);
      expect(await hits(gap), 'nothing covers the gap tap').toBe(true);
      await page.mouse.click(gap.x, gap.y);
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');

      const status = await box(parts.status);
      const statusTap = { x: status.x + status.width / 2, y: status.y + status.height / 2 };
      expect(await hits(statusTap), 'nothing covers the status tap').toBe(true);
      await page.mouse.click(statusTap.x, statusTap.y);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(madeIt).toBeHidden();

      const folded = await box(card);
      const after = await offsets();
      after.forEach((offset, i) => expect(offset).toBeCloseTo(before[i]!, 0));
      expect(folded.height).toBeLessThanOrEqual(unfolded.height - 40);
      const target = await box(parts.menu);
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
      for (const part of [parts.status, parts.chevron]) {
        const b = await box(part);
        expect(b.x).toBeGreaterThanOrEqual(folded.x);
        expect(b.x + b.width).toBeLessThanOrEqual(folded.x + folded.width);
        expect(b.y + b.height).toBeLessThanOrEqual(folded.y + folded.height);
      }

      await page.reload();
      await settled(page);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });
  }
});
