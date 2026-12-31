// Onay kartı açıkken program yeniden başlarsa: kart düşer, kayıt değişmez, oturum sürer ve aynı cümleyle yeni kart açılır.
// Sunucu gerçekten ayrı süreçte ölür ve aynı veritabanı dosyasıyla yeniden açılır.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const dizin = fs.mkdtempSync(join(tmpdir(), 'eczam-asistan-yeniden-'));
const dosya = join(dizin, 'eczane.db');
const acik = new Set();
after(async () => {
  await Promise.all([...acik].map(oldur));
  fs.rmSync(dizin, { recursive: true, force: true });
});
function oldur(surec) {
  return new Promise((bitti) => { surec.once('exit', () => { acik.delete(surec); bitti(); }); surec.kill('SIGKILL'); });
}
async function baslat() {
  const env = { ...process.env, ECZANEM_DB_PATH: dosya, ECZAM_AI_ANAHTAR_DOSYASI: join(dizin, 'yok') };
  for (const ad of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY']) delete env[ad];
  const surec = spawn(process.execPath, ['-e', "const s = require('./server/app').listen(0, '127.0.0.1', () => console.log('PORT ' + s.address().port))"], { cwd: join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'inherit'] });
  acik.add(surec);
  const port = await new Promise((tamam, hata) => {
    let yazi = '';
    surec.stdout.on('data', (p) => { yazi += p; const m = /PORT (\d+)/.exec(yazi); if (m) tamam(m[1]); });
    surec.once('exit', (kod) => hata(new Error('sunucu açılmadı: ' + kod)));
  });
  return { surec, base: `http://127.0.0.1:${port}` };
}

test('kart açıkken yeniden başlayan program eski kartı uygulamaz, yenisini açar', async () => {
  let { surec, base } = await baslat();
  let cerez = '';
  const post = async (yol, govde) => {
    const r = await fetch(base + yol, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Cookie: cerez }, body: JSON.stringify(govde) });
    cerez = r.headers.get('set-cookie')?.split(';')[0] ?? cerez;
    return { status: r.status, data: await r.json() };
  };
  const sor = (metin) => post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin, serbest: true }] });
  assert.equal((await post('/api/auth/login', { kullanici_adi: 'admin', sifre: 'admin123' })).status, 200);
  assert.equal((await post('/api/auth/sifre-degistir', { mevcut_sifre: 'admin123', yeni_sifre: 'adminYeni2026' })).status, 200);
  const db = new DatabaseSync(dosya);
  try {
    db.exec('DELETE FROM subeler WHERE id <> 1 AND id NOT IN (SELECT sube_id FROM kullanicilar WHERE sube_id IS NOT NULL)');
    const id = Number(db.prepare("INSERT INTO ilaclar (ad, satis_fiyati, raf_konumu) VALUES ('Denemezol 10 mg', 50, 'A1')").run().lastInsertRowid);
    const raf = () => db.prepare('SELECT raf_konumu AS r FROM ilaclar WHERE id = ?').get(id).r;
    db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('asistan_kucuk_duzeltme:1', ?)").run(JSON.stringify({ acik: false, mod: 'sor' }));
    const kart = await sor('denemezolün rafını c2 yap');
    assert.equal(kart.data.onaylar?.length, 1, JSON.stringify(kart));
    await oldur(surec);
    ({ surec, base } = await baslat());
    for (const onayKimligi of [kart.data.onaylar[0].onayKimligi, kart.data.grupKimligi]) {
      const r = await post('/api/asistan/onayla', { onayKimligi });
      assert.equal(r.status, 404, JSON.stringify(r));
      assert.match(r.data.error, /onay/);
    }
    assert.equal(raf(), 'A1');
    const yeni = await sor('denemezolün rafını c2 yap');
    assert.equal(yeni.data.onaylar?.length, 1, JSON.stringify(yeni));
    assert.equal((await post('/api/asistan/onayla', { onayKimligi: yeni.data.onaylar[0].onayKimligi })).status, 200);
    assert.equal(raf(), 'C2');
  } finally {
    db.close();
  }
});
