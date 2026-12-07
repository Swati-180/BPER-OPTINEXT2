import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const AUTH_DIR = path.join(process.env.LOCALAPPDATA || path.resolve('playwright/.auth'), 'BPER-Playwright-Auth');

const ACCOUNTS = {
  manager: {
    expectedIdentity: 'QG Manager',
    outPath: path.join(AUTH_DIR, 'qg-manager.json'),
  },
  employee: {
    expectedIdentity: 'QG Employee',
    outPath: path.join(AUTH_DIR, 'qg-employee.json'),
  },
};

const role = process.argv[2];
if (!role || !(role in ACCOUNTS)) {
  console.error('Usage: node scripts/capture-auth-state.mjs <manager|employee>');
  process.exit(1);
}

const { expectedIdentity, outPath } = ACCOUNTS[role];

function waitForEnter(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, () => {
      rl.close();
      resolve();
    });
  });
}

(async () => {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  let succeeded = false;
  try {
    await page.goto('http://localhost:3001/auth/login', { waitUntil: 'domcontentloaded' });
    console.log(`\nOpened browser for "${expectedIdentity}". Waiting up to 10 minutes for login...`);

    await page.waitForFunction(
      async (identity) => {
        const token = window.localStorage.getItem('bper.auth.token');
        if (!token) return false;
        try {
          const res = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) return false;
          const data = await res.json();
          const name = data?.name || data?.user?.name || '';
          return name.toLowerCase().includes(identity.toLowerCase());
        } catch {
          return false;
        }
      },
      expectedIdentity,
      { timeout: 600000, polling: 1500 }
    );

    await page.waitForTimeout(500);
    const state = await context.storageState();
    let originEntry = state.origins?.find((o) => o.origin === 'http://localhost:3001');
    if (!originEntry || !originEntry.localStorage?.length) {
      const entries = await page.evaluate(() =>
        Object.entries(window.localStorage).map(([name, value]) => ({ name, value }))
      );
      originEntry = { origin: 'http://localhost:3001', localStorage: entries };
      state.origins = [originEntry];
    }
    const keyNames = originEntry.localStorage.map((l) => l.name);
    if (!keyNames.includes('bper.auth.token')) {
      throw new Error(`Exported storage state is missing bper.auth.token (keys: ${keyNames.join(', ')})`);
    }
    fs.writeFileSync(outPath, JSON.stringify(state, null, 2), 'utf8');
    succeeded = true;
    console.log(`Saved ${expectedIdentity} storage state to ${path.relative(process.cwd(), outPath)} (keys: ${keyNames.join(', ')})`);
  } catch (err) {
    console.error(`Auth capture did not complete (${err?.name || 'Error'}): ${err?.message || err}`);
    console.error('Browser window left open for manual inspection.');
    process.exitCode = 1;
  } finally {
    if (succeeded) {
      await context.close();
      await browser.close();
    }
  }
})();
