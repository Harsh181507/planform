import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const fixture = (name: string) => join(__dirname, '../fixtures', name);
const password = `pw-${randomUUID()}`;

async function register(page: Page) {
  const email = `e2e-${randomUUID()}@example.com`;
  await page.goto('/register');
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  return email;
}

async function createProject(page: Page, name: string, source: 'Floor plan' | 'Room photos' = 'Floor plan') {
  await page.getByRole('link', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill(name);
  await page.getByRole('radio', { name: source }).check({ force: true });
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('landing page shows the plan and the volume without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const slider = page.getByRole('slider');
  await slider.fill('0');
  await expect(page.getByText('Bedroom')).toBeVisible();
  expect(errors).toEqual([]);
});

test('protected pages send visitors to sign in and back again', async ({ page, context }) => {
  const email = await register(page);
  await createProject(page, 'Return here');
  const url = new URL(page.url()).pathname;
  await context.clearCookies();
  await page.goto(url);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Email or password is incorrect')).toBeVisible();
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`${url}$`));
  await expect(page.getByRole('heading', { name: 'Return here' })).toBeVisible();
});

test('an uploaded plan is measured by the real worker', async ({ page }) => {
  await register(page);
  await createProject(page, 'Plan check');
  await page.getByTestId('file-input').setInputFiles([fixture('plan-skewed.png'), fixture('plan.dxf')]);
  const png = page.getByTestId('asset-row').filter({ hasText: 'plan-skewed.png' });
  // The fixture is drawn 3 degrees off square, so this number can only come from measuring it.
  await expect(png.getByText(/Skew 3\.0°|Skew 2\.9°|Skew 3\.1°/)).toBeVisible({ timeout: 45_000 });
  await expect(png.getByText(/rotated by about (2\.9|3\.0|3\.1) degrees/)).toBeVisible();
  await expect(png.getByText('1400 × 1000 px')).toBeVisible();
  const dxf = page.getByTestId('asset-row').filter({ hasText: 'plan.dxf' });
  await expect(dxf.getByText(/8,?000 × 5,?000 mm/)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('project-status')).toHaveText('Files ready');
  await png.getByRole('button', { name: /Preview/ }).click();
  const preview = page.getByRole('dialog').getByRole('img');
  await expect.poll(() => preview.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1400);
});

test('bad files are explained and do not linger', async ({ page }) => {
  await register(page);
  await createProject(page, 'Bad files');
  await page.getByTestId('file-input').setInputFiles({ name: 'page.png', mimeType: 'image/png', buffer: Buffer.from('<html>') });
  await expect(page.getByText('The file content is not PNG, JPEG, WebP, PDF or DXF.')).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  // Passes the signature check, then fails real decoding in the worker.
  await page.getByTestId('file-input').setInputFiles({
    name: 'cut.png', mimeType: 'image/png', buffer: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(randomUUID())]),
  });
  await expect(page.getByText('The file is damaged or incomplete.', { exact: false })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('project-status')).toHaveText('Needs attention');
  await page.getByRole('button', { name: 'Delete file' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete file' }).click();
  await expect(page.getByTestId('asset-row')).toHaveCount(0);
  await expect(page.getByTestId('project-status')).toHaveText('No files yet');
});

test('settings rename a project, report engines and delete it', async ({ page }) => {
  await register(page);
  await createProject(page, 'Old name');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Project name').fill('New name');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'New name' })).toBeVisible();
  await expect(page.getByText(/workers? online/)).toBeVisible();
  await expect(page.getByRole('row', { name: /OpenCV/ })).toContainText(/4\.\d+/);
  await expect(page.getByRole('row', { name: /SAM 2/ })).toContainText(process.env.E2E_PHOTOS === '1' ? 'Ready' : /Ready|Not installed/);
  await page.getByRole('button', { name: 'Delete project' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Delete project' })).toBeDisabled();
  await dialog.getByLabel('Project name').fill('New name');
  await dialog.getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByText('Start with a drawing or some photos')).toBeVisible();
});

test('one person cannot open another person’s project', async ({ page, browser }) => {
  await register(page);
  await createProject(page, 'Private');
  const url = page.url();
  const other = await (await browser.newContext()).newPage();
  await register(other);
  await other.goto(url);
  await expect(other.getByText('Project not found')).toBeVisible();
});

test('internal and health routes are not reachable from outside', async ({ request }) => {
  for (const path of ['/internal/v1/jobs/x/events', '/api/%2e%2e/internal/v1/jobs/x/events', '/api/..%2finternal/v1/jobs/x/events', '/health/ready']) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});

test('the dashboard fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page);
  await createProject(page, 'A rather long project name that has to wrap on a narrow screen');
  for (const path of ['/', '/dashboard', new URL(page.url()).pathname]) {
    await page.goto(path);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
});
