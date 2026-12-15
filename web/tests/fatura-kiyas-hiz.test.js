const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const {
  istatistik,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
} = require('./hiz-fiksturu');
const { depoKarsilastirma } = require('../server/routes/faturalar');
const { dbContext } = require('../server/db');

const TEKRAR = Math.max(20, Number.parseInt(process.env.ECZAM_HIZ_TEKRAR, 10) || 20);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';

async function kiyasOlc(secenekler) {
  const ornekler = [];
  const durumlar = {};
  for (let i = 0; i < TEKRAR; i++) {
    const ornek = await ucOlc({ ...secenekler, tekrar: 1, isinma: i === 0 ? 1 : 0 });
    ornekler.push(ornek);
    for (const [durum, adet] of Object.entries(ornek.durumlar)) {
      durumlar[durum] = (durumlar[durum] || 0) + adet;
    }
  }
  const hatalar = ornekler.flatMap((o) => o.hatalar);
  const birlestir = (alan) => istatistik(ornekler.map((o) => o[alan].ortanca), { minTekrar: TEKRAR });
  return {
    yol: secenekler.yol,
    tekrar: TEKRAR,
    basari: TEKRAR - hatalar.length,
    hataSayisi: hatalar.length,
    hatalar,
    durumlar,
    http: birlestir('http'),
    govdeBayt: birlestir('govdeBayt'),
    probe: birlestir('probe')
  };
}

test('depo karsilastirma ve excel yalnizca eczaci ve admin yetkisiyle acilir', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());

  const girissizJson = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma`);
  assert.equal(girissizJson.status, 401);
  const girissizExcel = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma/excel`);
  assert.equal(girissizExcel.status, 401);

  const personel = await girisliIstemci(sunucu.base, 'kasiyer');
  assert.equal((await personel.get('/api/faturalar/depo-karsilastirma')).status, 403);
  const personelExcel = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma/excel`, {
    headers: { Cookie: personel.cerez() }
  });
  assert.equal(personelExcel.status, 403);

  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  assert.equal((await eczaci.get('/api/faturalar/depo-karsilastirma')).status, 200);
  const eczaciExcel = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma/excel`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(eczaciExcel.status, 200);
  assert.match(eczaciExcel.headers.get('content-type') || '', /spreadsheetml/);
});

test('depo karsilastirma tutar, kurus, iade isaretleri, ayni tarihli son maliyet ve tarih araligini dogru hesaplar', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const { db } = require('../server/db');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');

  const urunId = Number(db.prepare("INSERT INTO ilaclar (ad, barkod) VALUES ('Deneme Urun 1', '8699911100001')").run().lastInsertRowid);
  const faturaEkle = db.prepare(`
    INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, belge_tipi, para_birimi)
    VALUES (1, 'elle', 'onaylandi', ?, ?, ?, ?, ?, ?)
  `);
  const kalemEkle = db.prepare(`
    INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar)
    VALUES (?, 1, 'Deneme Urun 1', ?, ?, ?, ?, 0, 0, 0, ?)
  `);

  // Ayni tarihli iki alim: ilk alim 10.00 TL, ikinci (daha yuksek id) 12.50 TL -> son maliyet 12.50 olmali
  const f1 = Number(faturaEkle.run('Deneme Depo A', 'FA-1', '2026-03-10', 100.01, 'alis', 'TRY').lastInsertRowid);
  kalemEkle.run(f1, urunId, 10, 0, 10.001, 100.01);
  const f2 = Number(faturaEkle.run('Deneme Depo A', 'FA-2', '2026-03-10', 125.00, 'alis', 'TRY').lastInsertRowid);
  kalemEkle.run(f2, urunId, 10, 0, 12.5, 125.0);

  // Ikinci depo daha ucuz (MF dahil: 8 + 2 = 10 adet, 90.00 TL -> 9.00 TL/adet)
  const f3 = Number(faturaEkle.run('Deneme Depo B', 'FB-1', '2026-03-11', 90.0, 'alis', 'TRY').lastInsertRowid);
  kalemEkle.run(f3, urunId, 8, 2, 11.25, 90.0);

  // Iade, fiyat farki ve doviz faturalari kiyasa katilmamali
  const fIade = Number(faturaEkle.run('Deneme Depo B', 'FI-1', '2026-03-12', 50.0, 'iade', 'TRY').lastInsertRowid);
  kalemEkle.run(fIade, urunId, 5, 0, 10, 50.0);
  const fFark = Number(faturaEkle.run('Deneme Depo B', 'FF-1', '2026-03-12', 20.0, 'fiyat_farki', 'TRY').lastInsertRowid);
  kalemEkle.run(fFark, urunId, 2, 0, 10, 20.0);
  const fDoviz = Number(faturaEkle.run('Deneme Depo C', 'FD-1', '2026-03-12', 10.0, 'alis', 'EUR').lastInsertRowid);
  kalemEkle.run(fDoviz, urunId, 10, 0, 1, 10.0);

  // Tarih araligi disi fatura
  const fDisi = Number(faturaEkle.run('Deneme Depo D', 'FX-1', '2026-04-05', 50.0, 'alis', 'TRY').lastInsertRowid);
  kalemEkle.run(fDisi, urunId, 10, 0, 5, 50.0);

  const { status, data } = await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-03-01&bit=2026-03-31');
  assert.equal(status, 200);
  const u = data.urunler.find((x) => x.ilac_id === urunId);
  assert.ok(u);
  assert.equal(u.depo_sayisi, 2);
  assert.equal(u.en_iyi_depo, 'Deneme Depo B');
  assert.equal(u.en_iyi_maliyet, 9);

  const depoA = u.depolar.find((d) => d.tedarikci === 'Deneme Depo A');
  const depoB = u.depolar.find((d) => d.tedarikci === 'Deneme Depo B');
  assert.equal(depoA.tutar, 225.01);
  assert.equal(depoA.son_tarih, '2026-03-10');
  assert.equal(depoA.son_maliyet, 12.5);
  assert.equal(depoA.ort_maliyet, 11.2505);
  assert.equal(depoB.tutar, 90);
  assert.equal(depoB.adet, 8);
  assert.equal(depoB.mf, 2);
  assert.equal(depoB.mf_orani, 25);

  // Toplam 30 adet, en ucuz 9 TL -> 270 TL; gercek toplam 315.01 TL -> tasarruf 45.01 TL (kurus farki 0)
  assert.equal(u.olasi_tasarruf, 45.01);
  assert.equal(data.toplam_tasarruf, 45.01);

  // Tarih araligi disindaki depo Nisan sorgusunda gorunur
  const nisan = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-04-01&bit=2026-04-30')).data;
  assert.equal(nisan.toplam_urun, 1);
  assert.equal(nisan.urunler[0].en_iyi_depo, 'Deneme Depo D');
});

test('dar ilk sayfa, sayfalama, ayrinti filtreleri ve eski kiyas toplami bire bir uyusur', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const { db } = require('../server/db');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');

  const ilacEkle = db.prepare('INSERT INTO ilaclar (ad, barkod) VALUES (?, ?)');
  const faturaEkle = db.prepare(`
    INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, para_birimi)
    VALUES (1, 'elle', 'onaylandi', ?, ?, '2026-05-10', 100, 'TRY')
  `);
  const kalemEkle = db.prepare(`
    INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar)
    VALUES (?, ?, ?, ?, 10, 0, ?, 0, 0, ?)
  `);

  const fA = Number(faturaEkle.run('Deneme Depo Alfa', 'ALFA-1').lastInsertRowid);
  const fB = Number(faturaEkle.run('Deneme Depo Beta', 'BETA-1').lastInsertRowid);
  for (let i = 1; i <= 60; i++) {
    const ad = i === 1 ? 'Deneme İğne Özel 1' : `Deneme Urun ${String(i).padStart(2, '0')}`;
    const id = Number(ilacEkle.run(ad, `86999222${String(i).padStart(5, '0')}`).lastInsertRowid);
    kalemEkle.run(fA, i, ad, id, 10, 100);
    if (i <= 15) kalemEkle.run(fB, i, ad, id, 12, 120);
  }

  const tam = depoKarsilastirma(1, { bas: '2026-05-01', bit: '2026-05-31' });
  assert.equal(tam.urunler.length, 60);

  // Varsayilan ilk sayfa en fazla 50 urun doner, ozet ve toplam tasarruf eski tam kiyasla aynidir
  const sayfa1 = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31')).data;
  assert.equal(sayfa1.urunler.length, 50);
  assert.equal(sayfa1.toplam_urun, 60);
  assert.equal(sayfa1.coklu_depo_urun, 15);
  assert.equal(sayfa1.filtreli_urun, 60);
  assert.equal(sayfa1.sayfa, 1);
  assert.equal(sayfa1.toplam_sayfa, 2);
  assert.equal(sayfa1.toplam_tasarruf, tam.toplam_tasarruf);
  assert.deepEqual(sayfa1.depolar, tam.depolar);

  const sayfa2 = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&sayfa=2&limit=50')).data;
  assert.equal(sayfa2.urunler.length, 10);
  assert.equal(sayfa2.sayfa, 2);
  assert.deepEqual(
    [...sayfa1.urunler, ...sayfa2.urunler].map((u) => u.ilac_id),
    tam.urunler.map((u) => u.ilac_id)
  );

  // Turkce karakterli urun aramasi (i/İ uyumu)
  const aranan = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&q=' + encodeURIComponent('iğne'))).data;
  assert.equal(aranan.filtreli_urun, 1);
  assert.equal(aranan.urunler[0].ad, 'Deneme İğne Özel 1');
  assert.equal(aranan.toplam_tasarruf, tam.toplam_tasarruf);

  // Yalnizca coklu depo ve tedarikci filtreleri
  const coklu = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&sadece_coklu=1')).data;
  assert.equal(coklu.filtreli_urun, 15);
  assert.ok(coklu.urunler.every((u) => u.depo_sayisi > 1));

  const beta = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&tedarikci=' + encodeURIComponent('Deneme Depo Beta'))).data;
  assert.equal(beta.filtreli_urun, 15);
  assert.ok(beta.urunler.every((u) => u.depolar.some((d) => d.tedarikci === 'Deneme Depo Beta')));

  // Excel ciktisi gecerli zip/xlsx doner
  const excelYanit = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma/excel?bas=2026-05-01&bit=2026-05-31`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(excelYanit.status, 200);
  const excelTampon = Buffer.from(await excelYanit.arrayBuffer());
  assert.equal(excelTampon.subarray(0, 2).toString('utf8'), 'PK');
});

test('20.000+ urunluk disk fiksturunde depo kiyasi ilk sayfa ve excel hiz butcesini korur', { timeout: 240000 }, async (t) => {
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

  sunucu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });

  const temel = await ucOlc({
    base: sunucu.base,
    cerez: sunucu.cerez,
    yol: '/api/auth/me',
    tekrar: TEKRAR,
    isinma: 1,
    kotaSifirla: sunucu.kotaSifirla
  });
  const temelYoklamaMs = Math.max(1, temel.http.ortanca || 5);
  const normalizeOlcek = Math.min(3, Math.max(1, temelYoklamaMs / 5));

  const jsonOlcum = await kiyasOlc({
    base: sunucu.base,
    cerez: sunucu.cerez,
    yol: '/api/faturalar/depo-karsilastirma',
    kotaSifirla: sunucu.kotaSifirla,
    zamanAsimiMs: 30000
  });
  const xlsxOlcum = await kiyasOlc({
    base: sunucu.base,
    cerez: sunucu.cerez,
    yol: '/api/faturalar/depo-karsilastirma/excel',
    kotaSifirla: sunucu.kotaSifirla,
    zamanAsimiMs: 30000
  });

  t.diagnostic(
    `depo-karsilastirma | n=${jsonOlcum.basari}/${TEKRAR} | ` +
    `HTTP ${jsonOlcum.http.ortanca.toFixed(1)} / ${jsonOlcum.http.p95.toFixed(1)} ms | ` +
    `govde ${(jsonOlcum.govdeBayt.p95 / 1024).toFixed(1)} KiB | ` +
    `probe ${jsonOlcum.probe.ortanca.toFixed(1)} / ${jsonOlcum.probe.p95.toFixed(1)} ms`
  );
  t.diagnostic(
    `depo-karsilastirma/excel | n=${xlsxOlcum.basari}/${TEKRAR} | ` +
    `HTTP ${xlsxOlcum.http.ortanca.toFixed(1)} / ${xlsxOlcum.http.p95.toFixed(1)} ms | ` +
    `govde ${(xlsxOlcum.govdeBayt.p95 / 1024).toFixed(1)} KiB | ` +
    `probe ${xlsxOlcum.probe.ortanca.toFixed(1)} / ${xlsxOlcum.probe.p95.toFixed(1)} ms`
  );

  assert.equal(jsonOlcum.basari, TEKRAR);
  assert.equal(xlsxOlcum.basari, TEKRAR);

  // Ilk sayfa govde <= 150 KiB, probe <= 100 ms, HTTP <= 500 ms (mutlak) / olcekli PR butcesi
  assert.ok(jsonOlcum.govdeBayt.p95 <= 150 * 1024, `govde p95 ${(jsonOlcum.govdeBayt.p95 / 1024).toFixed(1)} KiB > 150 KiB`);
  const jsonHttpSinir = MUTLAK_ESIK ? 500 : 1000 * normalizeOlcek;
  assert.ok(jsonOlcum.http.p95 <= jsonHttpSinir, `depo-karsilastirma HTTP p95 ${jsonOlcum.http.p95.toFixed(1)} ms > ${jsonHttpSinir.toFixed(1)} ms`);
  assert.ok(jsonOlcum.probe.p95 <= 100, `depo-karsilastirma probe p95 ${jsonOlcum.probe.p95.toFixed(1)} ms > 100 ms`);

  // XLSX HTTP <= 5000 ms (mutlak) / olcekli PR butcesi, probe <= 100 ms
  const xlsxHttpSinir = MUTLAK_ESIK ? 5000 : 6000 * normalizeOlcek;
  assert.ok(xlsxOlcum.http.p95 <= xlsxHttpSinir, `depo-karsilastirma/excel HTTP p95 ${xlsxOlcum.http.p95.toFixed(1)} ms > ${xlsxHttpSinir.toFixed(1)} ms`);
  assert.ok(xlsxOlcum.probe.p95 <= 100, `depo-karsilastirma/excel probe p95 ${xlsxOlcum.probe.p95.toFixed(1)} ms > 100 ms`);

  // Eski tam kiyas toplami ile ilk sayfa ozetinin bire bir esitligini dogrula
  await sunucu.kotaSifirla();
  const ilkSayfaYanit = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma`, {
    headers: { Cookie: sunucu.cerez }
  });
  assert.equal(ilkSayfaYanit.status, 200);
  const ilkSayfa = await ilkSayfaYanit.json();
  const refDb = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    const subeId = refDb.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const referans = dbContext.run(refDb, () => depoKarsilastirma(subeId, {}));
    assert.equal(ilkSayfa.urunler.length, 50);
    assert.equal(ilkSayfa.toplam_urun, referans.urunler.length);
    assert.equal(ilkSayfa.toplam_tasarruf, referans.toplam_tasarruf);
    assert.deepEqual(ilkSayfa.depolar, referans.depolar);
    assert.deepEqual(ilkSayfa.urunler, referans.urunler.slice(0, 50));
  } finally {
    refDb.close();
  }
});
