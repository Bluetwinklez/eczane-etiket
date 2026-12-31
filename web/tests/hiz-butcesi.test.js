const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const {
  istatistik,
  sayimlariOku,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
} = require('./hiz-fiksturu');
const { toCsv, csvParcalari, csvTamponu } = require('../server/export');
const agirIs = require('../server/agirIs');
const { baseDb, dbContext } = require('../server/db');

const TEKRAR = Math.max(20, Number.parseInt(process.env.ECZAM_HIZ_TEKRAR, 10) || 20);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';

const BUTCE_UCLARI = [
  { yol: '/api/auth/me', mutlakP95Ms: 35, prP95Ms: 250 },
  { yol: '/api/ilaclar/ara?q=Deneme&limit=30', mutlakP95Ms: 120, prP95Ms: 400 },
  // Paket 14: bütün kataloğu tarayan seçici ve sonuçsuz aramalar trigram diziniyle.
  { yol: '/api/ilaclar/ara?q=Deneme%20Urun%2019999&limit=30', mutlakP95Ms: 120, prP95Ms: 400 },
  { yol: '/api/ilaclar/ara?q=yokboyleurun&limit=100&offset=0', mutlakP95Ms: 120, prP95Ms: 400 },
  { yol: '/api/ilaclar/ara?limit=100&offset=0', mutlakP95Ms: 180, prP95Ms: 400 },
  // Planın mevcut panel p95 ölçümü 736 ms. 180 ms hedefi Paket 02'ye bağlı.
  { yol: '/api/satislar/panel-ozet', mutlakP95Ms: 180, prP95Ms: 1200 },
  { yol: '/api/ilaclar?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 400 },
  { yol: '/api/musteriler?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 400 },
  { yol: '/api/satislar?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 400 },
  { yol: '/api/faturalar?limit=50&sayfa=1', mutlakP95Ms: 180, prP95Ms: 450 },
  // Listeden ayrı sorulan "stoğa neden alınmadı" denetimi; kasayı bekletmemesi (yoklama) asıl sınırdır
  { yol: `/api/faturalar/stok-nedenleri?idler=${Array.from({ length: 50 }, (_, i) => i + 1)}`, mutlakP95Ms: 1000, prP95Ms: 1500 },
  { yol: '/api/ilaclar/disa-aktar', mutlakP95Ms: 4000, prP95Ms: 4000, mutlakProbeP95Ms: 100, prProbeP95Ms: 100, enCokBayt: Infinity }
];
const EN_COK_BAYT = 100 * 1024;

async function csvOlc(secenekler) {
  const ornekler = [];
  const durumlar = {};
  // CSV sırasında 15 ms aralıklı yoklamalar ortak okuma kotasını doldurabilir.
  // Her örnekten önce yalnızca test sunucusunun sayacını sıfırla.
  for (let i = 0; i < TEKRAR; i++) {
    const ornek = await ucOlc({ ...secenekler, tekrar: 1, isinma: i === 0 ? 1 : 0 });
    ornekler.push(ornek);
    for (const [durum, adet] of Object.entries(ornek.durumlar)) {
      durumlar[durum] = (durumlar[durum] || 0) + adet;
    }
  }
  const hatalar = ornekler.flatMap((ornek) => ornek.hatalar);
  const birlestir = (alan) => istatistik(ornekler.map((ornek) => ornek[alan].ortanca), { minTekrar: TEKRAR });
  return {
    yol: secenekler.yol,
    tekrar: TEKRAR,
    basari: TEKRAR - hatalar.length,
    hataSayisi: hatalar.length,
    hatalar,
    isinmaHatalari: ornekler[0].isinmaHatalari,
    durumlar,
    http: birlestir('http'),
    govdeBayt: birlestir('govdeBayt'),
    probe: birlestir('probe')
  };
}

test('istatistik hesabi ortanca, p95 ve yetersiz tekrar kurallarini korur', () => {
  const cift = Array.from({ length: 20 }, (_, i) => i + 1);
  const ciftSonuc = istatistik(cift);
  assert.equal(ciftSonuc.olculmedi, false);
  assert.equal(ciftSonuc.n, 20);
  assert.equal(ciftSonuc.ortanca, 10.5);
  assert.equal(ciftSonuc.p95, 19); // ceil(0.95 * 20) = 19. sira

  const tek = Array.from({ length: 21 }, (_, i) => (21 - i) * 10);
  const tekSonuc = istatistik(tek);
  assert.equal(tekSonuc.olculmedi, false);
  assert.equal(tekSonuc.ortanca, 110);
  assert.equal(tekSonuc.p95, 200); // ceil(0.95 * 21) = 20. sira

  const eksik = istatistik(Array.from({ length: 19 }, (_, i) => i + 1));
  assert.equal(eksik.olculmedi, true);
  assert.equal(eksik.ortanca, null);
  assert.equal(eksik.p95, null);
  assert.equal(eksik.n, 19);

  const bos = istatistik([NaN, Infinity, -Infinity]);
  assert.equal(bos.olculmedi, true);
  assert.equal(bos.n, 0);
});

test('HTTP ölçümü yönlendirmeyi başarı saymaz', async (t) => {
  const sunucu = createServer((req, res) => {
    if (req.url === '/yonlendir') res.writeHead(302, { Location: '/sonuc' }).end();
    else res.end('deneme');
  }).listen(0, '127.0.0.1');
  t.after(() => {
    sunucu.closeAllConnections();
    return new Promise((resolve) => sunucu.close(resolve));
  });
  await once(sunucu, 'listening');
  const base = `http://127.0.0.1:${sunucu.address().port}`;
  const olcum = await ucOlc({ base, yol: '/yonlendir', probeYolu: '/sonuc', tekrar: 2, isinma: 0 });
  assert.deepEqual(olcum.durumlar, { 302: 2 });
  assert.equal(olcum.basari, 0);
  assert.equal(olcum.http.olculmedi, true);
  assert.equal(olcum.govdeBayt.n, 0);
});

test('Yavaş HTTP uçlarında aynı anda yalnız bir kasa yoklaması bekler', async (t) => {
  let etkinYoklama = 0;
  let enCokEtkinYoklama = 0;
  const sunucu = createServer(async (req, res) => {
    const probe = req.url === '/probe';
    if (probe) enCokEtkinYoklama = Math.max(enCokEtkinYoklama, ++etkinYoklama);
    await bekle(probe ? 25 : 70);
    if (probe) etkinYoklama--;
    res.end('deneme');
  }).listen(0, '127.0.0.1');
  t.after(() => {
    sunucu.closeAllConnections();
    return new Promise((resolve) => sunucu.close(resolve));
  });
  await once(sunucu, 'listening');
  const base = `http://127.0.0.1:${sunucu.address().port}`;
  const olcum = await ucOlc({ base, yol: '/sonuc', probeYolu: '/probe', tekrar: 2, isinma: 0, probeAraligiMs: 2 });
  assert.equal(olcum.probe.n, 2);
  assert.equal(olcum.govdeBayt.p95, 6);
  assert.equal(enCokEtkinYoklama, 1);
});

test('20.000+ urunluk gercek disk fiksturu sayimlari ve ayri istemciyle 20 tekrarli hiz butcesi', { timeout: 240000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  let sunucu = null;
  t.after(async () => {
    try {
      if (sunucu) await sunucu.kapat();
    } finally {
      fikstur.temizle();
    }
    assert.equal(fs.existsSync(fikstur.dizin), false, 'Gecici fikstur dizini temizlenmeli');
  });

  // Gercek dosya ve sayim denetimi
  assert.equal(fs.existsSync(fikstur.dbYolu), true, 'Gercek SQLite dosyasi diskte olusmali');
  const diskDb = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    assert.deepEqual({ ...sayimlariOku(diskDb) }, fikstur.sayimlar);
    assert.equal(diskDb.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad GLOB 'Deneme Urun *'").get().n, 20000);
    assert.equal(diskDb.prepare('SELECT COUNT(*) AS n FROM satis_kalemleri').get().n, 180000);
  } finally {
    diskDb.close();
  }
  assert.ok(fikstur.dosyaBayt > 10 * 1024 * 1024, `Dosya boyutu beklenenden kucuk: ${fikstur.dosyaBayt} bayt`);
  assert.ok(fikstur.sayimlar.urun >= 20000, `Urun sayisi yetersiz: ${fikstur.sayimlar.urun}`);
  assert.ok(fikstur.sayimlar.musteri >= 8000, `Musteri sayisi yetersiz: ${fikstur.sayimlar.musteri}`);
  assert.ok(fikstur.sayimlar.satis >= 60000, `Satis sayisi yetersiz: ${fikstur.sayimlar.satis}`);
  assert.ok(fikstur.sayimlar.satisKalemi >= 180000, `Satis kalemi yetersiz: ${fikstur.sayimlar.satisKalemi}`);
  assert.ok(fikstur.sayimlar.fatura >= 4000, `Fatura sayisi yetersiz: ${fikstur.sayimlar.fatura}`);
  assert.ok(fikstur.sayimlar.faturaKalemi >= 40000, `Fatura kalemi yetersiz: ${fikstur.sayimlar.faturaKalemi}`);
  assert.ok(fikstur.sayimlar.tedarikci >= 32, `Tedarikci sayisi yetersiz: ${fikstur.sayimlar.tedarikci}`);
  assert.ok(fikstur.sayimlar.parti >= 15000, `Parti sayisi yetersiz: ${fikstur.sayimlar.parti}`);

  t.diagnostic(
    `Fikstur: ${fikstur.sayimlar.urun} urun, ${fikstur.sayimlar.musteri} musteri, ` +
    `${fikstur.sayimlar.satis} satis, ${fikstur.sayimlar.satisKalemi} kalem, ` +
    `${fikstur.sayimlar.fatura} fatura, ${fikstur.sayimlar.faturaKalemi} fatura kalemi, ` +
    `${fikstur.sayimlar.parti} parti (${(fikstur.dosyaBayt / 1048576).toFixed(1)} MiB, ${fikstur.sureMs.toFixed(0)} ms)`
  );

  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  assert.notEqual(sunucu.pid, process.pid, 'HTTP istemcisi sunucudan ayri surecte olmali');

  const sonuclar = [];
  const asilanEsikler = [];
  let temelYoklamaMs = 5;

  for (const hedef of BUTCE_UCLARI) {
    const oncekiAsimSayisi = asilanEsikler.length;
    const olc = hedef.yol === '/api/ilaclar/disa-aktar' ? csvOlc : ucOlc;
    const olcum = await olc({
      base: sunucu.base,
      cerez: sunucu.cerez,
      yol: hedef.yol,
      tekrar: TEKRAR,
      isinma: 1,
      kotaSifirla: sunucu.kotaSifirla
    });
    sonuclar.push({ hedef, olcum });

    if (hedef.yol === '/api/auth/me' && !olcum.http.olculmedi) {
      temelYoklamaMs = Math.max(1, olcum.http.ortanca);
    }

    const ozetSatir =
      `${hedef.yol} | n=${olcum.basari}/${olcum.tekrar} hata=${olcum.hataSayisi} | ` +
      `HTTP ${sureOzeti(olcum.http)} | ` +
      `gövde ${olcum.govdeBayt.olculmedi ? 'ölçülmedi' : `${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB`} | ` +
      `yoklama ${sureOzeti(olcum.probe)} | v${sunucu.surum}`;
    t.diagnostic(ozetSatir);

    if (olcum.basari !== TEKRAR) asilanEsikler.push(`${hedef.yol} ${olcum.basari}/${TEKRAR} başarı: ${JSON.stringify(olcum.hatalar)}`);
    if (olcum.probe.olculmedi) asilanEsikler.push(`${hedef.yol} yoklama ${olcum.probe.n}/${TEKRAR} ölçüm`);
    const baytSiniri = hedef.enCokBayt ?? EN_COK_BAYT;
    if (olcum.govdeBayt.p95 > baytSiniri) asilanEsikler.push(`${hedef.yol} gövde p95 ${olcum.govdeBayt.p95} > ${baytSiniri} bayt`);

    const normalizeOlcek = Math.min(3, Math.max(1, temelYoklamaMs / 5));
    const httpSiniri = MUTLAK_ESIK ? hedef.mutlakP95Ms : hedef.prP95Ms * normalizeOlcek;
    const probeSiniri = MUTLAK_ESIK
      ? (hedef.mutlakProbeP95Ms ?? 100)
      : (hedef.prProbeP95Ms ?? hedef.prP95Ms * normalizeOlcek);
    for (const [ad, ozet, sinir] of [['HTTP', olcum.http, httpSiniri], ['Yoklama', olcum.probe, probeSiniri]]) {
      if (ozet.p95 > sinir) asilanEsikler.push(`${hedef.yol} ${ad} p95 ${ozet.p95.toFixed(1)} ms > ${sinir.toFixed(1)} ms`);
    }
    olcum.basarisiz = asilanEsikler.length > oncekiAsimSayisi;
  }

  // Tam CSV satir kiyasi ve gecis sozlesmesi denetimi (ayni 20.000+ urunluk disk fiksturunde)
  await sunucu.kotaSifirla();
  const csvYanit = await fetch(sunucu.base + '/api/ilaclar/disa-aktar', { headers: { Cookie: sunucu.cerez } });
  assert.equal(csvYanit.status, 200);
  assert.match(csvYanit.headers.get('content-type') || '', /^text\/csv; charset=utf-8/i);
  const csvTampon = Buffer.from(await csvYanit.arrayBuffer());
  assert.deepEqual(csvTampon.subarray(0, 3), Buffer.from([0xEF, 0xBB, 0xBF]), 'CSV UTF-8 BOM ile baslamali');
  const csvMetin = csvTampon.toString('utf8');

  const refDb = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  let beklenenCsv;
  try {
    const subeId = refDb.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const refSatirlar = refDb.prepare(`
      SELECT i.ad, i.barkod, i.kategori, i.uretici, i.etken_madde,
             i.receteli, i.raf_konumu, COALESCE(s.stok, 0) AS stok,
             i.kritik_stok, i.alis_fiyati, i.satis_fiyati,
             (SELECT MIN(p.skt) FROM ilac_partileri p
               WHERE p.ilac_id = i.id AND p.sube_id = ? AND p.miktar > 0) AS en_yakin_skt
      FROM ilaclar i
      LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
      ORDER BY i.ad, i.id
    `).all(subeId, subeId).map((r) => ({ ...r, receteli: r.receteli ? 'Evet' : 'Hayır' }));
    beklenenCsv = '\uFEFF' + toCsv(refSatirlar, [
      { alan: 'ad', baslik: 'Ad' },
      { alan: 'barkod', baslik: 'Barkod' },
      { alan: 'kategori', baslik: 'Kategori' },
      { alan: 'uretici', baslik: 'Üretici' },
      { alan: 'etken_madde', baslik: 'Etken Madde' },
      { alan: 'receteli', baslik: 'Reçeteli' },
      { alan: 'raf_konumu', baslik: 'Raf' },
      { alan: 'stok', baslik: 'Stok' },
      { alan: 'kritik_stok', baslik: 'Kritik Stok' },
      { alan: 'alis_fiyati', baslik: 'Alış Fiyatı' },
      { alan: 'satis_fiyati', baslik: 'Satış Fiyatı' },
      { alan: 'en_yakin_skt', baslik: 'En Yakın SKT' }
    ]);
  } finally {
    refDb.close();
  }
  const gelenSatirlar = csvMetin.split('\n');
  const beklenenSatirlar = beklenenCsv.split('\n');
  assert.equal(gelenSatirlar.length, beklenenSatirlar.length, 'CSV satir sayisi tam katalogla eslesmeli');
  assert.equal(gelenSatirlar.length, fikstur.sayimlar.urun + 1, 'Baslik + tum urunler CSV icinde olmali');
  for (let i = 0; i < beklenenSatirlar.length; i++) {
    if (gelenSatirlar[i] !== beklenenSatirlar[i]) {
      assert.fail(`CSV satir ${i + 1} farkli:\n  gelen:    ${gelenSatirlar[i]}\n  beklenen: ${beklenenSatirlar[i]}`);
    }
  }

  // Eski istemciler geçiş sırasında tam katalog almaya devam eder.
  const varsayilanYanit = await fetch(sunucu.base + '/api/ilaclar', { headers: { Cookie: sunucu.cerez } });
  assert.equal(varsayilanYanit.status, 200);
  assert.equal(varsayilanYanit.headers.get('deprecation'), 'true');
  assert.match(varsayilanYanit.headers.get('link') || '', /\/api\/ilaclar\/ara/);
  assert.equal(varsayilanYanit.headers.get('x-katalog-gecis'), 'tumu=1');
  assert.equal(Number(varsayilanYanit.headers.get('x-toplam')), fikstur.sayimlar.urun);
  const varsayilanListe = await varsayilanYanit.json();
  assert.equal(varsayilanListe.length, fikstur.sayimlar.urun);

  // Acik ?tumu=1 gecis yolu tum satirlari doner ve gecis basliklarini tasir
  const tumuYanit = await fetch(sunucu.base + '/api/ilaclar?tumu=1', { headers: { Cookie: sunucu.cerez } });
  assert.equal(tumuYanit.status, 200);
  assert.equal(tumuYanit.headers.get('deprecation'), 'true');
  assert.equal(tumuYanit.headers.get('x-katalog-gecis'), 'tumu=1');
  assert.equal(Number(tumuYanit.headers.get('x-toplam')), fikstur.sayimlar.urun);
  const tumuListe = await tumuYanit.json();
  assert.deepEqual(tumuListe, varsayilanListe);

  const raporYolu = process.env.ECZAM_HIZ_RAPOR_DOSYASI;
  if (raporYolu) {
    for (const { hedef, olcum } of sonuclar.filter(({ olcum }) => olcum.basarisiz)) {
      try {
        olcum.sorguPlani = await sunucu.sorguPlaniniAl(hedef.yol);
      } catch (hata) {
        olcum.sorguPlani = { hata: hata.message };
      }
    }
    fs.mkdirSync(path.dirname(raporYolu), { recursive: true });
    fs.writeFileSync(raporYolu, JSON.stringify({
      tarih: new Date().toISOString(),
      surum: sunucu.surum,
      mutlakEsik: MUTLAK_ESIK,
      tekrar: TEKRAR,
      asilanEsikler,
      fikstur: {
        sayimlar: fikstur.sayimlar,
        dosyaBayt: fikstur.dosyaBayt,
        olusturmaMs: Number(fikstur.sureMs.toFixed(1))
      },
      uclar: sonuclar.map(({ hedef, olcum }) => ({
        yol: hedef.yol,
        mutlakP95Ms: hedef.mutlakP95Ms,
        enCokBayt: hedef.enCokBayt ?? EN_COK_BAYT,
        basari: olcum.basari,
        hataSayisi: olcum.hataSayisi,
        hatalar: olcum.hatalar,
        isinmaHatalari: olcum.isinmaHatalari,
        durumlar: olcum.durumlar,
        sorguPlani: olcum.sorguPlani,
        http: olcum.http,
        govdeBayt: olcum.govdeBayt,
        probe: olcum.probe
      }))
    }, null, 2));
  }
  assert.deepEqual(asilanEsikler, []);
});

function sureOzeti(ozet) {
  return ozet.olculmedi ? 'ölçülmedi' : `${ozet.ortanca.toFixed(1)} / ${ozet.p95.toFixed(1)} ms`;
}

test('parca parca CSV uretimi toCsv ile bayt bayt aynidir ve formul kacisini korur', () => {
  const sutunlar = [
    { alan: 'ad', baslik: 'Ad' },
    { alan: 'not', baslik: 'Not' },
    { alan: 'fiyat', baslik: 'Fiyat' }
  ];
  for (const adet of [0, 1, 2, 3, 5, 10, 11]) {
    const satirlar = Array.from({ length: adet }, (_, i) => ({
      ad: i % 3 === 0 ? `=SUM(A1);Deneme "Urun" ${i}` : `Deneme Urun ${i}`,
      not: i % 2 === 0 ? 'Satir 1\nSatir 2' : 'İğde Şurup',
      fiyat: -12.5 + i
    }));
    let okunan = 0;
    function* kaynak() {
      for (const satir of satirlar) {
        okunan++;
        yield satir;
      }
    }
    const akis = csvParcalari(kaynak(), sutunlar, { parcaSatiri: 3 });
    const ilk = akis.next();
    assert.equal(okunan, Math.min(adet, 2), 'İlk parça için kaynak tamamen okunmamalı');
    assert.deepEqual(Buffer.concat([ilk.value, ...akis]), csvTamponu(satirlar, sutunlar, { parcaSatiri: 3 }));
    const tampon = csvTamponu(satirlar, sutunlar, { parcaSatiri: 3 });
    assert.equal(tampon.toString('utf8'), '\uFEFF' + toCsv(satirlar, sutunlar), `adet=${adet}`);
    if (adet > 0) assert.ok(tampon.toString('utf8').includes(`"'=SUM(A1),Deneme ""Urun"" 0";"Satir 1\nSatir 2";-12.5`));
  }
});

test('katalog CSV rol yetkisi, sira ve gecis sozlesmesi kurallarini korur', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const admin = await girisliIstemci(base, 'admin');
  const eczaci = await girisliIstemci(base, 'eczaci');
  const kasiyer = await girisliIstemci(base, 'kasiyer');

  // Kasiyer CSV indiremez
  const kasiyerCsv = await fetch(base + '/api/ilaclar/disa-aktar', { headers: { Cookie: kasiyer.cerez() } });
  assert.equal(kasiyerCsv.status, 403);

  // Admin ve eczaci CSV indirebilir ve ayni sira/icerigi alir
  const [adminCsvRes, eczaciCsvRes] = await Promise.all([
    fetch(base + '/api/ilaclar/disa-aktar', { headers: { Cookie: admin.cerez() } }),
    fetch(base + '/api/ilaclar/disa-aktar', { headers: { Cookie: eczaci.cerez() } })
  ]);
  assert.equal(adminCsvRes.status, 200);
  assert.equal(eczaciCsvRes.status, 200);
  const adminCsv = Buffer.from(await adminCsvRes.arrayBuffer()).toString('utf8');
  const eczaciCsv = Buffer.from(await eczaciCsvRes.arrayBuffer()).toString('utf8');
  assert.equal(adminCsv, eczaciCsv);
  assert.ok(adminCsv.startsWith('\uFEFFAd;Barkod;Kategori;Üretici;Etken Madde;Reçeteli;Raf;Stok;Kritik Stok;Alış Fiyatı;Satış Fiyatı;En Yakın SKT'));

  // Kasiyer ?tumu=1 ve varsayilan /api/ilaclar yollarinda alis_fiyati goremez
  for (const yol of ['/api/ilaclar', '/api/ilaclar?tumu=1']) {
    const r = await kasiyer.get(yol);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data) && r.data.length > 0);
    for (const satir of r.data) {
      assert.equal('alis_fiyati' in satir, false, `${yol} kasiyere alis_fiyati donmemeli`);
      assert.equal('arama_metni' in satir, false, `${yol} arama_metni donmemeli`);
    }
  }

  const ref = await admin.get('/api/ilaclar?tumu=1');
  assert.equal(ref.headers.get('x-katalog-gecis'), 'tumu=1');
});

test('katalog geçiş bağlantısı ürün tipini ve yetkili şube seçimini korur', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const admin = await girisliIstemci(base, 'admin');
  const r = await admin.get('/api/ilaclar?tumu=1&sube_id=all&urun_tipi=dermokozmetik');
  const link = r.headers.get('link').match(/^<([^>]+)>/)[1];
  const params = new URL(link, base).searchParams;
  assert.equal(params.get('sube_id'), 'all');
  assert.equal(params.get('urun_tipi'), 'dermokozmetik');
  assert.deepEqual((await admin.get('/api/ilaclar?tumu=1&urun_tipi=ilac&urun_tipi=dermokozmetik')).data, []);
});

test('şubesi olmayan kullanıcı katalogdan şubelerin stok ve parti toplamını alamaz', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const eczaci = await girisliIstemci(base, 'eczaci');
  const subeId = baseDb.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  const id = baseDb.prepare("INSERT INTO ilaclar (ad) VALUES ('Deneme Urun Sube')").run().lastInsertRowid;
  t.after(() => {
    baseDb.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(subeId);
    baseDb.prepare('DELETE FROM ilaclar WHERE id = ?').run(id);
  });
  baseDb.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 987)').run(id, subeId);
  baseDb.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ?, 'DENEME', '2035-01-01', 987, 987)").run(id, subeId);
  baseDb.prepare("UPDATE kullanicilar SET sube_id = NULL WHERE kullanici_adi = 'eczaci'").run();
  for (const yol of ['/api/ilaclar?tumu=1&sube_id=all', '/api/ilaclar/ara?q=Deneme+Urun+Sube&sube_id=all']) {
    const r = await eczaci.get(yol);
    const urun = (r.data.satirlar ?? r.data).find((satir) => satir.id === id);
    assert.deepEqual([urun.stok, urun.en_yakin_skt, urun.aktif_parti_sayisi], [0, null, 0]);
  }
  const csv = await eczaci.get('/api/ilaclar/disa-aktar?sube_id=all');
  assert.ok(csv.data.split('\n').includes('Deneme Urun Sube;;;;;Hayır;;0;10;0;0;'));
});

test('katalog CSV eski kayıtlardaki boş reçete alanını Hayır olarak yazar', async () => {
  const id = baseDb.prepare("INSERT INTO ilaclar (ad, receteli) VALUES ('Deneme Urun Bos Recete', '')").run().lastInsertRowid;
  try {
    const csv = await agirIs.calistir('ilacCsv', { subeId: 1 });
    assert.ok(csv.toString().split('\n').includes('Deneme Urun Bos Recete;;;;;Hayır;;0;10;0;0;'));
  } finally {
    baseDb.prepare('DELETE FROM ilaclar WHERE id = ?').run(id);
  }
});

test('katalog işçisi önceden, çalışırken ve kuyruktayken iptal edilebilir', async () => {
  const iptal = new AbortController();
  iptal.abort();
  await assert.rejects(() => agirIs.calistir('ilacCsv', { subeId: 1 }, { signal: iptal.signal }), { code: 'ABORT_ERR' });
  const fikstur = await diskFiksturuOlustur({
    urun: 100, musteri: 20, satis: 20, satisKalemi: 60, fatura: 4, faturaKalemi: 40, tedarikci: 4
  });
  const baglanti = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  const baslat = (signal) => dbContext.run(baglanti, () => agirIs.calistir('ilacCsv', { subeId: 1 }, { signal }));
  const calisan = new AbortController();
  const siradaki = new AbortController();
  try {
    const birinci = baslat(calisan.signal);
    const ikinci = baslat();
    const ucuncu = baslat(siradaki.signal);
    const denetim = Promise.allSettled([
      assert.rejects(birinci, { code: 'ABORT_ERR' }),
      ikinci,
      assert.rejects(ucuncu, { code: 'ABORT_ERR' })
    ]);
    siradaki.abort();
    calisan.abort();
    const [calisanSonuc, tamamlanan, kuyrukSonuc] = await denetim;
    for (const sonuc of [calisanSonuc, tamamlanan, kuyrukSonuc]) {
      if (sonuc.status === 'rejected') throw sonuc.reason;
    }
    assert.ok(Buffer.isBuffer(tamamlanan.value));
  } finally {
    baglanti.close();
    fikstur.temizle();
  }
});

// Paket 14: trigram dizinli ürün araması eski instr() yoluyla aynı satırları aynı sırayla verir.
const TURKCE_URUNLER = [
  ['İĞNE Şurup', '8690000000101', 'Vitamin', 'parasetamol', 'A1'],
  ['ışık kremi', '8690000000102', 'Dermokozmetik', null, 'B2'],
  ['IŞIK Losyon', '8690000000103', null, 'Çinko', null],
  ['Isik Deneme', '8690000000104', 'VİTAMİN', null, 'ç3'],
  ['Çay Ağacı Yağı', '8690000000105', 'Göz', 'ÜRE', 'Ç3'],
  ['Göz Damlası Ü', null, 'Deneme "Tırnak" Kategori', 'a"b', null],
  ['Deneme Urun OR NOT', '8690000000107', 'NEAR(x)*', '%_', 'raf-1'],
  ['iğde Şampuan', '8690000000108', 'Şampuan', 'İyot', 'a1']
];
const TURKCE_ARAMALAR = [
  'iğne', 'İĞNE', 'IŞIK', 'ışık', 'isik', 'Isik', 'ISIK', 'çay ağ', 'Ü', 'ü', 'ür', 'üre', 'a1', 'A1', 'ç3', 'Ç3',
  '86', '869', '8690000000105', 'vitamin', 'VİTAMİN', 'vıtamın', 'para', 'parasetamol x', '"', 'a"b', '"tırnak"',
  'or not', 'OR', 'NEAR(x)', '*', '%_', "x'y", 'ne ş', 'şam', 'İyot', 'iyot', 'deneme', 'raf-1', '   ', 'kremi\u0000'
];

function katalogKopyasi(dosya, { dizinsiz }) {
  baseDb.prepare('VACUUM INTO ?').run(dosya);
  const vt = new DatabaseSync(dosya);
  if (dizinsiz) {
    vt.exec('DROP TRIGGER ilac_arama_fts_guncelle; DROP TRIGGER ilac_arama_fts_sil; DROP TABLE ilac_arama_fts;');
  }
  return vt;
}

test('ürün araması: trigram dizini ile eski instr yolu Türkçe harflerde aynı sonucu ve sırayı verir', (t) => {
  const { katalogSayfasi } = require('../server/katalog');
  const ekle = baseDb.prepare('INSERT INTO ilaclar (ad, barkod, kategori, etken_madde, raf_konumu) VALUES (?, ?, ?, ?, ?)');
  const idler = TURKCE_URUNLER.map((u) => Number(ekle.run(...u).lastInsertRowid));
  const dizin = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'eczam-fts-'));
  const yeni = katalogKopyasi(path.join(dizin, 'yeni.db'), { dizinsiz: false });
  const eski = katalogKopyasi(path.join(dizin, 'eski.db'), { dizinsiz: true });
  t.after(() => {
    yeni.close();
    eski.close();
    fs.rmSync(dizin, { recursive: true, force: true });
    baseDb.prepare(`DELETE FROM ilaclar WHERE id IN (${idler.join(',')})`).run();
  });
  const planlar = [];
  const { prepare } = yeni;
  yeni.prepare = function (sql) {
    if (sql.includes('i.id IN (SELECT rowid FROM ilac_arama_fts')) planlar.push(prepare.call(this, `EXPLAIN QUERY PLAN ${sql}`));
    return prepare.call(this, sql);
  };
  let eslesmeVar = 0;
  for (const q of TURKCE_ARAMALAR) {
    for (const sirala of ['ad', 'ad_ters', 'stok']) {
      const sorgu = { q, sirala, limit: 100, offset: 0 };
      const a = dbContext.run(eski, () => katalogSayfasi(1, sorgu, 'admin'));
      const b = dbContext.run(yeni, () => katalogSayfasi(1, sorgu, 'admin'));
      assert.deepEqual(b, a, `arama ${JSON.stringify(q)} sıra ${sirala}`);
      eslesmeVar += a.toplam > 0 ? 1 : 0;
    }
  }
  assert.ok(eslesmeVar > 40, 'Aramaların çoğu en az bir ürün bulmalı');
  assert.ok(planlar.length > 0, '3+ karakterlik aramalar trigram dizinini kullanmalı');
  delete yeni.prepare;
  // Kısa arama ve barkod tam eşleşmesi eski davranışla aynı kalır.
  const ara = (q) => dbContext.run(yeni, () => katalogSayfasi(1, { q, limit: 100 }, 'admin').satirlar.map((r) => r.ad));
  assert.deepEqual(ara('IŞIK'), ['IŞIK Losyon', 'ışık kremi']);
  assert.deepEqual(ara('Isik'), ['Isik Deneme']);
  // Resmî listeler Türkçesiz büyük harf yazar (CORASPIN): noktalı i ile arayan da bulur
  assert.deepEqual(ara('isik'), ['Isik Deneme']);
  assert.deepEqual(dbContext.run(yeni, () => katalogSayfasi(1, { barkod: '8690000000105', limit: 1 }, 'admin', false).satirlar.map((r) => r.ad)), ['Çay Ağacı Yağı']);
});

test('ürün arama dizini ekleme, ad/barkod değişikliği ve silmede eşzamanlı kalır', () => {
  const ara = (q) => baseDb.prepare('SELECT rowid AS id FROM ilac_arama_fts WHERE ilac_arama_fts MATCH ? ORDER BY rowid').all(`"${q}"`).map((r) => r.id);
  const id = Number(baseDb.prepare("INSERT INTO ilaclar (ad, barkod) VALUES ('Deneme Şeftali Özü', '8690000000999')").run().lastInsertRowid);
  try {
    assert.deepEqual(ara('şeftali'), [id]);
    assert.deepEqual(ara('0000999'), [id]);
    baseDb.prepare("UPDATE ilaclar SET ad = 'Deneme Ilgaz Kayısı', barkod = '8690000000888' WHERE id = ?").run(id);
    assert.deepEqual(ara('şeftali'), []);
    assert.deepEqual(ara('0000999'), []);
    assert.deepEqual(ara('ılgaz kayısı'), [id]);
    assert.deepEqual(ara('0000888'), [id]);
    baseDb.prepare("UPDATE ilaclar SET satis_fiyati = 12 WHERE id = ?").run(id);
    assert.deepEqual(ara('ılgaz'), [id]);
  } finally {
    baseDb.prepare('DELETE FROM ilaclar WHERE id = ?').run(id);
  }
  assert.deepEqual(ara('ılgaz'), []);
  const { n: dizinde } = baseDb.prepare('SELECT COUNT(*) AS n FROM ilac_arama_fts').get();
  const { n: urunde } = baseDb.prepare('SELECT COUNT(*) AS n FROM ilaclar WHERE arama_metni IS NOT NULL').get();
  assert.equal(dizinde, urunde);
});

test('ürün arama dizini eski veritabanında bir kez kurulur, sonraki açılışta yeniden doldurulmaz', { timeout: 120000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur({
    urun: 2000, musteri: 10, satis: 10, satisKalemi: 30, fatura: 2, faturaKalemi: 20, tedarikci: 2
  });
  t.after(() => fikstur.temizle());
  const sayim = () => {
    const vt = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
    try {
      return vt.prepare(`SELECT (SELECT COUNT(*) FROM ilac_arama_fts) AS dizin,
        (SELECT COUNT(*) FROM ilaclar WHERE arama_metni IS NOT NULL) AS urun,
        (SELECT COUNT(*) FROM ilac_arama_fts WHERE ilac_arama_fts MATCH '"deneme urun 1999"') AS bulunan,
        (SELECT COUNT(*) FROM sqlite_schema WHERE name LIKE 'ilac_arama_fts%') AS nesne`).get();
    } finally {
      vt.close();
    }
  };
  const beklenen = { dizin: fikstur.sayimlar.urun, urun: fikstur.sayimlar.urun, bulunan: 1, nesne: 8 };
  assert.ok(fikstur.sayimlar.urun >= 2000);
  assert.deepEqual({ ...sayim() }, beklenen);
  // Dizin öncesi sürümden gelen dosya: tablo ve tetikleyiciler yok.
  const eski = new DatabaseSync(fikstur.dbYolu);
  eski.exec('DROP TRIGGER ilac_arama_fts_guncelle; DROP TRIGGER ilac_arama_fts_sil; DROP TABLE ilac_arama_fts; PRAGMA wal_checkpoint(TRUNCATE);');
  eski.close();
  const sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  try {
    const r = await fetch(sunucu.base + '/api/ilaclar/ara?q=' + encodeURIComponent('DENEME URUN 1999') + '&limit=5', { headers: { Cookie: sunucu.cerez } });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).satirlar.map((s) => s.ad), ['Deneme Urun 1999']);
  } finally {
    await sunucu.kapat();
  }
  assert.deepEqual({ ...sayim() }, beklenen);
  // İkinci açılış dizini yeniden kurmaz: şema kaydı ve içerik aynı kalır.
  const kayit = () => {
    const vt = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
    try {
      return vt.prepare("SELECT rowid, sql FROM sqlite_schema WHERE name IN ('ilac_arama_fts', 'idx_ilaclar_raf_arama') ORDER BY name").all().map((r) => ({ ...r }));
    } finally {
      vt.close();
    }
  };
  const once = kayit();
  require('node:child_process').execFileSync(process.execPath, ['-e', "require('./server/db').baseDb.close()"], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: fikstur.dbYolu }, stdio: 'ignore'
  });
  assert.equal(once.length, 2);
  assert.deepEqual(kayit(), once);
  assert.deepEqual({ ...sayim() }, beklenen);
});

// Paket 18: müşteri ve ÜTS dosyaları salt okunur işçide üretilir.
const MUSTERI_CSV_YOLU = '/api/musteriler/disa-aktar';
const UTS_CSV_YOLU = '/api/uts/csv';
const MUSTERI_CSV_BASLIK = '﻿Ad Soyad;Telefon;E-posta;Doğum Tarihi;Adres;İleti İzni;Segment;Son Alım;Veresiye Bakiyesi (TL)';
const UTS_CSV_BASLIK = '﻿Tarih;Satış No;Ürün No (Barkod);Ürün;Lot;Seri;Adet;Alıcı TC;Durum';
const DOSYA_BUTCELERI = [
  { yol: MUSTERI_CSV_YOLU, httpP95Ms: 4000, probeP95Ms: 100, olayDongusuP95Ms: 200 },
  { yol: UTS_CSV_YOLU, httpP95Ms: 4000, probeP95Ms: 100, olayDongusuP95Ms: 200 },
  { yol: `${UTS_CSV_YOLU}?durum=bekliyor&bas=2025-01-01&bit=2026-12-31`, httpP95Ms: 4000, probeP95Ms: 100, olayDongusuP95Ms: 200 }
];

// Fikstürde ürünlerin onda biri medikal olur; müşterilerin yarısında cari hareket bulunur.
function dosyaVerisiEkle(dbYolu) {
  const db = new DatabaseSync(dbYolu);
  try {
    db.exec('BEGIN');
    db.exec("UPDATE ilaclar SET urun_tipi = 'medikal' WHERE ad GLOB 'Deneme Urun *' AND id % 10 = 0");
    db.exec("UPDATE satislar SET hasta_tc = '10000000146' WHERE id % 7 = 0");
    const cari = db.prepare('INSERT INTO cari_hareketler (musteri_id, tip, tutar) VALUES (?, ?, ?)');
    for (const { id } of db.prepare('SELECT id FROM musteriler WHERE id % 2 = 0').all()) {
      cari.run(id, 'borc', 100.1 + (id % 37));
      if (id % 4 === 0) cari.run(id, 'tahsilat', 40.05);
    }
    // Formül gibi başlayan metinler dosyada hücre olarak kalmalı.
    db.exec(`UPDATE musteriler SET ad_soyad = ' =HYPERLINK("http://ornek.invalid";"Deneme")' WHERE id = (SELECT MIN(id) FROM musteriler)`);
    const kalem = db.prepare(`SELECT k.id FROM satis_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id JOIN satislar s ON s.id = k.satis_id
      WHERE i.urun_tipi = 'medikal' ORDER BY s.tarih DESC, k.id DESC LIMIT 1`).get();
    db.prepare("UPDATE satis_kalemleri SET ilac_adi = ? WHERE id = ?").run('\t=1+1;Deneme "Medikal"', kalem.id);
    db.exec('COMMIT');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
}

// Eski müşteri CSV'si: bakiye müşteri başına ayrı sorguyla bulunurdu.
function beklenenMusteriCsv(baglanti) {
  const segmentler = new Map(agirIs.musteriSegmentleriHesapla(baglanti).map((m) => [m.id, m]));
  const bakiye = baglanti.prepare(
    "SELECT COALESCE(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 0) AS bakiye FROM cari_hareketler WHERE musteri_id = ?"
  );
  const satirlar = baglanti.prepare('SELECT * FROM musteriler ORDER BY ad_soyad, id').all().map((m) => ({
    ...m,
    ileti_izni: m.ileti_izni ? 'Evet' : 'Hayır',
    segment: segmentler.get(m.id)?.segment_adi ?? '',
    son_alim: segmentler.get(m.id)?.son_alim?.slice(0, 10) ?? '',
    bakiye: Math.round(bakiye.get(m.id).bakiye * 100) / 100
  }));
  return '﻿' + toCsv(satirlar, [
    { alan: 'ad_soyad', baslik: 'Ad Soyad' },
    { alan: 'telefon', baslik: 'Telefon' },
    { alan: 'email', baslik: 'E-posta' },
    { alan: 'dogum_tarihi', baslik: 'Doğum Tarihi' },
    { alan: 'adres', baslik: 'Adres' },
    { alan: 'ileti_izni', baslik: 'İleti İzni' },
    { alan: 'segment', baslik: 'Segment' },
    { alan: 'son_alim', baslik: 'Son Alım' },
    { alan: 'bakiye', baslik: 'Veresiye Bakiyesi (TL)' }
  ]);
}

// Eski ÜTS sorgusu (satış kalemlerinden başlayan plan) referans çıktıyı üretir.
function beklenenUtsCsv(baglanti, subeId) {
  const gun = "date(s.tarih, '+3 hours')";
  const satirlar = baglanti.prepare(
    `SELECT s.id AS satis_id, ${gun} AS gun, k.ilac_adi, i.barkod,
            k.adet - COALESCE((SELECT SUM(adet) FROM iade_kalemleri WHERE satis_kalem_id = k.id), 0) AS net_adet,
            COALESCE(s.hasta_tc, m.tc_no) AS tc, COALESCE(u.durum, 'bekliyor') AS durum, u.lot, u.seri
     FROM satis_kalemleri k JOIN satislar s ON s.id = k.satis_id JOIN ilaclar i ON i.id = k.ilac_id
     LEFT JOIN musteriler m ON m.id = s.musteri_id LEFT JOIN uts_bildirimleri u ON u.satis_kalem_id = k.id
     WHERE s.sube_id = ? AND i.urun_tipi = 'medikal' AND u.satis_kalem_id IS NULL
     ORDER BY s.tarih DESC, k.id DESC LIMIT 2000`
  ).all(subeId).filter((r) => r.net_adet > 0);
  const h = agirIs.utsCsvHucre;
  return [UTS_CSV_BASLIK, ...satirlar.map((r) => [r.gun, r.satis_id, h(r.barkod), h(r.ilac_adi), h(r.lot), h(r.seri), r.net_adet, h(r.tc), r.durum].join(';'))].join('\r\n');
}

// utsSatirlari'nin çalıştırdığı liste sorgusunun planını aynı parametrelerle çıkarır.
function utsPlani(baglanti, subeId, sorgu) {
  let plan;
  const izleyici = {
    prepare(sql) {
      const ifade = baglanti.prepare(sql);
      return {
        get: (...p) => ifade.get(...p),
        all(...p) {
          plan = baglanti.prepare('EXPLAIN QUERY PLAN ' + sql).all(...p).map((r) => r.detail);
          return ifade.all(...p);
        }
      };
    }
  };
  agirIs.utsSatirlari(izleyici, subeId, sorgu);
  return plan;
}

async function dosyaOlc(sunucu, yol) {
  const ornekler = [];
  const olayDongusu = [];
  const basliklar = { Cookie: sunucu.cerez };
  for (let i = 0; i < TEKRAR; i++) {
    await fetch(sunucu.base + '/api/sistem/yavas-istekler', { method: 'DELETE', headers: basliklar });
    ornekler.push(await ucOlc({ base: sunucu.base, cerez: sunucu.cerez, yol, tekrar: 1, isinma: i === 0 ? 1 : 0, kotaSifirla: sunucu.kotaSifirla }));
    const ozet = await fetch(sunucu.base + '/api/sistem/yavas-istekler', { headers: basliklar });
    olayDongusu.push((await ozet.json()).en_uzun_gecikme_ms);
  }
  const birlestir = (alan) => istatistik(ornekler.map((o) => o[alan].ortanca), { minTekrar: TEKRAR });
  return {
    basari: ornekler.filter((o) => o.basari === 1).length,
    hatalar: ornekler.flatMap((o) => o.hatalar),
    http: birlestir('http'),
    govdeBayt: birlestir('govdeBayt'),
    probe: birlestir('probe'),
    olayDongusu: istatistik(olayDongusu, { minTekrar: TEKRAR })
  };
}

test('müşteri ve ÜTS CSV dosya fikstüründe 20 tekrarlı hız bütçesi, satır kıyası ve sorgu planı', { timeout: 300000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  let sunucu = null;
  t.after(async () => {
    try {
      if (sunucu) await sunucu.kapat();
    } finally {
      fikstur.temizle();
    }
  });
  dosyaVerisiEkle(fikstur.dbYolu);

  // Medikal satış yoğun (kalemlerin ~%10'u): plan satışlardan tarih sırasıyla başlar ve erken biter.
  // Tarih aralığında (şube, tarih) dizin aralığı, işaretli kayıt yokken bildirim tablosu kullanılır.
  const planDb = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    const subeId = planDb.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const tumu = utsPlani(planDb, subeId, {});
    assert.match(tumu[0], /^SEARCH s USING INDEX idx_satislar_sube_tarih \(sube_id=\?\)$/, tumu.join(' | '));
    assert.ok(!tumu.includes('USE TEMP B-TREE FOR ORDER BY'), `Tarih sırası dizinden gelmeli: ${tumu.join(' | ')}`);
    const aralik = utsPlani(planDb, subeId, { bas: '2026-11-01', bit: '2026-11-30' });
    assert.match(aralik[0], /^SEARCH s USING INDEX idx_satislar_sube_tarih \(sube_id=\? AND tarih>\? AND tarih<\?\)$/, aralik.join(' | '));
    const bildirilen = utsPlani(planDb, subeId, { durum: 'bildirildi' });
    assert.match(bildirilen[0], /^SCAN u\b/, bildirilen.join(' | '));
    assert.ok(bildirilen.some((d) => /^SEARCH k USING INTEGER PRIMARY KEY/.test(d)), bildirilen.join(' | '));
  } finally {
    planDb.close();
  }

  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  // Temel: dosya isteği olmadan auth süresi ve olay döngüsü. Paylaşımlı makinede PR eşiği bu tabanla
  // ölçeklenir; ECZAM_HIZ_MUTLAK=1 iken mutlak 100/200 ms bütçesi uygulanır.
  const temel = await dosyaOlc(sunucu, '/api/auth/me');
  const probeOlcek = Math.min(3, Math.max(1, (temel.http.ortanca ?? 5) / 5));
  const donguTabani = temel.olayDongusu.p95 ?? 0;
  t.diagnostic(`temel auth ${sureOzeti(temel.http)} | boşta olay döngüsü ${sureOzeti(temel.olayDongusu)}`);
  const asilanEsikler = [];
  for (const butce of DOSYA_BUTCELERI) {
    const olcum = await dosyaOlc(sunucu, butce.yol);
    t.diagnostic(
      `${butce.yol} | n=${olcum.basari}/${TEKRAR} | HTTP ${sureOzeti(olcum.http)} | ` +
      `gövde ${olcum.govdeBayt.olculmedi ? 'ölçülmedi' : `${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB`} | ` +
      `yoklama ${sureOzeti(olcum.probe)} | olay döngüsü ${sureOzeti(olcum.olayDongusu)}`
    );
    if (olcum.basari !== TEKRAR) asilanEsikler.push(`${butce.yol} ${olcum.basari}/${TEKRAR} başarı: ${JSON.stringify(olcum.hatalar)}`);
    for (const [ad, ozet, sinir] of [
      ['HTTP', olcum.http, butce.httpP95Ms],
      ['Yoklama', olcum.probe, MUTLAK_ESIK ? butce.probeP95Ms : butce.probeP95Ms * probeOlcek],
      ['Olay döngüsü', olcum.olayDongusu, MUTLAK_ESIK ? butce.olayDongusuP95Ms : butce.olayDongusuP95Ms + donguTabani]
    ]) {
      if (ozet.olculmedi) asilanEsikler.push(`${butce.yol} ${ad} ${ozet.n}/${TEKRAR} ölçüm`);
      else if (ozet.p95 > sinir) asilanEsikler.push(`${butce.yol} ${ad} p95 ${ozet.p95.toFixed(1)} ms > ${sinir.toFixed(1)} ms`);
    }
  }
  assert.deepEqual(asilanEsikler, []);

  // Tam satır kıyası: işçi çıktısı eski sorgu ve müşteri başına bakiye ile bayt bayt aynı.
  await sunucu.kotaSifirla();
  const [musteriYanit, utsYanit] = await Promise.all([MUSTERI_CSV_YOLU, UTS_CSV_YOLU].map((yol) =>
    fetch(sunucu.base + yol, { headers: { Cookie: sunucu.cerez } })));
  for (const [yanit, dosya] of [[musteriYanit, 'musteriler.csv'], [utsYanit, 'uts-bekliyor.csv']]) {
    assert.equal(yanit.status, 200);
    assert.match(yanit.headers.get('content-type') || '', /^text\/csv; charset=utf-8/i);
    assert.equal(yanit.headers.get('content-disposition'), `attachment; filename="${dosya}"`);
  }
  const musteriMetin = Buffer.from(await musteriYanit.arrayBuffer()).toString('utf8');
  const utsMetin = Buffer.from(await utsYanit.arrayBuffer()).toString('utf8');
  const refDb = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    const subeId = refDb.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const musteriSayisi = refDb.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n;
    const musteriSatirlari = musteriMetin.split('\n');
    assert.equal(musteriSatirlari[0], MUSTERI_CSV_BASLIK);
    assert.equal(musteriSatirlari.length, musteriSayisi + 1, 'Başlık + tüm müşteriler CSV içinde olmalı');
    assert.ok(musteriSatirlari.some((satir) => satir.startsWith(`"' =HYPERLINK(""http://ornek.invalid"",""Deneme"")";`)), 'Formül gibi başlayan müşteri adı metne çevrilmeli');
    const beklenenMusteri = beklenenMusteriCsv(refDb).split('\n');
    for (let i = 0; i < beklenenMusteri.length; i++) {
      if (musteriSatirlari[i] !== beklenenMusteri[i]) assert.fail(`Müşteri CSV satır ${i + 1} farklı:\n  gelen:    ${musteriSatirlari[i]}\n  beklenen: ${beklenenMusteri[i]}`);
    }

    const utsSatirlari = utsMetin.split('\r\n');
    const beklenenUts = beklenenUtsCsv(refDb, subeId).split('\r\n');
    assert.equal(utsSatirlari[0], UTS_CSV_BASLIK);
    assert.ok(utsSatirlari.length > 1000, `ÜTS dosyası büyük olmalı: ${utsSatirlari.length}`);
    assert.ok(utsSatirlari.length <= 2001, 'ÜTS dosyası 2000 satırla sınırlı');
    assert.equal(utsSatirlari.length, beklenenUts.length);
    for (let i = 0; i < beklenenUts.length; i++) {
      if (utsSatirlari[i] !== beklenenUts[i]) assert.fail(`ÜTS CSV satır ${i + 1} farklı:\n  gelen:    ${utsSatirlari[i]}\n  beklenen: ${beklenenUts[i]}`);
    }
    assert.ok(utsSatirlari.some((s) => s.includes(';"\'\t=1+1;Deneme ""Medikal""";')), 'Formül gibi başlayan ürün adı metne çevrilmeli');
  } finally {
    refDb.close();
  }
});

test('müşteri ve ÜTS CSV rol, başlık, bakiye ve formül kaçışını korur', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const admin = await girisliIstemci(base, 'admin');
  const eczaci = await girisliIstemci(base, 'eczaci');
  const kasiyer = await girisliIstemci(base, 'kasiyer');
  for (const yol of [MUSTERI_CSV_YOLU, UTS_CSV_YOLU]) {
    assert.equal((await kasiyer.get(yol)).status, 403, `${yol} kasiyere kapalı`);
    const yetkisiz = await fetch(base + yol);
    assert.equal(yetkisiz.status, 401, `${yol} oturumsuz kapalı`);
  }

  const musteri = baseDb.prepare("INSERT INTO musteriler (ad_soyad, telefon, tc_no) VALUES (?, '05550000000', '10000000146')")
    .run('@Deneme Musteri;Formul').lastInsertRowid;
  baseDb.prepare("INSERT INTO cari_hareketler (musteri_id, tip, tutar) VALUES (?, 'borc', 10.25), (?, 'borc', 0.5), (?, 'tahsilat', 3)")
    .run(musteri, musteri, musteri);
  const urun = baseDb.prepare(
    "SELECT i.id FROM ilaclar i JOIN ilac_stok st ON st.ilac_id = i.id WHERE st.stok >= 3 AND i.receteli = 0 AND i.recete_turu IS NULL AND i.id != 1 LIMIT 1"
  ).get().id;
  const eski = baseDb.prepare('SELECT ad, urun_tipi FROM ilaclar WHERE id = ?').get(urun);
  baseDb.prepare("UPDATE ilaclar SET urun_tipi = 'medikal', ad = ? WHERE id = ?").run(' -1+1 Deneme Medikal', urun);
  t.after(() => baseDb.prepare('UPDATE ilaclar SET ad = ?, urun_tipi = ? WHERE id = ?').run(eski.ad, eski.urun_tipi, urun));
  const satis = (await admin.post('/api/satislar', {
    kalemler: [{ ilac_id: urun, adet: 2 }], odeme_tipi: 'nakit', hasta_tc: '10000000146', musteri_id: musteri
  })).data;
  assert.ok(satis.id, JSON.stringify(satis));

  // istemci.get() BOM'u siler; ham baytlar ayrıca okunur.
  const hamCsv = async (istemci, yol) => {
    const yanit = await fetch(base + yol, { headers: { Cookie: istemci.cerez() } });
    return { status: yanit.status, headers: yanit.headers, data: Buffer.from(await yanit.arrayBuffer()).toString('utf8') };
  };
  const [adminMusteri, eczaciMusteri] = await Promise.all([hamCsv(admin, MUSTERI_CSV_YOLU), hamCsv(eczaci, MUSTERI_CSV_YOLU)]);
  for (const yanit of [adminMusteri, eczaciMusteri]) {
    assert.equal(yanit.status, 200);
    assert.match(yanit.headers.get('content-type'), /^text\/csv; charset=utf-8/i);
    assert.equal(yanit.headers.get('content-disposition'), 'attachment; filename="musteriler.csv"');
  }
  assert.equal(adminMusteri.data, eczaciMusteri.data);
  const musteriSatirlari = adminMusteri.data.split('\n');
  assert.equal(musteriSatirlari[0], MUSTERI_CSV_BASLIK);
  assert.equal(musteriSatirlari.length, baseDb.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n + 1);
  const formulSatiri = musteriSatirlari.find((s) => s.includes('Deneme Musteri'));
  assert.ok(formulSatiri.startsWith("'@Deneme Musteri,Formul;05550000000;"), formulSatiri);
  assert.ok(formulSatiri.endsWith(';Yeni;' + new Date().toISOString().slice(0, 10) + ';7.75'), formulSatiri);
  assert.ok(!adminMusteri.data.includes('10000000146'), 'Müşteri dosyasına TC yazılmaz');
  assert.equal(adminMusteri.data, beklenenMusteriCsv(baseDb));

  const uts = await hamCsv(eczaci, `${UTS_CSV_YOLU}?durum=bekliyor`);
  assert.equal(uts.status, 200);
  assert.match(uts.headers.get('content-type'), /^text\/csv; charset=utf-8/i);
  assert.equal(uts.headers.get('content-disposition'), 'attachment; filename="uts-bekliyor.csv"');
  const utsSatirlari = uts.data.split('\r\n');
  assert.equal(utsSatirlari[0], UTS_CSV_BASLIK);
  const satir = utsSatirlari.find((s) => s.split(';')[1] === String(satis.id));
  assert.ok(satir, uts.data);
  assert.equal(satir.split(';').slice(3).join(';'), `"' -1+1 Deneme Medikal";;;2;10000000146;bekliyor`);
  // Medikal satış az: plan ürün tipinden başlar, kaleme ilac_id dizini ile iner, satışı birincil anahtarla okur.
  const subeId = baseDb.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  const plan = utsPlani(baseDb, subeId, {});
  assert.match(plan[0], /^SCAN i\b/, plan.join(' | '));
  assert.ok(plan.some((d) => /^SEARCH k USING (COVERING )?INDEX idx_satis_kalemleri_ilac\b/.test(d)), plan.join(' | '));
  assert.ok(plan.some((d) => /^SEARCH s USING INTEGER PRIMARY KEY/.test(d)), plan.join(' | '));
  assert.equal(agirIs.utsCsvHucre('\t=1+1'), `"'\t=1+1"`);
  assert.equal(agirIs.utsCsvHucre('"=1+1'), `"'""=1+1"`);
  assert.equal(agirIs.utsCsvHucre('Deneme;Urun'), '"Deneme;Urun"');
  assert.equal(agirIs.utsCsvHucre('8690000000001'), '8690000000001');

  // Geçersiz veya dizi filtreler yoksayılır; dosya adı yalnızca bilinen durumu taşır.
  const garip = await hamCsv(admin, `${UTS_CSV_YOLU}?durum=../x&bas=2026-01-01&bas=2026-02-01&bit=x`);
  assert.equal(garip.status, 200);
  assert.equal(garip.headers.get('content-disposition'), 'attachment; filename="uts-bekliyor.csv"');
  assert.equal(garip.data, uts.data);
});

test('müşteri ve ÜTS dosya işçisi önceden, çalışırken ve kuyruktayken iptal edilebilir', async () => {
  for (const isAdi of ['musteriCsv', 'utsCsv']) {
    const iptal = new AbortController();
    iptal.abort();
    await assert.rejects(() => agirIs.calistir(isAdi, { subeId: 1, query: {} }, { signal: iptal.signal }), { code: 'ABORT_ERR' });
  }
  const fikstur = await diskFiksturuOlustur({
    urun: 100, musteri: 20, satis: 20, satisKalemi: 60, fatura: 4, faturaKalemi: 40, tedarikci: 4
  });
  const baglanti = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    for (const isAdi of ['musteriCsv', 'utsCsv']) {
      const baslat = (signal) => dbContext.run(baglanti, () => agirIs.calistir(isAdi, { subeId: 1, query: {} }, { signal }));
      const calisan = new AbortController();
      const siradaki = new AbortController();
      const birinci = baslat(calisan.signal);
      const ikinci = baslat();
      const ucuncu = baslat(siradaki.signal);
      const denetim = Promise.allSettled([
        assert.rejects(birinci, { code: 'ABORT_ERR' }),
        ikinci,
        assert.rejects(ucuncu, { code: 'ABORT_ERR' })
      ]);
      siradaki.abort();
      calisan.abort();
      const [calisanSonuc, tamamlanan, kuyrukSonuc] = await denetim;
      for (const sonuc of [calisanSonuc, tamamlanan, kuyrukSonuc]) {
        if (sonuc.status === 'rejected') throw sonuc.reason;
      }
      assert.ok(Buffer.isBuffer(tamamlanan.value));
      assert.ok(tamamlanan.value.toString('utf8').startsWith(isAdi === 'musteriCsv' ? MUSTERI_CSV_BASLIK : UTS_CSV_BASLIK));
    }
  } finally {
    baglanti.close();
    fikstur.temizle();
  }
});
