import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('a person changes their password, ends other sessions and deletes the account', async ({ page, browser }) => {
  const email = `e2e-${randomUUID()}@example.com`, first = `pw-${randomUUID()}`, second = `pw-${randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(first);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();

  const elsewhere = await (await browser.newContext()).newPage();
  const signIn = async (password: string) => {
    await elsewhere.goto('/login');
    await elsewhere.getByLabel('Email').fill(email);
    await elsewhere.getByLabel('Password').fill(password);
    await elsewhere.getByRole('button', { name: 'Sign in' }).click();
  };
  await signIn(first);
  await expect(elsewhere.getByRole('heading', { name: 'Projects' })).toBeVisible();

  await page.getByRole('link', { name: 'Test Person' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Sign out everywhere else' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await elsewhere.reload();
  await expect(elsewhere).toHaveURL(/\/login/);

  await page.getByLabel('Current password').fill('not the password');
  await page.getByLabel('New password').fill(second);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('That is not your password')).toBeVisible();
  await page.getByLabel('Current password').fill(first);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Changed')).toBeVisible();
  await signIn(first);
  await expect(elsewhere.getByText('Email or password is incorrect')).toBeVisible();

  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('dialog').getByLabel('Password').fill(second);
  await page.getByRole('button', { name: 'Delete account and everything in it' }).click();
  await expect(page).toHaveURL(/\/$/);
  await signIn(second);
  await expect(elsewhere.getByText('Email or password is incorrect')).toBeVisible();
});

test('security headers are set once, on pages, the API and errors', async ({ request }) => {
  for (const path of ['/', '/api/v1/auth/me', '/internal/x']) {
    const h = (await request.get(path)).headersArray();
    for (const name of ['x-frame-options', 'x-content-type-options', 'cross-origin-opener-policy', 'permissions-policy']) {
      expect(h.filter((x) => x.name.toLowerCase() === name), `${path} ${name}`).toHaveLength(1);
    }
  }
  expect((await request.get('/metrics')).status()).toBe(404);
});

test('an error in the browser reaches the server', async ({ page }) => {
  await page.goto('/');
  const sent = page.waitForResponse((r) => r.url().endsWith('/client-errors'));
  await page.evaluate(() => { setTimeout(() => { throw new Error('e2e probe'); }, 0); });
  expect((await sent).status()).toBe(204);
});
