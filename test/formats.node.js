'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(rel) {
  const context = { console: console };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  const files = Array.isArray(rel) ? rel : [rel];
  files.forEach(function (file) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
  });
  return context.CodesBared;
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const CB = load(['js/colors.js', 'js/formats.js', 'js/payloads.js']);
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error('FAIL  ' + name + ' — ' + err.message);
  }
}

test('registry has unique ids', function () {
  const ids = CB.formats.list.map(function (f) { return f.id; });
  assert(ids.length === new Set(ids).size, 'duplicate format id');
  assert(ids.length >= 40, 'expected a broad format list, got ' + ids.length);
});

test('every format has a group, engine, and validator', function () {
  const groups = new Set(CB.formats.GROUPS.map(function (g) { return g.id; }));
  CB.formats.list.forEach(function (format) {
    assert(groups.has(format.group), format.id + ' has unknown group ' + format.group);
    assert(format.engine === 'qr' || format.engine === 'bwip', format.id + ' engine');
    if (format.engine === 'bwip') assert(format.bcid, format.id + ' missing bcid');
    assert(typeof format.validate === 'function', format.id + ' missing validate');
    assert(typeof format.hint === 'string' && format.hint, format.id + ' missing hint');
  });
});

test('QR accepts arbitrary text and is the default', function () {
  assert(CB.formats.get('missing').id === 'qr', 'default should be qr');
  assert(CB.formats.validate('qr', 'https://example.com').ok, 'url should encode');
  assert(!CB.formats.validate('qr', '   ').ok, 'blank should fail');
  assert(CB.formats.GROUPS[0].id === 'qr', 'QR category comes first');
  assert(CB.formats.get('qr').group === 'qr', 'standard QR lives in its own category');
  assert(CB.formats.list.filter(function (f) { return f.group === 'qr'; }).length === 1, 'QR category is only standard QR');
});

test('retail check-digit lengths', function () {
  assert(CB.formats.validate('ean13', '5901234123457').ok, 'ean13 13');
  assert(CB.formats.validate('ean13', '590123412345').ok, 'ean13 12');
  assert(!CB.formats.validate('ean13', '59012341234').ok, 'ean13 short');
  assert(CB.formats.validate('upca', '03600029145').ok, 'upca 11');
  assert(CB.formats.validate('itf14', '15400141288763').ok, 'itf14');
  assert(CB.formats.validate('isbn', '978-0-306-40615-7').ok, 'isbn hyphenated');
  assert(CB.formats.validate('ean14', '1234567890123').ok, 'ean14 bare');
  assert(CB.formats.validate('ean14', '(01)1234567890123').ok, 'ean14 AI');
  assert(CB.formats.get('ean14').normalize('1234567890123') === '(01)1234567890123', 'ean14 wrap');
  assert(CB.formats.get('sscc18').normalize('10614141234567890') === '(00)10614141234567890', 'sscc wrap');
});

test('linear charset rules', function () {
  assert(CB.formats.validate('code39', 'ABC-123').ok, 'code39');
  assert(!CB.formats.validate('code39', 'abc!').ok, 'code39 rejects bang');
  assert(CB.formats.validate('codabar', 'A123456A').ok, 'codabar');
  assert(!CB.formats.validate('codabar', '123456').ok, 'codabar needs start/stop');
  assert(CB.formats.validate('interleaved2of5', '123456').ok, 'itf even');
  assert(!CB.formats.validate('interleaved2of5', '12345').ok, 'itf odd');
});

test('pharmacode and postal ranges', function () {
  assert(CB.formats.validate('pharmacode', '117480').ok, 'pharmacode');
  assert(!CB.formats.validate('pharmacode', '1').ok, 'pharmacode too small');
  assert(CB.formats.validate('onecode', '01234567094987654321').ok, 'imb 20');
  assert(!CB.formats.validate('onecode', '12345').ok, 'imb short');
  assert(CB.formats.validate('postnet', '12345').ok, 'postnet zip');
});

test('every format has a sample payload', function () {
  CB.formats.list.forEach(function (format) {
    const payload = CB.formats.payload(format);
    assert(payload && String(payload).trim(), format.id + ' missing sample');
    const check = CB.formats.validate(format.id, payload);
    assert(check.ok, format.id + ' sample invalid: ' + (check.message || ''));
  });
});

test('search finds matrix and gs1 formats', function () {
  const dm = CB.formats.search('data matrix');
  assert(dm.some(function (f) { return f.id === 'datamatrix'; }), 'datamatrix search');
  const gs1 = CB.formats.search('gs1');
  assert(gs1.some(function (f) { return f.id === 'gs1-128'; }), 'gs1-128 search');
});

test('ITF-14 random is a fresh GTIN, not the sample carton', function () {
  const sample = CB.formats.sample('itf14');
  const seen = {};
  let different = 0;
  for (let i = 0; i < 8; i++) {
    const value = CB.formats.random('itf14');
    assert(/^\d{13,14}$/.test(value), 'itf14 random should be 13–14 digits, got ' + value);
    assert(value.indexOf('(01)') === -1, 'itf14 random must not use a GS1 AI prefix');
    seen[value] = true;
    if (value !== sample) different += 1;
  }
  assert(different > 0, 'itf14 random should not always be ' + sample);
  assert(Object.keys(seen).length > 1, 'itf14 random should vary');
});

test('Swiss QR random keeps SPC line breaks', function () {
  const value = CB.formats.random('swissqrcode');
  assert(value.indexOf('SPC') === 0, 'swiss random should start with SPC');
  assert(value.indexOf('\n') !== -1, 'swiss random must keep newlines');
  assert((value.match(/\n/g) || []).length >= 20, 'swiss random should be a multi-field SPC');
  assert(CB.formats.validate('swissqrcode', value).ok, 'swiss random should validate');
  const again = CB.formats.random('swissqrcode');
  assert(again !== value, 'swiss random should vary');
});

test('every format has an about blurb', function () {
  CB.formats.list.forEach(function (format) {
    const text = CB.formats.about(format);
    assert(text && text.length > 20, format.id + ' missing about text');
  });
  const swiss = CB.formats.about('swissqrcode');
  assert(/payment|invoice|IBAN/i.test(swiss), 'swiss about should mention payment data');
  const itf = CB.formats.about('itf14');
  assert(/carton|GTIN|shipping/i.test(itf), 'itf14 about should mention cartons/GTIN');
});

test('random payload is valid for every format', function () {
  CB.formats.list.forEach(function (format) {
    const value = CB.formats.random(format);
    assert(value && String(value).trim(), format.id + ' empty random');
    const encoded = format.normalize ? format.normalize(value) : value;
    const check = CB.formats.validate(format.id, encoded);
    assert(check.ok, format.id + ' random invalid: ' + (check.message || '') + ' → ' + String(value).slice(0, 60));
  });
});

test('QR payload builders cover Canva-style content types', function () {
  assert(CB.payloads.build('url', { value: 'example.com' }) === 'https://example.com', 'url prefix');
  assert(CB.payloads.build('wifi', { ssid: 'Cafe', password: 'p;a', security: 'WPA' }).indexOf('WIFI:T:WPA;S:Cafe;P:p\\;a;;') === 0, 'wifi');
  assert(CB.payloads.build('email', { address: 'a@b.com', subject: 'Hi' }) === 'mailto:a@b.com?subject=Hi', 'email');
  assert(CB.payloads.build('phone', { number: '+1 555 0100' }) === 'tel:+15550100', 'phone');
  assert(CB.payloads.detect('BEGIN:VCARD\nFN:Ada\nEND:VCARD') === 'vcard', 'vcard detect');
  assert(CB.payloads.parse('geo:51.5,-0.12').fields.lat === '51.5', 'geo parse');
  CB.payloads.KINDS.forEach(function (kind) {
    const sample = CB.payloads.example(kind.id);
    assert(sample.text && CB.payloads.validate(kind.id, sample.fields).ok, kind.id + ' example is valid');
  });
});

test('quiet zone converts across 2D and 1D', function () {
  assert(CB.formats.quietMax('qr') === 10, '2d max');
  assert(CB.formats.quietMax('code128') === 20, '1d max');
  assert(CB.formats.quietUnit('qr') === 'modules', '2d unit');
  assert(CB.formats.quietUnit('code128') === 'X', '1d unit');
  assert(CB.formats.convertQuiet(4, 'qr', 'datamatrix') === 4, 'same kind keeps modules');
  assert(CB.formats.convertQuiet(10, 'code128', 'code39') === 10, 'same kind keeps X');
  assert(CB.formats.convertQuiet(4, 'qr', 'code128') === 10, 'default 2d maps to default 1d');
  assert(CB.formats.convertQuiet(10, 'code128', 'qr') === 4, 'default 1d maps to default 2d');
  assert(CB.formats.convertQuiet(8, 'qr', 'code128') === 20, 'double 2d maps to max 1d');
  assert(CB.formats.convertQuiet(2, 'qr', 'code128') === 5, 'half 2d maps to half 1d');
  assert(CB.formats.convertQuiet(15, 'code128', 'qr') === 6, '1d 15 maps to 2d 6');
  assert(CB.formats.convertQuiet(20, 'code128', 'datamatrix') === 8, '1d max maps within 2d max');
  assert(CB.formats.convertQuiet(12, 'qr', 'qr') === 10, 'clamps to 2d max');
});

test('contrast helpers', function () {
  const ratio = CB.colors.contrastRatio('#10131a', '#e7e6df');
  assert(ratio >= 7, 'default theme should be solid, got ' + ratio);
  assert(CB.colors.normalizeHex('aabbcc') === '#aabbcc', 'hex normalize');
  assert(CB.colors.hexForBwip('#E7E6DF') === 'e7e6df', 'bwip hex');
  const boosted = CB.colors.boostContrast('#777777', '#888888');
  assert(CB.colors.contrastRatio(boosted.dark, boosted.light) >= 7, 'boost should reach 7:1');
  const ink = CB.colors.boostInk('#111111', '#eeeeee', '#cccccc', true);
  assert(ink.dark === '#111111', 'keep the strong code color');
  assert(CB.colors.contrastRatio(ink.dark2, ink.light) >= 7, 'fix the weak gradient end');
});

if (failed) {
  console.error(failed + ' failed, ' + passed + ' passed');
  process.exit(1);
}
console.log(passed + ' passed');
