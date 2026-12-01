import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** two-bed.dxf: 10.40 x 7.20 m on centrelines. Front door in the bottom wall, centred at x = 5.6. Outer walls 0.24 m. */
const RADIUS = 0.22;
// Fewer pixels to draw where there is no graphics card.
if (process.env.CI) test.use({ viewport: { width: 1100, height: 620 } });

async function openEditor(page: Page) {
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
}
const view = (page: Page, name: string) => page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click();
const stored = (page: Page) => expect(page.getByTestId('sync-state')).toHaveText('All changes stored', { timeout: 10_000 });
const row = (page: Page, name: string | RegExp) => page.getByRole('complementary', { name: 'Scene list' }).getByRole('button', { name });
async function add(page: Page, item: string) {
  await page.getByRole('tab', { name: 'Add furniture' }).click();
  await page.getByRole('button', { name: new RegExp(`^${item}`) }).click();
  await page.getByRole('tab', { name: 'In the scene' }).click();
  await expect(page.getByRole('heading', { name: item })).toBeVisible();
}
async function position(page: Page): Promise<[number, number]> {
  return page.getByTestId('player').evaluate((o: HTMLOutputElement) => o.value.split(',').map(Number) as [number, number]);
}
/** The first frame places the player. Before that the map has nobody to move. */
async function startWalking(page: Page) {
  await view(page, 'Walkthrough');
  await expect.poll(async () => Math.hypot(...(await position(page)))).toBeGreaterThan(0.5);
}
async function goTo(page: Page, x: number, z: number) {
  const map = page.getByTestId('minimap'), r = (await map.boundingBox())!;
  const [x0, z0, w, h] = (await map.getAttribute('data-box'))!.split(',').map(Number) as [number, number, number, number];
  const k = Math.min(r.width / w, r.height / h);
  await page.mouse.click(r.x + (r.width - w * k) / 2 + (x - x0) * k, r.y + (r.height - h * k) / 2 + (z - z0) * k);
  await expect.poll(async () => Math.hypot((await position(page))[0] - x, (await position(page))[1] - z), { timeout: 25_000 }).toBeLessThan(0.25);
}
async function hold(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
  await page.waitForTimeout(150);
  return position(page);
}
/** Coarse colours of what the canvas shows. */
const look = (page: Page) => page.getByTestId('viewport').locator('canvas').evaluate((c: HTMLCanvasElement) => {
  const s = document.createElement('canvas');
  s.width = 160;
  s.height = 100;
  const g = s.getContext('2d')!;
  g.drawImage(c, 0, 0, 160, 100);
  return [...g.getImageData(0, 0, 160, 100).data];
});
const difference = (a: number[], b: number[]) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]!) > 12 ? 1 : 0), 0) / a.length;

/** CI draws 3D without a graphics card, a few frames a second, and a step per frame is limited. */
const SLOW = process.env.CI ? 6 : 1;

test('the walkthrough stops at walls, slides along them and goes through doors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openEditor(page);
  await startWalking(page);

  // Facing up the plan at first, so S walks down it. Beside the front door there is only wall.
  await goTo(page, 4.2, 6);
  const [x1, z1] = await hold(page, 's', 2500 * SLOW);
  expect(Math.abs(x1 - 4.2)).toBeLessThan(0.15);
  expect(z1).toBeGreaterThan(6.5);
  expect(z1).toBeLessThanOrEqual(7.2 - 0.12 - RADIUS + 0.02);

  // Pushing into the wall and sideways slides along it.
  await page.keyboard.down('s');
  const [x2, z2] = await hold(page, 'a', 700 * SLOW);
  await page.keyboard.up('s');
  expect(x2).toBeLessThan(x1 - 0.5);
  expect(z2).toBeLessThanOrEqual(7.2 - 0.12 - RADIUS + 0.02);

  // Through the front door and out.
  await goTo(page, 5.6, 6);
  const [, z3] = await hold(page, 's', 2500 * SLOW);
  expect(z3).toBeGreaterThan(8);

  // Nor does running get through the top wall from the bedroom.
  await goTo(page, 8.3, 2.5);
  await page.keyboard.down('Shift');
  const [, z4] = await hold(page, 'w', 2500 * SLOW);
  await page.keyboard.up('Shift');
  expect(z4).toBeGreaterThanOrEqual(0.12 + RADIUS - 0.02);
  expect(errors).toEqual([]);
});

test('furniture blocks the way, and turning changes the view', async ({ page }) => {
  await openEditor(page);
  await add(page, 'Wardrobe');
  await page.getByLabel('Across').fill('4.2');
  await page.getByLabel('Across').press('Enter');
  await page.getByLabel('Along', { exact: true }).fill('3.4');
  await page.getByLabel('Along', { exact: true }).press('Enter');
  await startWalking(page);
  await goTo(page, 4.2, 1.5);
  const before = await look(page);
  const [, z] = await hold(page, 's', 2500 * SLOW);
  expect(z).toBeLessThan(3.4 - 0.3 - RADIUS + 0.03);
  expect(z).toBeGreaterThan(2.5);
  await expect.poll(async () => { await hold(page, 'q', 700); return difference(before, await look(page)); }).toBeGreaterThan(0.2);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Scene list' })).toBeVisible();
});

test('furniture can be placed, changed, undone and is kept', async ({ page }) => {
  await openEditor(page);
  await add(page, 'Three-seat sofa');
  await expect(page.getByText(/^In Room/)).toBeVisible();
  await page.getByLabel('Turned').fill('90');
  await page.getByLabel('Turned').press('Enter');
  await page.getByLabel('Width').fill('2.4');
  await page.getByLabel('Width').press('Enter');
  await page.getByLabel('Width').fill('9');
  await page.getByLabel('Width').press('Enter');
  await expect(page.getByLabel('Width')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Width').press('Escape');
  await page.getByRole('button', { name: 'Fabric' }).click();
  await page.getByRole('button', { name: 'Forest velvet' }).click();
  await expect(page.getByRole('button', { name: 'Fabric Forest velvet' })).toBeVisible();

  // Into a wall: allowed, and pointed out.
  await page.getByLabel('Across').fill('0');
  await page.getByLabel('Across').press('Enter');
  await expect(page.getByText('Stands in a wall.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Stands in a wall.')).toHaveCount(0);

  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(row(page, 'Three-seat sofa')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(row(page, 'Three-seat sofa')).toHaveCount(1);

  await stored(page);
  await page.reload();
  await row(page, 'Three-seat sofa').click();
  await expect(page.getByLabel('Width')).toHaveValue('2.40');
  await expect(page.getByLabel('Turned')).toHaveValue('90');
  await expect(page.getByRole('button', { name: 'Fabric Forest velvet' })).toBeVisible();
});

test('dragging the handle in the view moves an object in one undo step', async ({ page }) => {
  await openEditor(page);
  await add(page, 'Coffee table');
  const x = await page.getByLabel('Across').inputValue(), z = await page.getByLabel('Along', { exact: true }).inputValue();
  await view(page, 'Top');
  await page.waitForTimeout(500);
  const box = (await page.getByTestId('viewport').boundingBox())!;
  // From above, the plan is centred and to scale, with a metre to spare on each side.
  const k = Math.min(box.width / 12.4, box.height / 9.2);
  const at = (px: number, pz: number) => [box.x + box.width / 2 + (px - 5.2) * k, box.y + box.height / 2 + (pz - 3.6) * k] as const;
  const c = at(Number(x), Number(z));
  await page.mouse.move(...c);
  await page.waitForTimeout(200);
  // The handle's size is in pixels: its X arrow lies to the right of the centre.
  let moved = false;
  for (const off of [40, 55, 70, 30, 85]) {
    await page.mouse.move(c[0] + off, c[1]);
    await page.waitForTimeout(80);
    await page.mouse.down();
    await page.mouse.move(c[0] + off + 45, c[1], { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const now = page.getByLabel('Across');
    if ((await now.count()) && (await now.inputValue()) !== x) { moved = true; break; }
    await row(page, 'Coffee table').click();
  }
  expect(moved).toBe(true);
  expect(Number(await page.getByLabel('Across').inputValue())).toBeGreaterThan(Number(x) + 0.2);
  expect(await page.getByLabel('Along', { exact: true }).inputValue()).toBe(z);
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Across')).toHaveValue(x);
});

test('finishes, openings and light change what is drawn', async ({ page }) => {
  await openEditor(page);
  await page.waitForTimeout(1500);
  const plain = await look(page);
  await row(page, /^Floors and ceilings/).click();
  await row(page, /^Floor, Room 1/).click();
  await page.getByRole('button', { name: 'All floors' }).click();
  await page.getByRole('button', { name: 'Charcoal' }).click();
  await page.waitForTimeout(500);
  const dark = await look(page);
  expect(difference(plain, dark)).toBeGreaterThan(0.03);

  await row(page, /^Walls/).click();
  await row(page, /^Window, 2.2/).click();
  await page.getByLabel('Above floor').fill('0.3');
  await page.getByLabel('Above floor').press('Enter');
  await expect(page.getByLabel('Above floor')).toHaveValue('0.30');
  await page.getByLabel('Width').fill('9');
  await page.getByLabel('Width').press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'past the end of its wall' })).toBeVisible();
  await page.getByLabel('Width').press('Escape');

  const before = await look(page);
  await page.getByLabel('Sun', { exact: true }).fill('0');
  await page.getByLabel('Daylight').fill('0.3');
  await page.waitForTimeout(500);
  expect(difference(before, await look(page))).toBeGreaterThan(0.1);
  // A whole slider drag is one step.
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(400);
  expect(difference(before, await look(page))).toBeLessThan(0.02);

  await page.getByLabel('Walls').selectOption('low');
  await page.waitForTimeout(400);
  expect(difference(before, await look(page))).toBeGreaterThan(0.03);
  await stored(page);
});

test('versions can be saved, switched and exported with furniture', async ({ page }) => {
  await openEditor(page);
  await expect(page.getByRole('button', { name: 'Save version' })).toBeDisabled();
  await add(page, 'King bed');
  await page.getByRole('button', { name: 'Save version' }).click();
  await page.getByLabel('Name, if you like').fill('With bed');
  await page.getByRole('dialog').getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByLabel('Version', { exact: true })).toHaveValue('2');

  await add(page, 'Wardrobe');
  await page.getByLabel('Version', { exact: true }).selectOption('1');
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(row(page, 'Wardrobe')).toHaveCount(1);
  await page.getByLabel('Version', { exact: true }).selectOption('1');
  await page.getByRole('button', { name: 'Discard and open' }).click();
  await expect(row(page, 'King bed')).toHaveCount(0);
  await page.getByLabel('Version', { exact: true }).selectOption('2');
  await expect(row(page, 'King bed')).toHaveCount(1);
  await expect(row(page, 'Wardrobe')).toHaveCount(0);

  await page.getByRole('button', { name: 'Export' }).click();
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 45_000 }), page.getByRole('link', { name: 'Download GLB' }).click({ timeout: 45_000 })]);
  const glb = readFileSync(await file.path());
  const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  expect(json.nodes.some((n: { extras?: { kind?: string; label?: string } }) => n.extras?.kind === 'object' && n.extras.label === 'King bed')).toBe(true);
});

test('rebuilding a corrected plan keeps the furniture', async ({ page }) => {
  await openEditor(page);
  await add(page, 'Desk');
  await stored(page);
  const url = page.url();
  await page.goto(url.replace('/editor', '/plan'));
  await page.locator('[data-kind=door] polygon').first().click({ force: true });
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Build 3D model' }).click();
  await expect(page).toHaveURL(/\/model$/, { timeout: 20_000 });
  await page.goto(url);
  await expect(row(page, 'Desk')).toHaveCount(1);
  await expect(page.getByLabel('Version', { exact: true })).toHaveValue('2');
});

test('a second tab cannot overwrite the first', async ({ page, context }) => {
  await openEditor(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByTestId('viewport').locator('canvas')).toBeVisible({ timeout: 20_000 });
  await add(page, 'Desk');
  await stored(page);
  await add(other, 'Rug');
  await expect(other.getByText('The scene was changed somewhere else.', { exact: false })).toBeVisible();
  await other.getByRole('button', { name: 'Reload the scene' }).click();
  await expect(row(other, 'Desk')).toHaveCount(1);
  await expect(row(other, 'Rug')).toHaveCount(0);
});
