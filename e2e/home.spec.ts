import { expect, test } from '@playwright/test';

test('home page loads and names the app', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');

  await expect(page).toHaveTitle('AutoApplyV2');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AutoApplyV2');
  await expect(page.getByRole('status')).toContainText('Setup is not built yet');
  expect(errors).toEqual([]);
});
