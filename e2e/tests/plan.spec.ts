import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** two-bed.png and two-bed.dxf draw the same flat: 10.40 x 7.20 m on wall centrelines, 0.24 m outer walls. */
const TRUE_SIZE = { width: 10.64, depth: 7.44 };
const PPM = 100, MARGIN = 160;
const at = (x: number, y: number): [number, number] => [MARGIN + x * PPM, MARGIN + y * PPM];

async function openPlan(page: Page, file: string) {
  await page.goto('/register');
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.com`);
  await page.getByLabel('Password').fill(`pw-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('link', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill('Two bed');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByTestId('file-input').setInputFiles(join(__dirname, '../fixtures', file));
  await page.getByRole('link', { name: 'Read the plan' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: `Read ${file}` }).click();
  await expect(page.getByTestId('plan-canvas')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('[data-wall]').first()).toBeVisible();
}

async function screen(page: Page, [x, y]: [number, number]): Promise<[number, number]> {
  const canvas = page.getByTestId('plan-canvas');
  const box = (await canvas.boundingBox())!;
  const t = (await canvas.locator('g[data-scale]').getAttribute('transform'))!;
  const [tx, ty, k] = t.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number) as [number, number, number];
  return [box.x + tx + x * k, box.y + ty + y * k];
}
async function clickPlan(page: Page, p: [number, number]) {
  await page.mouse.click(...(await screen(page, p)));
}
async function dragPlan(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...(await screen(page, from)));
  await page.mouse.down();
  await page.mouse.move(...(await screen(page, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2])), { steps: 4 });
  await page.mouse.move(...(await screen(page, to)), { steps: 4 });
  await page.mouse.up();
}
async function calibrate(page: Page) {
  await page.getByRole('toolbar').getByRole('button', { name: 'Scale' }).click();
  await clickPlan(page, at(0, 0));
  await clickPlan(page, at(10.4, 0));
  await page.getByLabel('Real distance between the two points').fill('10.40 m');
  await page.getByRole('button', { name: 'Set scale' }).click();
}
const counts = (page: Page) => Promise.all([page.locator('[data-wall]').count(), page.locator('[data-opening]').count()]);
const saved = (page: Page) => expect(page.getByTestId('save-state')).toHaveText('Saved', { timeout: 10_000 });

async function modelSize(page: Page) {
  await expect(page).toHaveURL(/\/model$/);
  const text = await page.getByTestId('model-size').textContent({ timeout: 45_000 });
  const [width, depth] = text!.match(/[\d.]+/g)!.map(Number) as [number, number];
  return { width, depth };
}

test('a plan becomes a model of the right size', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openPlan(page, 'two-bed.png');
  expect(await counts(page)).toEqual([9, 11]);
  const build = page.getByRole('button', { name: 'Build 3D model' });
  await expect(build).toBeDisabled();
  await expect(page.getByText('Set the scale first', { exact: true })).toBeVisible();

  await calibrate(page);
  // Living, bedroom, kitchen and bath, measured between wall faces. Bedroom: 4.2 - 0.06 - 0.12 by 4.1 - 0.12 - 0.06.
  await expect(page.getByLabel(/^Name of room/)).toHaveCount(4);
  await expect(page.getByTestId('plan-canvas').getByText('15.8 m²')).toBeVisible();
  await page.getByLabel('Name of room 1').fill('Living');
  await page.getByLabel('Name of room 1').press('Enter');
  await expect(page.getByTestId('plan-canvas').getByText('Living')).toBeVisible();
  await saved(page);
  await build.click();

  const size = await modelSize(page);
  expect(Math.abs(size.width - TRUE_SIZE.width)).toBeLessThan(0.05);
  expect(Math.abs(size.depth - TRUE_SIZE.depth)).toBeLessThan(0.05);
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.getByText(/Estimated: wall height, door height, window height and sill/)).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Download GLB/ }).click()]);
  expect(download.suggestedFilename()).toBe('Two bed v1.glb');
  expect(readFileSync(await download.path()).toString('latin1', 0, 4)).toBe('glTF');
  await expect(page.getByTestId('project-status')).toHaveText('Model ready');
  expect(errors).toEqual([]);
});

test('the model is drawn, and ceilings can be shown', async ({ page }) => {
  await openPlan(page, 'two-bed.dxf');
  await page.getByRole('button', { name: 'Build 3D model' }).click();
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-loaded', 'true', { timeout: 45_000 });
  await page.getByRole('button', { name: 'Top view' }).click();
  const shot = async () => {
    await page.waitForTimeout(600);
    return page.getByTestId('viewer').locator('canvas').evaluate((c: HTMLCanvasElement) => {
      const s = document.createElement('canvas');
      s.width = 120;
      s.height = 80;
      const g = s.getContext('2d')!;
      g.drawImage(c, 0, 0, 120, 80);
      const d = g.getImageData(0, 0, 120, 80).data;
      const colors = new Set<string>();
      let wood = 0;
      for (let i = 0; i < d.length; i += 4) {
        colors.add(`${d[i]! >> 4},${d[i + 1]! >> 4},${d[i + 2]! >> 4}`);
        if (d[i]! - d[i + 2]! > 25) wood++;
      }
      return { colors: colors.size, wood };
    });
  };
  const open = await shot();
  expect(open.colors).toBeGreaterThan(6);
  await page.getByRole('button', { name: 'Show ceilings' }).click();
  expect(open.wood).toBeGreaterThan(1000);
  expect((await shot()).wood).toBeLessThan(open.wood * 0.2);
});

test('a DXF brings its own scale', async ({ page }) => {
  await openPlan(page, 'two-bed.dxf');
  await expect(page.getByText(/From the units written in the DXF file/)).toBeVisible();
  await page.getByRole('button', { name: 'Build 3D model' }).click();
  const size = await modelSize(page);
  expect(Math.abs(size.width - TRUE_SIZE.width)).toBeLessThan(0.03);
  expect(Math.abs(size.depth - TRUE_SIZE.depth)).toBeLessThan(0.03);
});

test('corrections are kept, undone and reset', async ({ page }) => {
  await openPlan(page, 'two-bed.png');
  await calibrate(page);

  // Delete the front door, then undo.
  await clickPlan(page, at(5.6, 7.2));
  await expect(page.getByRole('heading', { name: 'Door' })).toBeVisible();
  await page.keyboard.press('Delete');
  expect((await counts(page))[1]).toBe(10);
  await page.keyboard.press('Control+z');
  expect((await counts(page))[1]).toBe(11);

  // Drag the wall between living room and bedroom 0.5 m to the right. The wall that rests on it follows.
  await dragPlan(page, at(6.2, 1.2), at(6.7, 1.2));
  await clickPlan(page, at(8.6, 4.1));
  await expect(page.getByRole('heading', { name: 'Wall', exact: true })).toBeVisible();
  await expect(page.getByLabel('Length')).toHaveValue('3.70 m');

  // Type an exact length, in feet.
  await page.getByLabel('Length').fill(`12' 0"`);
  await page.getByLabel('Length').press('Enter');
  await expect(page.getByLabel('Length')).toHaveValue('3.66 m');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();

  // Draw a wall across the living room, and put a door in it.
  await page.getByRole('toolbar').getByRole('button', { name: 'Wall' }).click();
  await clickPlan(page, at(3.1, 0));
  await clickPlan(page, at(3.1, 4.8));
  await page.keyboard.press('Escape');
  expect((await counts(page))[0]).toBe(10);
  await expect(page.getByLabel(/^Name of room/)).toHaveCount(5);
  await page.getByRole('toolbar').getByRole('button', { name: 'Door' }).click();
  await clickPlan(page, at(3.1, 2.4));
  expect((await counts(page))[1]).toBe(12);
  await expect(page.getByLabel('Width')).toHaveValue('0.90 m');

  await saved(page);
  await page.reload();
  await expect(page.locator('[data-wall]').first()).toBeVisible();
  expect(await counts(page)).toEqual([10, 12]);

  await page.getByRole('button', { name: 'Undo all corrections' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo all' }).click();
  await expect.poll(() => counts(page)).toEqual([9, 11]);
});

test('two tabs cannot overwrite each other', async ({ page, context }) => {
  await openPlan(page, 'two-bed.png');
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.locator('[data-wall]').first()).toBeVisible();
  await calibrate(page);
  await saved(page);
  await calibrate(other);
  await expect(other.getByText('The plan was changed somewhere else.', { exact: false })).toBeVisible();
  await other.getByRole('button', { name: 'Reload plan' }).click();
  await expect(other.getByText(/Set by you: 10\.40 m/)).toBeVisible();
});

test('a drawing without walls is explained and can be traced by hand', async ({ page }) => {
  await openPlanWithoutWalls(page);
  await expect(page.getByText('No walls were recognised.', { exact: false })).toBeVisible();
  await page.getByRole('toolbar').getByRole('button', { name: 'Wall' }).click();
  for (const p of [[300, 200], [900, 200], [900, 600], [300, 600], [300, 200]] as [number, number][]) await clickPlan(page, p);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-wall]')).toHaveCount(4);
  await expect(page.getByLabel(/^Name of room/)).toHaveCount(1);
});

async function openPlanWithoutWalls(page: Page) {
  await page.goto('/register');
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill(`e2e-${randomUUID()}@example.com`);
  await page.getByLabel('Password').fill(`pw-${randomUUID()}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('link', { name: 'New project' }).click();
  await page.getByLabel('Project name').fill('Blank');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByTestId('file-input').setInputFiles(join(__dirname, '../fixtures/blank.png'));
  await page.getByRole('link', { name: 'Read the plan' }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Read blank.png' }).click();
  await expect(page.getByTestId('plan-canvas')).toBeVisible({ timeout: 45_000 });
}
