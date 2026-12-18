# Open PDF Studio

**A free, open-source desktop PDF editor for Windows and macOS.** View, annotate, edit, sign, redact, reorganise and save PDFs, with the everyday Acrobat workflow and no subscription.

Built with Electron, [pdf.js](https://mozilla.github.io/pdf.js/) for rendering and [pdf-lib](https://pdf-lib.js.org/) for editing. Independent project, not affiliated with Adobe.

![Open PDF Studio showing a PDF with highlights, shapes, a typed text box and a redaction box](docs/screenshot.png)

## Features
- **View**: continuous scrolling, zoom (Ctrl +/-/wheel), fit-width, thumbnails, text search
- **Markup**: highlight, underline, strikethrough, sticky notes (saved as real PDF note annotations)
- **Edit**: add text boxes, click existing text to rewrite it, shapes, arrows, freehand drawing
- **Sign**: draw a signature or insert any PNG/JPG image
- **Redact**: black boxes that are burned into the page pixels on save (see [how redaction works](#how-redaction-works))
- **Pages**: rotate, delete, duplicate, insert blank, merge another PDF, extract, drag thumbnails to reorder
- Undo/redo, print, drag-and-drop open, open-with from the OS

## Download
Grab the installer for your OS from the [Releases](../../releases) page (Windows `.exe`, macOS `.dmg`/`.zip`).

Builds are unsigned: on Windows choose *More info → Run anyway* in SmartScreen; on macOS right-click the app and choose *Open* the first time.

## Run from source
Requires [Node.js](https://nodejs.org/) 22 or newer.

```bash
npm ci
npm start            # run the desktop app
npm run web          # or serve app/ at http://localhost:8123 in a browser (needs Python)
npm test             # launch the app, annotate a sample PDF, save and check the output
npm run dist         # build installers for the current OS into dist/
```

## Tech stack
- **Electron 45**: desktop shell, sandboxed renderer with a context-isolated preload bridge
- **pdf.js** (vendored): page rendering, text layer, search
- **pdf-lib**: reading, annotating, page operations and saving PDFs
- **electron-builder**: NSIS and portable Windows builds, DMG and ZIP macOS builds
- **GitHub Actions**: builds both platforms and attaches them to a draft release on every `v*` tag
- **Playwright**: drives the real Electron app in the smoke test

## How redaction works
Redaction is destructive, on purpose:

- When you save, every page that has a redaction box is rendered to an image with the black boxes drawn on it. That image replaces the page, so all of its original text and images are removed from the file, not only the parts under the boxes. Nothing on that page can be selected, searched or extracted.
- Pages without redaction boxes are copied as they are.

What it does **not** do, so check before relying on it for anything sensitive:

- Document-level metadata (title, author, XMP), bookmarks, embedded attachments and form data are kept.
- Text on the redacted pages is gone, but the page is now a flat image at 2.5x resolution.
- The **Edit text** tool is not redaction: it covers the old text with a white box, and the original text stays in the file.

For legal or high-stakes redaction, verify the output with another tool.

## Known limits
- Edited text uses Helvetica and a white cover box, so it suits white backgrounds
- Interactive form-field filling is not implemented yet
- Images on pages that were rotated *after* the image was placed may be mis-oriented
- Page operations bake pending annotations into the file first (they stay undoable)

## Releasing
Push a version tag; GitHub Actions builds Windows and macOS and attaches them to a release.
```bash
npm version patch    # bumps package.json and creates a v* tag
git push --follow-tags
```

## Third-party software
Bundled in `app/vendor/`:
- **pdf.js**: Apache License 2.0
- **pdf-lib**: MIT License
- **Liberation Sans** fonts: see `app/vendor/standard_fonts/LICENSE_LIBERATION`
- **Foxit** standard fonts: see `app/vendor/standard_fonts/LICENSE_FOXIT`
- **Adobe CMaps**: see `app/vendor/cmaps/LICENSE`

## License
[MIT](LICENSE)
