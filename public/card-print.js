const PAGE_WIDTH = 360;
const PAGE_HEIGHT = 504;
const PRINT_DPI = 300;
const encoder = new TextEncoder();

async function cardJpeg(blob) {
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_WIDTH * PRINT_DPI / 72;
    canvas.height = PAGE_HEIGHT * PRINT_DPI / 72;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('The printable card could not be prepared.');

    const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;

    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);

    const jpeg = await new Promise((resolve, reject) => {
      canvas.toBlob(file => {
        if (file?.type === 'image/jpeg') resolve(file);
        else reject(new Error('The printable card could not be encoded.'));
      }, 'image/jpeg', 0.95);
    });
    return { jpeg, width: canvas.width, height: canvas.height };
  } finally {
    image.close();
  }
}

export async function cardPdf(blob) {
  const { jpeg, width, height } = await cardJpeg(blob);
  const parts = [];
  const offsets = [0];
  let byteLength = 0;

  function append(value) {
    const part = typeof value === 'string' ? encoder.encode(value) : value;
    parts.push(part);
    byteLength += part instanceof Blob ? part.size : part.byteLength;
  }

  function writeObject(...content) {
    const id = offsets.length;
    offsets.push(byteLength);
    append(id + ' 0 obj\n');
    content.forEach(append);
    append('\nendobj\n');
  }

  append('%PDF-1.4\n');
  append(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));
  writeObject('<< /Type /Catalog /Pages 2 0 R >>');
  writeObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  writeObject(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_WIDTH + ' ' + PAGE_HEIGHT + '] ',
    '/Resources << /XObject << /Card 5 0 R >> >> /Contents 4 0 R >>',
  );
  const drawing = 'q\n' + PAGE_WIDTH + ' 0 0 ' + PAGE_HEIGHT + ' 0 0 cm\n/Card Do\nQ\n';
  writeObject('<< /Length ' + encoder.encode(drawing).byteLength + ' >>\nstream\n', drawing, 'endstream');
  writeObject(
    '<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height,
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.size + ' >>\nstream\n',
    jpeg,
    '\nendstream',
  );

  const xref = byteLength;
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) {
    append(String(offset).padStart(10, '0') + ' 00000 n \n');
  }
  append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}
