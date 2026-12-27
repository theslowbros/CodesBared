(function (global) {
  'use strict';

  const CB = global.CodesBared = global.CodesBared || {};

  // One entry per kind of QR content. The form is drawn from `fields`.
  const KINDS = [
    { id: 'url', label: 'Link', fields: [
      { id: 'value', label: 'Web address', placeholder: 'example.com', type: 'url', required: true }
    ] },
    { id: 'text', label: 'Text', fields: [
      { id: 'value', label: 'Text', placeholder: 'Anything you like', type: 'textarea', required: true }
    ] },
    { id: 'wifi', label: 'Wi-Fi', fields: [
      { id: 'ssid', label: 'Network name', placeholder: 'My network', required: true },
      { id: 'security', label: 'Security', type: 'select', value: 'WPA', options: [
        ['WPA', 'WPA / WPA2 / WPA3'], ['WEP', 'WEP (old routers)'], ['nopass', 'None (open network)']
      ] },
      { id: 'password', label: 'Password', placeholder: 'Network password', hint: 'Never saved. It is only inside the code you download.' },
      { id: 'hidden', label: 'Hidden network', type: 'checkbox' }
    ] },
    { id: 'vcard', label: 'Contact', fields: [
      { id: 'firstName', label: 'First name', half: true },
      { id: 'lastName', label: 'Last name', half: true },
      { id: 'phone', label: 'Phone', type: 'tel', placeholder: '+1 555 010 0000' },
      { id: 'email', label: 'Email', type: 'email', placeholder: 'name@example.com' },
      { id: 'org', label: 'Company', half: true },
      { id: 'title', label: 'Job title', half: true },
      { id: 'url', label: 'Website', type: 'url', placeholder: 'example.com' }
    ] },
    { id: 'email', label: 'Email', fields: [
      { id: 'address', label: 'Send to', type: 'email', placeholder: 'name@example.com', required: true },
      { id: 'subject', label: 'Subject' },
      { id: 'body', label: 'Message', type: 'textarea' }
    ] },
    { id: 'phone', label: 'Phone', fields: [
      { id: 'number', label: 'Phone number', type: 'tel', placeholder: '+1 555 010 0000', required: true }
    ] },
    { id: 'sms', label: 'SMS', fields: [
      { id: 'number', label: 'Send to', type: 'tel', placeholder: '+1 555 010 0000', required: true },
      { id: 'message', label: 'Message', type: 'textarea' }
    ] },
    { id: 'geo', label: 'Place', fields: [
      { id: 'lat', label: 'Latitude', placeholder: '51.5007', required: true, half: true },
      { id: 'lon', label: 'Longitude', placeholder: '-0.1246', required: true, half: true }
    ] }
  ];

  function kindOf(id) {
    return KINDS.filter(function (kind) { return kind.id === id; })[0] || KINDS[1];
  }

  function trimmed(fields, id) {
    return String(fields[id] == null ? '' : fields[id]).trim();
  }

  function escWifi(value) {
    return String(value || '').replace(/([\\;,:"])/g, '\\$1');
  }

  function escCard(value) {
    return String(value || '').replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  }

  function unescCard(value) {
    return String(value || '').replace(/\\([\\;,nN])/g, function (all, c) {
      return c === 'n' || c === 'N' ? '\n' : c;
    });
  }

  // Splits on an unescaped separator so "Lee\, Ann;Bo" gives two parts.
  function splitCard(value) {
    const parts = [''];
    (String(value || '').match(/\\.|[^]/g) || []).forEach(function (piece) {
      if (piece === ';') parts.push('');
      else parts[parts.length - 1] += piece;
    });
    return parts.map(unescCard);
  }

  function decode(value) {
    try { return decodeURIComponent(value); }
    catch (err) { return value; }
  }

  // "example.com:8080" and "localhost:3000" have a port, not a scheme.
  function withScheme(value) {
    if (!value) return '';
    if (/^(?:tel|sms|smsto|mailto|geo):/i.test(value)) return value;
    const hostPort = /^[^\/?#\s:]+:\d{1,5}(?:[\/?#]|$)/.test(value);
    if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !hostPort) return value;
    return 'https://' + value;
  }

  function telNumber(value) {
    return String(value || '').replace(/[\s().-]/g, '');
  }

  function build(kind, fields) {
    fields = fields || {};
    if (kind === 'url') return withScheme(trimmed(fields, 'value'));
    if (kind === 'wifi') {
      // Spaces can be part of a network name, so only reject a blank one.
      const ssid = String(fields.ssid || '');
      if (!ssid.trim()) return '';
      const type = fields.security || 'WPA';
      return 'WIFI:T:' + type + ';S:' + escWifi(ssid) + ';' +
        (type === 'nopass' ? '' : 'P:' + escWifi(fields.password) + ';') +
        (fields.hidden ? 'H:true;' : '') + ';';
    }
    if (kind === 'email') {
      const address = trimmed(fields, 'address');
      if (!address) return '';
      const q = [];
      if (fields.subject) q.push('subject=' + encodeURIComponent(fields.subject));
      if (fields.body) q.push('body=' + encodeURIComponent(fields.body));
      return 'mailto:' + address + (q.length ? '?' + q.join('&') : '');
    }
    if (kind === 'phone') {
      const number = telNumber(fields.number);
      return number ? 'tel:' + number : '';
    }
    if (kind === 'sms') {
      const number = telNumber(fields.number);
      if (!number) return '';
      const msg = trimmed(fields, 'message');
      return 'sms:' + number + (msg ? '?body=' + encodeURIComponent(msg) : '');
    }
    if (kind === 'vcard') {
      const first = trimmed(fields, 'firstName');
      const last = trimmed(fields, 'lastName');
      const org = trimmed(fields, 'org');
      const full = [first, last].filter(Boolean).join(' ') || trimmed(fields, 'name') || org;
      if (!full) return '';
      const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
      // N is required by vCard 3.0; some phones drop a contact without it.
      lines.push('N:' + escCard(last) + ';' + escCard(first || (last ? '' : full)) + ';;;');
      lines.push('FN:' + escCard(full));
      if (org) lines.push('ORG:' + escCard(org));
      if (trimmed(fields, 'title')) lines.push('TITLE:' + escCard(trimmed(fields, 'title')));
      if (trimmed(fields, 'phone')) lines.push('TEL:' + escCard(trimmed(fields, 'phone')));
      if (trimmed(fields, 'email')) lines.push('EMAIL:' + escCard(trimmed(fields, 'email')));
      if (trimmed(fields, 'url')) lines.push('URL:' + withScheme(trimmed(fields, 'url')));
      lines.push('END:VCARD');
      return lines.join('\r\n');
    }
    if (kind === 'geo') {
      const lat = trimmed(fields, 'lat');
      const lon = trimmed(fields, 'lon');
      return lat && lon ? 'geo:' + lat + ',' + lon : '';
    }
    return String(fields.value == null ? '' : fields.value).trim();
  }

  function bad(field, message) {
    return { ok: false, field: field, message: message };
  }

  // `empty` means nothing has been typed yet, so the form should stay quiet.
  function validate(kind, fields) {
    fields = fields || {};
    const spec = kindOf(kind);
    const typed = spec.fields.some(function (field) {
      return field.type !== 'select' && field.type !== 'checkbox' && trimmed(fields, field.id);
    });
    if (!typed) return { ok: false, empty: true, message: '' };
    for (let i = 0; i < spec.fields.length; i++) {
      const field = spec.fields[i];
      if (field.required && !trimmed(fields, field.id)) return bad(field.id, 'Add the ' + field.label.toLowerCase() + '.');
    }
    const email = /^[^\s@]+@[^\s@]+$/;
    const phone = /^[+*#]?[\d*#,;]{2,}$/;
    if (kind === 'url') {
      const value = trimmed(fields, 'value');
      if (/\s/.test(value)) return bad('value', 'Web addresses can’t contain spaces. Use Text for a sentence.');
    }
    if (kind === 'wifi' && fields.security !== 'nopass' && !fields.password) {
      return bad('password', 'Add the password, or set Security to None.');
    }
    if (kind === 'email' && !email.test(trimmed(fields, 'address'))) {
      return bad('address', 'That doesn’t look like an email address.');
    }
    if ((kind === 'phone' || kind === 'sms') && !phone.test(telNumber(fields.number))) {
      return bad('number', 'Use digits, with + and the country code if you can.');
    }
    if (kind === 'vcard') {
      if (!build(kind, fields)) return bad('firstName', 'Add a name or a company.');
      if (trimmed(fields, 'email') && !email.test(trimmed(fields, 'email'))) {
        return bad('email', 'That doesn’t look like an email address.');
      }
    }
    if (kind === 'geo') {
      const inRange = function (id, max) {
        const text = trimmed(fields, id);
        return /^-?\d+(\.\d+)?$/.test(text) && Math.abs(Number(text)) <= max;
      };
      if (!inRange('lat', 90)) return bad('lat', 'Latitude is a number from -90 to 90.');
      if (!inRange('lon', 180)) return bad('lon', 'Longitude is a number from -180 to 180.');
    }
    return { ok: true };
  }

  function detect(text) {
    const raw = String(text || '');
    if (/^WIFI:/i.test(raw)) return 'wifi';
    if (/^mailto:/i.test(raw)) return 'email';
    if (/^sms:/i.test(raw) || /^smsto:/i.test(raw)) return 'sms';
    if (/^tel:/i.test(raw)) return 'phone';
    if (/^BEGIN:VCARD/i.test(raw)) return 'vcard';
    if (/^geo:/i.test(raw)) return 'geo';
    if (/^https?:\/\//i.test(raw)) return 'url';
    return 'text';
  }

  function query(text) {
    const at = text.indexOf('?');
    const out = {};
    if (at === -1) return out;
    text.slice(at + 1).split('&').forEach(function (pair) {
      const eq = pair.indexOf('=');
      if (eq > 0) out[pair.slice(0, eq).toLowerCase()] = decode(pair.slice(eq + 1));
    });
    return out;
  }

  function parse(text) {
    const kind = detect(text);
    const raw = String(text || '');
    const fields = {};
    if (kind === 'wifi') {
      const body = raw.slice(5);
      const grab = function (key) {
        const match = body.match(new RegExp('(?:^|;)' + key + ':((?:[^\\\\;]|\\\\.)*)', 'i'));
        return match ? match[1].replace(/\\([\\;,:"])/g, '$1') : '';
      };
      fields.ssid = grab('S');
      fields.password = grab('P');
      const type = grab('T');
      fields.security = /^nopass$/i.test(type) ? 'nopass' : (/^WEP$/i.test(type) ? 'WEP' : 'WPA');
      fields.hidden = /^true$/i.test(grab('H'));
    } else if (kind === 'email') {
      const body = raw.replace(/^mailto:/i, '');
      const q = query(body);
      fields.address = decode(body.split('?')[0]);
      if (q.subject) fields.subject = q.subject;
      if (q.body) fields.body = q.body;
    } else if (kind === 'phone') {
      fields.number = raw.replace(/^tel:/i, '');
    } else if (kind === 'sms') {
      const body = raw.replace(/^sms(to)?:/i, '');
      fields.number = body.split('?')[0];
      fields.message = query(body).body || '';
    } else if (kind === 'vcard') {
      let full = '';
      raw.split(/\r?\n/).forEach(function (line) {
        const match = /^([A-Z]+)(?:;[^:]*)?:(.*)$/i.exec(line);
        if (!match) return;
        const key = match[1].toUpperCase();
        if (key === 'N') {
          const parts = splitCard(match[2]);
          fields.lastName = parts[0] || '';
          fields.firstName = parts[1] || '';
        }
        if (key === 'FN') full = unescCard(match[2]);
        if (key === 'ORG') fields.org = unescCard(match[2]);
        if (key === 'TITLE') fields.title = unescCard(match[2]);
        if (key === 'TEL') fields.phone = unescCard(match[2]);
        if (key === 'EMAIL') fields.email = unescCard(match[2]);
        if (key === 'URL') fields.url = match[2];
      });
      if (!fields.firstName && !fields.lastName && full) {
        const words = full.split(' ');
        fields.lastName = words.length > 1 ? words.pop() : '';
        fields.firstName = words.join(' ');
      }
    } else if (kind === 'geo') {
      const bits = raw.replace(/^geo:/i, '').split(/[,;?]/);
      fields.lat = bits[0] || '';
      fields.lon = bits[1] || '';
    } else {
      fields.value = raw;
    }
    return { kind: kind, fields: fields };
  }

  // Plain-language summary of what a phone will do with the code.
  function describe(kind, fields) {
    const text = build(kind, fields);
    if (!text) return '';
    if (kind === 'url') return 'Opens ' + text;
    if (kind === 'wifi') return 'Joins “' + fields.ssid + '”';
    if (kind === 'email') return 'Starts an email to ' + trimmed(fields, 'address');
    if (kind === 'phone') return 'Calls ' + trimmed(fields, 'number');
    if (kind === 'sms') return 'Starts a text to ' + trimmed(fields, 'number');
    if (kind === 'vcard') return 'Adds a contact';
    if (kind === 'geo') return 'Opens a map';
    return 'Shows this text';
  }

  const EXAMPLES = {
    url: { value: 'example.com/menu' },
    text: { value: 'Table 12 · Thanks for coming!' },
    wifi: { ssid: 'Café Guest', password: 'welcome-2024', security: 'WPA', hidden: false },
    email: { address: 'hello@example.com', subject: 'Hello', body: 'I have a question about…' },
    phone: { number: '+1 555 010 0000' },
    sms: { number: '+1 555 010 0000', message: 'Hi! I’d like to book a table.' },
    vcard: {
      firstName: 'Ada', lastName: 'Lovelace', phone: '+1 555 010 0000', email: 'ada@example.com',
      org: 'Analytical Engines', title: 'Programmer', url: 'example.com'
    },
    geo: { lat: '51.5007', lon: '-0.1246' }
  };

  function example(kind) {
    const id = kindOf(kind).id;
    const fields = Object.assign({}, EXAMPLES[id]);
    return { kind: id, fields: fields, text: build(id, fields) };
  }

  CB.payloads = {
    KINDS: KINDS,
    kindOf: kindOf,
    build: build,
    validate: validate,
    describe: describe,
    detect: detect,
    parse: parse,
    example: example
  };
})(typeof window !== 'undefined' ? window : globalThis);
