'use strict';

// Content builders, input rules, exports, and saved settings. No browser.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const assert = require('assert');
const bwipjs = require('bwip-js');

const store = {};
const context = {
  console, TextEncoder, Blob, Uint8Array, DataView, btoa, atob, bwipjs,
  localStorage: {
    getItem: function (key) { return key in store ? store[key] : null; },
    setItem: function (key, value) { store[key] = String(value); },
    removeItem: function (key) { delete store[key]; }
  }
};
context.window = context;
context.globalThis = context;
vm.createContext(context);
['js/colors.js', 'js/formats.js', 'js/payloads.js', 'js/engines/qr.js', 'js/engines/bwip.js', 'js/design.js',
  'js/export.js', 'js/persist.js'].forEach(function (file) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
});
const CB = context.CodesBared;
const plain = function (value) { return JSON.parse(JSON.stringify(value)); };

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

function encode(id, typed) {
  const check = CB.formats.validate(id, typed);
  if (!check.ok) return 'rejected: ' + check.message;
  const spec = CB.formats.spec(id, CB.formats.tidy(id, typed));
  bwipjs.raw(Object.assign({ bcid: spec.bcid, text: spec.text }, spec.options));
  return 'ok';
}

test('Wi-Fi survives a round trip, including open and WEP networks', function () {
  ['WPA', 'WEP', 'nopass'].forEach(function (security) {
    const text = CB.payloads.build('wifi', { ssid: 'a;b "c"', password: 'p:\\,', security: security });
    const back = CB.payloads.parse(text).fields;
    assert.strictEqual(back.security, security);
    assert.strictEqual(back.ssid, 'a;b "c"');
    assert.strictEqual(back.password, security === 'nopass' ? '' : 'p:\\,');
  });
  assert.strictEqual(CB.payloads.build('wifi', { ssid: 'Open', security: 'nopass', password: 'old' }), 'WIFI:T:nopass;S:Open;;');
  assert(CB.payloads.build('wifi', { ssid: 'x', password: 'y', hidden: true }).includes('H:true;'));
  assert(!CB.payloads.validate('wifi', { ssid: 'x' }).ok, 'a secured network needs its password');
});

test('web addresses with ports get https, real schemes are kept', function () {
  const url = function (value) { return CB.payloads.build('url', { value: value }); };
  assert.strictEqual(url('example.com:8080/x'), 'https://example.com:8080/x');
  assert.strictEqual(url('localhost:3000'), 'https://localhost:3000');
  assert.strictEqual(url('http://a.b'), 'http://a.b');
  assert.strictEqual(url('mailto:a@b.c'), 'mailto:a@b.c');
  assert.strictEqual(url('tel:911'), 'tel:911');
  assert(!CB.payloads.validate('url', { value: 'hello there' }).ok);
});

test('contacts are escaped and have the required name field', function () {
  const fields = { firstName: 'Ann; PhD', lastName: 'Lee, Jr', org: 'A,B', phone: '+1 555', email: 'a@b.c' };
  const card = CB.payloads.build('vcard', fields);
  assert(card.includes('\r\nN:Lee\\, Jr;Ann\\; PhD;;;\r\n'), card);
  assert(card.includes('\r\nORG:A\\,B\r\n'));
  const back = CB.payloads.parse(card).fields;
  Object.keys(fields).forEach(function (key) { assert.strictEqual(back[key], fields[key], key); });
  assert.strictEqual(CB.payloads.parse('BEGIN:VCARD\nFN:Ada King Lovelace\nEND:VCARD').fields.lastName, 'Lovelace');
});

test('broken links never throw', function () {
  assert.strictEqual(CB.payloads.parse('mailto:a@b.co?subject=100%').fields.subject, '100%');
  assert.strictEqual(CB.payloads.parse('mailto:a@b.co?subject=why?&body=x').fields.body, 'x');
  assert.strictEqual(CB.payloads.parse('sms:1?body=%zz').fields.message, '%zz');
});

test('bad values are explained, blank forms stay quiet', function () {
  assert.strictEqual(CB.payloads.validate('email', { address: 'nope' }).field, 'address');
  assert.strictEqual(CB.payloads.validate('phone', { number: 'hello' }).field, 'number');
  assert.strictEqual(CB.payloads.validate('geo', { lat: '95', lon: '1' }).field, 'lat');
  assert.strictEqual(CB.payloads.validate('geo', { lat: '51', lon: '999' }).field, 'lon');
  CB.payloads.KINDS.forEach(function (kind) {
    assert(CB.payloads.validate(kind.id, {}).empty, kind.id);
  });
});

test('numbers can be pasted with spaces and hyphens', function () {
  [['ean13', '590-1234 123457'], ['upca', '0 36000 29145 2'], ['itf14', '154-00141288763'], ['ean8', '9638 5074'],
    ['interleaved2of5', '12 34 56'], ['onecode', '01234567094987654321 01234'], ['postnet', '12345-6789'],
    ['isbn', '9780306406157'], ['isbn', '978 0 306 40615 7'], ['isbn', '0306406152'], ['isbn', '0-306-40615-2'],
    ['isbn', '080442957X'], ['issn', '03178471'], ['issn', '2434-561x'], ['ismn', '9790260000438'], ['ismn', 'M-2600-0043-8'],
    ['ismn', 'M260000438'], ['pzn', '02758089'], ['pzn', '2758089'], ['upce', '425261'], ['upce', '04252614'],
    ['code39', 'abc-123'], ['code93', 'abc123'], ['codabar', 'a123456a'], ['hibccode39', '+a123abcde1'],
    ['royalmail', 'le28hs9z'], ['databarlimited', '15012345678907'], ['databarstacked', '00012345678905'],
    ['channelcode', '3493'], ['telepennumeric', '1234']
  ].forEach(function (pair) { assert.strictEqual(encode(pair[0], pair[1]), 'ok', pair.join(' ')); });
});

test('ISBN without hyphens encodes the same bars', function () {
  assert.deepStrictEqual(plain(CB.formats.spec('isbn', '0306406152')), { bcid: 'ean13', text: '978030640615', options: {} });
  const bars = function (bcid, text) { return bwipjs.raw({ bcid: bcid, text: text })[0].sbs.join(); };
  assert.strictEqual(bars('ean13', '978030640615'), bars('isbn', '978-0-306-40615-7'));
});

test('mistakes are caught before the encoder with a useful message', function () {
  const message = function (id, text) { return CB.formats.validate(id, text).message; };
  assert(/last digit should be 7/.test(message('ean13', '5901234123450')));
  assert(/last digit should be/.test(message('sscc18', '106141412345678900')));
  assert(/should be 9/.test(message('pzn', '02758080')));
  assert(/should be 2/.test(message('isbn', '0306406153')));
  assert(/identifier in brackets/.test(message('gs1-128', 'hello')));
  assert(/accents/.test(message('code128', 'héllo')));
  assert(/goes up to 26/.test(message('channelcode', '99')));
  assert(CB.formats.validate('ean13', ' ').empty);
  assert.strictEqual(CB.engines.bwip.errorMessage(new Error('bwipp.ean13badLength#4907: EAN-13 must be 12 or 13 digits')),
    'EAN-13 must be 12 or 13 digits');
});

test('every example encodes, for every format', function () {
  CB.formats.list.forEach(function (format) {
    if (format.engine === 'qr') return;
    for (let i = 0; i < 12; i++) {
      const value = CB.formats.random(format);
      let result;
      try { result = encode(format.id, value); } catch (err) { result = err.message; }
      assert.strictEqual(result, 'ok', format.id + ' ' + value);
    }
    if (!/\.\.\./.test(format.placeholder)) assert.strictEqual(encode(format.id, format.placeholder), 'ok', format.id + ' placeholder');
  });
});

test('a logo always gets a QR code big enough to spare it', function () {
  CB.formats.list.filter(function (format) { return format.logoMax; }).forEach(function (format) {
    assert(format.logoMax <= 22, format.id);
  });
  assert.strictEqual(CB.formats.spec('datamatrix', 'a', true).options.version, '14x14');
  assert.strictEqual(CB.formats.spec('datamatrix', 'a', false).options.version, undefined);
});

test('Code 93 always carries its check characters', function () {
  assert.strictEqual(CB.formats.spec('code93', 'A').options.includecheck, true);
  assert.strictEqual(CB.formats.spec('code93ext', 'a').options.includecheck, true);
});

test('logos are only offered where the code survives them', function () {
  ['azteccode', 'aztecrune', 'microqrcode', 'maxicode', 'swissqrcode', 'hanxin'].forEach(function (id) {
    assert(!CB.formats.get(id).logoMax, id);
  });
  assert.strictEqual(CB.formats.spec('gs1qrcode', '(01)1', true).options.eclevel, 'H');
});

test('styles from links and storage are cleaned', function () {
  const nasty = '"/><script>alert(1)</script>';
  const design = CB.design.clean({
    dark: nasty, light: nasty, inkModule: nasty, inkMix: { hearts: nasty, evil: '#000000' }, module: nasty,
    eyes: [{ eyeCenter: nasty, eyeBorder: nasty, inkBorder: nasty }, null, 7], moduleScale: 1e9, logo: 'https://evil.example/x.png',
    customShape: 'javascript:alert(1)', gradientAngle: nasty
  });
  assert(!JSON.stringify(design).includes('script'));
  assert.strictEqual(design.moduleScale, 150);
  assert.strictEqual(design.logo, null);
  [null, 5, 'x', [], { eyes: 'no' }].forEach(function (value) { assert.strictEqual(CB.design.clean(value).dark, '#10131a'); });
});

test('style links round-trip and leave images out', function () {
  const design = CB.design.applyPreset(CB.design.defaults(), 'ocean');
  design.logo = 'data:image/png;base64,AAAA';
  const link = CB.design.toLink(design, 'datamatrix');
  assert(!link.includes('AAAA') && /^#style=[\w-]+$/.test(link));
  const back = CB.design.fromLink(link);
  assert.strictEqual(back.format, 'datamatrix');
  assert.strictEqual(back.design.module, 'smooth');
  assert.strictEqual(back.design.logo, null);
  assert.strictEqual(CB.design.matchPreset(back.design), 'ocean');
  assert.strictEqual(CB.design.fromLink('#style=%%%'), null);
  assert.strictEqual(CB.design.fromLink('#other'), null);
});

test('presets are recognized and keep the logo', function () {
  CB.design.PRESETS.forEach(function (preset) {
    const design = CB.design.applyPreset(Object.assign(CB.design.defaults(), { logo: 'data:image/png;base64,AA' }), preset.id);
    assert.strictEqual(CB.design.matchPreset(design), preset.id);
    assert.strictEqual(design.logo, 'data:image/png;base64,AA');
    [design.dark].concat(design.gradient ? [design.dark2] : []).forEach(function (ink) {
      assert(CB.colors.contrastRatio(ink, design.light) >= 7, preset.id + ' contrast');
    });
  });
});

test('settings from the first version move over without the password', function () {
  store['codesbared:v1'] = JSON.stringify({
    text: 'WIFI:T:nopass;S:Cafe;P:secret-pass;;', format: 'qr', dark: '#10131a', light: '#e7e6df', qrModule: 'dots',
    qrGradient: true, qrEyes: [{ qrEyeBorder: 'circle', qrEyeOuterR: 100, qrEyeInnerR: 100 }, {}, {}]
  });
  const saved = CB.persist.load();
  assert.strictEqual(saved.kind, 'wifi');
  assert.strictEqual(saved.fields.wifi.security, 'nopass');
  assert.strictEqual(saved.design.light, '#ffffff', 'the untouched old default becomes white');
  assert.strictEqual(saved.design.module, 'dots');
  assert.strictEqual(saved.design.eyes[0].eyeBorder, 'circle');
  assert(!('codesbared:v1' in store), 'old copy is removed');
  const kept = CB.persist.withoutSecrets({ wifi: { ssid: 'Cafe', password: 'secret-pass' }, text: { value: 'WIFI:S:x;P:secret-pass;;' } });
  assert(!JSON.stringify(kept).includes('secret-pass') && kept.wifi.ssid === 'Cafe');
});

test('print sizes become pixels', function () {
  assert.strictEqual(CB.exporter.toPixels(25.4, 'mm', 300), 300);
  assert.strictEqual(CB.exporter.toPixels(2, 'in', 600), 1200);
  assert.strictEqual(CB.exporter.toPixels(1024, 'px', 300), 1024);
  assert.strictEqual(CB.exporter.toPixels(99999, 'px', 300), 4096);
  assert.strictEqual(CB.exporter.toPixels('', 'px', 300), 50);
});

test('PNG resolution chunk is valid', function () {
  const png = new Uint8Array(fs.readFileSync(path.join(__dirname, '../icons/icon-192.png')));
  const out = Buffer.from(CB.exporter.pngWithDpi(png, 300));
  assert.strictEqual(out.toString('latin1', 37, 41), 'pHYs');
  assert.strictEqual(out.readUInt32BE(41), 11811);
  assert.strictEqual(out.readUInt32BE(50), zlib.crc32 ? zlib.crc32(out.subarray(37, 50)) : CB.exporter.crc32(out.subarray(37, 50)));
  assert.strictEqual(out.toString('latin1', 58, 62), 'IDAT');
});

test('file names come from the content and never hold a password', function () {
  const stem = function (id, kind, fields, text) { return CB.exporter.fileStem(CB.formats.get(id), kind, fields, text); };
  assert.strictEqual(stem('qr', 'url', {}, 'https://www.example.com/menu?x=1'), 'qr-example-com-menu-x-1');
  assert.strictEqual(stem('qr', 'wifi', { ssid: 'Café Guest', password: 'secret' }, 'WIFI:…secret'), 'wifi-cafe-guest');
  assert.strictEqual(stem('qr', 'text', {}, 'WIFI:T:WPA;S:a;P:secret;;'), 'qr');
  assert.strictEqual(stem('ean13', 'url', {}, '5901234123457'), 'ean13-5901234123457');
  assert.strictEqual(stem('qr', 'text', {}, '日本'), 'qr');
});

test('CSV handles quotes, headers, and blank lines', function () {
  assert.deepStrictEqual(plain(CB.exporter.bulkRows('a.com, One\n\n"b,c",Two\r\n"say ""hi"""')), [
    { line: 1, content: 'a.com', name: 'One' }, { line: 2, content: 'b,c', name: 'Two' }, { line: 3, content: 'say "hi"', name: '' }
  ]);
  assert.deepStrictEqual(plain(CB.exporter.bulkRows('\uFEFFName,URL\nTable 1,a.com')), [{ line: 2, content: 'a.com', name: 'Table 1' }]);
  const used = {};
  assert.deepStrictEqual(['x', 'x', 'x'].map(function (n) { return CB.exporter.uniqueName(n, used); }), ['x', 'x-2', 'x-3']);
});

test('ZIP files are well formed', async function () {
  const files = [{ name: 'café.txt', bytes: Buffer.from('hello') }, { name: 'b.txt', bytes: Buffer.from('world!') }];
  const zip = Buffer.from(await CB.exporter.zip(files).arrayBuffer());
  const end = zip.length - 22;
  assert.strictEqual(zip.readUInt32LE(end), 0x06054b50);
  assert.strictEqual(zip.readUInt16LE(end + 10), 2);
  let at = zip.readUInt32LE(end + 16);
  files.forEach(function (file) {
    assert.strictEqual(zip.readUInt32LE(at), 0x02014b50);
    const nameLength = zip.readUInt16LE(at + 28);
    assert.strictEqual(zip.toString('utf8', at + 46, at + 46 + nameLength), file.name);
    const local = zip.readUInt32LE(at + 42);
    assert.strictEqual(zip.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    assert.strictEqual(zip.toString('utf8', start, start + zip.readUInt32LE(local + 18)), file.bytes.toString());
    assert.strictEqual(zip.readUInt32LE(local + 14), CB.exporter.crc32(file.bytes));
    at += 46 + nameLength;
  });
  assert.strictEqual(CB.exporter.crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('the offline list covers every file the page loads', function () {
  const root = path.join(__dirname, '..');
  const worker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const wanted = Array.from(page.matchAll(/(?:src|href)="([^"#]+)"/g), function (m) { return m[1]; })
    .concat(['js/qr-reader.worker.js', 'vendor/zxing-reader.js']);
  wanted.forEach(function (file) {
    assert(fs.existsSync(path.join(root, file)), 'missing ' + file);
    assert(worker.includes("'" + file + "'"), 'sw.js misses ' + file);
  });
});

(async function () {
  let failed = 0;
  for (const item of tests) {
    try { await item[1](); }
    catch (err) { failed += 1; console.error('FAIL  ' + item[0] + ' — ' + err.message); }
  }
  console.log((tests.length - failed) + ' passed' + (failed ? ', ' + failed + ' failed' : ''));
  process.exit(failed ? 1 : 0);
})();
