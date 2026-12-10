import { expect } from '@playwright/test';

// signIn signs in as a user of the seed, whose password is the name, and waits for the list.
export async function signIn(page, name) {
  await page.goto('/login');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Passwort', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();
}

export const item = (page, name) => page.locator('.items li', { hasText: name });

// sent waits until the phone has sent all its changes, also those it holds back while a toast offers to undo them, so
// that the next test, on a phone of its own, finds them on the server.
export async function sent(page) {
  const queued = () => page.evaluate(() => new Promise((resolve) => {
    const r = indexedDB.open('ration');
    r.onsuccess = () => {
      try {
        const get = r.result.transaction('kv').objectStore('kv').get('household:1');
        get.onsuccess = () => resolve(get.result?.queue.length ?? 0);
      } catch {
        resolve(0);
      }
    };
  }));
  await expect.poll(queued, { timeout: 10_000 }).toBe(0);
}
