import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

async function openEditor(page: Page): Promise<string> {
  await page.goto('/register');
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.com`);
  await page.getByLabel('Password').fill(`pw-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await page.goto('/projects/new');
  await page.getByLabel('Project name').fill('Two bed');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByTestId('file-input').setInputFiles(join(__dirname, '../fixtures/two-bed.dxf'));
  await page.getByRole('link', { name: 'Read the plan' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Read two-bed.dxf' }).click();
  await page.getByRole('button', { name: 'Build 3D model' }).click({ timeout: 45_000 });
  await page.getByRole('link', { name: 'Edit and walk through' }).click({ timeout: 45_000 });
  await expect(page.getByTestId('viewport').locator('canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Design assistant' }).click();
  return page.url().match(/projects\/(\w+)/)![1]!;
}
const scene = (page: Page, id: string) => page.evaluate(async (p) => (await (await fetch(`/api/v1/projects/${p}/scene`)).json()).scene, id);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const structure = (s: any) => JSON.stringify([s.levels, s.rooms.map(({ category: _, ...r }: any) => r), s.walls.map(({ materials: _, ...w }: any) => w), s.openings, s.slabs.map(({ materialId: _, ...b }: any) => b)]);
async function ask(page: Page, text: string) {
  await page.getByLabel('What would you like to change?').fill(text);
  await page.getByRole('button', { name: 'Propose a design' }).click();
  await expect(page.getByRole('region', { name: 'Proposal' })).toBeVisible({ timeout: 30_000 });
}
const shot = (page: Page) => page.getByTestId('viewport').locator('canvas').screenshot();

test('a described design is previewed, applied, undone and kept as a version', async ({ page }) => {
  const id = await openEditor(page);
  const before = await scene(page, id), plain = await shot(page);
  await ask(page, 'Make it luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa');
  await expect(page.getByRole('radio')).toHaveCount(3);
  await expect(page.getByText(/Walls: warm beige/)).toBeVisible();
  const apply = page.getByRole('button', { name: 'Apply this design' });
  await expect(apply).toBeEnabled();
  // Seen, and not stored.
  await expect.poll(async () => Buffer.compare(await shot(page), plain) !== 0).toBe(true);
  expect(await scene(page, id)).toEqual(before);
  await page.getByRole('radio').nth(1).click();
  await expect(page.getByRole('radio').nth(1)).toBeChecked();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.getByText('Applied, and saved as version 2.')).toBeVisible({ timeout: 15_000 });
  const after = await scene(page, id);
  expect(after.objects.map((o: { catalogItemId: string }) => o.catalogItemId)).toContain('sofa-l');
  expect(structure(after)).toBe(structure(before));
  await expect(page.getByLabel('Version', { exact: true })).toHaveValue('2');
  await expect(page.getByRole('region', { name: 'Earlier designs' })).toContainText('luxurious');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('sync-state')).toHaveText('All changes stored', { timeout: 10_000 });
  await expect.poll(async () => JSON.stringify(await scene(page, id))).toBe(JSON.stringify(before));
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => (await scene(page, id)).objects.length).toBe(after.objects.length);
});

test('discarding a proposal leaves everything as it was', async ({ page }) => {
  const id = await openEditor(page);
  const before = await scene(page, id);
  await ask(page, 'Furnish as a living room');
  await expect(page.getByRole('button', { name: 'Apply this design' })).toBeEnabled();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('complementary', { name: 'Scene list' }).getByRole('button', { name: 'Sofa' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  expect(await scene(page, id)).toEqual(before);
});

test('structure is refused in words, and what was not understood is said', async ({ page }) => {
  await openEditor(page);
  await ask(page, 'Knock down the wall to the kitchen. Paint the walls sage. Add a home theatre.');
  const p = page.getByRole('region', { name: 'Proposal' });
  await expect(p).toContainText('does not move walls, doors or windows');
  await expect(p).toContainText('add a home theatre');
  await expect(p).toContainText('Walls: sage');
});

test('editing is paused during a preview', async ({ page }) => {
  const id = await openEditor(page);
  await ask(page, 'Add a sofa');
  await expect(page.getByRole('button', { name: 'Apply this design' })).toBeEnabled();
  await page.getByRole('tab', { name: 'Add furniture' }).click();
  await page.getByRole('button', { name: /^Armchair/ }).click();
  await expect(page.getByText('Apply or discard the proposal first.')).toBeVisible();
  expect((await scene(page, id)).objects).toHaveLength(0);
});

test('an exported file carries the chosen textures', async ({ page }) => {
  await openEditor(page);
  await ask(page, 'Change the floor to white Italian marble');
  await page.getByRole('button', { name: 'Apply this design' }).click();
  await expect(page.getByText('Applied, and saved as version 2.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const link = page.getByRole('link', { name: 'Download GLB' });
  await expect(link).toBeVisible({ timeout: 45_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const file = readFileSync(await download.path());
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
  expect(json.images).toHaveLength(1);
  const marble = json.materials.find((m: { name: string }) => m.name === 'White marble');
  expect(marble.pbrMetallicRoughness.baseColorTexture).toBeTruthy();
});
