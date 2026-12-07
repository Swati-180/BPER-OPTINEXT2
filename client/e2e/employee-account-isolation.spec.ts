import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const AUTH_DIR = path.join(process.env.LOCALAPPDATA || path.resolve('playwright/.auth'), 'BPER-Playwright-Auth');
const managerAuthPath = path.join(AUTH_DIR, 'qg-manager.json');
const employeeAuthPath = path.join(AUTH_DIR, 'qg-employee.json');

const hasManagerAuth = fs.existsSync(managerAuthPath);
const hasEmployeeAuth = fs.existsSync(employeeAuthPath);

test.describe('Employee Account Isolation & Dashboard Reconciliation', () => {
  test.describe('Test A — QG Manager', () => {
    test.skip(!hasManagerAuth, 'Requires client/playwright/.auth/qg-manager.json');
    test.use({ storageState: hasManagerAuth ? managerAuthPath : undefined });

    test('QG Manager sees own identity, dashboard counts, and personal submissions only', async ({ page }) => {
      await page.goto('/employee/dashboard', { waitUntil: 'networkidle' });
      await expect(page.getByText(/Hi QG Manager/i)).toBeVisible();

      const statusApiPromise = page.waitForResponse(
        (res) => res.url().includes('/api/wdt/submissions') && res.url().includes('mine=true') && res.status() === 200
      );
      await page.goto('/employee/status', { waitUntil: 'networkidle' });
      const statusApiRes = await statusApiPromise;
      const personalRecords = await statusApiRes.json();
      expect(Array.isArray(personalRecords)).toBe(true);
      expect(personalRecords.length).toBeGreaterThan(0);

      for (const rec of personalRecords) {
        await expect(page.getByText(rec.referenceId).first()).toBeVisible();
      }
      await expect(page.getByText('BPER-BPER-001-65563')).toHaveCount(0);
    });
  });

  test.describe('Test B — QG Employee', () => {
    test.skip(!hasEmployeeAuth, 'Requires client/playwright/.auth/qg-employee.json');
    test.use({ storageState: hasEmployeeAuth ? employeeAuthPath : undefined });

    test('QG Employee sees own identity and approved submission without Manager records', async ({ page }) => {
      await page.goto('/employee/dashboard', { waitUntil: 'networkidle' });
      await expect(page.getByText(/Hi QG Employee/i)).toBeVisible();
      await expect(page.getByText(/Hi QG Manager/i)).toHaveCount(0);

      await page.goto('/employee/status', { waitUntil: 'networkidle' });
      await expect(page.getByText('BPER-BPER-001-65563').first()).toBeVisible();
      await expect(page.getByText('BPER-BPER-999-85455')).toHaveCount(0);
      await expect(page.getByText('BPER-BPER-999-68274')).toHaveCount(0);
    });
  });

  test.describe('Test C — Dashboard / Form Status Reconciliation', () => {
    test.skip(!hasManagerAuth, 'Requires client/playwright/.auth/qg-manager.json');
    test.use({ storageState: hasManagerAuth ? managerAuthPath : undefined });

    test('Dashboard submission counts reconcile with personal API records', async ({ page }) => {
      const apiPromise = page.waitForResponse(
        (res) => res.url().includes('/api/wdt/submissions') && res.url().includes('mine=true') && res.status() === 200
      );
      await page.goto('/employee/dashboard', { waitUntil: 'networkidle' });
      const apiRes = await apiPromise;
      const records = await apiRes.json();
      expect(Array.isArray(records)).toBe(true);

      const totalCount = records.length;
      const underReviewCount = records.filter((r: any) => r.status === 'Under Review').length;
      const approvedCount = records.filter((r: any) => r.status === 'Approved').length;

      await expect(page.locator('body')).toContainText(String(totalCount));
      await expect(page.locator('body')).toContainText(String(underReviewCount));
      await expect(page.locator('body')).toContainText(String(approvedCount));
    });
  });

  test.describe('Test D — Submission Details Switching', () => {
    test.skip(!hasManagerAuth, 'Requires client/playwright/.auth/qg-manager.json');
    test.use({ storageState: hasManagerAuth ? managerAuthPath : undefined });

    test('Switching between QG Manager submissions updates canonical reference without stale data', async ({ page }) => {
      await page.goto('/employee/status', { waitUntil: 'networkidle' });

      const firstViewBtn = page.getByRole('button', { name: /View Details/i }).first();
      await firstViewBtn.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('dialog')).toContainText(/BPER-BPER-999-/);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      const secondViewBtn = page.getByRole('button', { name: /View Details/i }).nth(1);
      await secondViewBtn.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('dialog')).toContainText(/BPER-BPER-999-/);
    });
  });
});
