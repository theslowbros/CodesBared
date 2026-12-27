(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};
  CB.engines = CB.engines || {};

  const MM_TO_PT = 72 / 25.4;

  function errorMessage(err) {
    if (!err) return 'This couldn’t be encoded.';
    const text = typeof err === 'string' ? err : (err.message || String(err));
    // "bwipp.ean13badLength#4907: EAN-13 must be…" → "EAN-13 must be…"
    return text.replace(/^(?:Error:\s*)?bwipp\.\w+(?:#\d+)?:\s*/, '');
  }

  function buildOptions(format, text, state) {
    const colors = CB.colors;
    const spec = CB.formats.spec(format, text, !!state.logoDataUrl);
    const opts = Object.assign({
      bcid: spec.bcid,
      text: spec.text,
      barcolor: colors.hexForBwip(state.dark),
      padding: state.quiet,
      scale: 1
    }, spec.options);
    if (!state.transparent && state.light) opts.backgroundcolor = colors.hexForBwip(state.light);
    if (format.kind === '1d' || format.includeText) {
      opts.includetext = true;
      opts.textxalign = 'center';
      opts.textcolor = colors.hexForBwip(state.dark);
      opts.height = 17;
    }
    return opts;
  }

  // bwip-js writes scaled padding back into the options it is given, so an
  // object used twice gets a second quiet zone. Always hand it a copy.
  function draw(opts) {
    const canvas = document.createElement('canvas');
    bwipjs.toCanvas(canvas, Object.assign({}, opts));
    return canvas;
  }

  // As wide as the bitmap. A few stacked codes are a little taller or shorter
  // as an SVG, so the height follows the drawing's own proportions.
  function drawSvg(opts, width) {
    const svg = bwipjs.toSVG(Object.assign({}, opts));
    const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    return sizeSvg(svg, width, +(width * box[2] / box[1]).toFixed(2));
  }

  // Every bar must be a whole number of pixels wide. Resizing a finished
  // bitmap makes some bars wider than others, which scanners notice. So pick a
  // whole-number scale and, for 1D codes, reach the asked-for height by making
  // the bars taller instead.
  function fit(opts, size, kind) {
    const base = draw(opts);
    if (kind !== '1d') {
      const scale = Math.max(1, Math.floor(size / Math.max(base.width, base.height)));
      return Object.assign({}, opts, { scale: scale });
    }
    const natural = opts.height;
    const overhead = base.height - natural * MM_TO_PT;
    let scale = Math.max(1, Math.round(size / base.height));
    let height = natural;
    for (; scale >= 1; scale--) {
      height = (size / scale - overhead) / MM_TO_PT;
      if (height >= 5 || scale === 1) break;
      // Going slightly over the height beats one-pixel bars.
      if (scale === 2 && (overhead + 5 * MM_TO_PT) * 2 <= size * 1.15) { height = 5; break; }
    }
    return Object.assign({}, opts, { scale: Math.max(1, scale), height: Math.max(3, height) });
  }

  function sizeSvg(svg, width, height) {
    return String(svg).replace(/<svg\b([^>]*)>/, function (match, attrs) {
      attrs = String(attrs).replace(/\s(?:width|height)="[^"]*"/g, '');
      return '<svg width="' + width + '" height="' + height + '"' + attrs + '>';
    });
  }

  CB.engines.bwip = {
    available: function () {
      return typeof bwipjs !== 'undefined';
    },
    errorMessage: errorMessage,
    sizeSvg: sizeSvg,
    render: function (format, text, state) {
      if (typeof bwipjs === 'undefined') throw new Error('bwip-js is not loaded');
      try {
        let opts = fit(buildOptions(format, text, state), state.size, format.kind);
        let canvas = draw(opts);
        // Some symbols have a fixed height and ignore the option. Take the
        // nearest scale rather than shrinking the bars to a single pixel.
        if (format.kind === '1d' && canvas.height > state.size * 1.1 && opts.scale > 1) {
          opts = Object.assign({}, opts, { scale: Math.max(1, Math.round(opts.scale * state.size / canvas.height)) });
          canvas = draw(opts);
        }
        return {
          canvas: canvas,
          svg: drawSvg(opts, canvas.width),
          modulePx: opts.scale,
          extraStatus: format.label
        };
      } catch (err) {
        throw new Error(errorMessage(err));
      }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
