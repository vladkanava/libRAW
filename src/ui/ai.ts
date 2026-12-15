// AI-маски на пристрої. Растри кешуються для фото й цілі в q-кадрі.
import type { Editor } from './editor';
import type { AITarget, Recipe } from '../core/recipe';

export const AI_TARGETS: { id: AITarget; label: string }[] = [
  { id: 'subject', label: 'Об’єкт' }, { id: 'background', label: 'Фон' }, { id: 'sky', label: 'Небо' },
  { id: 'person', label: 'Люди' }, { id: 'skin', label: 'Шкіра' }, { id: 'hair', label: 'Волосся' }, { id: 'clothes', label: 'Одяг' },
];

/** Доступність цілі (поки моделі не під'єднано — недоступні, кнопки приховано). */
export function aiAvailable(_t: AITarget): boolean { return false; }

export async function ensureAI(_ed: Editor, _t: AITarget): Promise<boolean> { return false; }

export function aiRaster(_r: Recipe, _compId: string, _target: string, _w: number, _h: number): Uint8Array | null { return null; }
