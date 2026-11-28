// Validates a label template coming from the renderer (settings save + test print).
import type { LabelElement, LabelTemplate } from '../../shared/types';
import { AppError } from '../errors';

const TYPES: LabelElement['type'][] = ['name', 'price', 'barcode', 'text', 'category', 'expiry', 'logo', 'divider'];
const num = (v: unknown, min: number, max: number, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function cleanLabelTemplate(v: unknown): LabelTemplate | null {
  if (v == null) return null;
  const t = v as LabelTemplate;
  if (!Array.isArray(t.elements) || t.elements.length > 40) throw new AppError('VALIDATION', 'قالب ملصق غير صالح');
  const elements: LabelElement[] = t.elements.map((e) => {
    if (!TYPES.includes(e?.type)) throw new AppError('VALIDATION', 'عنصر غير معروف في قالب الملصق');
    const img = typeof e.imageData === 'string' ? e.imageData : undefined;
    if (img && (!/^data:image\/(png|jpeg|gif|webp);base64,/.test(img) || img.length > 600_000)) {
      throw new AppError('VALIDATION', 'الصورة كبيرة جداً أو غير صالحة');
    }
    return {
      id: (typeof e.id === 'string' && e.id.trim().slice(0, 40)) || Math.random().toString(36).slice(2, 10),
      type: e.type,
      x: Math.round(num(e.x, -500, 1500, 0)),
      y: Math.round(num(e.y, -500, 1500, 0)),
      width: Math.round(num(e.width, 4, 1500, 50)),
      height: Math.round(num(e.height, 1, 1500, 14)),
      text: typeof e.text === 'string' ? e.text.slice(0, 300) : undefined,
      color: typeof e.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(e.color) ? e.color : '#000000',
      fontSize: Math.round(num(e.fontSize, 5, 72, 10)),
      bold: !!e.bold,
      align: (['right', 'center', 'left'].includes(e.align) ? e.align : 'center') as LabelElement['align'],
      visible: e.visible !== false,
      imageData: img,
      showDigits: e.type === 'barcode' ? e.showDigits !== false : undefined,
    };
  });
  return {
    version: 1,
    widthMm: num(t.widthMm, 1, 500, 40),
    heightMm: num(t.heightMm, 1, 500, 30),
    mode: t.mode === 'barcode_pair' ? 'barcode_pair' : 'standard',
    deviceName: typeof t.deviceName === 'string' ? t.deviceName.trim().slice(0, 200) : '',
    askOnCreate: t.askOnCreate !== false,
    elements,
  };
}
