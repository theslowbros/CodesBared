const { test, expect } = require('@playwright/test');
const { pathToFileURL } = require('url');
const path = require('path');

test.beforeEach(async ({ page }) => { await page.goto('http://127.0.0.1:4173'); });

const scan = page => page.locator('#scan');
const link = (page, text) => page.locator('#field-value').fill(text);
const done = /readable|warning|unconfirmed|mismatch/;

test('checks both exports automatically, in a worker, without network calls', async ({ page }) => {
  const external = [];
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:4173')) external.push(request.url());
  });
  const worker = page.waitForEvent('worker');
  await link(page, 'example.com');
  await worker;
  await expect(scan(page)).toHaveAttribute('data-status', 'readable');
  await page.locator('#scanDetails summary').click();
  await expect(page.locator('#scanMore')).toContainText('Reads as: https://example.com');
  await expect(page.locator('#scanMore')).toContainText('PNG: full size read');
  await expect(page.locator('#scanMore')).toContainText('SVG: full size read');
  expect(external).toEqual([]);
});

// Every one of these used to give a wrong code or an error.
for (const text of ['Café menu', '£5 off', 'José Núñez', 'é1', 'hi 😀', '日本語 text', 'a'.repeat(200), '0'.repeat(300)]) {
  test('text reads back exactly: ' + text.slice(0, 12), async ({ page }) => {
    await page.locator('[data-kind="text"]').click();
    await link(page, text);
    await expect(scan(page)).toHaveAttribute('data-status', 'readable');
    await expect(page.locator('#scanMore')).toContainText('Reads as: ' + text);
  });
}

test('a logo works at every text length', async ({ page }) => {
  const bad = await page.evaluate(async () => {
    const bad = [];
    const logo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#c00"/></svg>');
    const design = Object.assign(CodesBared.design.defaults(), { logo, logoPct: 24 });
    for (const length of [1, 20, 60, 120, 191, 192, 200, 217, 218, 400]) {
      const text = 'a'.repeat(length);
      const out = await CodesBared.render(CodesBared.formats.get('qr'), text, design, { size: 800, quiet: 4 });
      const read = await CodesBared.qrReadability.quickRead(out.canvas, false);
      if (!read || read.text !== text) bad.push(length);
    }
    return bad;
  });
  expect(bad).toEqual([]);
});

test('warns about transparency, tight borders, and inverted colors', async ({ page }) => {
  await link(page, 'example.com');
  await page.locator('[data-check="transparent"]').check();
  await page.locator('#quietRow input[type="number"]').fill('0');
  await page.locator('#quietRow input[type="number"]').press('Enter');
  await expect(scan(page)).toHaveAttribute('data-status', 'warning');
  await expect(scan(page)).toContainText('tested on white');
  await expect(scan(page)).toContainText('at least 4 modules');
  await page.locator('#swapColors').click();
  await expect(scan(page)).toContainText('Light codes on a dark background');
});

test('unreadable codes ask before downloading', async ({ page }) => {
  await link(page, 'example.com');
  await page.locator('[data-color="dark"] input[type="text"]').fill('#fff');
  await page.locator('[data-color="dark"] input[type="text"]').press('Tab');
  await expect(scan(page)).toHaveAttribute('data-status', 'unconfirmed');
  await page.locator('#downloadPng').click();
  await expect(page.locator('#confirm')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.locator('#confirmBtn').click();
  expect((await download).suggestedFilename()).toBe('qr-example-com.png');
  await page.locator('#fixContrast').click();
  await expect(scan(page)).toHaveAttribute('data-status', 'readable');
  await expect(page.locator('#confirm')).toBeHidden();
});

test('a result is dropped as soon as the code changes', async ({ page }) => {
  await link(page, 'example.com');
  await expect(scan(page)).toHaveAttribute('data-status', 'readable');
  await page.evaluate(() => {
    const read = CodesBared.qrReader.readImageData;
    CodesBared.qrReader.readImageData = async function (...args) {
      await new Promise(resolve => setTimeout(resolve, 300));
      return read.apply(this, args);
    };
  });
  await link(page, 'example.com/one');
  await page.waitForTimeout(300);
  await link(page, 'example.com/two');
  await expect(page.locator('#scanMore')).toContainText('example.com/two');
  await link(page, '');
  await expect(scan(page)).toHaveAttribute('data-status', '');
  await expect(page.locator('#downloadPng')).toBeDisabled();
});

test('works from a local file when workers are unavailable', async ({ page }) => {
  await page.addInitScript(() => { window.Worker = undefined; });
  await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
  await link(page, 'example.com/local');
  await page.locator('[data-preset="dots"]').click();
  await expect(scan(page)).toHaveAttribute('data-status', 'readable');
  expect(await page.evaluate(() => typeof window.ZXingWASM.readBarcodes)).toBe('function');
});

test('a missing decoder is not reported as a bad code', async ({ page }) => {
  await page.evaluate(() => {
    CodesBared.qrReader.readImageData = async function () { throw new Error('QR decoder is unavailable.'); };
  });
  await link(page, 'example.com');
  await expect(scan(page)).toHaveAttribute('data-status', 'failed');
  const download = page.waitForEvent('download');
  await page.locator('#downloadPng').click();
  await download;
});

test('the reader returns inert content and catches mismatches', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const expected = 'WIFI:T:WPA;S:Example;P:secret;;';
    const qr = CodesBared.engines.qr.render(expected, { size: 300, quiet: 4, dark: '#000000', light: '#ffffff' });
    const decoded = await CodesBared.qrReader.readImageData(qr.canvas.getContext('2d').getImageData(0, 0, 300, 300));
    const mismatch = await CodesBared.qrReadability.check({ canvas: qr.canvas, mode: 'png', expected: expected + 'x', quiet: 4 });
    const blank = await CodesBared.qrReader.readImageData(new ImageData(100, 100));
    const matches = CodesBared.qrReadability.matches;
    return {
      text: decoded.text, mismatch: mismatch.status, blank,
      strict: [matches({ text: '\uFEFFa' }, 'a'), matches({ text: 'a ' }, 'a'), matches({ text: 'A' }, 'a'), matches({ text: 'a' }, 'a')]
    };
  });
  expect(result).toEqual({ text: 'WIFI:T:WPA;S:Example;P:secret;;', mismatch: 'mismatch', blank: null, strict: [false, false, false, true] });
});
