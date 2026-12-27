(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};
  const PER_INCH = { mm: 25.4, in: 1 };
  const MAX_PX = 4096;
  const MIN_PX = 50;

  // Size as typed → pixels. Print units go through the chosen resolution.
  function toPixels(value, unit, dpi) {
    const n = Number(value) || 0;
    const px = PER_INCH[unit] ? n / PER_INCH[unit] * dpi : n;
    return Math.max(MIN_PX, Math.min(MAX_PX, Math.round(px)));
  }

  let table = null;
  function crc32(bytes) {
    if (!table) {
      table = [];
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  // Adds a pHYs chunk after IHDR so print software uses the right real size.
  function pngWithDpi(bytes, dpi) {
    const chunk = new Uint8Array(21);
    const view = new DataView(chunk.buffer);
    const perMeter = Math.round(dpi / 0.0254);
    view.setUint32(0, 9);
    chunk.set([112, 72, 89, 115], 4);
    view.setUint32(8, perMeter);
    view.setUint32(12, perMeter);
    chunk[16] = 1;
    view.setUint32(17, crc32(chunk.subarray(4, 17)));
    const out = new Uint8Array(bytes.length + 21);
    out.set(bytes.subarray(0, 33));
    out.set(chunk, 33);
    out.set(bytes.subarray(33), 54);
    return out;
  }

  function canvasBlob(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error('This size is too large for the browser. Try a smaller one.'));
      }, 'image/png');
    });
  }

  async function pngBlob(canvas, unit, dpi) {
    const blob = await canvasBlob(canvas);
    if (!PER_INCH[unit]) return blob;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return new Blob([pngWithDpi(bytes, dpi)], { type: 'image/png' });
  }

  function svgText(svg, canvas, unit, dpi) {
    let out = svg;
    if (PER_INCH[unit]) {
      const real = function (px) { return String(+(px / dpi * PER_INCH[unit]).toFixed(3)) + unit; };
      const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
      const height = box ? canvas.width * box[2] / box[1] : canvas.height;
      out = CB.engines.bwip.sizeSvg(svg, real(canvas.width), real(height));
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + out;
  }

  function slug(text) {
    return String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/^[a-z]+:\/\/(?:www\.)?/i, '').replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '').toLowerCase();
  }

  // Names the file after its content. Wi-Fi uses only the network name.
  function fileStem(format, kind, fields, text) {
    const f = fields || {};
    let label = text;
    let prefix = format.id;
    if (format.engine === 'qr') {
      prefix = kind === 'text' || kind === 'url' ? 'qr' : kind;
      label = {
        wifi: f.ssid, email: f.address, phone: f.number, sms: f.number, geo: f.lat + ' ' + f.lon,
        vcard: [f.firstName, f.lastName].filter(Boolean).join(' ') || f.org
      }[kind] || text;
      if (/^WIFI:/i.test(label)) label = '';
    }
    return [prefix, slug(label)].filter(Boolean).join('-');
  }

  function save(name, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = name;
    link.href = url;
    link.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  function canCopyImage() {
    return !!(global.isSecureContext && navigator.clipboard && navigator.clipboard.write && global.ClipboardItem);
  }

  function copyImage(canvas) {
    // Passing the promise keeps Safari's user-gesture rule satisfied.
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasBlob(canvas) })]);
  }

  // Stored (uncompressed) ZIP. PNGs are already compressed.
  function zip(files) {
    const encoder = new TextEncoder();
    const parts = [];
    const index = [];
    let offset = 0;
    files.forEach(function (file) {
      const name = encoder.encode(file.name);
      const crc = crc32(file.bytes);
      const head = function (length, signature) {
        const bytes = new Uint8Array(length + name.length);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, signature, true);
        // Version, flags (UTF-8 names), method, time, date, crc, sizes, name.
        const at = length === 46 ? 6 : 4;
        if (length === 46) view.setUint16(4, 20, true);
        view.setUint16(at, 20, true);
        view.setUint16(at + 2, 0x0800, true);
        view.setUint16(at + 8, 0x21, true);
        view.setUint32(at + 10, crc, true);
        view.setUint32(at + 14, file.bytes.length, true);
        view.setUint32(at + 18, file.bytes.length, true);
        view.setUint16(at + 22, name.length, true);
        if (length === 46) view.setUint32(42, offset, true);
        bytes.set(name, length);
        return bytes;
      };
      const local = head(30, 0x04034b50);
      index.push(head(46, 0x02014b50));
      parts.push(local, file.bytes);
      offset += local.length + file.bytes.length;
    });
    const size = index.reduce(function (sum, item) { return sum + item.length; }, 0);
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, files.length, true);
    view.setUint16(10, files.length, true);
    view.setUint32(12, size, true);
    view.setUint32(16, offset, true);
    return new Blob(parts.concat(index, [end]), { type: 'application/zip' });
  }

  // RFC 4180 CSV: quoted cells may hold commas, quotes, and line breaks.
  function parseCsv(text) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const endRow = function () {
      row.push(cell);
      if (row.some(function (value) { return value.trim(); })) rows.push(row);
      row = [];
      cell = '';
    };
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (c === ',' || c === '\t') { row.push(cell); cell = ''; }
      else if (c === '\n') endRow();
      else if (c !== '\r') cell += c;
    }
    endRow();
    return rows;
  }

  // A header is optional. With one, columns may come in any order.
  function bulkRows(text) {
    const rows = parseCsv(text);
    if (!rows.length) return [];
    const head = rows[0].map(function (cell) { return cell.trim().toLowerCase(); });
    const find = function (names) {
      return head.findIndex(function (cell) { return names.indexOf(cell) !== -1; });
    };
    let content = find(['content', 'text', 'url', 'link', 'data', 'code', 'value']);
    let name = find(['name', 'filename', 'file name', 'file', 'label']);
    const hasHead = content !== -1;
    if (!hasHead) { content = 0; name = 1; }
    return rows.slice(hasHead ? 1 : 0).map(function (row, i) {
      return {
        line: i + 1 + (hasHead ? 1 : 0),
        content: (row[content] || '').trim(),
        name: name === -1 ? '' : (row[name] || '').trim()
      };
    });
  }

  function uniqueName(stem, used) {
    let name = stem || 'code';
    for (let n = 2; used[name]; n++) name = (stem || 'code') + '-' + n;
    used[name] = true;
    return name;
  }

  CB.exporter = {
    toPixels: toPixels,
    crc32: crc32,
    pngWithDpi: pngWithDpi,
    pngBlob: pngBlob,
    svgText: svgText,
    slug: slug,
    fileStem: fileStem,
    save: save,
    canCopyImage: canCopyImage,
    copyImage: copyImage,
    zip: zip,
    parseCsv: parseCsv,
    bulkRows: bulkRows,
    uniqueName: uniqueName
  };
})(typeof window !== 'undefined' ? window : globalThis);
