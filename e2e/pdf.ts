/** A one-page PDF named `name` that says `text`; with no text, its page is blank, as a scan's is to a reader. */
export const pdf = (name: string, text = '') => {
  const drawing = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let body = '%PDF-1.4\n';

  const offsets = objects.map((object, at) => {
    const offset = body.length;

    body += `${at + 1} 0 obj\n${object}\nendobj\n`;

    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });

  const size = objects.length + 1;

  return {
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(
      `${body}xref\n0 ${size}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`,
    ),
  };
};
