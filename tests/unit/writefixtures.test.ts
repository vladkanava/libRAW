// Записує тестові файли пресетів на диск (tests/fixtures/presets) — для ручної та e2e перевірки.
import { it } from 'vitest';
import fs from 'node:fs';
import { zipSync } from 'fflate';
import { makeXmp, makeDng, makeJpegWithXmp, makeCube } from './fixtures';
it('пише фікстури', () => {
  const d = 'tests/fixtures/presets'; fs.mkdirSync(d, { recursive: true });
  const enc = (s: string) => new TextEncoder().encode(s);
  fs.writeFileSync(`${d}/all-fields.xmp`, makeXmp('Усі поля XMP'));
  fs.writeFileSync(`${d}/all-fields.dng`, makeDng(makeXmp('Усі поля DNG')));
  fs.writeFileSync(`${d}/with-settings.jpg`, makeJpegWithXmp(makeXmp('Усі поля JPEG')));
  fs.writeFileSync(`${d}/warm.cube`, makeCube(9, 0.12));
  fs.writeFileSync(`${d}/pack.zip`, zipSync({ 'Набір/один.xmp': enc(makeXmp('Набір 1')), 'Набір/два.xmp': enc(makeXmp('Набір 2')), 'Набір/lut.cube': enc(makeCube(5, 0.2)) }));
});
