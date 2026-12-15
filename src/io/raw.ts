// RAW (P2) — реалізується пізніше; модуль не викликається з інтерфейсу, доки RAW не підтримано.
import type { Decoded, FullSource } from './decode';
export async function decodeRaw(_b: Blob, _m: number): Promise<Decoded> { throw new Error('RAW поки не підтримується'); }
export async function openRawFull(_b: Blob): Promise<FullSource> { throw new Error('RAW поки не підтримується'); }
