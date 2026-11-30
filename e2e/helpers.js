import { expect } from '@playwright/test';

// signIn signs in as a user of the seed, whose password is the name, and waits for the list.
export async function signIn(page, name) {
  await page.goto('/login');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Passwort').fill(name);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('heading', { name: 'Einkaufsliste' })).toBeVisible();
}

export const item = (page, name) => page.locator('.items li', { hasText: name });
