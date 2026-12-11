// Gera o PDF da lista de compras no navegador (jsPDF carrega só quando é preciso).
// groups: [{ supplier, lines: [{ name, qty, unit }] }]
export async function buildShoppingPdf({ title, groups }) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const left = 16;
  const bottom = 282;
  let y = 20;

  const ensure = (h) => { if (y + h > bottom) { doc.addPage(); y = 20; } };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(title, left, y);
  y += 9;

  for (const g of groups) {
    ensure(16);
    y += 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(g.supplier, left, y);
    doc.setDrawColor(190);
    doc.line(left, y + 1.5, 194, y + 1.5);
    y += 7;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    for (const l of g.lines) {
      ensure(7);
      doc.setDrawColor(90);
      doc.rect(left, y - 3.2, 3.6, 3.6); // caixa para riscar
      doc.text(l.name, left + 7, y);
      doc.text(`${l.qty} ${l.unit}`.trim(), 194, y, { align: 'right' });
      y += 6.5;
    }
  }
  return doc.output('blob');
}

// Texto para colar no WhatsApp (negrito com *…*)
export function shoppingText({ title, groups }) {
  return [`*${title}*`, ...groups.map((g) => `\n*${g.supplier}*\n${g.lines.map((l) => `• ${l.name}: ${l.qty} ${l.unit}`.trim()).join('\n')}`)].join('\n');
}
