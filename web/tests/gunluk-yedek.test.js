const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: sonrakiTur } = require('node:timers/promises');

const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gunluk-yedek-'));
process.env.ECZANEM_DB_PATH = path.join(dizin, 'test.db');
process.env.ECZANEM_YEDEK_DIZINI = path.join(dizin, 'yedekler');
const { baseDb, ayarYaz } = require('../server/db');
const { yedekVerisi, gunlukYedekAl, geriYukle, TABLO_SIRASI } = require('../server/yedek');
const { yedegiAc } = require('../server/bulutYedek');

test.after(() => {
  baseDb.close();
  fs.rmSync(dizin, { recursive: true, force: true });
});

test('günlük yedek eski JSON ile bayt bayt aynı, tablolar arasında tutarlı ve geri yüklenebilir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T10:00:00Z') });
  const { lastInsertRowid: id } = baseDb.prepare("INSERT INTO ilaclar (ad) VALUES ('K2 İlaç')").run();
  const eski = Buffer.from(JSON.stringify(yedekVerisi()));
  const yedek = gunlukYedekAl();
  let bitti = false;
  yedek.then(() => { bitti = true; }, () => { bitti = true; });
  await sonrakiTur();
  assert.equal(bitti, false);
  baseDb.prepare("UPDATE ilaclar SET ad = 'K2 Sonraki' WHERE id = ?").run(id);
  baseDb.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('K2 Sonraki')").run();
  const sonuc = await yedek;
  const yeni = fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, sonuc.dosya));
  t.diagnostic(`JSON: ${eski.length} → ${yeni.length} bayt; ${TABLO_SIRASI.length} tablo`);
  assert.deepEqual(yeni, eski);
  assert.equal((await gunlukYedekAl()).alindi, false);

  const veri = JSON.parse(yeni);
  geriYukle(veri.tablolar, veri.ayarlar);
  assert.equal(baseDb.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(id).ad, 'K2 İlaç');
  assert.equal(baseDb.prepare("SELECT COUNT(*) AS n FROM musteriler WHERE ad_soyad = 'K2 Sonraki'").get().n, 0);
});

test('günlük şifreli dosyayı mevcut okuyucu açar', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-11T10:00:00Z') });
  const sifre = 'yerel-test-yedek-2026';
  process.env.ECZAM_YEDEK_SIFRESI = sifre;
  t.after(() => { delete process.env.ECZAM_YEDEK_SIFRESI; });
  ayarYaz('isletme_ayarlari', '{"test":"İstanbul"}');
  const eski = JSON.stringify(yedekVerisi());
  const { dosya } = await gunlukYedekAl();
  assert.match(dosya, /\.eczam$/);
  const yeni = fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, dosya));
  assert.equal(yedegiAc(yeni, sifre), eski);
});

test('günlük yedek belgeyi özgün dizinden alır ve yedek başındaki içeriğini korur', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-12T10:00:00Z') });
  const belgeler = require('../server/belgeDosyalari');
  const belgeDizini = path.join(dizin, 'ornek-belgeler');
  const eskiOrtam = { ECZAM_DEMO: process.env.ECZAM_DEMO, ECZAM_BELGE_DIZINI: process.env.ECZAM_BELGE_DIZINI };
  Object.assign(process.env, { ECZAM_DEMO: '1', ECZAM_BELGE_DIZINI: belgeDizini });
  t.after(() => {
    for (const [ad, deger] of Object.entries(eskiOrtam)) {
      if (deger === undefined) delete process.env[ad];
      else process.env[ad] = deger;
    }
  });

  const icerik = Buffer.from('%PDF-sentetik');
  const satis = baseDb.prepare('INSERT INTO satislar (sube_id, toplam_tutar) VALUES (1, 0)').run().lastInsertRowid;
  const { lastInsertRowid: id } = baseDb.prepare(`INSERT INTO belgeler (sube_id, tur, satis_id, dosya_adi, mime, boyut, sha256)
    VALUES (1, 'recete', ?, 'deneme.pdf', 'application/pdf', ?, ?)`).run(satis, icerik.length, belgeler.sha(icerik));
  belgeler.yaz({ id: Number(id), mime: 'application/pdf' }, icerik);
  ayarYaz('yedek_belgeler_dahil', '1');
  const eski = Buffer.from(JSON.stringify(yedekVerisi()));
  const yedek = gunlukYedekAl();
  await sonrakiTur();
  baseDb.prepare('DELETE FROM belgeler WHERE id = ?').run(id);
  fs.unlinkSync(path.join(belgeDizini, `${id}.pdf`));
  const { dosya } = await yedek;
  assert.deepEqual(fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, dosya)), eski);
});
