(function (global) {
  'use strict';

  // The look of a code, as one plain object: defaults, presets, cleaning
  // untrusted input (links, storage), and the saved-style list.
  const CB = global.CodesBared = global.CodesBared || {};
  const STYLES_KEY = 'codesbared:styles';
  const LINK_PREFIX = '#style=';
  const MAX_IMAGE = 300000;

  const COLORS = { dark: '#10131a', light: '#ffffff', dark2: '#0b6e4f' };
  // [min, max, default]
  const NUMBERS = {
    moduleR: [0, 100, 80], moduleScale: [70, 150, 100], moduleRot: [0, 360, 0],
    aimX: [0, 100, 50], aimY: [0, 100, 50], gradientAngle: [0, 360, 45], logoPct: [10, 22, 18]
  };
  const EYE_NUMBERS = {
    eyeOuterR: [0, 100, 0], eyeInnerR: [0, 100, 0], eyeCenterR: [0, 100, 0],
    eyeCenterScale: [70, 180, 100], eyeRing: [50, 160, 100], eyeRot: [0, 360, 0]
  };

  function number(value, range) {
    if (value == null || value === '' || !isFinite(Number(value))) return range[2];
    return Math.max(range[0], Math.min(range[1], Number(value)));
  }

  function oneOf(value, list, fallback) {
    return list.indexOf(value) === -1 ? fallback : value;
  }

  function hex(value, fallback) {
    return (typeof value === 'string' && CB.colors.normalizeHex(value)) || fallback;
  }

  function image(value) {
    return typeof value === 'string' && /^data:image\//.test(value) && value.length <= MAX_IMAGE ? value : null;
  }

  function cleanEye(src) {
    const from = src && typeof src === 'object' ? src : {};
    const modules = CB.engines.qr.modules.filter(function (id) { return id !== 'mix' && id !== 'smooth'; });
    const eye = {
      eyeBorder: oneOf(from.eyeBorder, ['square', 'rounded', 'circle', 'hexagon', ''], 'square'),
      eyeCenter: oneOf(from.eyeCenter, modules, 'square'),
      inkBorder: hex(from.inkBorder, ''),
      inkCenter: hex(from.inkCenter, '')
    };
    Object.keys(EYE_NUMBERS).forEach(function (key) { eye[key] = number(from[key], EYE_NUMBERS[key]); });
    return eye;
  }

  function clean(src) {
    const from = src && typeof src === 'object' ? src : {};
    const eyes = Array.isArray(from.eyes) && from.eyes.length === 3 ? from.eyes : [from.eye, from.eye, from.eye];
    const out = {
      dark: hex(from.dark, COLORS.dark),
      light: hex(from.light, COLORS.light),
      dark2: hex(from.dark2, COLORS.dark2),
      transparent: from.transparent === true,
      gradient: from.gradient === true && from.splitInk !== true,
      splitInk: from.splitInk === true,
      inkModule: hex(from.inkModule, ''),
      inkMix: CB.engines.qr.normalizeInkMap(from.inkMix),
      ec: oneOf(from.ec, ['auto', 'L', 'M', 'Q', 'H'], 'auto'),
      module: oneOf(from.module, CB.engines.qr.modules, 'square'),
      moduleMix: CB.engines.qr.normalizeMix(from.moduleMix),
      moduleAim: oneOf(from.moduleAim, ['none', 'rotate', 'converge'], 'none'),
      eyes: eyes.map(cleanEye),
      customShape: image(from.customShape),
      logo: image(from.logo)
    };
    Object.keys(NUMBERS).forEach(function (key) { out[key] = number(from[key], NUMBERS[key]); });
    return out;
  }

  const ROUND_EYE = { eyeBorder: 'rounded', eyeOuterR: 33, eyeInnerR: 28, eyeCenter: 'rounded', eyeCenterR: 37 };
  const CIRCLE_EYE = { eyeBorder: 'circle', eyeOuterR: 100, eyeInnerR: 100, eyeCenter: 'dots', eyeCenterR: 100 };

  const PRESETS = [
    { id: 'classic', label: 'Classic', design: {} },
    { id: 'soft', label: 'Soft', design: { module: 'smooth', moduleR: 100, eye: ROUND_EYE } },
    { id: 'dots', label: 'Dots', design: { module: 'dots', eye: CIRCLE_EYE } },
    { id: 'blocks', label: 'Blocks', design: { module: 'rounded', eye: ROUND_EYE, dark: '#1f2a5a' } },
    { id: 'ocean', label: 'Ocean', design: {
      module: 'smooth', moduleR: 100, eye: CIRCLE_EYE, dark: '#0b3c8c', dark2: '#075e54', gradient: true
    } },
    { id: 'berry', label: 'Berry', design: {
      module: 'dots', eye: ROUND_EYE, dark: '#5b1a8b', dark2: '#9c1246', gradient: true
    } },
    { id: 'hearts', label: 'Hearts', design: {
      module: 'hearts', moduleScale: 115, dark: '#9c1246',
      eye: { eyeBorder: 'rounded', eyeOuterR: 33, eyeInnerR: 28, eyeCenter: 'hearts' }
    } }
  ];

  // A preset replaces the look but keeps the person's own images.
  function applyPreset(current, id) {
    const preset = PRESETS.filter(function (item) { return item.id === id; })[0];
    if (!preset) return current;
    return clean(Object.assign({}, preset.design, {
      logo: current.logo, logoPct: current.logoPct, customShape: current.customShape, ec: current.ec
    }));
  }

  function look(design) {
    const copy = clean(design);
    delete copy.logo;
    delete copy.logoPct;
    delete copy.customShape;
    delete copy.ec;
    if (!copy.gradient) { delete copy.dark2; delete copy.gradientAngle; }
    if (copy.module !== 'mix') delete copy.moduleMix;
    return JSON.stringify(copy);
  }

  function matchPreset(design) {
    const mine = look(design);
    const found = PRESETS.filter(function (item) { return look(item.design) === mine; })[0];
    return found ? found.id : '';
  }

  // Links carry the look only. Content and uploaded images stay private.
  function toLink(design, format) {
    const data = clean(design);
    delete data.logo;
    delete data.customShape;
    const json = JSON.stringify({ f: format, d: data });
    return LINK_PREFIX + btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromLink(hash) {
    if (String(hash || '').indexOf(LINK_PREFIX) !== 0) return null;
    try {
      const json = atob(hash.slice(LINK_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'));
      const data = JSON.parse(json);
      return { design: clean(data.d), format: CB.formats.byId[data.f] ? data.f : null };
    } catch (err) {
      return null;
    }
  }

  function savedStyles() {
    try {
      const list = JSON.parse(localStorage.getItem(STYLES_KEY));
      return (Array.isArray(list) ? list : []).filter(function (item) {
        return item && typeof item.name === 'string';
      }).map(function (item) {
        return { name: item.name.slice(0, 40), design: clean(item.design) };
      });
    } catch (err) {
      return [];
    }
  }

  // Returns false when the browser won't store it (private mode, full).
  function storeStyles(list) {
    try {
      localStorage.setItem(STYLES_KEY, JSON.stringify(list));
      return true;
    } catch (err) {
      return false;
    }
  }

  // Settings written by the first version of the app.
  function fromV1(old) {
    const untouched = old.dark === '#10131a' && old.light === '#e7e6df';
    const eye = function (from) {
      return {
        eyeBorder: from.qrEyeBorder, eyeCenter: from.qrEyeCenter, eyeOuterR: from.qrEyeOuterR,
        eyeInnerR: from.qrEyeInnerR, eyeCenterR: from.qrEyeCenterR, eyeCenterScale: from.qrEyeCenterScale,
        eyeRing: from.qrEyeRing, eyeRot: from.qrEyeRot, inkBorder: from.qrInkBorder, inkCenter: from.qrInkCenter
      };
    };
    return clean({
      dark: old.dark, light: untouched ? COLORS.light : old.light, dark2: old.dark2, transparent: old.transparent,
      gradient: old.qrGradient, gradientAngle: old.qrGradientAngle, splitInk: old.qrSplitInk,
      inkModule: old.qrInkModule, inkMix: old.qrInkMix, module: old.qrModule, moduleMix: old.qrMix,
      moduleR: old.qrModuleR, moduleScale: old.qrModuleScale, moduleAim: old.qrOrient, moduleRot: old.qrModuleRot,
      aimX: old.qrAimX, aimY: old.qrAimY, customShape: old.qrDotCustom, logoPct: old.logoPct,
      eyes: Array.isArray(old.qrEyes) && old.qrEyes.length === 3
        ? old.qrEyes.map(function (item) { return eye(item || {}); })
        : [eye(old), eye(old), eye(old)]
    });
  }

  CB.design = {
    PRESETS: PRESETS,
    defaults: function () { return clean({}); },
    clean: clean,
    applyPreset: applyPreset,
    matchPreset: matchPreset,
    toLink: toLink,
    fromLink: fromLink,
    savedStyles: savedStyles,
    storeStyles: storeStyles,
    fromV1: fromV1
  };
})(typeof window !== 'undefined' ? window : globalThis);
