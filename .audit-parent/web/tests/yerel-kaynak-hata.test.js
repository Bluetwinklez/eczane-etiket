const test = require('node:test');
const assert = require('node:assert/strict');
const cocukSurec = require('node:child_process');

test('SQL ve Access tarama hataları ayrıntı sızdırmadan sunucu konsoluna yazılır', async (t) => {
  // SQL keşfi Windows dalında çalışır, süreç aşağıda sahtelenir.
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  t.after(() => Object.defineProperty(process, 'platform', platform));

  t.mock.method(cocukSurec, 'execFile', (_exe, argumanlar, _secenekler, bitir) => {
    const betik = argumanlar.at(-1);
    if (betik.includes('CurrentVersion\\Uninstall')) return bitir(null, '{"programlar":[],"sql":["ORNEK"]}', '');
    const kod = betik.match(/Console\]::Error.WriteLine\('(ECZAM_YEREL_(SQL|ACCESS))'\)/)?.[1];
    assert.ok(kod, 'Tarama hatası PowerShell stderr akışına yazılmalı');
    bitir(null, '[]', kod + '\nÖzel yol ve bağlantı ayrıntısı');
  });
  const hata = t.mock.method(console, 'error', () => {});
  const Y = require('../server/yerelKaynak');
  const oncekiKok = process.env.ECZAM_TARAMA_KOKLERI;
  const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const kok = mkdtempSync(join(tmpdir(), 'eczam-yerel-hata-'));
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  t.after(() => {
    if (oncekiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = oncekiKok;
    rmSync(kok, { recursive: true, force: true });
  });
  const dosya = join(kok, 'ornek.mdb');
  writeFileSync(dosya, '');
  await Y.tara();
  await Y.kaynakOku({ tur: 'access', yol: dosya, ad: 'Örnek' });
  assert.deepEqual(hata.mock.calls.map((c) => c.arguments), [
    ['Yerel kaynak: bir SQL veritabanı taranamadı.'],
    ['Yerel kaynak: bir Access sürücüsüyle dosya taranamadı.'],
    ['Yerel kaynak: bir Access sürücüsüyle dosya taranamadı.']
  ]);
});
