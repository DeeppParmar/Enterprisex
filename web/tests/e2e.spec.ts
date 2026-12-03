import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('login and dashboard accessibility (0 serious violations)', async ({ page }) => {
  await page.goto('http://localhost:3000/login');
  await expect(page.getByRole('heading', { name: 'EnterpriseX' })).toBeVisible();

  const loginAxe = await new AxeBuilder({ page }).analyze();
  const serious = loginAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious).toEqual([]);

  await page.getByRole('button', { name: /Finance Officer/i }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard');

  const dashAxe = await new AxeBuilder({ page }).analyze();
  const dashSerious = dashAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(dashSerious).toEqual([]);
});
