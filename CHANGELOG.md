# Changelog

## 0.1.2 - 2026-12-17
- Fixed: Undo/Redo toolbar buttons did nothing
- Fixed: shapes, lines, pen strokes and underlines could not be selected, moved, resized or deleted with the mouse
- Fixed: opening a corrupt file destroyed the open document
- Fixed: quick double Ctrl+Z could duplicate pages
- Fixed: edited text was lost on Save if you clicked empty page space first
- Fixed: opening another PDF silently discarded unsaved edits (now asks)
- Fixed: invalid page-number input, blank pages when printing large documents, Escape in the signature dialog
- macOS: app is now ad-hoc signed to avoid the "app is damaged" message on Apple Silicon (right-click > Open may still be needed once)

## 0.1.1 - 2026-12-17
- Accessibility pass: higher-contrast buttons, links and muted text; drawn SVG icons with accessible names; visible keyboard focus; tool buttons report pressed state
- Signature dialog is now a proper dialog (focus moves in, Tab is trapped, Escape closes) and no longer sticks when a drawing gesture is interrupted
- Release workflow creates a single draft up front and publishes it when both builds finish

## 0.1.0 - 2026-12-16
- Initial release: viewer, markup, text editing, shapes, signatures, redaction, page management, print
- Windows (nsis, portable) and macOS (dmg, zip) builds via GitHub Actions
