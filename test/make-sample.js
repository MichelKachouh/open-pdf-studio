const { PDFDocument, StandardFonts } = require('pdf-lib');
const fs = require('fs');
(async () => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) {
    const p = d.addPage([612, 792]);
    p.drawText(`Hello Acrobat clone - page ${i}`, { x: 72, y: 700, size: 24, font: f });
    p.drawText('The quick brown fox jumps over the lazy dog.', { x: 72, y: 660, size: 14, font: f });
  }
  fs.writeFileSync(process.argv[2], await d.save());
})();
