# Open PDF Studio

A free, open-source desktop PDF editor for Windows and macOS, built with Electron, [pdf.js](https://mozilla.github.io/pdf.js/) and [pdf-lib](https://pdf-lib.js.org/). It covers the everyday Acrobat-style workflow: view, annotate, edit, sign, redact, reorganise and save. It is an independent project and is not affiliated with Adobe.

## Features
- **View**: continuous scrolling, zoom (Ctrl +/-/wheel), fit-width, thumbnails, text search
- **Markup**: highlight, underline, strikethrough, sticky notes (saved as real PDF note annotations)
- **Edit**: add text boxes, click existing text to rewrite it (the old text is covered with a white box), shapes, arrows, freehand drawing
- **Sign**: draw a signature or insert any PNG/JPG image
- **Redact**: boxes are burned in on save by rasterising the page, so covered content is really gone
- **Pages**: rotate, delete, duplicate, insert blank, merge another PDF, extract, drag thumbnails to reorder
- Undo/redo, print, drag-and-drop open, open-with from the OS

## Download
Grab the installer for your OS from the [Releases](../../releases) page (Windows `.exe`, macOS `.dmg`/`.zip`).
Builds are unsigned: on Windows choose *More info → Run anyway* in SmartScreen; on macOS right-click the app and choose *Open* the first time.

## Develop
```bash
npm install
npm start            # run the desktop app
npm run web          # or serve app/ at http://localhost:8123 in a browser
npm run dist         # build installers for the current OS into dist/
```

## Release
Push a version tag; GitHub Actions builds Windows and macOS and attaches them to a release.
```bash
npm version patch    # bumps package.json and creates a v* tag
git push --follow-tags
```

## Known limits
- Edited text uses Helvetica and a white cover box, so it suits white backgrounds
- Interactive form-field filling is not implemented yet
- Images on pages that were rotated *after* the image was placed may be mis-oriented
- Page operations bake pending annotations into the file first (they stay undoable)

## License
MIT
