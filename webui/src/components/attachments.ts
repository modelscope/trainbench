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
 * 解码为可画进 canvas 的位图。位图格式走 createImageBitmap；SVG 是矢量，
 * createImageBitmap 直接抛 InvalidStateError（来源图无法解码）——改用 Image
 * 元素解码（对 SVG 宽容得多）后按同一栅格化链处理，发给多模态模型的是
 * 标准 JPEG 而不是下游普遍不认的 SVG dataURL。只有 viewBox 没有显式
 * width/height 的 SVG 解不出尺寸（naturalWidth 为 0），回退 1024 见方，
 * viewBox 内容按视口适配不变形。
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
