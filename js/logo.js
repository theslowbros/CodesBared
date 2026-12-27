(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};

  function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('That image couldn’t be opened.')); };
      img.src = src;
    });
  }

  function placement(width, height, pct) {
    const box = Math.min(width, height) * (pct / 100);
    return {
      box: box,
      pad: box * 0.1,
      radius: box * 0.12,
      x: (width - box) / 2,
      y: (height - box) / 2
    };
  }

  function drawOnCanvas(ctx, width, height, logoDataUrl, pct, lightColor) {
    const pos = placement(width, height, pct);
    return loadImage(logoDataUrl).then(function (img) {
      ctx.fillStyle = lightColor;
      roundedRect(ctx, pos.x - pos.pad, pos.y - pos.pad, pos.box + pos.pad * 2, pos.box + pos.pad * 2, pos.radius);
      ctx.fill();
      // Keep the logo's proportions, as the SVG export does.
      const iw = img.naturalWidth || 1;
      const ih = img.naturalHeight || 1;
      const scale = pos.box / Math.max(iw, ih);
      const w = iw * scale;
      const h = ih * scale;
      ctx.drawImage(img, pos.x + (pos.box - w) / 2, pos.y + (pos.box - h) / 2, w, h);
    });
  }

  function injectInSvg(svgString, logoDataUrl, pct, lightColor) {
    const match = /viewBox="0 0 ([0-9.]+) ([0-9.]+)"/.exec(svgString);
    const width = match ? parseFloat(match[1]) : 256;
    const height = match ? parseFloat(match[2]) : 256;
    const pos = placement(width, height, pct);
    const fx = function (n) { return n.toFixed(2); };
    const href = String(logoDataUrl).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const extra =
      '<rect x="' + fx(pos.x - pos.pad) + '" y="' + fx(pos.y - pos.pad) +
      '" width="' + fx(pos.box + pos.pad * 2) + '" height="' + fx(pos.box + pos.pad * 2) +
      '" rx="' + fx(pos.radius) + '" fill="' + lightColor + '"/>' +
      '<image x="' + fx(pos.x) + '" y="' + fx(pos.y) +
      '" width="' + fx(pos.box) + '" height="' + fx(pos.box) +
      '" preserveAspectRatio="xMidYMid meet" href="' + href + '"/>';
    const end = svgString.lastIndexOf('</svg>');
    return end === -1 ? svgString + extra : svgString.slice(0, end) + extra + svgString.slice(end);
  }

  // Shrinks big photos so SVG files and saved settings stay small.
  function fromFile(file, maxSide) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onerror = function () { reject(new Error('That file couldn’t be read.')); };
      reader.onload = function () { resolve(String(reader.result)); };
      reader.readAsDataURL(file);
    }).then(function (url) {
      if (!/^data:image\//.test(url)) throw new Error('Choose an image file.');
      return loadImage(url).then(function (img) {
        const side = Math.max(img.naturalWidth, img.naturalHeight);
        if (/^data:image\/svg/.test(url) ? url.length < 200000 : side <= maxSide && url.length < 200000) return url;
        const scale = Math.min(1, maxSide / (side || maxSide));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.naturalWidth || maxSide) * scale));
        canvas.height = Math.max(1, Math.round((img.naturalHeight || maxSide) * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
      });
    });
  }

  CB.logo = {
    loadImage: loadImage,
    fromFile: fromFile,
    drawOnCanvas: drawOnCanvas,
    injectInSvg: injectInSvg
  };
})(typeof window !== 'undefined' ? window : globalThis);
