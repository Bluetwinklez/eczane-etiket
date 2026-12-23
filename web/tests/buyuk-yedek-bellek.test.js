// 300 MB üstü sentetik yedek ayrı süreçteki sunucuda, dosya veritabanıyla geri yüklenir: bellek sınırlı kalır,
// denetim sürerken yoklamalar yanıtlanır, süreç yükleme ortasında öldürülürse eski veri aynen durur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { diskFiksturuOlustur, ayriSunucuBaslat } = require('./hiz-fiksturu');

const MB = 1024 * 1024;
const SATIR = 80000;
const BELLEK_ARTISI_MB = 260;
const YOKLAMA_MS = 1500;
const bekle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('büyük yedek: sınırlı bellek, yanıt veren kasa, kesintide değişmeyen veri', { timeout: 900000 }, async (t) => {
  const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-buyuk-b-')));
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  const fikstur = await diskFiksturuOlustur({ urun: 200, musteri: 50, satis: 100, satisKalemi: 200, fatura: 5, faturaKalemi: 10 });
  let sunucu;
  t.after(async () => {
    delete process.env.ECZAM_TARAMA_KOKLERI;
    await sunucu?.kapat();
    fikstur.temizle();
    fs.rmSync(kok, { recursive: true, force: true });
  });
  // İlk giriş yönetici şifresini değiştirir; yeniden açılışta aynı ilk giriş yapılabilsin diye özet saklanır.
  const ilkVt = new DatabaseSync(fikstur.dbYolu);
  const ilkSifre = ilkVt.prepare("SELECT sifre_hash, sifre_salt, sifre_degistirilmeli FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  ilkVt.close();
  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const kucuk = await (await fetch(sunucu.base + '/api/yedekleme/export', { headers: { Cookie: sunucu.cerez } })).text();
  const yer = kucuk.indexOf('"duyurular":[') + '"duyurular":['.length;
  assert.equal(kucuk[yer], ']');
  const dosya = path.join(kok, 'buyuk.json');
  const fd = fs.openSync(dosya, 'w');
  fs.writeSync(fd, kucuk.slice(0, yer));
  for (let i = 1; i <= SATIR; i += 1000) {
    fs.writeSync(fd, (i === 1 ? '' : ',') + Array.from({ length: 1000 }, (_, j) => JSON.stringify({ id: i + j, baslik: 'Deneme ' + (i + j), metin: 'Ö"'.repeat(1050) })).join(','));
  }
  fs.writeSync(fd, kucuk.slice(yer));
  fs.closeSync(fd);
  const dosyaMb = fs.statSync(dosya).size / MB;
  assert.ok(dosyaMb > 300, `${dosyaMb.toFixed(0)} MB`);

  const geriYukle = () => fetch(sunucu.base + '/api/yedekleme/import-sunucu', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: sunucu.cerez }, body: JSON.stringify({ klasor: kok, dosya: 'buyuk.json' })
  });
  const oku = (sql) => {
    const v = new DatabaseSync(fikstur.dbYolu);
    try {
      return v.prepare(sql).all();
    } finally {
      v.close();
    }
  };
  const yedekKlasoru = path.join(fikstur.dizin, 'yedekler');
  const guvenlikVar = () => fs.existsSync(yedekKlasoru) && fs.readdirSync(yedekKlasoru).some((f) => f.endsWith('.json'));

  // 1) Yazma ortasında süreç öldürülür
  const once = oku('SELECT * FROM ilaclar');
  const kesilen = geriYukle().then((r) => r.text(), () => 'kesildi');
  const wal = fikstur.dbYolu + '-wal';
  const sinir = Date.now() + 300000;
  while (!(fs.existsSync(wal) && fs.statSync(wal).size > 60 * MB)) {
    assert.ok(Date.now() < sinir, 'geri yükleme yazmaya başlamadı');
    await bekle(20);
  }
  process.kill(sunucu.pid);
  assert.equal(await kesilen, 'kesildi');
  assert.ok(guvenlikVar(), 'yazmadan önce güvenlik yedeği alınmış olmalı');
  assert.equal(oku('SELECT COUNT(*) AS n FROM duyurular')[0].n, 0);
  assert.deepEqual(oku('SELECT * FROM ilaclar'), once);
  assert.equal(oku('PRAGMA integrity_check')[0].integrity_check, 'ok');
  fs.rmSync(yedekKlasoru, { recursive: true, force: true });

  const sifreVt = new DatabaseSync(fikstur.dbYolu);
  sifreVt.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = ? WHERE kullanici_adi = 'admin'").run(ilkSifre.sifre_hash, ilkSifre.sifre_salt, ilkSifre.sifre_degistirilmeli);
  sifreVt.close();

  // 2) Yeniden açılan sunucuda tam geri yükleme
  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const taban = (await sunucu.bellekOlc()).tepeRss;
  let bitti = false;
  const bas = performance.now();
  const istek = geriYukle().then(async (r) => ({ durum: r.status, govde: await r.json() })).finally(() => { bitti = true; });
  const denetim = [];
  let durma = 0;
  while (!bitti) {
    const b = performance.now();
    const denetimde = !guvenlikVar();
    // Son adımda ana iş parçacığı dolu: sunucu boştaki bağlantıyı kapatmış olabilir. Denetimdeki hata ise sayılır.
    const r = await fetch(sunucu.base + '/api/satislar?limit=1', { headers: { Cookie: sunucu.cerez, Connection: 'close' } })
      .then(async (y) => { await y.arrayBuffer(); return y; }, () => ({ status: 0 }));
    durma = Math.max(durma, performance.now() - b);
    if (denetimde && !guvenlikVar()) denetim.push({ durum: r.status, ms: performance.now() - b });
    // Son adımda ana iş parçacığı doludur; geç gelen süreç mesajı sonraki ölçümle karışmasın.
    if (!guvenlikVar() && !bitti) await sunucu.kotaSifirla();
    await bekle(100);
  }
  const { durum, govde } = await istek;
  // Sürecin gördüğü en yüksek bellek (yanıt vermediği son adım dahil)
  const tepe = (await sunucu.bellekOlc()).tepeRss;
  const enUzun = Math.max(...denetim.map((x) => x.ms));
  const artis = (tepe - taban) / MB;
  t.diagnostic(`dosya ${dosyaMb.toFixed(0)} MB, süre ${((performance.now() - bas) / 1000).toFixed(1)} sn, bellek artışı ${artis.toFixed(0)} MB, denetimde ${denetim.length} yoklama, en uzun ${enUzun.toFixed(0)} ms; son adımda yanıtsız kalma ${(durma / 1000).toFixed(1)} sn`);
  assert.equal(durum, 200, JSON.stringify(govde));
  assert.ok(denetim.length >= 5);
  assert.ok(denetim.every((x) => x.durum === 200));
  assert.ok(enUzun < YOKLAMA_MS, `en uzun yoklama ${enUzun.toFixed(0)} ms`);
  assert.ok(artis < BELLEK_ARTISI_MB, `bellek ${artis.toFixed(0)} MB arttı`);
  assert.equal(oku('SELECT COUNT(*) AS n FROM duyurular')[0].n, SATIR);
  assert.deepEqual(oku('SELECT * FROM ilaclar'), once);
});
