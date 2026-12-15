const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { xlsxOku } = require('../server/xlsxOku');

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const {
  istatistik,
  diskFiksturuOlustur,
  ayriSunucuBaslat,
  ucOlc
} = require('./hiz-fiksturu');
const { depoKarsilastirma } = require('../server/routes/faturalar');
const { dbContext } = require('../server/db');
const { calistir } = require('../server/agirIs');

const TEKRAR = Math.max(20, Number.parseInt(process.env.ECZAM_HIZ_TEKRAR, 10) || 20);
const MUTLAK_ESIK = process.env.ECZAM_HIZ_MUTLAK === '1';

async function kiyasOlc(sunucu, yol) {
  const ornekler = [];
  for (let i = 0; i < TEKRAR; i++) {
    // Yoklamalar bir sonraki örneğin okuma kotasını tüketmemeli.
    const ornek = await ucOlc({
      base: sunucu.base,
      cerez: sunucu.cerez,
      yol,
      tekrar: 1,
      isinma: i === 0 ? 1 : 0,
      kotaSifirla: sunucu.kotaSifirla,
      zamanAsimiMs: 30000
    });
    assert.equal(ornek.basari, 1, `${yol}: ${ornek.hatalar.join(', ')}`);
    ornekler.push(ornek);
  }
  return Object.fromEntries(['http', 'govdeBayt', 'probe'].map((alan) => [
    alan, istatistik(ornekler.map((o) => o[alan].ortanca), { minTekrar: TEKRAR })
  ]));
}

test('depo kiyas sayfasi ve filtreli Excel rol ve sube sinirlarini korur', async (t) => {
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
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const { db } = require('../server/db');
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube')").run().lastInsertRowid);
  const ilacEkle = db.prepare('INSERT INTO ilaclar (ad) VALUES (?)');
  const faturaEkle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tarih) VALUES (?, 'elle', 'onaylandi', ?, '2026-06-01')");
  const kalemEkle = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, kdv_tutari, tutar) VALUES (?, 1, ?, ?, 1, 0, 10)');
  for (const [subeId, ad, depo] of [[1, 'Deneme Yerel Ürün', 'Deneme Yerel Depo'], [sube, 'Deneme Diğer Ürün', 'Deneme Diğer Depo']]) {
    kalemEkle.run(faturaEkle.run(subeId, depo).lastInsertRowid, ad, ilacEkle.run(ad).lastInsertRowid);
  }
  const sorgu = `bas=2026-06-01&bit=2026-06-01&q=yerel&sube_id=${sube}`;
  for (const istemci of [eczaci, admin]) {
    const yanit = await istemci.get(`/api/faturalar/depo-karsilastirma?${sorgu}`);
    assert.equal(yanit.status, 200);
    assert.equal(yanit.data.filtreli_urun, 1);
    assert.equal(yanit.data.toplam_urun, 1);
    assert.deepEqual(yanit.data.urunler.map((u) => u.ad), ['Deneme Yerel Ürün']);
    assert.deepEqual(yanit.data.depolar.map((d) => d.tedarikci), ['Deneme Yerel Depo']);
  }
  const eczaciExcel = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma/excel?${sorgu}`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(eczaciExcel.status, 200);
  assert.match(eczaciExcel.headers.get('content-type') || '', /spreadsheetml/);
  const sayfalar = Object.fromEntries(xlsxOku(Buffer.from(await eczaciExcel.arrayBuffer())).map((s) => [s.ad, s.satirlar]));
  assert.deepEqual(sayfalar['Ürün-Depo'].slice(1).map((s) => s[0]), ['Deneme Yerel Ürün']);
  assert.deepEqual(sayfalar.Depolar.slice(1).map((s) => s[0]), ['Deneme Yerel Depo']);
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
  const tedarikci = db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Depo A')").run().lastInsertRowid;
  const kabul = db.prepare("INSERT INTO mal_kabulleri (sube_id, tedarikci_id, fatura_tarihi) VALUES (1, ?, '2026-03-10')").run(tedarikci).lastInsertRowid;
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet) VALUES (?, ?, 10, 15, 15)').run(kabul, urunId);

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
  assert.equal(depoA.tutar, 375.01);
  assert.equal(depoA.son_tarih, '2026-03-10');
  assert.equal(depoA.son_maliyet, 12.5);
  assert.equal(depoA.ort_maliyet, 12.50033333);
  assert.equal(depoB.tutar, 90);
  assert.equal(depoB.adet, 8);
  assert.equal(depoB.mf, 2);
  assert.equal(depoB.mf_orani, 25);

  // 40 adet en ucuz depodan 360 TL; toplam alım 465,01 TL.
  assert.equal(u.olasi_tasarruf, 105.01);
  assert.equal(data.toplam_tasarruf, 105.01);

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
  const betaAdi = ' Deneme Depo Beta ';
  const fB = Number(faturaEkle.run(betaAdi, 'BETA-1').lastInsertRowid);
  const urunIdleri = [];
  for (let i = 1; i <= 60; i++) {
    const ad = i === 1 ? 'Deneme İğne Özel 1' : 'Deneme Urun';
    const id = Number(ilacEkle.run(ad, `86999222${String(i).padStart(5, '0')}`).lastInsertRowid);
    urunIdleri.push(id);
    if (i <= 15) kalemEkle.run(fB, i, ad, id, 12, 120);
  }
  // Aynı isim ve tasarrufa sahip ürünlerin sırası, kalem ekleme sırasından bağımsızdır.
  for (let i = 60; i >= 1; i--) {
    kalemEkle.run(fA, i, i === 1 ? 'Deneme İğne Özel 1' : 'Deneme Urun', urunIdleri[i - 1], 10, 100);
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
  assert.equal(sayfa1.toplam_tasarruf, 300);
  assert.deepEqual(sayfa1.depolar, [
    { tedarikci: 'Deneme Depo Alfa', urun: 60, en_ucuz: 15, tutar: 6000, mf: 0, adet: 600, mf_orani: 0 },
    { tedarikci: betaAdi, urun: 15, en_ucuz: 0, tutar: 1800, mf: 0, adet: 150, mf_orani: 0 }
  ]);

  const sayfa2 = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&sayfa=2&limit=50')).data;
  assert.equal(sayfa2.urunler.length, 10);
  assert.equal(sayfa2.sayfa, 2);
  assert.deepEqual(
    [...sayfa1.urunler, ...sayfa2.urunler].map((u) => u.ilac_id),
    tam.urunler.map((u) => u.ilac_id)
  );
  const ilkKucukSayfa = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&limit=3')).data;
  assert.deepEqual(ilkKucukSayfa.urunler.map((u) => u.ilac_id), urunIdleri.slice(0, 3));
  assert.deepEqual(ilkKucukSayfa.urunler, sayfa1.urunler.slice(0, 3));

  // Turkce karakterli urun aramasi (i/İ uyumu)
  const aranan = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&q=' + encodeURIComponent('iğne'))).data;
  assert.equal(aranan.filtreli_urun, 1);
  assert.equal(aranan.urunler[0].ad, 'Deneme İğne Özel 1');
  assert.equal(aranan.toplam_tasarruf, tam.toplam_tasarruf);

  // Yalnizca coklu depo ve tedarikci filtreleri
  const coklu = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&sadece_coklu=1')).data;
  assert.equal(coklu.filtreli_urun, 15);
  assert.ok(coklu.urunler.every((u) => u.depo_sayisi > 1));

  const beta = (await eczaci.get('/api/faturalar/depo-karsilastirma?bas=2026-05-01&bit=2026-05-31&tedarikci=' + encodeURIComponent(betaAdi))).data;
  assert.equal(beta.filtreli_urun, 15);
  assert.ok(beta.urunler.every((u) => u.depolar.some((d) => d.tedarikci === betaAdi)));

  // Excel ciktisi gecerli zip/xlsx doner
  const excelYanit = await fetch(`${sunucu.base}/api/faturalar/depo-karsilastirma/excel?bas=2026-05-01&bit=2026-05-31&sayfa=2&limit=1`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(excelYanit.status, 200);
  const excelTampon = Buffer.from(await excelYanit.arrayBuffer());
  const kitap = Object.fromEntries(xlsxOku(excelTampon).map((s) => [s.ad, s.satirlar]));
  assert.equal(kitap['Ürün-Depo'].length, 76);
  assert.equal(kitap.Tasarruf.length, 16);
});

test('dosya iscisinin yeniden kullanimi dinleyici biriktirmez ve gonderim hatasindan sonra is alir', { timeout: 10000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur({
    urun: 20, musteri: 2, satis: 2, satisKalemi: 2, fatura: 2, faturaKalemi: 2, partiOrani: 0, tedarikci: 2
  });
  const baglanti = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  const uyarilar = [];
  const uyariAl = (uyari) => {
    if (uyari.name === 'MaxListenersExceededWarning' && uyari.emitter?.constructor.name === 'Worker') uyarilar.push(uyari);
  };
  process.on('warning', uyariAl);
  t.after(() => {
    process.off('warning', uyariAl);
    baglanti.close();
    fikstur.temizle();
  });
  const is = (query) => dbContext.run(baglanti, () => calistir('depoKarsilastirma', { subeId: 1, query }));
  for (let i = 0; i < 12; i++) await is({});
  assert.deepEqual(uyarilar.map((uyari) => uyari.type), []);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(is({ q: () => {} }), { name: 'DataCloneError' });
  }
  assert.equal((await is({})).sayfa, 1);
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

  const hedefler = [
    { yol: '/api/faturalar/depo-karsilastirma', mutlakMs: 500, prMs: 1000, enCokBayt: 150 * 1024 },
    { yol: '/api/faturalar/depo-karsilastirma/excel', mutlakMs: 5000, prMs: 6000, enCokBayt: Infinity }
  ];
  for (const hedef of hedefler) {
    const olcum = await kiyasOlc(sunucu, hedef.yol);
    assert.ok(olcum.govdeBayt.p95 <= hedef.enCokBayt, `${hedef.yol}: gövde p95 ${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB`);
    assert.equal(olcum.probe.n, TEKRAR, `${hedef.yol}: kasa yoklamasının örnek sayısı`);
    t.diagnostic(
      `${hedef.yol} | n=${olcum.http.n}/${TEKRAR} | ` +
      `HTTP ${olcum.http.ortanca.toFixed(1)} / ${olcum.http.p95.toFixed(1)} ms | ` +
      `gövde ${(olcum.govdeBayt.p95 / 1024).toFixed(1)} KiB | ` +
      `yoklama ${olcum.probe.ortanca.toFixed(1)} / ${olcum.probe.p95.toFixed(1)} ms`
    );
    const httpSinir = MUTLAK_ESIK ? hedef.mutlakMs : hedef.prMs * normalizeOlcek;
    assert.ok(olcum.http.p95 <= httpSinir, `${hedef.yol}: HTTP p95 ${olcum.http.p95.toFixed(1)} ms > ${httpSinir.toFixed(1)} ms`);
    assert.ok(olcum.probe.p95 <= 100, `${hedef.yol}: yoklama p95 ${olcum.probe.p95.toFixed(1)} ms > 100 ms`);
  }

  // İşçi ilk sayfayı ve toplamları tam çıktıyla aynı veri kümesinden üretir.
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
