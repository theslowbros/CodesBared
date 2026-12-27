(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};
  let shape = { url: null, image: null };

  function loadShape(url) {
    if (!url) return Promise.resolve(null);
    if (shape.url === url) return Promise.resolve(shape.image);
    return CB.logo.loadImage(url).catch(function () { return null; }).then(function (image) {
      shape = { url: url, image: image };
      return image;
    });
  }

  function usesCustomShape(design) {
    return design.module === 'custom' || design.eyes.some(function (eye) { return eye.eyeCenter === 'custom'; });
  }

  // Draws any format in a design. `size` is the longest side in pixels, or the
  // height for 1D codes. Used by the preview, downloads, and bulk export.
  async function render(format, text, design, options) {
    const canLogo = !!(design.logo && format.logoMax);
    const common = {
      size: options.size,
      quiet: options.quiet,
      dark: design.dark,
      light: design.light,
      transparent: design.transparent,
      logoDataUrl: canLogo ? design.logo : null
    };
    let out;
    if (format.engine === 'qr') {
      const custom = usesCustomShape(design) ? design.customShape : null;
      const image = await loadShape(custom);
      out = CB.engines.qr.render(text, Object.assign({}, design, common, {
        eyeMarks: design.eyes,
        moduleImage: image,
        moduleImageUrl: image ? custom : null,
        gradient: design.gradient ? { from: design.dark, to: design.dark2, angle: design.gradientAngle } : null
      }, design.eyes[0]));
    } else {
      out = CB.engines.bwip.render(format, text, common);
    }
    if (canLogo) {
      const pct = Math.min(design.logoPct, format.logoMax);
      await CB.logo.drawOnCanvas(out.canvas.getContext('2d'), out.canvas.width, out.canvas.height, design.logo, pct, design.light);
      out.svg = CB.logo.injectInSvg(out.svg, design.logo, pct, design.light);
    }
    return { canvas: out.canvas, svg: out.svg, modulePx: out.modulePx };
  }

  CB.render = render;
  CB.usesCustomShape = usesCustomShape;
})(typeof window !== 'undefined' ? window : globalThis);
