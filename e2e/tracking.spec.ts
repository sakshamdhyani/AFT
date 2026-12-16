import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { E2E } from '../playwright.config';

/**
 * Whole path through the running services: first-admin setup in the panel, an offer created in the
 * panel, a campaign, a click through the router, a postback, and the numbers in the panel.
 * The login and password are test values for this scratch database only.
 */
const db = new pg.Pool({
  connectionString: process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL,
  max: 2,
});
const router = `http://127.0.0.1:${E2E.router}`;
const LOGIN = 'e2e-admin';
const PASSWORD = 'e2e-pass-0001';

test.afterAll(async () => {
  await db.end();
});

/** JSON call with the panel's session cookie and CSRF token. */
async function call(page: Page, method: string, path: string, body?: unknown) {
  const csrf = (await page.context().cookies()).find((c) => c.name === 'aft_csrf')?.value ?? '';
  const res = await page.request.fetch(`/admin/api/v1${path}`, {
    method,
    data: body,
    headers: { 'x-csrf-token': csrf },
  });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

async function until<T>(fn: () => Promise<T | null | undefined>, what: string, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

test('setup, offer, campaign, click, postback, reports', async ({ page }) => {
  // 1. First administrator, with a setup token as the installer prints it.
  const token = 'e2e-setup-token-0001';
  await db.query(
    `insert into settings (key, value) values ('setup.token_hash', $1::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [JSON.stringify(createHash('sha256').update(token).digest('hex'))],
  );
  await page.goto(`/admin/setup?token=${token}`);
  await page.getByLabel('Login').fill(LOGIN);
  await page.getByLabel('Password').first().fill(PASSWORD);
  await page.getByLabel('Repeat password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create administrator' }).click();
  await expect(page).not.toHaveURL(/setup/);
  await expect(page.getByRole('navigation').getByText('Campaigns')).toBeVisible();

  // 2. An offer through the panel.
  await page.goto('/admin/offers');
  await page
    .getByRole('button', { name: /^Create/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Offer name').fill('E2E offer');
  await dialog.getByPlaceholder('https://example.com/?sub={subid}').fill('https://offer.e2e.test/?s={subid}');
  await dialog.getByRole('tab', { name: 'Settings' }).click();
  await dialog.getByLabel('Payout', { exact: true }).fill('12.5');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('checkbox', { name: 'Select E2E offer' })).toBeVisible();
  const offer = (await db.query(`select id::text from offers where name = 'E2E offer'`)).rows[0].id as string;

  // 3. A campaign with one flow to the offer.
  const campaign = await call(page, 'POST', '/campaigns', { name: 'E2E campaign', alias: 'e2ecamp' });
  await call(page, 'POST', `/campaigns/${campaign.id}/flows`, {
    name: 'All',
    offers: [{ offer_id: offer, share: 100 }],
  });

  // 4. A visitor clicks the campaign link; the router redirects to the offer with the sub ID.
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
  const click = await until(async () => {
    const r = await page.request.get(`${router}/e2ecamp?utm_term=shoes`, {
      maxRedirects: 0,
      headers: { 'user-agent': ua },
    });
    return r.status() === 302 ? r : null;
  }, 'the router to serve the new campaign');
  const location = click.headers()['location']!;
  expect(location).toMatch(/^https:\/\/offer\.e2e\.test\/\?s=/);
  const subid = new URL(location).searchParams.get('s')!;
  expect(subid).toMatch(/^[0-9A-Z]{16}$/);
  await until(
    async () => (await db.query('select 1 from clicks where subid = $1', [subid])).rowCount,
    'the worker to store the click',
  );

  // 5. The affiliate network sends a postback.
  const key = (await db.query(`select value #>> '{}' as k from settings where key = 'postback.key'`)).rows[0]
    .k;
  const pb = await page.request.get(`${router}/${key}/postback?subid=${subid}&status=sale&payout=12.5`);
  expect(pb.ok()).toBeTruthy();
  await until(
    async () => (await db.query('select 1 from conversions where subid = $1', [subid])).rowCount,
    'the worker to store the conversion',
  );

  // 6. The panel shows it: campaigns grid, report and conversions log.
  await page.goto('/admin/campaigns');
  const row = page.getByRole('row').filter({ hasText: 'E2E campaign' });
  await expect(row).toBeVisible();
  const report = await call(page, 'POST', '/reports/run', {
    definition: {
      range: {
        from: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
        to: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        tz: 'UTC',
      },
      groupings: ['campaign'],
      metrics: ['clicks', 'conversions', 'revenue_all'],
      filters: [],
      conversion_date: 'conversion',
    },
  });
  expect(report.rows).toEqual([
    expect.objectContaining({
      campaign: String(campaign.id),
      clicks: '1',
      conversions: '1',
      revenue_all: '12.5',
    }),
  ]);
  expect(Number(report.rows[0].revenue_all)).toBe(12.5);

  await page.goto('/admin/reports/conversions');
  await expect(page.getByText(subid).first()).toBeVisible();
  await page.goto('/admin/reports/clicks');
  await expect(page.getByText(subid).first()).toBeVisible();
});
