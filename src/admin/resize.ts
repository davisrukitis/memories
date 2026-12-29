/** The long side of every photograph in the archive. */
const longSide = 2000;
const previewSide = 480;

function draw(bitmap: ImageBitmap, limit: number, quality: number) {
  const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser could not save this scan.'))), 'image/jpeg', quality);
  });
}

async function isJpeg(blob: Blob) {
  const [first, second] = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return first === 0xff && second === 0xd8;
}

/** Shrinks a scan to archive size. Scans that already fit are kept exactly as they are. */
export async function prepareScan(source: Blob) {
  const bitmap = await createImageBitmap(source);
  try {
    const fits = Math.max(bitmap.width, bitmap.height) <= longSide && await isJpeg(source);
    const [blob, preview] = await Promise.all([
      fits ? source : draw(bitmap, longSide, 0.88),
      draw(bitmap, previewSide, 0.8)
    ]);
    return { blob, preview: URL.createObjectURL(preview) };
  } finally {
    bitmap.close();
  }
}
