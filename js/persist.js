(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};
  const KEY = 'codesbared:v2';
  const OLD_KEY = 'codesbared:v1';

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch (err) { return null; }
  }

  // The first version stored Wi-Fi passwords inside `text`. Read it once for
  // its settings, then remove it.
  function loadOld() {
    const old = read(OLD_KEY);
    try { localStorage.removeItem(OLD_KEY); } catch (err) { /* storage is off */ }
    if (!old || typeof old !== 'object') return null;
    const parsed = CB.payloads.parse(old.text || '');
    const fields = {};
    if (old.format === 'qr' || !old.format) fields[parsed.kind] = parsed.fields;
    return {
      format: old.format,
      kind: parsed.kind,
      fields: fields,
      text: old.format && old.format !== 'qr' ? old.text : '',
      design: CB.design.fromV1(old)
    };
  }

  CB.persist = {
    load: function () { return read(KEY) || loadOld(); },
    save: function (state) {
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch (err) {
        /* quota / private mode */
      }
    },
    // Everything except secrets.
    withoutSecrets: function (fields) {
      const out = JSON.parse(JSON.stringify(fields || {}));
      if (out.wifi) delete out.wifi.password;
      if (out.text && /^\s*WIFI:/i.test(out.text.value || '')) delete out.text;
      return out;
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
