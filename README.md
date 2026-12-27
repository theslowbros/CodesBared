# CodesBared

A QR code and barcode generator that runs entirely in the browser. Nothing you type is sent anywhere, and there are no CDN or font requests: libraries live in `vendor/`.

Do not download `index.html` by itself from the repo viewer. The page needs the folders next to it.

## Open in the browser

This is a static HTML app. Host it once, then use the live URL — or open it locally.

### GitHub Pages

Enable **Pages** on branch `main`, folder `/` (root). `.nojekyll` is already in the repo so `vendor/` and `js/` are served as-is. The site will be `https://<user>.github.io/CodesBared/`.

### Local

Clone the folder, then either open `index.html` or:

```bash
python3 -m http.server 8080
```

and visit http://127.0.0.1:8080

On a hosted (or localhost) copy, a service worker keeps the app available offline after the first visit, and browsers can install it. It tries the network first, so updates show up on the next visit.

## Usage

1. Pick a kind of code. QR is the default.
2. Fill in the form, or press **Try an example**. Numbers can be pasted with spaces and hyphens, and check digits are added or verified.
3. Pick a ready-made style, or change colors, add a logo, and open **Customize** for patterns and corner markers.
4. Set the size in pixels, or in mm or inches with a print resolution.
5. Download PNG or SVG, or copy the image.

**Make many at once** takes one code per line, or a CSV with an optional file name column, and downloads a ZIP.

**Save this style** keeps a look in this browser. **Copy style link** puts the look in a link. The link never holds the content, the logo, or an uploaded shape.

### Scan check

Every change is checked automatically: the finished PNG and SVG are decoded on this device, at full size and again smaller. If the check can't read a code, or reads something else, downloading asks first.

For QR codes the decoded text must match exactly. For other formats the app shows what the reader saw, because readers add check digits or drop brackets. ZXing can't read about 30 of the formats, mostly postal and older ones. The page says so, and those need a real scanner.

This is a check of a digital image, not a promise for every camera, print, or lighting. Transparent codes are tested on white. **Scan test details** shows decode times, measured inside the decoder after it has loaded.

### What is stored

The last content, style, and size are kept in `localStorage`. Wi-Fi passwords are never stored or used in file names.

## Formats

About 100: every bwip-js symbology that can be encoded locally. Logos are offered only on QR and Data Matrix types, where the code survives one, and their size is limited to what still reads.

`js/engines/qr.js` draws styled QR codes. `js/engines/bwip.js` draws everything else. Bars are always a whole number of pixels wide, so the output can be slightly smaller or larger than the size asked for. The page shows the real size.

## Layout

```
index.html              page shell
css/app.css             styles (system fonts, no webfonts)
js/app.js               page state and controls
js/formats.js           format list, input rules, and validation
js/payloads.js          QR content forms (Wi-Fi, contact, ...)
js/design.js            style settings, presets, saved styles, and links
js/render.js            draws any format in a style
js/engines/qr.js        styled QR drawing
js/engines/bwip.js      bwip-js wrapper
js/export.js            sizes, files, clipboard, CSV, and ZIP
js/persist.js           localStorage
js/colors.js            contrast helpers
js/logo.js              image loading and logo overlay
js/qr-reader.js         decoder (no camera access)
js/qr-reader.worker.js  the same decoder off the main thread
js/qr-readability.js    scan check
sw.js                   offline copy; lists every file the page needs
vendor/                 bwip-js.min.js, jsQR.js, zxing-reader.js
```

When you add a file the page loads, add it to `sw.js` too. A test checks this.

## Tests

```bash
npm ci
npm test
npm run test:browser
```

- `test/formats.node.js`: format list and validators
- `test/core.node.js`: content forms, input rules, styles, exports, and saved settings
- `test/qr-style.node.js`: QR shapes
- `test/render-svg.node.js`: encodes every format and writes `test/output/*.svg`
- `test/app.spec.js`: the page, downloads, and every format read back from PNG and SVG
- `test/readability.spec.js`: the scan check
- `test/decoder-accuracy.spec.js`: 378 styled codes against jsQR alone, with a timing report in `test/output/decoder-benchmark.json`

Browser tests use installed Chrome. Set `PW_CHANNEL=msedge` for Edge, or `PW_CHANNEL=chromium` after `npx playwright install chromium`. GitHub Actions runs everything on each pull request.

`test/render-svg.html` and `test/browser-smoke.html` are galleries to open by hand.

## Decoder foundation

`CodesBared.qrReader.readImageData(imageData, { signal, anyFormat })` returns a Promise containing `{ text, bytes, version, location, decoder }`, or `null` if no code was found. Only QR codes are read unless `anyFormat` is true, which reads every format ZXing knows and has no jsQR fallback. Invalid images and decoder failures reject; cancellation uses an `AbortSignal`. Pass `{ signal, detailed: true }` to receive `{ code, timings: { setupMs, decodeMs, attempts } }`, including measurements for unsuccessful scans. `decodeImageData(imageData)` is retained as the synchronous **jsQR-only** compatibility API; use `readImageData` for the enhanced reader. Both accept RGBA image data up to 16 megapixels. Callers must composite transparency onto their chosen background first. The readability layer uses white.

The enhanced reader uses ZXing-C++ via pinned `zxing-wasm` 3.1.3, with harder search, rotation, inversion, downscaling, and denoising enabled, then jsQR as an independent fallback. It never uses the expected payload or encoder matrix to reconstruct the image. ZXing's bundled WASM is loaded with the first check; bytes are embedded in a local script so both hosted pages and local files use the same engines without a CDN or WASM fetch. If the enhanced engine fails to load and the fallback cannot decode, the check reports an availability error rather than an unconfirmed scan.

The decoder never navigates to decoded URLs, requests camera access, persists decoded content, or sends images over the network. A future upload or camera reader can pass its pixels to the same API. Hosted pages use a worker; browsers that prohibit workers for local files use the same decoder combination on the main thread. The comparison is exact: whitespace, case, and every character count.
