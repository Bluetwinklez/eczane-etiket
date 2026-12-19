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
const agirIs = require('../server/agirIs');
const { yedegiAc } = require('../server/bulutYedek');

// Yedek işçide üretilir; oluşturma anı işçinin saatidir. Karşılaştırmada yalnızca bu alan yok sayılır.
const tarihsiz = (veri) => {
  const nesne = typeof veri === 'string' ? JSON.parse(veri) : JSON.parse(Buffer.from(veri).toString('utf8'));
  delete nesne.olusturma_tarihi;
  return nesne;
};

test.after(async () => {
  await agirIs.kapat();
  baseDb.close();
  fs.rmSync(dizin, { recursive: true, force: true });
});

test('günlük yedek işçide üretilir; eski yolla aynı içerik, geri yüklenebilir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T10:00:00Z') });
  const { lastInsertRowid: id } = baseDb.prepare("INSERT INTO ilaclar (ad) VALUES ('K2 İlaç')").run();
  const eski = JSON.stringify(yedekVerisi());
  const isciOnce = agirIs.durum().isciIsi;
  const yedek = gunlukYedekAl();
  let bitti = false;
  yedek.then(() => { bitti = true; }, () => { bitti = true; });
  await sonrakiTur();
  assert.equal(bitti, false);
  const sonuc = await yedek;
  assert.ok(agirIs.durum().isciIsi > isciOnce, 'yedek ağır okuma işçisine gitmeli');
  const yeni = fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, sonuc.dosya));
  t.diagnostic(`JSON: ${eski.length} → ${yeni.length} bayt; ${TABLO_SIRASI.length} tablo`);
  assert.deepEqual(tarihsiz(yeni), tarihsiz(eski));
  assert.equal((await gunlukYedekAl()).alindi, false);

  baseDb.prepare("UPDATE ilaclar SET ad = 'K2 Sonraki' WHERE id = ?").run(id);
  baseDb.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('K2 Sonraki')").run();
  const veri = JSON.parse(yeni);
  geriYukle(veri.tablolar, veri.ayarlar);
  assert.equal(baseDb.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(id).ad, 'K2 İlaç');
  assert.equal(baseDb.prepare("SELECT COUNT(*) AS n FROM musteriler WHERE ad_soyad = 'K2 Sonraki'").get().n, 0);
});

test('yedek sürerken yapılan yazmalar yedeği bozmaz: tablolar arası tek anlık görüntü', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-13T10:00:00Z') });
  // Başlangıç satırı yok sayılır; yedek sürerken her işlem iki tabloya birlikte yazar.
  const yaz = baseDb.prepare("INSERT INTO ilaclar (ad) VALUES ('Es Cift')");
  const yaz2 = baseDb.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Es Cift')");
  const yedek = gunlukYedekAl();
  let bitti = false;
  yedek.then(() => { bitti = true; }, () => { bitti = true; });
  let yazilan = 0;
  while (!bitti) {
    baseDb.exec('BEGIN');
    yaz.run();
    yaz2.run();
    baseDb.exec('COMMIT');
    yazilan++;
    await sonrakiTur();
  }
  const sonuc = await yedek;
  assert.equal(sonuc.alindi, true);
  assert.ok(yazilan > 0);
  const veri = JSON.parse(fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, sonuc.dosya)));
  const ilac = veri.tablolar.ilaclar.filter((x) => x.ad === 'Es Cift').length;
  const musteri = veri.tablolar.musteriler.filter((x) => x.ad_soyad === 'Es Cift').length;
  t.diagnostic(`yedek sürerken ${yazilan} çift yazıldı; yedekte ${ilac}/${musteri}`);
  assert.equal(ilac, musteri);
  assert.ok(ilac <= yazilan);
  baseDb.prepare("DELETE FROM ilaclar WHERE ad = 'Es Cift'").run();
  baseDb.prepare("DELETE FROM musteriler WHERE ad_soyad = 'Es Cift'").run();
});

test('yedek sürerken ikinci istek yeni yedek başlatmaz', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-14T10:00:00Z') });
  const once = fs.readdirSync(process.env.ECZANEM_YEDEK_DIZINI).length;
  const birinci = gunlukYedekAl();
  const ikinci = await gunlukYedekAl();
  assert.deepEqual(ikinci, { alindi: false, sebep: 'yedekleme suruyor' });
  assert.equal((await birinci).alindi, true);
  assert.equal(fs.readdirSync(process.env.ECZANEM_YEDEK_DIZINI).length, once + 1);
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
  assert.deepEqual(tarihsiz(yedegiAc(yeni, sifre)), tarihsiz(eski));
  assert.throws(() => yedegiAc(yeni, 'yanlis-sifre-2026'));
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
  const eski = JSON.stringify(yedekVerisi());
  const yedek = gunlukYedekAl();
  await sonrakiTur();
  baseDb.prepare('DELETE FROM belgeler WHERE id = ?').run(id);
  fs.unlinkSync(path.join(belgeDizini, `${id}.pdf`));
  const { dosya } = await yedek;
  const yeni = fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, dosya));
  assert.deepEqual(tarihsiz(yeni), tarihsiz(eski));
  const belge = JSON.parse(yeni).belge_dosyalari;
  assert.equal(Buffer.from(belge[0].veri, 'base64').toString(), '%PDF-sentetik');
});
