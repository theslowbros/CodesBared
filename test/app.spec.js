const { test, expect } = require('@playwright/test');
const fs = require('fs');

const URL_ = 'http://127.0.0.1:4173';
test.beforeEach(async ({ page }) => { await page.goto(URL_); });

const status = (page, value) => expect(page.locator('#scan')).toHaveAttribute('data-status', value);
const group = (page, id) => page.locator('[data-group="' + id + '"]').click();
const chip = (page, id) => page.locator('[data-format="' + id + '"]').click();
const reads = page => page.locator('#scanMore');

async function saved(page) {
  await page.waitForTimeout(600);
  return page.evaluate(() => localStorage.getItem('codesbared:v2'));
}

async function grab(page, button) {
  const event = page.waitForEvent('download');
  await page.locator(button).click();
  const download = await event;
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(await download.path()) };
}

test('an open Wi-Fi network stays open after a reload', async ({ page }) => {
  await page.locator('[data-kind="wifi"]').click();
  await page.locator('#field-ssid').fill('Cafe');
  await expect(page.locator('#contentMsg')).toContainText('Add the password');
  await expect(page.locator('#stage')).toHaveClass(/empty/);
  await page.locator('#field-security').selectOption('nopass');
  await expect(reads(page)).toContainText('WIFI:T:nopass;S:Cafe;;');
  await saved(page);
  await page.reload();
  await expect(page.locator('#field-security')).toHaveValue('nopass');
  await expect(reads(page)).toContainText('WIFI:T:nopass;S:Cafe;;');
});

test('Wi-Fi passwords are never stored', async ({ page }) => {
  await page.locator('[data-kind="wifi"]').click();
  await page.locator('#field-ssid').fill('Cafe');
  await page.locator('#field-password').fill('secret-pass');
  await expect(reads(page)).toContainText('P:secret-pass');
  expect(await saved(page)).not.toContain('secret-pass');
  const file = await grab(page, '#downloadPng');
  expect(file.name).toBe('wifi-cafe.png');
  await page.locator('[data-kind="text"]').click();
  await page.locator('#field-value').fill('WIFI:T:WPA;S:x;P:secret-pass;;');
  expect(await saved(page)).not.toContain('secret-pass');
});

test('each kind of content keeps its own text and never shows another’s code', async ({ page }) => {
  await page.locator('#field-value').fill('example.com');
  await status(page, 'readable');
  await page.locator('[data-kind="email"]').click();
  await expect(page.locator('#stage')).toHaveClass(/empty/);
  await expect(page.locator('#downloadPng')).toBeDisabled();
  await page.locator('#field-address').fill('a@b.co');
  await expect(reads(page)).toContainText('mailto:a@b.co');
  await page.locator('[data-kind="url"]').click();
  await expect(page.locator('#field-value')).toHaveValue('example.com');
  await page.locator('[data-kind="email"]').click();
  await expect(page.locator('#field-address')).toHaveValue('a@b.co');
});

test('every example makes a readable code', async ({ page }) => {
  for (const kind of ['url', 'text', 'wifi', 'vcard', 'email', 'phone', 'sms', 'geo']) {
    await page.locator('[data-kind="' + kind + '"]').click();
    await page.locator('#exampleBtn').click();
    await status(page, 'readable');
    await page.locator('[data-kind="' + kind + '"]').click();
  }
});

test('a stray % in saved text doesn’t stop the app', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('codesbared:v1', JSON.stringify({ text: 'mailto:a@b.co?subject=100%', format: 'qr' }));
  });
  // Leave before the page can save over the test data.
  await page.goto('about:blank');
  await page.goto(URL_);
  await expect(page.locator('#field-subject')).toHaveValue('100%');
  await status(page, 'readable');
});

test('damaged settings fall back to a working page', async ({ page }) => {
  for (const value of ['null', '5', '{"design":7,"fields":[],"sizes":"x","quiet":null,"texts":3}', '{oops']) {
    await page.evaluate(v => localStorage.setItem('codesbared:v2', v), value);
    await page.goto('about:blank');
    await page.goto(URL_);
    await page.locator('#field-value').fill('example.com');
    await status(page, 'readable');
  }
});

test('pasted barcode numbers just work, and mistakes are explained', async ({ page }) => {
  await group(page, 'retail');
  await page.locator('#field-text').fill('590-1234 123457');
  await status(page, 'readable');
  await expect(reads(page)).toContainText('5901234123457');
  await page.locator('#field-text').fill('5901234123450');
  await expect(page.locator('#contentMsg')).toContainText('last digit should be 7');
  await expect(page.locator('#field-text')).toHaveAttribute('aria-invalid', 'true');
  await chip(page, 'isbn');
  await page.locator('#field-text').fill('9780306406157');
  await expect(reads(page)).toContainText('9780306406157');
  await group(page, 'healthcare');
  await chip(page, 'pzn');
  await page.locator('#field-text').fill('02758089');
  await status(page, 'readable');
});

test('Code 93 scans', async ({ page }) => {
  await group(page, 'linear');
  await chip(page, 'code93');
  await page.locator('#field-text').fill('abc123');
  await expect(reads(page)).toContainText('ABC123');
  await status(page, 'readable');
});

test('every testable format reads back at several sizes, from PNG and SVG', async ({ page }) => {
  test.setTimeout(120000);
  const failures = await page.evaluate(async () => {
    const CB = CodesBared;
    const failures = [];
    for (const format of CB.formats.list.filter(item => item.scan)) {
      const text = CB.formats.payload(format);
      for (const size of format.kind === '1d' ? [120, 240, 480] : [256, 1024]) {
        const out = await CB.render(format, text, CB.design.defaults(), { size, quiet: format.quietDefault });
        for (const mode of ['png', 'svg']) {
          const result = await CB.qrReadability.check({
            canvas: out.canvas, svg: out.svg, mode, expected: text, anyFormat: format.engine !== 'qr', quiet: 10, quietMin: 0,
            modulePx: out.modulePx
          });
          if (!result.original) failures.push(format.id + ' ' + mode + ' ' + size);
        }
      }
    }
    return failures;
  });
  expect(failures).toEqual([]);
});

test('the SVG has the same quiet zone and proportions as the PNG', async ({ page }) => {
  const off = await page.evaluate(async () => {
    const CB = CodesBared;
    const off = [];
    for (const format of CB.formats.list) {
      const out = await CB.render(format, CB.formats.payload(format), CB.design.defaults(), { size: 700, quiet: 10 });
      const svg = new DOMParser().parseFromString(out.svg, 'image/svg+xml').documentElement;
      const box = svg.getAttribute('viewBox').split(' ').map(Number);
      const width = Number(svg.getAttribute('width'));
      const ratio = (Number(svg.getAttribute('height')) / width) / (out.canvas.height / out.canvas.width);
      if (width !== out.canvas.width || (out.modulePx && box[2] !== width) || Math.abs(ratio - 1) > 0.06) off.push([format.id, box, out.canvas.width, out.canvas.height]);
    }
    return off;
  });
  expect(off).toEqual([]);
});

test('every testable format passes without warnings at its default size', async ({ page }) => {
  const warned = await page.evaluate(async () => {
    const CB = CodesBared;
    const warned = [];
    for (const format of CB.formats.list.filter(item => item.scan)) {
      const expected = CB.formats.payload(format);
      const quiet = format.quietDefault;
      const out = await CB.render(format, expected, CB.design.defaults(), { size: format.kind === '1d' ? 240 : 1024, quiet });
      for (const mode of ['png', 'svg']) {
        const result = await CB.qrReadability.check({
          canvas: out.canvas, svg: out.svg, mode, expected, anyFormat: format.engine !== 'qr', quiet, quietMin: quiet, modulePx: out.modulePx
        });
        if (result.status !== 'readable') warned.push([format.id, mode, result.status, ...result.warnings]);
      }
    }
    return warned;
  });
  expect(warned).toEqual([]);
});

test('barcode PNGs use whole-pixel bars at the asked-for height', async ({ page }) => {
  const rows = await page.evaluate(async () => {
    const rows = [];
    for (const size of [90, 120, 180, 240, 333, 600]) {
      const format = CodesBared.formats.get('ean13');
      const out = await CodesBared.render(format, '5901234123457', CodesBared.design.defaults(), { size, quiet: 10 });
      const { width, height } = out.canvas;
      const data = out.canvas.getContext('2d').getImageData(0, Math.floor(height * 0.3), width, 1).data;
      const runs = new Set();
      let run = 0;
      let grey = 0;
      for (let x = 0; x < width; x++) {
        if (data[x * 4] > 40 && data[x * 4] < 230) grey++;
        if (data[x * 4] < 128) run++;
        else if (run) { runs.add(run); run = 0; }
      }
      rows.push({ size, height, unit: out.modulePx, uneven: [...runs].filter(n => n % out.modulePx), grey });
    }
    return rows;
  });
  for (const row of rows) {
    expect(row.uneven, JSON.stringify(row)).toEqual([]);
    expect(row.grey, JSON.stringify(row)).toBe(0);
    expect(Math.abs(row.height - row.size), JSON.stringify(row)).toBeLessThanOrEqual(row.unit * 2);
  }
});

test('logos keep their shape and are left out where they would break the code', async ({ page }) => {
  await page.locator('#field-value').fill('example.com');
  await page.locator('#logoInput').setInputFiles({
    name: 'wide.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><rect width="80" height="20" fill="#ff0000"/></svg>')
  });
  await expect(page.locator('#logoThumb')).toBeVisible();
  await expect(page.locator('#stageOutput image')).toHaveCount(1);
  await status(page, 'readable');
  const box = await page.evaluate(async () => {
    const logo = document.getElementById('logoThumb').src;
    const design = Object.assign(CodesBared.design.defaults(), { logo, logoPct: 20 });
    const out = await CodesBared.render(CodesBared.formats.get('qr'), 'x', design, { size: 500, quiet: 4 });
    const data = out.canvas.getContext('2d').getImageData(0, 0, 500, 500).data;
    let x0 = 500, x1 = 0, y0 = 500, y1 = 0;
    for (let y = 0; y < 500; y++) for (let x = 0; x < 500; x++) {
      const i = (y * 500 + x) * 4;
      if (data[i] > 200 && data[i + 1] < 60) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return (x1 - x0 + 1) / (y1 - y0 + 1);
  });
  expect(box).toBeCloseTo(4, 0);
  await group(page, 'matrix');
  await chip(page, 'azteccode');
  await page.locator('#exampleBtn').click();
  await expect(page.locator('#noLogo')).toBeVisible();
  await expect(page.locator('#stageOutput image')).toHaveCount(0);
  await status(page, 'readable');
});

test('every preset scans, and can be changed further', async ({ page }) => {
  await page.locator('#field-value').fill('example.com/menu');
  for (const button of await page.locator('#presets button').all()) {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await status(page, 'readable');
  }
  await page.locator('#customize summary').click();
  await page.locator('#moduleBtns [data-value="mix"]').click();
  await page.locator('#moduleStamps [data-value="cat"]').click();
  await page.locator('[data-slot="1"]').click();
  await page.locator('#eyeBorders [data-value="hexagon"]').click();
  await page.locator('[data-slot="all"]').click();
  await page.locator('[data-check="splitInk"]').check();
  await expect(page.locator('[data-check="gradient"]')).not.toBeChecked();
  await expect(page.locator('#mixInks input')).toHaveCount(3);
  await status(page, /readable|warning/);
  const eyes = JSON.parse(await saved(page)).design.eyes.map(eye => eye.eyeBorder);
  expect(eyes).toEqual(['rounded', 'hexagon', 'rounded']);
});

test('print sizes reach the PNG and SVG files', async ({ page }) => {
  await page.locator('#field-value').fill('example.com');
  await page.locator('#unitSelect').selectOption('mm');
  await page.locator('#sizeInput').fill('50.8');
  await page.locator('#dpiSelect').selectOption('600');
  await expect(page.locator('#sizeNote')).toContainText('1200 × 1200 pixels, prints at 50.8 × 50.8 mm');
  const png = await grab(page, '#downloadPng');
  expect(png.bytes.readUInt32BE(16)).toBe(1200);
  expect(png.bytes.toString('latin1', 37, 41)).toBe('pHYs');
  expect(png.bytes.readUInt32BE(41)).toBe(23622);
  const svg = await grab(page, '#downloadSvg');
  expect(svg.name).toBe('qr-example-com.svg');
  expect(svg.bytes.toString()).toContain('width="50.8mm" height="50.8mm"');
});

test('a download right after typing has the new content', async ({ page }) => {
  await page.locator('#field-value').fill('example.com/old');
  await status(page, 'readable');
  await page.evaluate(() => {
    const input = document.getElementById('field-value');
    input.value = 'example.com/new';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect((await grab(page, '#downloadPng')).name).toBe('qr-example-com-new.png');
});

test('copy puts a PNG on the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('#field-value').fill('example.com');
  await page.locator('#copyImage').click();
  await expect(page.locator('#copyImage')).toHaveText('Copied');
  const types = await page.evaluate(async () => (await navigator.clipboard.read())[0].types);
  expect(types).toContain('image/png');
});

test('bulk makes named files and reports bad lines', async ({ page }) => {
  await group(page, 'retail');
  await page.locator('#bulk summary').click();
  await page.locator('#bulkInput').fill('code,name\n5901234123457,Blue mug\n5901234123450,Typo\n96385074\n4006381333931,Blue mug');
  const file = await grab(page, '#bulkRun');
  expect(file.name).toBe('codes-ean13.zip');
  const names = file.bytes.toString('latin1');
  expect(names).toContain('blue-mug.png');
  expect(names).toContain('blue-mug-2.png');
  await expect(page.locator('#bulkStatus')).toContainText('Downloaded 2 of 4 codes');
  await expect(page.locator('#bulkStatus')).toContainText('Line 3: skipped. The last digit should be 7');
  await expect(page.locator('#bulkStatus')).toContainText('Line 4: skipped.');
});

test('styles can be saved, reused, and deleted with undo', async ({ page }) => {
  await page.locator('[data-preset="ocean"]').click();
  await page.locator('#saveStyleBtn').click();
  await page.locator('#styleName').fill('Shop <b>');
  await page.locator('#saveStyleForm').getByText('Save', { exact: true }).click();
  await page.locator('[data-preset="classic"]').click();
  await page.reload();
  await page.getByRole('button', { name: 'Shop <b>', exact: true }).click();
  await expect(page.locator('[data-preset="ocean"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Delete Shop <b>' }).click();
  await expect(page.locator('#savedStyles button')).toHaveCount(0);
  await page.locator('#notice').getByText('Undo').click();
  await expect(page.locator('#savedStyles button')).toHaveCount(2);
});

test('a style link carries the look but not the content', async ({ page }) => {
  await page.locator('#field-value').fill('private.example/secret');
  await page.locator('[data-preset="berry"]').click();
  const link = await page.evaluate(() => location.href + CodesBared.design.toLink(
    JSON.parse(JSON.stringify(CodesBared.design.applyPreset(CodesBared.design.defaults(), 'berry'))), 'qr'));
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await page.locator('#copyLinkBtn').click();
  expect(await page.evaluate(() => window.copied)).toBe(link);
  expect(Buffer.from(link.split('=')[1], 'base64url').toString()).not.toContain('private');
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.locator('[data-preset="berry"]')).toHaveAttribute('aria-pressed', 'true');
  expect(page.url()).toBe(URL_ + '/');
});

test('reset can be undone', async ({ page }) => {
  await page.locator('#field-value').fill('example.com/keep');
  await page.locator('[data-preset="dots"]').click();
  await page.locator('#resetBtn').click();
  await expect(page.locator('#field-value')).toHaveValue('');
  await expect(page.locator('[data-preset="classic"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#notice').getByText('Undo').click();
  await expect(page.locator('#field-value')).toHaveValue('example.com/keep');
  await expect(page.locator('[data-preset="dots"]')).toHaveAttribute('aria-pressed', 'true');
});

test('opens and works offline after the first visit', async ({ page, context }) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => !!await caches.match('vendor/zxing-reader.js'))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.locator('#field-value').fill('example.com/offline');
  await status(page, 'readable');
});

test('phones keep the preview and download in view while editing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('#field-value').fill('example.com');
  await status(page, 'readable');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator('#sizeHead').scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 600);
  await expect(page.locator('#stage')).toBeInViewport();
  await expect(page.locator('#downloadPng')).toBeInViewport();
  const small = await page.evaluate(() => [...document.querySelectorAll('button, select, summary')]
    .filter(node => node.offsetParent && node.getBoundingClientRect().height < 24).map(node => node.textContent.trim()));
  expect(small).toEqual([]);
});
