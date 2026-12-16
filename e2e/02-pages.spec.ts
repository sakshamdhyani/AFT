import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Every page of the panel, signed in as the administrator from 01-tracking: it renders (no error
 * boundary, no console errors, no failed API calls) and has no serious or critical accessibility
 * problems (axe, WCAG 2.1 A and AA).
 */
const PAGES = [
  '/dashboard',
  '/campaigns',
  '/landings',
  '/offers',
  '/affiliate_networks',
  '/traffic_sources',
  '/trends',
  '/reports/new',
  '/reports/clicks',
  '/reports/conversions',
  '/reports/exports',
  '/reports/bw_lists',
  '/domains',
  '/users',
  '/profile',
  '/integrations',
  '/integrations/facebook_capi',
  '/settings/main',
  '/settings/geo_dbs',
  '/settings/bot_lists',
  '/settings/postback',
  '/settings/conversion_types',
  '/settings/custom_metrics',
  '/settings/branding',
  '/settings/privacy',
  '/settings/system',
  '/maintenance/status',
  '/maintenance/logs',
  '/maintenance/archive',
  '/maintenance/simulate',
  '/maintenance/import_conversions',
  '/maintenance/delete_stats',
  '/maintenance/geo_profiles',
  '/maintenance/update',
];

test.beforeEach(async ({ page }) => {
  await page.goto('/admin/login');
  await page.getByLabel('Login').fill('e2e-admin');
  await page.getByLabel('Password').fill('e2e-pass-0001');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/login/);
});

test('every page renders and passes the accessibility check', async ({ page }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  let current = '';
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`${current}: console: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.url().includes('/admin/api/') && r.status() >= 500)
      problems.push(`${current}: ${r.status()} ${r.url()}`);
  });
  for (const path of PAGES) {
    current = path;
    await page.goto(`/admin${path}`);
    await expect(page.locator('main h1, main .page-title').first(), path).toBeVisible();
    await page.waitForLoadState('networkidle');
    if (await page.getByText('This page could not be shown').count()) problems.push(`${path}: page crashed`);
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    for (const v of axe.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical'))
      problems.push(
        `${path}: ${v.id} (${v.impact}) ${v.help}: ${v.nodes
          .slice(0, 3)
          .map((n) => {
            const d = n.any[0]?.data as
              { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined;
            return `${n.target.join(' ')}${d?.fgColor ? ` [${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}]` : ''}`;
          })
          .join(' | ')}`,
      );
  }
  expect(problems, problems.join('\n')).toEqual([]);
});
