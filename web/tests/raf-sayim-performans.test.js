const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const C = require('../public/mobil/raf-sayim-cekirdek.js');
const T = require('../public/mobil/raf-sayim-tarayici.js');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');

const GS = '\x1d';
const WEB_KOK = path.join(__dirname, '..');
const REPO_KOK = path.join(WEB_KOK, '..');

function sentetikKod(i, urunSayisi = 250) {
  const urunNo = i % urunSayisi;
  const gtin = '08699504' + String(urunNo).padStart(5, '0') + '2';
  const seri = 'SERI' + String(i).padStart(6, '0');
  const parti = 'P' + String(i % 20).padStart(2, '0');
  const ay = String((i % 12) + 1).padStart(2, '0');
  return `01${gtin}21${seri}${GS}1729${ay}28${GS}10${parti}`;
}

// Not: Sentetik oturum başarısı fiziksel kamera, ışık, yansıma veya gerçek cihaz pil/ısınma başarısı değildir.
test('5.000 okumalık sentetik oturumda artımlı yazma, bellek ve geri bildirim gecikmesi önce/sonra ölçümü', async () => {
  const ADET = 5000;
  const TEKRAR = 250;

  // ÖNCE (artımlı olmayan tam kopya yazma simülasyonu — her 50 okumada bir tüm diziyi serileştirir)
  const onceTaslak = C.yeniTaslak({ sahip: '3:1', sayimId: 53, bolumAdi: 'Raf Performans Önce', kimlik: 'perf-once-0001' });
  let onceYazilanSatir = 0;
  const onceYaz = async (kopya) => {
    onceYazilanSatir += kopya.okumalar.length;
    JSON.stringify(kopya);
  };
  const onceBas = performance.now();
  for (let i = 0; i < ADET; i++) {
    C.okumaEkle(onceTaslak, sentetikKod(i), { simdi: 1000 + i, kimlik: () => `o-${i}`, bugun: '2026-12-17' });
    if (i % 50 === 49) await C.taslakKaydet(onceTaslak, onceYaz);
  }
  const onceSureMs = performance.now() - onceBas;

  // SONRA (artımlı yazma + O(1) okumaBul + önbellekli arama)
  const sonraTaslak = C.yeniTaslak({ sahip: '3:1', sayimId: 53, bolumAdi: 'Raf Performans Sonra', kimlik: 'perf-sonra-0001' });
  let sonraYazilanSatir = 0;
  let sonYazilanUzunluk = 0;
  const sonraYaz = async (t) => {
    const fark = t.okumalar.length - sonYazilanUzunluk;
    sonraYazilanSatir += Math.max(0, fark);
    sonYazilanUzunluk = t.okumalar.length;
  };
  sonraYaz.artimli = true;

  const bellekBas = process.memoryUsage().heapUsed;
  const olcum = C.olcumOlustur(500);
  const sonraBas = performance.now();
  for (let i = 0; i < ADET; i++) {
    const adimBas = performance.now();
    const r = C.okumaEkle(sonraTaslak, sentetikKod(i), { simdi: 1000 + i, kimlik: () => `s-${i}`, bugun: '2026-12-17' });
    assert.equal(r.durum, 'yeni');
    olcum.ekle('geri_bildirim', performance.now() - adimBas);
    if (i % 50 === 49) {
      const yazBas = performance.now();
      await C.taslakKaydet(sonraTaslak, sonraYaz);
      olcum.ekle('yerel_kayit', performance.now() - yazBas);
    }
  }
  // Aynı kutuların tekrarı çift kayıt üretmemeli
  for (let i = 0; i < TEKRAR; i++) {
    const r = C.okumaEkle(sonraTaslak, sentetikKod(i), { simdi: 20000 + i, kimlik: () => `dup-${i}`, bugun: '2026-12-17' });
    assert.equal(r.durum, 'zaten');
  }
  const sonraSureMs = performance.now() - sonraBas;
  const bellekFarkMb = (process.memoryUsage().heapUsed - bellekBas) / (1024 * 1024);
  const istatistik = olcum.ozet();

  assert.equal(sonraTaslak.okumalar.length, ADET, 'Aynı kutudan sıfır çift kayıt olmalı');
  assert.equal(sonraYazilanSatir, ADET, 'Artımlı yazma yalnız yeni satırları yazmalı');
  assert.ok(onceYazilanSatir > sonraYazilanSatir * 20, `Tam yazma (${onceYazilanSatir}) artımlı yazmadan (${sonraYazilanSatir}) çok daha maliyetli`);
  assert.ok(sonraSureMs < onceSureMs, `Artımlı akış (${sonraSureMs.toFixed(1)} ms) tam yazmadan (${onceSureMs.toFixed(1)} ms) hızlı olmalı`);
  assert.ok(istatistik.geri_bildirim.p95Ms < 5, `P95 geri bildirim gecikmesi 5 ms altında olmalı (${istatistik.geri_bildirim.p95Ms} ms)`);
  assert.ok(bellekFarkMb < 120, `5.000 okumalık sentetik oturum bellek artışı makul olmalı (${bellekFarkMb.toFixed(1)} MB)`);
  assert.equal(C.okumaBul(sonraTaslak, 's-4999')?.id, 's-4999');
});

test('10.000 kutuda veri kaybı yok, sıfır çift kayıt, paketli kapanış ve hızlı raf özeti araması', async () => {
  const ADET = 10000;
  const t = C.yeniTaslak({ sahip: '3:1', sayimId: 54, bolumAdi: 'Büyük Raf 10K', kimlik: 'perf-10k-0001' });
  for (let i = 0; i < ADET; i++) {
    const r = C.okumaEkle(t, sentetikKod(i, 400), { simdi: 5000 + i, kimlik: () => `k10-${i}`, bugun: '2026-12-17' });
    assert.equal(r.durum, 'yeni');
  }
  // 200 tekrar okuma: sayı artmamalı
  for (let i = 0; i < 200; i++) {
    assert.equal(C.okumaEkle(t, sentetikKod(i, 400), { simdi: 50000 + i, kimlik: () => `k10d-${i}`, bugun: '2026-12-17' }).durum, 'zaten');
  }
  assert.equal(t.okumalar.length, ADET);
  assert.equal(C.gonderilecekSayisi(t), ADET);

  t.bolum.durum = 'bitti';
  const paketBoyutlari = [];
  let sonSira = 0;
  const gonderilen = await C.esitle(t, {
    kaydet: async () => {},
    gonder: async ({ bolum, okumalar }) => {
      assert.equal(bolum.durum, 'acik');
      paketBoyutlari.push(okumalar.length);
      for (const o of okumalar) assert.equal(o.sira, ++sonSira);
      return {
        bolum: { id: 9, durum: 'acik', surum: paketBoyutlari.length, son_sira: sonSira, kayit_sayisi: sonSira },
        sonuclar: okumalar.map(({ id }) => ({ id, durum: 'eklendi', ilac_id: 1, ilac_adi: 'Deneme İlaç 500 mg', sayilan: 1, sayima_alindi: true }))
      };
    },
    kapat: async (govde) => {
      assert.equal(govde.son_sira, ADET);
      assert.equal(govde.kayit_sayisi, ADET);
      return { bolum: { id: 9, durum: 'bitti', surum: govde.surum, son_sira: ADET, kayit_sayisi: ADET } };
    }
  });

  assert.equal(gonderilen, ADET);
  assert.equal(paketBoyutlari.length, 50);
  assert.equal(t.bolum.gonderilen_durum, 'bitti');
  const oz = C.ozet(t);
  assert.equal(oz.onayli, ADET);
  assert.equal(oz.bekleyen, 0);

  const ozetBas = performance.now();
  const raf = C.rafOzeti(t, null, '2026-12-17');
  const ozetMs = performance.now() - ozetBas;
  assert.equal(raf.sayac.onayli, ADET);
  assert.ok(raf.satirlar.length >= 400);
  assert.ok(ozetMs < 2000, `10.000 kutuluk raf özeti hızlı hesaplanmalı (${ozetMs.toFixed(1)} ms)`);

  // Boş sorgu ve seri araması
  const filtreBas = performance.now();
  const tumu = C.rafSatirlariniSuz(raf.satirlar, 'onayli', '');
  const aranan = C.rafSatirlariniSuz(raf.satirlar, 'tumu', 'SERI009999');
  const filtreMs = performance.now() - filtreBas;
  assert.equal(tumu.length, raf.satirlar.length);
  assert.equal(aranan.length, 1);
  assert.ok(filtreMs < 500, `10.000 kutuda arama/filtre hızlı olmalı (${filtreMs.toFixed(1)} ms)`);
});

test('uyarlanır kamera analiz aralığı yavaş karede yavaşlar, hızlı aktif karede hızlanır ve gri tamponu yeniden kullanılır', () => {
  assert.ok(T.uyarlanirAralikHesapla(140, 290) > 220, 'Yavaş çözümlemede 60 FPS arayüz için aralık açılmalı');
  assert.equal(T.uyarlanirAralikHesapla(350, 400), 360, 'Üst sınır aşılmamalı');
  assert.ok(T.uyarlanirAralikHesapla(140, 100, { duragan: true, bulunanSayisi: 0 }) > 140, 'Durağan boş sahnede CPU/pil korunmalı');
  assert.ok(T.uyarlanirAralikHesapla(140, 45, { bulunanSayisi: 2 }) < 140, 'Hızlı aktif algılamada aralık daralmalı');
  assert.equal(T.uyarlanirAralikHesapla(90, 20, { bulunanSayisi: 3 }), 90, 'Alt sınır aşılmamalı');

  const rgba = new Uint8ClampedArray([100, 150, 200, 255, 20, 40, 60, 255]);
  const tampon = new Uint8ClampedArray(2);
  const cikti = T.gri(rgba, 2, 1, tampon);
  assert.equal(cikti, tampon, 'Mevcut gri tamponu yeniden kullanılmalı');
  assert.equal(cikti[0], (100 + 300 + 200) >> 2);
  assert.equal(cikti[1], (20 + 80 + 60) >> 2);
});

test('SEMA_SURUMU 16 eski veritabanı açılışta performans indekslerini (sürüm 17) ekler', () => {
  const BEKLENEN_INDEKSLER = [
    'idx_sayim_karekodlari_okuma',
    'idx_sayim_karekodlari_skt',
    'idx_sayim_karekodlari_bolum_ilac',
    'idx_sayim_barkod_bolum_ilac',
    'idx_sayim_kontrol_bolum_durum',
    'idx_sayim_gecmis_bolum_islem',
    'idx_sayim_bolumleri_sayim_durum'
  ];
  const ac = (dbYolu) => {
    const cikti = execFileSync(process.execPath, [
      '--no-warnings=ExperimentalWarning', '-e',
      "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
    ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
    return JSON.parse(cikti.trim().split('\n').pop());
  };
  const indeksler = (dbYolu) => {
    const vt = new DatabaseSync(dbYolu);
    try {
      return vt.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
    } finally {
      vt.close();
    }
  };
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-karekod-perf-sema-');
  try {
    const ilk = ac(dbYolu);
    assert.ok(ilk.hedef >= 17);
    assert.equal(ilk.v, ilk.hedef);
    const ilkIndeksler = indeksler(dbYolu);
    for (const ad of BEKLENEN_INDEKSLER) assert.ok(ilkIndeksler.includes(ad), ad);

    const vt = new DatabaseSync(dbYolu);
    try {
      for (const ad of BEKLENEN_INDEKSLER) vt.exec(`DROP INDEX IF EXISTS ${ad}`);
      vt.exec('PRAGMA user_version = 16');
    } finally {
      vt.close();
    }
    const dusurulen = indeksler(dbYolu);
    for (const ad of BEKLENEN_INDEKSLER) assert.ok(!dusurulen.includes(ad), ad + ' silinmiş olmalı');

    const son = ac(dbYolu);
    assert.equal(son.v, son.hedef);
    const yeniIndeksler = indeksler(dbYolu);
    for (const ad of BEKLENEN_INDEKSLER) assert.ok(yeniIndeksler.includes(ad), ad + ' göçle eklenmeli');
  } finally {
    temizle();
  }
});

test('iOS uyumluluk, erişilebilirlik CSS kuralları ve iOS CI iş akışı hazır', () => {
  const css = fs.readFileSync(path.join(WEB_KOK, 'public/mobil/mobil.css'), 'utf8');
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /env\(safe-area-inset-left\)/);
  assert.match(css, /env\(safe-area-inset-right\)/);
  assert.match(css, /100dvh/);
  assert.match(css, /max-width:\s*375px/);
  assert.match(css, /max-height:\s*700px/);
  assert.match(css, /prefers-contrast:\s*more/);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /\.ro-ekran\.klavye-acik/);
  assert.match(css, /\.rs-zoom-hap\s*\{[^}]*min-height:\s*44px/);

  const ci = fs.readFileSync(path.join(REPO_KOK, '.github/workflows/ios-compile.yml'), 'utf8');
  assert.match(ci, /pull_request:/);
  assert.match(ci, /generic\/platform=iOS Simulator/);
  assert.match(ci, /raf-sayim-performans\.test\.js/);
  assert.match(ci, /raf-sayim-cekirdek\.test\.js/);
  assert.match(ci, /ios-acilis\.test\.js/);
});
