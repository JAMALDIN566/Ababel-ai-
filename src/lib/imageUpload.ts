const MAX_VISION_DATA_URL_LENGTH = 1_600_000; // ~1.2 MB binary image fits cleanly under Groq & Vercel limits
const MAX_DIMENSION = 1600;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Unable to read image file.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The uploaded image appears corrupted or unreadable.'));
    img.src = objectUrl;
  });
}

export async function prepareImageBlobForVision(blob: Blob): Promise<string> {
  const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
  const mime = blob.type && allowedMimes.has(blob.type) ? blob.type : 'image/jpeg';

  // If already small and supported, read directly without re-encoding
  if (allowedMimes.has(blob.type) && blob.size <= 950 * 1024) {
    const directUrl = await blobToDataUrl(blob);
    if (directUrl.length <= MAX_VISION_DATA_URL_LENGTH) {
      return directUrl;
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(objectUrl);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    let targetWidth = Math.max(1, Math.round((img.naturalWidth || 512) * scale));
    let targetHeight = Math.max(1, Math.round((img.naturalHeight || 512) * scale));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return await blobToDataUrl(new Blob([blob], { type: mime }));
    }

    const outMime = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const qualities = [0.88, 0.76, 0.64];

    for (let pass = 0; pass < 3; pass++) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      for (const quality of qualities) {
        const candidate = canvas.toDataURL(outMime, quality);
        if (candidate.length <= MAX_VISION_DATA_URL_LENGTH) {
          return candidate;
        }
      }

      targetWidth = Math.max(256, Math.round(targetWidth * 0.75));
      targetHeight = Math.max(256, Math.round(targetHeight * 0.75));
    }

    return canvas.toDataURL('image/jpeg', 0.6);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
