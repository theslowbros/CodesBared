(function (global) {
  'use strict';

  const CB = global.CodesBared;
  const qr = CB.engines.qr;
  const $ = function (id) { return document.getElementById(id); };
  const all = function (selector, root) { return Array.from((root || document).querySelectorAll(selector)); };

  function el(tag, props, children) {
    const node = Object.assign(document.createElement(tag), props || {});
    (children || []).forEach(function (child) { node.append(child); });
    return node;
  }

  // ---- State ---------------------------------------------------------------

  const SIZE_DEFAULTS = {
    '2d': { px: 1024, mm: 40, in: 1.5 },
    '1d': { px: 240, mm: 25, in: 1 }
  };
  const SIZE_PRESETS = {
    '2d': { px: [256, 512, 1024, 2048], mm: [20, 40, 80, 150], in: [1, 1.5, 3, 6] },
    '1d': { px: [120, 240, 480, 960], mm: [15, 25, 40, 60], in: [0.5, 1, 1.5, 2.5] }
  };
  const UNITS = ['px', 'mm', 'in'];
  const DPIS = [150, 300, 600];

  function freshState() {
    return {
      format: 'qr',
      kind: 'url',
      fields: {},
      texts: {},
      design: CB.design.defaults(),
      sizes: JSON.parse(JSON.stringify(SIZE_DEFAULTS)),
      unit: 'px',
      dpi: 300,
      quiet: { '2d': null, '1d': null }
    };
  }

  // Accepts anything storage may hold and returns a complete, safe state.
  function restoreState(saved) {
    const state = freshState();
    if (!saved || typeof saved !== 'object') return state;
    if (CB.formats.byId[saved.format]) state.format = saved.format;
    if (saved.kind) state.kind = CB.payloads.kindOf(saved.kind).id;
    CB.payloads.KINDS.forEach(function (kind) {
      const from = saved.fields && saved.fields[kind.id];
      if (!from || typeof from !== 'object') return;
      const to = state.fields[kind.id] = {};
      kind.fields.forEach(function (field) {
        const value = from[field.id];
        if (field.type === 'checkbox') to[field.id] = value === true;
        else if (typeof value === 'string') to[field.id] = value;
      });
    });
    const texts = saved.texts || {};
    Object.keys(texts).forEach(function (id) {
      if (CB.formats.byId[id] && typeof texts[id] === 'string') state.texts[id] = texts[id];
    });
    if (typeof saved.text === 'string' && saved.text) state.texts[state.format] = saved.text;
    state.design = CB.design.clean(saved.design);
    if (UNITS.indexOf(saved.unit) !== -1) state.unit = saved.unit;
    if (DPIS.indexOf(saved.dpi) !== -1) state.dpi = saved.dpi;
    ['2d', '1d'].forEach(function (kind) {
      UNITS.forEach(function (unit) {
        const n = saved.sizes && saved.sizes[kind] && Number(saved.sizes[kind][unit]);
        if (n > 0 && isFinite(n)) state.sizes[kind][unit] = n;
      });
      const quiet = saved.quiet && saved.quiet[kind];
      if (typeof quiet === 'number' && quiet >= 0 && quiet <= 20) state.quiet[kind] = quiet;
    });
    return state;
  }

  let state = freshState();
  let eyeSlot = 'all';
  let category = 'qr';
  let output = null;      // the finished code on screen, or null
  let renderGen = 0;
  let renderTimer = null;
  let finishedGen = 0;    // last generation drawn, with or without output
  let checking = Promise.resolve(null);
  let checkAbort = null;
  let saveTimer = null;

  function format() { return CB.formats.get(state.format); }
  function isQr() { return format().engine === 'qr'; }
  function fieldsOf(kind) {
    if (!state.fields[kind]) {
      state.fields[kind] = {};
      CB.payloads.kindOf(kind).fields.forEach(function (field) {
        if (field.value) state.fields[kind][field.id] = field.value;
      });
    }
    return state.fields[kind];
  }

  function snapshot() {
    const texts = {};
    Object.keys(state.texts).forEach(function (id) {
      if (!/^\s*WIFI:/i.test(state.texts[id])) texts[id] = state.texts[id];
    });
    return Object.assign({}, state, { texts: texts, fields: CB.persist.withoutSecrets(state.fields) });
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { CB.persist.save(snapshot()); }, 400);
  }

  function changed() {
    scheduleSave();
    scheduleRender();
  }

  // ---- Content -------------------------------------------------------------

  // What would be encoded right now: { text } or { empty } or { message, field }.
  function content() {
    if (isQr()) {
      const fields = fieldsOf(state.kind);
      const check = CB.payloads.validate(state.kind, fields);
      return check.ok ? { text: CB.payloads.build(state.kind, fields) } : check;
    }
    const raw = state.texts[state.format] || '';
    const check = CB.formats.validate(state.format, raw);
    if (!check.ok) return Object.assign({ field: 'text' }, check);
    return { text: CB.formats.tidy(state.format, raw) };
  }

  function drawField(spec, value, onInput) {
    const id = 'field-' + spec.id;
    let input;
    if (spec.type === 'checkbox') {
      input = el('input', { type: 'checkbox', id: id, checked: !!value });
      input.addEventListener('change', function () { onInput(input.checked); });
      return el('label', { className: 'field check' }, [input, spec.label]);
    }
    if (spec.type === 'select') {
      input = el('select', { id: id }, spec.options.map(function (option) {
        return el('option', { value: option[0], textContent: option[1] });
      }));
    } else if (spec.type === 'textarea') {
      input = el('textarea', { id: id, rows: spec.rows || 3 });
    } else {
      input = el('input', { id: id, type: spec.type === 'url' ? 'text' : (spec.type || 'text') });
      if (spec.type === 'url') input.inputMode = 'url';
    }
    if (spec.placeholder) input.placeholder = spec.placeholder;
    input.spellcheck = spec.type === 'textarea' && isQr();
    input.autocapitalize = 'off';
    input.value = value == null ? (spec.value || '') : value;
    input.addEventListener(spec.type === 'select' ? 'change' : 'input', function () { onInput(input.value); });
    const parts = [el('span', { textContent: spec.label }), input];
    if (spec.hint) parts.push(el('span', { className: 'hint', textContent: spec.hint }));
    return el('label', { className: 'field' + (spec.half ? ' half' : '') }, parts);
  }

  function paintForm() {
    const form = $('contentForm');
    form.textContent = '';
    if (isQr()) {
      const fields = fieldsOf(state.kind);
      CB.payloads.kindOf(state.kind).fields.forEach(function (spec) {
        form.append(drawField(spec, fields[spec.id], function (value) {
          fields[spec.id] = value;
          paintContentState();
          changed();
        }));
      });
      paintContentState();
      return;
    }
    const current = format();
    form.append(drawField({
      id: 'text', label: current.label, type: 'textarea', rows: current.id === 'swissqrcode' ? 8 : 2,
      placeholder: current.placeholder
    }, state.texts[state.format], function (value) {
      state.texts[state.format] = value;
      paintContentState();
      changed();
    }));
    paintContentState();
  }

  function paintContentState() {
    const now = content();
    const message = $('contentMsg');
    const password = $('field-password');
    if (password) password.closest('.field').hidden = fieldsOf('wifi').security === 'nopass';
    message.classList.toggle('error', !!now.message);
    if (now.message) message.textContent = now.message;
    else if (now.empty) message.textContent = isQr() ? '' : format().hint.charAt(0).toUpperCase() + format().hint.slice(1) + '.';
    else if (isQr()) message.textContent = CB.payloads.describe(state.kind, fieldsOf(state.kind));
    else message.textContent = '';
    all('[id^="field-"]').forEach(function (input) {
      if (now.message && input.id === 'field-' + now.field) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    });
  }

  function paintKinds() {
    const box = $('kindBtns');
    box.hidden = !isQr();
    box.textContent = '';
    CB.payloads.KINDS.forEach(function (kind) {
      const btn = el('button', { type: 'button', textContent: kind.label });
      btn.dataset.kind = kind.id;
      btn.setAttribute('aria-pressed', String(kind.id === state.kind));
      btn.addEventListener('click', function () {
        state.kind = kind.id;
        paintKinds();
        paintForm();
        changed();
        const kept = box.querySelector('[data-kind="' + kind.id + '"]');
        if (kept) kept.focus();
      });
      box.append(btn);
    });
  }

  $('contentForm').addEventListener('submit', function (event) { event.preventDefault(); });
  $('exampleBtn').addEventListener('click', function () {
    if (isQr()) state.fields[state.kind] = CB.payloads.example(state.kind).fields;
    else state.texts[state.format] = CB.formats.random(state.format);
    paintForm();
    changed();
  });

  // ---- Format picker -------------------------------------------------------

  function selectFormat(id) {
    const before = content();
    const typed = isQr() && (state.kind === 'url' || state.kind === 'text')
      ? fieldsOf(state.kind).value : state.texts[state.format];
    state.format = id;
    category = format().group;
    // Carry the text over when it also works in the new format.
    if (!isQr() && !state.texts[id] && before.text && typed && CB.formats.validate(id, typed).ok) {
      state.texts[id] = typed;
    }
    paintFormat();
    changed();
  }

  function paintFormat() {
    paintPicker();
    paintKinds();
    paintForm();
    paintStyle();
    paintSize();
  }

  function paintPicker() {
    const query = $('formatFilter').value.trim();
    const cats = $('formatCats');
    cats.textContent = '';
    CB.formats.GROUPS.forEach(function (group) {
      const btn = el('button', { type: 'button', textContent: group.short, title: group.label });
      btn.dataset.group = group.id;
      btn.setAttribute('aria-pressed', String(!query && group.id === category));
      btn.addEventListener('click', function () {
        $('formatFilter').value = '';
        category = group.id;
        if (format().group === group.id) paintPicker();
        else selectFormat(CB.formats.list.filter(function (item) { return item.group === group.id; })[0].id);
        cats.querySelector('[data-group="' + group.id + '"]').focus();
      });
      cats.append(btn);
    });
    $('formatBrowse').hidden = !query && category === 'qr';
    $('formatAbout').textContent = CB.formats.about(format());

    const chips = $('formatChips');
    chips.textContent = '';
    const list = query ? CB.formats.search(query)
      : CB.formats.list.filter(function (item) { return item.group === category; });
    if (!list.length) chips.append(el('p', { className: 'hint', textContent: 'No formats match “' + query + '”.' }));
    let group = null;
    list.forEach(function (item) {
      if (query && item.group !== group) {
        group = item.group;
        chips.append(el('div', {
          className: 'chip-group',
          textContent: CB.formats.GROUPS.filter(function (g) { return g.id === group; })[0].label
        }));
      }
      const chip = el('button', { type: 'button', textContent: CB.formats.displayName(item), title: item.label });
      chip.dataset.format = item.id;
      chip.setAttribute('aria-pressed', String(item.id === state.format));
      chip.addEventListener('click', function () {
        const top = chips.scrollTop;
        selectFormat(item.id);
        chips.scrollTop = top;
        const kept = chips.querySelector('[data-format="' + item.id + '"]');
        if (kept) kept.focus({ preventScroll: true });
      });
      chips.append(chip);
    });
  }

  $('formatFilter').addEventListener('input', paintPicker);

  // ---- Style controls ------------------------------------------------------
  // Controls name the design value they edit, e.g. data-slider="moduleScale".
  // "eye.*" reads and writes the selected corner marker, or all three.

  function read(key) {
    if (key.indexOf('eye.') !== 0) return state.design[key];
    return state.design.eyes[eyeSlot === 'all' ? 0 : eyeSlot][key.slice(4)];
  }

  function write(key, value) {
    if (key.indexOf('eye.') !== 0) { state.design[key] = value; return; }
    state.design.eyes.forEach(function (eye, i) {
      if (eyeSlot === 'all' || eyeSlot === i) eye[key.slice(4)] = value;
    });
  }

  function restyle() {
    paintStyle();
    changed();
  }

  function makeSlider(box, label, unit, min, max, onInput) {
    const range = el('input', { type: 'range', min: min, max: max, step: 1 });
    const num = el('input', { type: 'number', min: min, max: max, step: 1, inputMode: 'numeric' });
    range.setAttribute('aria-label', label);
    num.setAttribute('aria-label', label + ' value');
    const commit = function (raw) {
      const n = Math.round(Number(raw));
      if (raw === '' || !isFinite(n)) { num.value = range.value; return; }
      onInput(Math.max(min, Math.min(max, n)));
    };
    range.addEventListener('input', function () { commit(range.value); });
    num.addEventListener('change', function () { commit(num.value); });
    num.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); commit(num.value); }
    });
    box.className = 'slider';
    box.textContent = '';
    box.append(el('span', { textContent: label }), range,
      el('span', { className: 'num' }, [num, el('span', { textContent: unit })]));
    return function (value, newMax) {
      if (newMax) { range.max = newMax; num.max = newMax; max = newMax; }
      range.value = value;
      if (document.activeElement !== num || Number(num.value) !== value) num.value = Math.round(value);
    };
  }

  const LIMITS = {
    moduleR: [0, 100], moduleScale: [70, 150], moduleRot: [0, 360], gradientAngle: [0, 360], logoPct: [10, 22],
    'eye.eyeOuterR': [0, 100], 'eye.eyeInnerR': [0, 100], 'eye.eyeCenterR': [0, 100],
    'eye.eyeCenterScale': [70, 180], 'eye.eyeRing': [50, 160], 'eye.eyeRot': [0, 360]
  };
  const sliders = {};
  all('[data-slider]').forEach(function (box) {
    const key = box.dataset.slider;
    sliders[key] = makeSlider(box, box.dataset.label, box.dataset.unit, LIMITS[key][0], LIMITS[key][1], function (value) {
      write(key, value);
      if (key === 'eye.eyeOuterR' || key === 'eye.eyeInnerR') {
        if (read('eye.eyeBorder') !== 'hexagon') {
          write('eye.eyeBorder', qr.matchBorderPreset(read('eye.eyeOuterR'), read('eye.eyeInnerR')));
        }
      }
      if (key === 'eye.eyeCenterR') {
        const match = qr.matchCenterPreset(value);
        if (match) write('eye.eyeCenter', match);
      }
      restyle();
    });
  });

  const colors = {};
  all('[data-color]').forEach(function (box) {
    const key = box.dataset.color;
    const label = box.dataset.label;
    const picker = el('input', { type: 'color' });
    const text = el('input', { type: 'text', maxLength: 7, spellcheck: false });
    picker.setAttribute('aria-label', label + ' color');
    text.setAttribute('aria-label', label + ' color code');
    const swatch = el('div', { className: 'swatch' }, [picker, text]);
    box.append(el('span', { textContent: label }), swatch);
    const set = function (value) {
      write(key, value);
      restyle();
    };
    picker.addEventListener('input', function () { set(picker.value); });
    text.addEventListener('change', function () {
      const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text.value.trim());
      const hex = CB.colors.normalizeHex(short ? short.slice(1).map(function (c) { return c + c; }).join('') : text.value);
      if (hex) set(hex);
      else text.value = picker.value;
    });
    colors[key] = function (value, off) {
      const hex = value || state.design.inkModule || state.design.dark;
      picker.value = hex;
      text.value = hex;
      swatch.classList.toggle('off', !!off);
      picker.disabled = text.disabled = !!off;
    };
  });

  all('[data-check]').forEach(function (box) {
    box.addEventListener('change', function () {
      const key = box.dataset.check;
      state.design[key] = box.checked;
      if (box.checked && key === 'gradient') state.design.splitInk = false;
      if (box.checked && key === 'splitInk') state.design.gradient = false;
      restyle();
    });
  });

  function fillStamps(box) {
    qr.stamps.forEach(function (stamp) {
      const btn = el('button', { type: 'button', title: stamp.label, innerHTML: qr.stampIcon(stamp.id) });
      btn.dataset.value = stamp.id;
      btn.setAttribute('aria-label', stamp.label);
      box.append(btn);
    });
  }
  fillStamps($('moduleStamps'));
  fillStamps($('centerStamps'));

  function choose(key, value) {
    const design = state.design;
    const isStamp = qr.stamps.some(function (stamp) { return stamp.id === value; });
    if (key === 'module' && design.module === 'mix' && isStamp) {
      const mix = design.moduleMix;
      if (mix.indexOf(value) === -1) design.moduleMix = mix.concat([value]);
      else if (mix.length > 1) design.moduleMix = mix.filter(function (id) { return id !== value; });
      return;
    }
    write(key, value);
    if (key === 'module' && value === 'mix' && !design.moduleMix.length) design.moduleMix = qr.mixList({});
    if (key === 'eye.eyeBorder' && value !== 'hexagon') {
      const preset = qr.borderPreset(value);
      write('eye.eyeOuterR', preset.outer);
      write('eye.eyeInnerR', preset.inner);
    }
    if (key === 'eye.eyeCenter' && qr.isGeometricCenter(value)) write('eye.eyeCenterR', qr.centerPreset(value));
    if (value === 'custom' && !design.customShape) $('shapeInput').click();
  }

  all('[data-choice]').forEach(function (box) {
    box.setAttribute('role', 'group');
    box.addEventListener('click', function (event) {
      const btn = event.target.closest('button');
      if (!btn) return;
      choose(box.dataset.choice, btn.dataset.value);
      restyle();
    });
  });

  $('eyeSlots').addEventListener('click', function (event) {
    const btn = event.target.closest('button');
    if (!btn) return;
    eyeSlot = btn.dataset.slot === 'all' ? 'all' : Number(btn.dataset.slot);
    paintStyle();
  });

  function press(btn, on) { btn.setAttribute('aria-pressed', String(on)); }

  function inksInUse() {
    const design = state.design;
    const inks = [design.dark];
    if (!isQr()) return inks;
    if (design.gradient) inks.push(design.dark2);
    if (design.splitInk) {
      const base = design.inkModule || design.dark;
      inks[0] = base;
      if (design.module === 'mix') design.moduleMix.forEach(function (id) { inks.push(design.inkMix[id] || base); });
      design.eyes.forEach(function (eye) { inks.push(eye.inkBorder || base, eye.inkCenter || base); });
    }
    return inks;
  }

  function contrast() {
    if (state.design.transparent) return null;
    return Math.min.apply(null, inksInUse().map(function (ink) {
      return CB.colors.contrastRatio(ink, state.design.light);
    }));
  }

  function paintStyle() {
    const design = state.design;
    const onQr = isQr();
    $('presetWrap').hidden = !onQr;
    $('customize').hidden = !onQr;
    Object.keys(sliders).forEach(function (key) {
      if (key === 'logoPct') sliders[key](Math.min(design.logoPct, format().logoMax || 22), format().logoMax || 22);
      else sliders[key](read(key));
    });
    Object.keys(colors).forEach(function (key) {
      colors[key](read(key), key === 'light' && design.transparent);
    });
    all('[data-check]').forEach(function (box) { box.checked = design[box.dataset.check]; });
    all('[data-choice]').forEach(function (box) {
      const key = box.dataset.choice;
      const value = read(key);
      all('button', box).forEach(function (btn) {
        const id = btn.dataset.value;
        press(btn, id === value || (key === 'module' && value === 'mix' && design.moduleMix.indexOf(id) !== -1));
      });
    });
    all('button', $('eyeSlots')).forEach(function (btn) { press(btn, btn.dataset.slot === String(eyeSlot)); });
    const orient = qr.canOrient(design.module);
    const when = {
      mix: design.module === 'mix',
      custom: CB.usesCustomShape(design),
      smooth: design.module === 'smooth',
      orient: orient,
      turned: orient && design.moduleAim !== 'none',
      aim: orient && design.moduleAim === 'converge',
      geoCenter: qr.isGeometricCenter(read('eye.eyeCenter')),
      gradient: design.gradient,
      split: design.splitInk,
      mixInk: design.splitInk && design.module === 'mix'
    };
    all('[data-when]').forEach(function (node) { node.hidden = !when[node.dataset.when]; });
    $('aimDot').style.left = design.aimX + '%';
    $('aimDot').style.top = design.aimY + '%';
    paintMixInks();

    $('shapeThumb').hidden = !design.customShape;
    if (design.customShape) $('shapeThumb').src = design.customShape;
    $('shapeLabel').textContent = design.customShape ? 'Change shape' : 'Upload shape';

    const canLogo = !!format().logoMax;
    $('logoWrap').hidden = !canLogo;
    $('noLogo').hidden = canLogo || format().kind === '1d' || !design.logo;
    $('noLogo').textContent = format().label + ' can’t carry a logo and still scan, so yours is left out.';
    $('logoThumb').hidden = $('logoClear').hidden = $('logoSizeWrap').hidden = !design.logo;
    if (design.logo) $('logoThumb').src = design.logo;
    $('logoLabel').textContent = design.logo ? 'Change logo' : 'Add logo';

    const ratio = contrast();
    $('fixContrast').hidden = ratio == null || ratio >= CB.colors.SCAN_MIN;
    $('stage').classList.toggle('checkered', design.transparent);
    const match = CB.design.matchPreset(design);
    all('button', $('presets')).forEach(function (btn) { press(btn, btn.dataset.preset === match); });
  }

  function paintMixInks() {
    const box = $('mixInks');
    const design = state.design;
    const ids = design.module === 'mix' ? design.moduleMix : [];
    const key = ids.join();
    if (box.dataset.ids !== key) {
      box.dataset.ids = key;
      box.textContent = '';
      ids.forEach(function (id) {
        const input = el('input', { type: 'color' });
        input.dataset.ink = id;
        input.setAttribute('aria-label', id + ' color');
        input.addEventListener('input', function () { design.inkMix[id] = input.value; restyle(); });
        box.append(el('label', { innerHTML: qr.stampIcon(id) }, [input]));
      });
    }
    all('input', box).forEach(function (input) {
      input.value = design.inkMix[input.dataset.ink] || design.inkModule || design.dark;
    });
  }

  function paintPresets() {
    CB.design.PRESETS.forEach(function (preset) {
      const design = CB.design.clean(preset.design);
      const btn = el('button', { type: 'button' });
      btn.dataset.preset = preset.id;
      const img = el('img', { alt: '', width: 64, height: 64 });
      btn.append(img, preset.label);
      btn.addEventListener('click', function () {
        state.design = CB.design.applyPreset(state.design, preset.id);
        restyle();
      });
      $('presets').append(btn);
      // An <img> keeps each drawing's internal ids from clashing.
      CB.render(CB.formats.get('qr'), 'CB', design, { size: 128, quiet: 1 }).then(function (out) {
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(out.svg);
      });
    });
  }

  $('swapColors').addEventListener('click', function () {
    const design = state.design;
    const dark = design.dark;
    design.dark = design.light;
    design.light = dark;
    design.transparent = false;
    restyle();
  });

  $('fixContrast').addEventListener('click', function () {
    const design = state.design;
    const inks = inksInUse();
    const next = CB.colors.boostMany(inks, design.light);
    const swap = {};
    inks.forEach(function (ink, i) { swap[ink] = next.inks[i]; });
    const fix = function (ink) { return swap[ink] || ink; };
    design.light = next.light;
    design.dark = fix(design.dark);
    if (design.gradient) design.dark2 = fix(design.dark2);
    if (design.splitInk) {
      design.inkModule = fix(design.inkModule);
      Object.keys(design.inkMix).forEach(function (id) { design.inkMix[id] = fix(design.inkMix[id]); });
      design.eyes.forEach(function (eye) { eye.inkBorder = fix(eye.inkBorder); eye.inkCenter = fix(eye.inkCenter); });
    }
    restyle();
  });

  function bindImage(input, key, after) {
    input.addEventListener('change', function () {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      CB.logo.fromFile(file, 512).then(function (url) {
        state.design[key] = url;
        if (after) after();
        restyle();
      }).catch(function (err) { notify(err.message); });
    });
  }
  bindImage($('logoInput'), 'logo');
  bindImage($('shapeInput'), 'customShape', function () {
    if (!CB.usesCustomShape(state.design)) state.design.module = 'custom';
  });
  $('logoClear').addEventListener('click', function () {
    state.design.logo = null;
    restyle();
  });

  function aim(x, y) {
    state.design.aimX = Math.max(0, Math.min(100, x));
    state.design.aimY = Math.max(0, Math.min(100, y));
    restyle();
  }
  function aimAt(event) {
    const rect = $('aimPad').getBoundingClientRect();
    aim((event.clientX - rect.left) / rect.width * 100, (event.clientY - rect.top) / rect.height * 100);
  }
  $('aimPad').addEventListener('pointerdown', function (event) {
    $('aimPad').setPointerCapture(event.pointerId);
    aimAt(event);
  });
  $('aimPad').addEventListener('pointermove', function (event) {
    if ($('aimPad').hasPointerCapture(event.pointerId)) aimAt(event);
  });
  $('aimPad').addEventListener('keydown', function (event) {
    const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[event.key];
    if (!step) return;
    event.preventDefault();
    aim(state.design.aimX + step[0], state.design.aimY + step[1]);
  });
  $('aimCenter').addEventListener('click', function () { aim(50, 50); });

  // ---- Saved styles, links, reset ------------------------------------------

  function notify(message, action, onAction) {
    const box = $('notice');
    box.hidden = false;
    box.textContent = '';
    box.append(el('span', { textContent: message }));
    if (action) {
      const btn = el('button', { type: 'button', className: 'text-btn', textContent: action });
      btn.addEventListener('click', function () { box.hidden = true; onAction(); });
      box.append(btn);
    }
    const close = el('button', { type: 'button', className: 'text-btn', textContent: 'Close' });
    close.addEventListener('click', function () { box.hidden = true; });
    box.append(close);
  }

  function paintSaved() {
    const box = $('savedStyles');
    box.textContent = '';
    CB.design.savedStyles().forEach(function (item, i) {
      const use = el('button', { type: 'button', textContent: item.name, title: 'Use ' + item.name });
      const drop = el('button', { type: 'button', textContent: '×' });
      drop.setAttribute('aria-label', 'Delete ' + item.name);
      use.addEventListener('click', function () {
        state.design = CB.design.clean(item.design);
        restyle();
      });
      drop.addEventListener('click', function () {
        const list = CB.design.savedStyles();
        const removed = list.splice(i, 1)[0];
        CB.design.storeStyles(list);
        paintSaved();
        notify('Deleted “' + removed.name + '”.', 'Undo', function () {
          const back = CB.design.savedStyles();
          back.splice(i, 0, removed);
          CB.design.storeStyles(back);
          paintSaved();
        });
      });
      box.append(el('span', {}, [use, drop]));
    });
  }

  $('saveStyleBtn').addEventListener('click', function () {
    const form = $('saveStyleForm');
    form.hidden = !form.hidden;
    if (!form.hidden) $('styleName').focus();
  });
  $('saveStyleForm').addEventListener('submit', function (event) {
    event.preventDefault();
    const name = $('styleName').value.trim();
    if (!name) { $('styleName').focus(); return; }
    const list = CB.design.savedStyles().filter(function (item) { return item.name !== name; });
    list.push({ name: name, design: state.design });
    if (!CB.design.storeStyles(list)) {
      notify('This browser didn’t allow saving. Try a smaller logo, or leave private browsing.');
      return;
    }
    $('styleName').value = '';
    $('saveStyleForm').hidden = true;
    paintSaved();
  });

  $('copyLinkBtn').addEventListener('click', async function () {
    const link = location.href.split('#')[0] + CB.design.toLink(state.design, state.format);
    const extra = state.design.logo || state.design.customShape ? ' Your content and images aren’t in it.' : ' Your content isn’t in it.';
    try {
      await navigator.clipboard.writeText(link);
      notify('Style link copied.' + extra);
    } catch (err) {
      notify('Copy this link: ' + link);
    }
  });

  function openLink() {
    const shared = CB.design.fromLink(location.hash);
    if (!shared) return false;
    history.replaceState(null, '', location.pathname + location.search);
    const before = JSON.stringify({ design: state.design, format: state.format });
    state.design = Object.assign(shared.design, { logo: state.design.logo, customShape: state.design.customShape });
    if (shared.format) state.format = shared.format;
    category = format().group;
    notify('Style loaded from the link.', 'Undo', function () {
      Object.assign(state, JSON.parse(before));
      category = format().group;
      paintFormat();
      changed();
    });
    return true;
  }
  global.addEventListener('hashchange', function () {
    if (openLink()) { paintFormat(); changed(); }
  });

  $('resetBtn').addEventListener('click', function () {
    const before = state;
    state = freshState();
    eyeSlot = 'all';
    category = 'qr';
    $('formatFilter').value = '';
    paintFormat();
    changed();
    notify('Everything is back to the start. Saved styles are kept.', 'Undo', function () {
      state = before;
      category = format().group;
      paintFormat();
      changed();
    });
  });

  // ---- Size ----------------------------------------------------------------

  const setQuiet = makeSlider($('quietRow'), 'Empty border', '', 0, 20, function (value) {
    state.quiet[format().kind] = value;
    paintSize();
    changed();
  });

  function quiet() {
    const chosen = state.quiet[format().kind];
    return Math.min(chosen == null ? format().quietDefault : chosen, CB.formats.quietMax(format()));
  }

  function pixels() {
    return CB.exporter.toPixels(state.sizes[format().kind][state.unit], state.unit, state.dpi);
  }

  function paintSize() {
    const kind = format().kind;
    const input = $('sizeInput');
    $('sizeLabel').textContent = kind === '1d' ? 'Height' : 'Width';
    input.value = state.sizes[kind][state.unit];
    input.step = state.unit === 'in' ? 0.1 : 1;
    input.min = 0;
    $('unitSelect').value = state.unit;
    $('dpiSelect').value = state.dpi;
    $('dpiWrap').hidden = state.unit === 'px';
    const box = $('sizePresets');
    box.textContent = '';
    SIZE_PRESETS[kind][state.unit].forEach(function (value) {
      const btn = el('button', { type: 'button', textContent: value + ' ' + state.unit });
      press(btn, value === state.sizes[kind][state.unit]);
      btn.addEventListener('click', function () {
        state.sizes[kind][state.unit] = value;
        paintSize();
        changed();
      });
      box.append(btn);
    });
    setQuiet(quiet(), CB.formats.quietMax(format()));
  }

  function paintSizeNote() {
    const note = $('sizeNote');
    if (!output) { note.textContent = ''; return; }
    const w = output.canvas.width;
    const h = output.canvas.height;
    let text = 'PNG: ' + w + ' × ' + h + ' pixels';
    if (state.unit !== 'px') {
      const real = function (px) { return +(px / state.dpi * (state.unit === 'mm' ? 25.4 : 1)).toFixed(state.unit === 'mm' ? 1 : 2); };
      text += ', prints at ' + real(w) + ' × ' + real(h) + ' ' + state.unit;
    }
    note.textContent = text + '. SVG stays sharp at any size.';
  }

  $('sizeInput').addEventListener('input', function () {
    const value = Number($('sizeInput').value);
    if (!(value > 0)) return;
    state.sizes[format().kind][state.unit] = value;
    all('button', $('sizePresets')).forEach(function (btn) { press(btn, parseFloat(btn.textContent) === value); });
    changed();
  });
  // Leave the box showing the size that was really used.
  $('sizeInput').addEventListener('change', function () {
    const px = pixels();
    const per = state.unit === 'px' ? 1 : (state.unit === 'mm' ? 25.4 : 1) / state.dpi;
    const typed = state.sizes[format().kind][state.unit];
    if (Math.abs(px * per - typed) > per) state.sizes[format().kind][state.unit] = +(px * per).toFixed(2);
    paintSize();
    changed();
  });
  $('unitSelect').addEventListener('change', function () {
    state.unit = $('unitSelect').value;
    paintSize();
    changed();
  });
  $('dpiSelect').addEventListener('change', function () {
    state.dpi = Number($('dpiSelect').value);
    paintSize();
    changed();
  });

  // ---- Render and scan check -----------------------------------------------

  function scheduleRender() {
    renderGen += 1;
    const gen = renderGen;
    if (checkAbort) checkAbort.abort();
    checkAbort = null;
    checking = Promise.resolve(null);
    $('confirm').hidden = true;
    clearTimeout(renderTimer);
    renderTimer = setTimeout(function () { runRender(gen); }, 25);
  }

  // Downloads wait for the latest render, however many edits are pending.
  async function settled() {
    while (finishedGen !== renderGen) {
      await new Promise(function (resolve) { setTimeout(resolve, 20); });
    }
    return output;
  }

  async function runRender(gen) {
    const now = content();
    let next = null;
    let error = '';
    if (now.text) {
      try {
        const drawn = await CB.render(format(), now.text, state.design, { size: pixels(), quiet: quiet() });
        next = Object.assign(drawn, { gen: gen, text: now.text });
      } catch (err) {
        error = err.message || 'This couldn’t be drawn.';
      }
    }
    if (gen !== renderGen) return;
    output = next;
    finishedGen = gen;
    $('stage').classList.toggle('empty', !next);
    $('stageOutput').innerHTML = next ? next.svg : '';
    const svg = $('stageOutput').querySelector('svg');
    if (svg) {
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', format().label + ' preview');
    }
    $('downloadPng').disabled = $('downloadSvg').disabled = !next;
    $('copyImage').disabled = !next || !CB.exporter.canCopyImage();
    if (error) {
      $('contentMsg').textContent = error;
      $('contentMsg').classList.add('error');
    }
    paintSizeNote();
    paintBulk();
    if (next) startCheck(next);
    else showScan(null);
  }

  function showScan(result) {
    const box = $('scan');
    const titles = {
      busy: 'Testing the scan…',
      readable: 'Scans correctly',
      warning: 'Scans, but take care',
      unconfirmed: 'Our test couldn’t read this code',
      mismatch: 'This scans as something else',
      untested: 'Test this one with your own scanner',
      failed: 'The scan test isn’t available right now'
    };
    box.dataset.status = result ? result.status : '';
    $('scanTitle').textContent = result ? titles[result.status] : '';
    const notes = $('scanNotes');
    notes.textContent = '';
    ((result && result.notes) || []).forEach(function (note) { notes.append(el('li', { textContent: note })); });
    const more = $('scanMore');
    more.textContent = '';
    $('scanDetails').hidden = !(result && result.checks);
    if (!result || !result.checks) return;
    const ms = function (value) { return value < 1 ? 'under 1 ms' : Math.round(value) + ' ms'; };
    if (result.text != null) more.append(el('p', { textContent: 'Reads as: ' + result.text }));
    result.checks.forEach(function (check) {
      more.append(el('p', {
        textContent: check.mode.toUpperCase() + ': full size ' + (check.original ? 'read' : 'not read') + ' in ' +
          ms(check.timings.original.decodeMs) + ', smaller ' + (check.reduced ? 'read' : 'not read') + ' in ' +
          ms(check.timings.reduced.decodeMs) + '.'
      }));
    });
    more.append(el('p', { textContent: 'Tested on this device, not with a camera. Try a printed copy with a phone before a big print run.' }));
  }

  function checkOptions(out, mode, signal) {
    const current = format();
    return {
      canvas: out.canvas,
      svg: out.svg,
      mode: mode,
      expected: out.text,
      anyFormat: !isQr(),
      modulePx: out.modulePx,
      quiet: quiet(),
      quietMin: current.quietDefault,
      contrast: contrast(),
      inverted: !state.design.transparent && inksInUse().some(function (ink) {
        return CB.colors.isInverted(ink, state.design.light);
      }),
      transparent: state.design.transparent,
      signal: signal
    };
  }

  const SEVERITY = ['readable', 'warning', 'unconfirmed', 'mismatch'];

  function startCheck(out) {
    if (!format().scan) {
      showScan({ status: 'untested', notes: ['Browsers can’t read ' + format().label + ', so we can’t check it for you.'] });
      return;
    }
    const abort = new AbortController();
    checkAbort = abort;
    if ($('scan').dataset.status === '') showScan({ status: 'busy' });
    checking = (async function () {
      // Let quick edits settle before spending time on a decode.
      await new Promise(function (resolve) { setTimeout(resolve, 200); });
      if (abort.signal.aborted) return null;
      try {
        const checks = [];
        for (const mode of ['png', 'svg']) {
          checks.push(await CB.qrReadability.check(checkOptions(out, mode, abort.signal)));
        }
        if (abort.signal.aborted) return null;
        const worst = checks.reduce(function (a, b) {
          return SEVERITY.indexOf(b.status) > SEVERITY.indexOf(a.status) ? b : a;
        });
        const notes = worst.warnings.slice();
        if (worst.status === 'unconfirmed') {
          notes.unshift('Try a simpler style, more contrast, or a smaller logo. A phone may still read it.');
        }
        if (worst.status === 'mismatch') notes.unshift('It reads as: ' + worst.text);
        const result = { status: worst.status, notes: notes, text: worst.text, checks: checks };
        showScan(result);
        return result;
      } catch (err) {
        if (abort.signal.aborted) return null;
        showScan({ status: 'failed', notes: [err.message || 'Please try again.'] });
        return null;
      }
    })();
  }

  // ---- Downloads -----------------------------------------------------------

  async function exportCode(type) {
    const out = await settled();
    if (!out) return;
    const stem = CB.exporter.fileStem(format(), state.kind, fieldsOf(state.kind), out.text);
    if (type === 'svg') {
      const svg = CB.exporter.svgText(out.svg, out.canvas, state.unit, state.dpi);
      CB.exporter.save(stem + '.svg', new Blob([svg], { type: 'image/svg+xml' }));
    } else {
      CB.exporter.save(stem + '.png', await CB.exporter.pngBlob(out.canvas, state.unit, state.dpi));
    }
  }

  async function download(type) {
    try {
      const out = await settled();
      if (!out) return;
      const result = await Promise.race([checking, new Promise(function (resolve) { setTimeout(resolve, 3000, null); })]);
      if (out !== output) return download(type);
      if (result && (result.status === 'unconfirmed' || result.status === 'mismatch')) {
        $('confirmText').textContent = result.status === 'mismatch'
          ? 'This code scans as something else.' : 'This code may not scan.';
        $('confirmBtn').onclick = function () {
          $('confirm').hidden = true;
          exportCode(type).catch(function (err) { notify(err.message); });
        };
        $('confirm').hidden = false;
        $('confirmBtn').focus();
        return;
      }
      await exportCode(type);
    } catch (err) {
      notify(err.message || 'The download failed. Please try again.');
    }
  }
  $('downloadPng').addEventListener('click', function () { download('png'); });
  $('downloadSvg').addEventListener('click', function () { download('svg'); });
  $('copyImage').addEventListener('click', function () {
    if (!output) return;
    CB.exporter.copyImage(output.canvas).then(function () {
      $('copyImage').textContent = 'Copied';
      setTimeout(function () { $('copyImage').textContent = 'Copy'; }, 1500);
    }).catch(function () {
      notify('The browser blocked copying. Use Download PNG instead.');
    });
  });
  if (!CB.exporter.canCopyImage()) $('copyImage').hidden = true;

  // ---- Bulk ----------------------------------------------------------------

  const BULK_MAX = 1000;
  let bulkBusy = false;

  function paintBulk() {
    if (bulkBusy) return;
    const count = CB.exporter.bulkRows($('bulkInput').value).length;
    $('bulkRun').disabled = !count || count > BULK_MAX;
    $('bulkStatus').textContent = count > BULK_MAX
      ? 'That’s ' + count + ' lines. Do up to ' + BULK_MAX + ' at a time.'
      : (count ? count + (count === 1 ? ' code' : ' codes') + ' as ' + format().label + '.' : '');
  }

  // The same rules as the form: links get https://, everything else is as typed.
  function bulkText(raw) {
    if (!isQr()) {
      const check = CB.formats.validate(state.format, raw);
      if (!check.ok) throw new Error(check.message || 'Empty.');
      return CB.formats.tidy(state.format, raw);
    }
    const kind = state.kind === 'url' ? 'url' : 'text';
    const check = CB.payloads.validate(kind, { value: raw });
    if (!check.ok) throw new Error(check.message || 'Empty.');
    return CB.payloads.build(kind, { value: raw });
  }

  async function runBulk() {
    const rows = CB.exporter.bulkRows($('bulkInput').value);
    const type = $('bulkType').value;
    const current = format();
    const design = CB.design.clean(state.design);
    const options = { size: pixels(), quiet: quiet() };
    const unit = state.unit;
    const dpi = state.dpi;
    const files = [];
    const used = {};
    const problems = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      $('bulkStatus').textContent = 'Making ' + (i + 1) + ' of ' + rows.length + '…';
      try {
        const text = bulkText(row.content);
        const out = await CB.render(current, text, design, options);
        if (current.scan) {
          const read = await CB.qrReadability.quickRead(out.canvas, current.engine !== 'qr');
          if (!read || (current.engine === 'qr' && read.text !== text)) {
            problems.push('Line ' + row.line + ': made, but our test couldn’t read it.');
          }
        }
        const stem = CB.exporter.slug(row.name) || CB.exporter.fileStem(current, 'text', {}, text);
        const blob = type === 'svg'
          ? new Blob([CB.exporter.svgText(out.svg, out.canvas, unit, dpi)])
          : await CB.exporter.pngBlob(out.canvas, unit, dpi);
        files.push({
          name: CB.exporter.uniqueName(stem, used) + '.' + type,
          bytes: new Uint8Array(await blob.arrayBuffer())
        });
      } catch (err) {
        problems.push('Line ' + row.line + ': skipped. ' + (err.message || 'It couldn’t be made.'));
      }
    }
    if (files.length) CB.exporter.save('codes-' + current.id + '.zip', CB.exporter.zip(files));
    const status = $('bulkStatus');
    status.textContent = files.length
      ? 'Downloaded ' + files.length + ' of ' + rows.length + (rows.length === 1 ? ' code.' : ' codes.')
      : 'None of these lines could be made.';
    if (problems.length) {
      status.append(el('ul', {}, problems.slice(0, 20).map(function (text) { return el('li', { textContent: text }); })));
      if (problems.length > 20) status.append('…and ' + (problems.length - 20) + ' more.');
    }
  }

  $('bulkInput').addEventListener('input', paintBulk);
  $('bulkFile').addEventListener('change', function () {
    const file = $('bulkFile').files[0];
    $('bulkFile').value = '';
    if (!file) return;
    file.text().then(function (text) {
      $('bulkInput').value = text;
      paintBulk();
    });
  });
  $('bulkRun').addEventListener('click', async function () {
    if (bulkBusy) return;
    bulkBusy = true;
    $('bulkRun').disabled = true;
    try { await runBulk(); }
    catch (err) { $('bulkStatus').textContent = err.message || 'Something went wrong. Please try again.'; }
    bulkBusy = false;
    $('bulkRun').disabled = false;
  });

  // ---- Start ---------------------------------------------------------------

  state = restoreState(CB.persist.load());
  category = format().group;
  openLink();
  paintPresets();
  paintSaved();
  paintFormat();
  changed();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* the page still works online */ });
  }
})(window);
