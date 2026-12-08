// Copyright (c) ModelScope Contributors. All rights reserved.

import type { MessageKey } from '@/i18n';

/** Single entry for chat attachment images: longest side compressed to 1120, converted to JPEG (transparent areas on a white background). Multimodal models' effective resolution is around this scale (larger only wastes tokens) and data URLs are persisted with messages (originals of several MB would hit storage quotas). Shared by ChatPage and each page's PageAssistant. */
export async function normalizeImage(file: File, t: (key: MessageKey) => string): Promise<string> {
  const bitmap = await decodeBitmap(file, t);
  const scale = Math.min(1, 1120 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('chat.canvasFail'));
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  if ('close' in bitmap) bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Decode an attachment into a bitmap a canvas can draw. Bitmap formats go through createImageBitmap; SVG is
 * vector and createImageBitmap rejects it outright (InvalidStateError, "source image cannot be decoded") --
 * an Image element decodes it instead (far more lenient toward SVG) and re-enters the same rasterization
 * chain, so what reaches the multimodal model is a standard JPEG rather than an SVG dataURL that downstreams
 * generally do not accept. An SVG with only a viewBox and no explicit width/height yields no size
 * (naturalWidth is 0) and falls back to a 1024 square, viewBox content scaled into the viewport undistorted.
 */
async function decodeBitmap(file: File, t: (key: MessageKey) => string): Promise<ImageBitmap | HTMLImageElement | HTMLCanvasElement> {
  if (file.type !== 'image/svg+xml') return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('svg decode failed'));
      el.src = url;
    });
    if (!img.naturalWidth || !img.naturalHeight) {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(t('chat.canvasFail'));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.drawImage(img, 0, 0, 1024, 1024);
      return canvas;
    }
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
