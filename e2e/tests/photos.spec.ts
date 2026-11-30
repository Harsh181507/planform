import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** Renders of one room, 4.2 x 5.0 x 2.6 m, from known places. Needs the photo worker: docker compose --profile photo up -d */
const photo = (name: string) => join(__dirname, '../fixtures/room', name);
const set = Array.from({ length: 24 }, (_, i) => photo(`room-${String(i).padStart(2, '0')}.jpg`));
test.skip(process.env.E2E_PHOTOS !== '1', 'set E2E_PHOTOS=1 when the photo worker is running');

async function start(page: Page, files: string[]) {
  await page.goto('/register');
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.com`);
  await page.getByLabel('Password').fill(`pw-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await page.goto('/projects/new');
  await page.getByLabel('Project name').fill('My room');
  await page.getByRole('radio', { name: 'Room photos' }).check({ force: true });
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByTestId('file-input').setInputFiles(files);
  await expect(page.getByText('Checked', { exact: true })).toHaveCount(files.length, { timeout: 120_000 });
  await page.getByRole('link', { name: 'Read the photos' }).click();
}
const walls = (page: Page) => page.locator('[data-wall]');

test('photos of different rooms are refused with advice, and nothing is invented', async ({ page }) => {
  test.setTimeout(240_000);
  await start(page, [0, 1, 2, 3, 4].map((i) => photo(`apart-${i}.jpg`)));
  await page.getByRole('button', { name: 'Read 5 photos' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /could not be joined|could be joined|share enough|same spot|agree with each other/ })).toBeVisible({ timeout: 200_000 });
  await expect(walls(page)).toHaveCount(0);
});

test('two to four photos cannot be chosen', async ({ page }) => {
  await start(page, set.slice(0, 3));
  await expect(page.getByRole('button', { name: 'Read 3 photos' })).toBeDisabled();
  await expect(page.getByText('Choose one photo, or at least 5.')).toBeVisible();
});

test('one photo becomes an approximate room that can be corrected, built and walked through', async ({ page }) => {
  test.setTimeout(240_000);
  await start(page, [photo('single.jpg')]);
  await page.getByRole('button', { name: 'Read one photo' }).click();
  await expect(walls(page)).toHaveCount(4, { timeout: 150_000 });
  await expect(page.getByText('One photo gives an approximate room.', { exact: false })).toBeVisible();
  await expect(page.getByText(/walls are not in the photo and were assumed/)).toBeVisible();
  await expect(page.getByText('Sizes are estimates.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Build 3D model' }).click();
  await expect(page.getByText(/^Approximate\. This room was read from photos/)).toBeVisible({ timeout: 45_000 });
  await page.getByRole('link', { name: 'Edit and walk through' }).click();
  const canvas = page.getByTestId('viewport').locator('canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => { const s = document.createElement('canvas'); s.width = 80; s.height = 50; const g = s.getContext('2d')!; g.drawImage(c, 0, 0, 80, 50); return [...g.getImageData(0, 0, 80, 50).data]; });
  const before = await pixels();
  await page.getByLabel('Photos', { exact: true }).check();
  await expect.poll(async () => { const now = await pixels(); return now.filter((v, i) => Math.abs(v - before[i]!) > 20).length / now.length; }, { timeout: 15_000 }).toBeGreaterThan(0.05);
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Walkthrough' }).click();
  await expect(page.getByTestId('minimap')).toBeVisible();
});

test('a set of photos gives the right proportions, and one measurement gives the right size', async ({ page }) => {
  test.setTimeout(900_000);
  await start(page, set);
  await page.getByRole('button', { name: 'Read 24 photos' }).click();
  await expect(page.getByText('You can leave this page.', { exact: false })).toBeVisible({ timeout: 30_000 });
  await expect(walls(page)).toHaveCount(4, { timeout: 800_000 });
  await expect(page.getByText(/24 of 24 photos joined/)).toBeVisible();

  // Measure the short side, from inner face to inner face, and the long side must follow.
  const canvas = page.getByTestId('plan-canvas'), box = (await canvas.boundingBox())!;
  const [tx, ty, k] = (await canvas.locator('g[data-scale]').getAttribute('transform'))!.match(/-?[\d.]+/g)!.map(Number) as [number, number, number];
  const pts = await walls(page).evaluateAll((gs) => gs.map((g) => g.querySelectorAll('polygon')[1]!.getAttribute('points')!.split(' ').map((p) => p.split(',').map(Number))));
  const all = pts.flat(), xs = all.map((p) => p[0]!), ys = all.map((p) => p[1]!);
  // Polygons reach half a wall past the centrelines across, and end on them along: inner faces are 12 px in from the outside.
  const [x0, x1, y0, y1] = [Math.min(...xs) + 12, Math.max(...xs) - 12, Math.min(...ys) + 12, Math.max(...ys) - 12];
  const wide = x1 - x0 > y1 - y0;
  const mid = wide ? (x0 + x1) / 2 : (y0 + y1) / 2;
  await page.getByRole('toolbar').getByRole('button', { name: 'Scale' }).click();
  const ends = wide ? [[mid, y0], [mid, y1]] : [[x0, mid], [x1, mid]];
  for (const [x, y] of ends as [number, number][]) await page.mouse.click(box.x + tx + x * k, box.y + ty + y * k);
  await page.getByLabel('Real distance between the two points').fill('4.20 m');
  await page.getByRole('button', { name: 'Set scale' }).click();
  await page.getByRole('button', { name: 'Build 3D model' }).click();
  const size = (await page.getByTestId('model-size').textContent({ timeout: 45_000 }))!.match(/[\d.]+/g)!.map(Number);
  console.log('model', size);
  // Outer size: 5.0 m plus two walls of unknown thickness, estimated at about 0.16 m after scaling.
  expect(Math.abs(Math.max(...size) - 5.32)).toBeLessThan(0.15);
  await expect(page.getByText('Lengths are estimated from photos.', { exact: false })).toBeVisible();
});
