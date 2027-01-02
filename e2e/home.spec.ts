import { expect, test } from '@playwright/test';

test('home page loads and names the app', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  // vite preview serves the UI without the server, so answer the one call it makes.
  await page.route('**/api/setup', (route) =>
    route.fulfill({
      json: {
        key: { set: true, masked: '••••wxyz' },
        resume: true,
        profile: true,
        preferences: true,
        completed: true,
      },
    }),
  );

  await page.goto('/');

  await expect(page).toHaveTitle('AutoApplyV2');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AutoApplyV2');
  await expect(page.getByRole('heading', { name: 'What do you want to do?' })).toBeVisible();
  await expect(page.getByText('Find jobs for me')).toBeVisible();
  expect(errors).toEqual([]);
});
