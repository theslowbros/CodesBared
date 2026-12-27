(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};

  function loadSvg(svg, signal) {
    return new Promise(function (resolve, reject) {
      const image = new Image();
      let timer;
      function finish(error) {
        clearTimeout(timer);
        image.onload = image.onerror = null;
        if (signal) signal.removeEventListener('abort', cancel);
        if (error) { image.src = ''; reject(error); }
        else resolve(image);
      }
      function cancel() {
        const error = new Error('QR check cancelled.');
        error.name = 'AbortError';
        finish(error);
      }
      if (signal && signal.aborted) return cancel();
      if (signal) signal.addEventListener('abort', cancel, { once: true });
      image.onload = function () { finish(); };
      image.onerror = function () { finish(new Error('Could not read the SVG preview. Try checking PNG.')); };
      timer = setTimeout(function () { finish(new Error('SVG preview took too long to load.')); }, 15000);
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }

  function pixelsFrom(source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Image reading is unavailable in this browser.');
    // Alpha must be composited before decoding; transparent RGB is not visible ink.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  }

  // Compare exactly: never trim, case-fold, or normalize payload data.
  function matches(code, expected) {
    return !!code && code.text === expected;
  }

  // Large exports are checked at a phone-like size; more pixels add time, not
  // information.
  const MAX_SIDE = 1000;

  // `anyFormat` is for non-QR codes. Their readers add check digits or strip
  // brackets, so the decoded text is reported instead of compared.
  async function check(options) {
    const started = performance.now();
    const shrink = Math.min(1, MAX_SIDE / Math.max(options.canvas.width, options.canvas.height));
    const source = options.mode === 'svg' ? await loadSvg(options.svg, options.signal) : options.canvas;
    const width = Math.max(1, Math.round(options.canvas.width * shrink));
    const height = Math.max(1, Math.round(options.mode === 'svg'
      ? width * source.naturalHeight / source.naturalWidth : options.canvas.height * shrink));
    const readOptions = { signal: options.signal, detailed: true, anyFormat: !!options.anyFormat };
    const originalRead = await CB.qrReader.readImageData(pixelsFrom(source, width, height), readOptions);
    const original = originalRead.code;
    const base = {
      width: options.canvas.width, height: options.canvas.height, mode: options.mode, warnings: []
    };
    // Then a smaller copy, as if seen from further away. Bars much thinner than
    // 2.5 pixels would test our resizing, not the code, so barcodes stop there.
    const bar = options.modulePx * shrink;
    const smaller = options.anyFormat && bar ? Math.max(0.5, Math.min(1, 2.5 / bar)) : 0.5;
    const reducedRead = smaller === 1 ? originalRead : await CB.qrReader.readImageData(
      pixelsFrom(source, Math.max(1, Math.floor(width * smaller)), Math.max(1, Math.floor(height * smaller))), readOptions
    );
    const reduced = reducedRead.code;
    base.timings = {
      original: originalRead.timings, reduced: reducedRead.timings,
      totalMs: performance.now() - started
    };
    const good = function (code) { return options.anyFormat ? !!code : matches(code, options.expected); };
    base.text = (original || reduced || {}).text;
    base.original = good(original);
    base.reduced = good(reduced);
    if ((original && !base.original) || (reduced && !base.reduced && !base.original)) {
      return Object.assign(base, { status: 'mismatch' });
    }
    if (!base.original && base.reduced) base.warnings.push('It was read at a smaller size but not at full size. Try it with your phone.');
    if (base.original && !base.reduced) base.warnings.push('It wasn’t read at a smaller size. Use it larger, or simplify the style.');
    if (options.anyFormat && options.modulePx < 2) base.warnings.push('The thinnest bars are one pixel wide. Choose a larger size.');
    const quiet = options.quietMin != null ? options.quietMin : 4;
    if (options.quiet < quiet) base.warnings.push('Leave at least ' + quiet + ' modules of empty space around it.');
    if (options.contrast != null && options.contrast < CB.colors.SCAN_MIN) {
      base.warnings.push('The colors are too close. Use a darker code or a lighter background.');
    }
    if (options.inverted) base.warnings.push('Light codes on a dark background don’t scan on every device.');
    if (options.transparent) base.warnings.push('It was tested on white. Place it on a light, plain background.');
    return Object.assign(base, {
      status: !base.original && !base.reduced ? 'unconfirmed' : (base.warnings.length ? 'warning' : 'readable')
    });
  }

  // One read of a finished bitmap, for bulk exports.
  function quickRead(canvas, anyFormat) {
    const shrink = Math.min(1, MAX_SIDE / Math.max(canvas.width, canvas.height));
    return CB.qrReader.readImageData(
      pixelsFrom(canvas, Math.max(1, Math.round(canvas.width * shrink)), Math.max(1, Math.round(canvas.height * shrink))),
      { anyFormat: anyFormat }
    );
  }

  CB.qrReadability = { check: check, quickRead: quickRead, matches: matches };
})(typeof window !== 'undefined' ? window : globalThis);
