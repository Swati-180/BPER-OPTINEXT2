import { test, expect } from '@playwright/test';

test('login page loads and renders body', async ({ page }) => {
  const response = await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
  expect(response).not.toBeNull();
  expect(response!.status()).toBe(200);

  await expect(page.locator('body')).toBeVisible();
  await page.screenshot({ path: 'test-results/bper-smoke-login.png', fullPage: true });

  console.log('SMOKE_URL:', page.url());
  console.log('SMOKE_STATUS:', response!.status());
});
