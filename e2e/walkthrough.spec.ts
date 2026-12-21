import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The test knows the answers from the data files; the page never does.
const rows = (file: string): { mess: string; answer: string }[] => JSON.parse(readFileSync(file, 'utf8'));
const ANSWER_BY_MESS = new Map([...rows('data/sayings.json'), ...rows('data/texts.json')].map((p) => [p.mess, p.answer]));

async function answerFor(page: Page): Promise<string> {
  await expect(page.locator('#play')).toBeVisible();
  await expect(page.locator('#mess')).not.toBeEmpty();
  const mess = (await page.locator('#mess').textContent()) ?? '';
  const answer = ANSWER_BY_MESS.get(mess);
  if (!answer) throw new Error(`no answer for "${mess}"`);
  return answer;
}

// Every test fails on a CSP violation: the policy must not break the app.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { cspViolations: string[] }).cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { cspViolations: string[] }).cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
});

test.afterEach(async ({ page }) => {
  const violations = await page.evaluate(() => (window as unknown as { cspViolations?: string[] }).cspViolations ?? []);
  expect(violations).toEqual([]);
});

test('Type it: solve, slip, retry, miss, go on the board', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Autocorrect got here first.' })).toBeVisible();
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await expect(page.locator('[data-site-footer]')).toHaveCount(1);
  await expect(page.getByText('No streaks yet. Be the first!')).toBeVisible();

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Sayings · Type it' })).toBeVisible();
  const guess = page.getByLabel('What did it really say?');
  await expect(guess).toBeFocused();

  // Two right answers, lowercase and without punctuation: the rules allow it.
  for (const n of [1, 2]) {
    await guess.fill((await answerFor(page)).toLowerCase().replace(/[^a-z ]/g, ''));
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.locator('#streak')).toHaveText(String(n));
    await expect(page.locator('#feedback')).toContainText('Right!');
  }

  // A slip: one letter doubled. One more try, then the right answer.
  const answer = await answerFor(page);
  await guess.fill(`${answer}s`);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#feedback')).toHaveText('So close! Check the spelling and try once more.');
  await expect(page.locator('#streak')).toHaveText('2');
  await guess.fill(answer);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#streak')).toHaveText('3');

  // A miss ends it and shows what was meant.
  const missed = await answerFor(page);
  await guess.fill('this is not it at all');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByRole('heading', { name: 'Streak over' })).toBeFocused();
  await expect(page.locator('#over-answer')).toHaveText(missed);
  await expect(page.locator('#over-streak')).toContainText('Your streak: 3.');

  await page.getByLabel('Your name for the leaderboard').fill('Tester One');
  await page.getByRole('button', { name: 'Add me' }).click();
  await expect(page.locator('#name-status')).toHaveText('On the board as Tester One: #1 all time, #1 this week.');
  const row = page.locator('#board-body tr').first();
  await expect(row).toHaveText(/1\s*Tester One\s*3/);
  await expect(row).toHaveClass('me');

  await page.getByRole('button', { name: 'This week' }).click();
  await expect(page.locator('#board-body tr').first()).toContainText('Tester One');

  // Play again: the saved name goes on the board without asking.
  await page.getByRole('button', { name: 'Play again' }).click();
  await guess.fill(await answerFor(page));
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#streak')).toHaveText('1');
  await page.getByRole('button', { name: 'Give up (ends the streak)' }).click();
  await expect(page.locator('#name-status')).toContainText('On the board as Tester One');
  await expect(page.getByLabel('Your name for the leaderboard')).toBeHidden();
});

test('Pick it: choose the right sentence, then a wrong one', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Texts', { exact: false }).first().click();
  await page.getByLabel(/Pick it/).check();
  await page.getByLabel(/Texts/).check();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Texts · Pick it' })).toBeVisible();
  const choices = page.getByRole('group', { name: 'Which sentence was meant?' }).getByRole('button');
  await expect(choices).toHaveCount(4);
  await expect(page.getByLabel('What did it really say?')).toBeHidden();

  await choices.filter({ hasText: new RegExp(`^${escape(await answerFor(page))}$`) }).click();
  await expect(page.locator('#streak')).toHaveText('1');

  const right = await answerFor(page);
  const texts = await choices.allTextContents();
  expect(texts).toContain(right);
  await choices.nth(texts.findIndex((t) => t !== right)).click();
  await expect(page.getByRole('heading', { name: 'Streak over' })).toBeVisible();
  await expect(page.locator('#over-answer')).toHaveText(right);
  // The board follows the game just played.
  await expect(page.locator('#board-mode')).toHaveValue('texts-pick');
});

test('Forget me clears the name and the board entry', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel(/Texts/).check();
  await page.getByLabel(/Type it/).check();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByLabel('What did it really say?').fill(await answerFor(page));
  await page.getByRole('button', { name: 'Check' }).click();
  await page.getByRole('button', { name: 'Give up (ends the streak)' }).click();
  await page.getByLabel('Your name for the leaderboard').fill('Gone Soon');
  await page.getByRole('button', { name: 'Add me' }).click();
  await expect(page.locator('#board-body')).toContainText('Gone Soon');

  await page.getByRole('button', { name: 'Forget me' }).click();
  await page.getByRole('button', { name: 'Yes, forget me' }).click();
  await expect(page.locator('#forget-status')).toContainText('Done.');
  await expect(page.locator('#board-body')).not.toContainText('Gone Soon');
  expect(await page.evaluate(() => localStorage.getItem('acm:name'))).toBeNull();
});

for (const theme of ['light', 'dark'] as const) {
  test(`no serious accessibility issue, ${theme} theme, home and play`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const scan = async () => {
      const r = await new AxeBuilder({ page }).analyze();
      return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
    };
    expect(await scan()).toEqual([]);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('#mess')).not.toBeEmpty();
    expect(await scan()).toEqual([]);
  });
}

test('works at 375 px without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/');
  await page.getByLabel(/Pick it/).check();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('group', { name: 'Which sentence was meant?' }).getByRole('button')).toHaveCount(4);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the theme switch changes the page at once and is remembered', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('no answer is in anything the page loads', async ({ page }) => {
  const bodies: string[] = [];
  page.on('response', async (r) => {
    if (r.url().startsWith('http://localhost:4173/') && !r.url().includes('/api/')) bodies.push(await r.text().catch(() => ''));
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const all = bodies.join('\n');
  expect(all).toContain('Autocorrect got here first.');
  for (const answer of ANSWER_BY_MESS.values()) expect(all).not.toContain(answer);
});
