import { expect, test, type Page } from '@playwright/test';

/**
 * Resizable layout: any plain table's columns can be dragged wider, and the divider between the
 * campaign details and the flows can be dragged. Both survive a reload and reset on double-click.
 */
test.beforeEach(async ({ page }) => {
  await page.goto('/admin/login');
  await page.getByLabel('Login').fill('e2e-admin');
  await page.getByLabel('Password').fill('e2e-pass-0001');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/login/);
});

async function drag(page: Page, x: number, y: number, dx: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

const width = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().width));

test('table columns resize, persist and reset', async ({ page }) => {
  await page.goto('/admin/users');
  const th = page.locator('main table th', { hasText: 'Role' });
  const handle = th.locator('.rz-handle');
  await expect(handle).toHaveCount(1);
  const before = await width(page, 'main table th:has-text("Role")');
  const box = (await handle.boundingBox())!;
  await drag(page, box.x + box.width / 2, box.y + box.height / 2, 120);
  const after = await width(page, 'main table th:has-text("Role")');
  expect(Math.abs(after - before - 120)).toBeLessThanOrEqual(3);

  await page.reload();
  await expect(th.locator('.rz-handle')).toHaveCount(1);
  await expect.poll(() => width(page, 'main table th:has-text("Role")')).toBe(after);

  await th.locator('.rz-handle').dblclick();
  await expect.poll(() => width(page, 'main table th:has-text("Role")')).toBe(before);
});

test('campaign details and flows divider resizes, persists and resets', async ({ page }) => {
  const csrf = (await page.context().cookies()).find((c) => c.name === 'aft_csrf')?.value ?? '';
  const res = await page.request.fetch('/admin/api/v1/campaigns', {
    method: 'POST',
    data: { name: 'E2E split', alias: 'e2esplit' },
    headers: { 'x-csrf-token': csrf },
  });
  expect(res.ok()).toBeTruthy();
  const { id } = (await res.json()) as { id: number };

  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`/admin/campaigns/${id}`);
  const divider = page.getByRole('separator', { name: /campaign details and flows/i });
  await expect(divider).toBeVisible();
  expect(await width(page, '.ce-left')).toBe(480);
  const box = (await divider.boundingBox())!;
  await drag(page, box.x + box.width / 2, box.y + 200, 200);
  expect(await width(page, '.ce-left')).toBe(680);

  await page.reload();
  await expect(divider).toBeVisible();
  expect(await width(page, '.ce-left')).toBe(680);

  await divider.focus();
  await page.keyboard.press('ArrowLeft');
  expect(await width(page, '.ce-left')).toBe(664);

  await divider.dblclick();
  expect(await width(page, '.ce-left')).toBe(480);
});
