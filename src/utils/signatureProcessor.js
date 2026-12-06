/**
 * Processes drawn or uploaded e-signatures so they export as clean,
 * tightly cropped transparent-background PNGs ready for documents and journals.
 */

export function trimTransparentCanvas(sourceCanvas, padding = 2) {
  const { width, height } = sourceCanvas;
  if (!width || !height) return null;

  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const alpha = data[rowOffset + x * 4 + 3];
      if (alpha > 4) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const out = document.createElement('canvas');
  out.width = cropW + padding * 2;
  out.height = cropH + padding * 2;

  const outCtx = out.getContext('2d');
  outCtx.drawImage(sourceCanvas, minX, minY, cropW, cropH, padding, padding, cropW, cropH);
  return out;
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Could not export transparent PNG signature.'));
        }
      },
      'image/png'
    );
  });
}

export function loadImageFileToCanvas(file, maxDimension = 1200) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || 1) * scale));
        const height = Math.max(1, Math.round((img.height || 1) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const pixels = ctx.getImageData(0, 0, width, height).data;
        let hasAlphaPixels = false;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] < 245) {
            hasAlphaPixels = true;
            break;
          }
        }

        resolve({ canvas, width, height, hasAlphaPixels });
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not load the selected image file.'));
    };

    img.src = objectUrl;
  });
}

export function removeBackgroundFromCanvas(sourceCanvas, options = {}) {
  const {
    removeBackground = true,
    cutoff = 205,
    feather = 32,
    darkenInk = false,
  } = options;

  const { width, height } = sourceCanvas;
  const work = document.createElement('canvas');
  work.width = width;
  work.height = height;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(sourceCanvas, 0, 0);

  if (removeBackground || darkenInk) {
    const imgData = ctx.getImageData(0, 0, width, height);
    const d = imgData.data;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const a = d[i + 3];

      if (a === 0) continue;

      if (removeBackground) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        // Protect colored ink (like blue pen) while clearing white/gray paper shadows
        const effectiveBrightness = lum - sat * 0.35;

        if (effectiveBrightness >= cutoff) {
          d[i + 3] = 0;
          continue;
        }

        if (feather > 0 && effectiveBrightness > cutoff - feather) {
          const ratio = (cutoff - effectiveBrightness) / feather;
          const nextAlpha = Math.max(0, Math.min(255, Math.round(a * ratio)));
          d[i + 3] = nextAlpha;
          if (nextAlpha === 0) continue;

          if (!darkenInk && ratio < 0.75) {
            const shade = 0.5 + 0.5 * ratio;
            d[i] = Math.round(r * shade);
            d[i + 1] = Math.round(g * shade);
            d[i + 2] = Math.round(b * shade);
          }
        }
      }

      if (darkenInk && d[i + 3] > 0) {
        d[i] = 15;
        d[i + 1] = 23;
        d[i + 2] = 42;
        d[i + 3] = Math.min(255, Math.round(d[i + 3] * 1.15));
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  const trimmed = trimTransparentCanvas(work, 2);
  if (!trimmed) {
    return { canvas: null, dataUrl: '' };
  }

  return {
    canvas: trimmed,
    dataUrl: trimmed.toDataURL('image/png'),
  };
}

export async function exportCanvasSignaturePng(canvas) {
  const trimmed = trimTransparentCanvas(canvas, 2);
  if (!trimmed) {
    return { blob: null, dataUrl: '' };
  }
  const blob = await canvasToPngBlob(trimmed);
  return {
    blob,
    dataUrl: trimmed.toDataURL('image/png'),
  };
}

export async function uploadSignatureToStorage(supabase, userId, pngBlob, previousUrl = '') {
  const timestamp = Date.now();
  const primaryPath = `${userId}/esign-${timestamp}.png`;
  const fallbackPath = `${userId}/signatures/esign-${timestamp}.png`;

  let usedBucket = 'signatures';
  let usedPath = primaryPath;

  const primaryRes = await supabase.storage
    .from('signatures')
    .upload(primaryPath, pngBlob, {
      contentType: 'image/png',
      upsert: false,
    });

  if (primaryRes.error) {
    const msg = (primaryRes.error.message || '').toLowerCase();
    const isMissingBucket = msg.includes('bucket') || msg.includes('not found');
    if (!isMissingBucket) {
      throw primaryRes.error;
    }

    // Fallback to existing avatars bucket if user has not re-run supabase_setup.sql yet
    const fallbackRes = await supabase.storage
      .from('avatars')
      .upload(fallbackPath, pngBlob, {
        contentType: 'image/png',
        upsert: false,
      });
    if (fallbackRes.error) {
      throw fallbackRes.error;
    }
    usedBucket = 'avatars';
    usedPath = fallbackPath;
  }

  // Best-effort cleanup of previous signature file in storage
  if (previousUrl) {
    const match = previousUrl.match(/\/storage\/v1\/object\/public\/(signatures|avatars)\/(.+?)(?:\?.*)?$/);
    if (match) {
      const oldBucket = match[1];
      const oldPath = decodeURIComponent(match[2]);
      if (oldPath.startsWith(`${userId}/`) && oldPath !== usedPath) {
        await supabase.storage.from(oldBucket).remove([oldPath]).catch(() => {});
      }
    }
  }

  const { data: { publicUrl } } = supabase.storage.from(usedBucket).getPublicUrl(usedPath);
  return { publicUrl, bucket: usedBucket, path: usedPath };
}
