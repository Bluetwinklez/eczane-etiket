// Fatura paketi 30: Kesinti, geçiş ve teslim doğrulaması (şartname 2, 36 TEST 9-11, 39, 40).
// TEST 9: Ekran API, JSON, PDF, XLSX, CSV, yazdırma, muhasebe ZIP ve finans asistanı tutarlılığı.
// TEST 10: Şubeler arası veri/belge/görsel/kuyruk/rapor izolasyonu ve rol sınırları.
// TEST 11: Beklenmedik kapanma, bağlantı kaybı sonrası tekrar gönderim, sunucu yeniden başlatma,
//          iki kullanıcının eşzamanlı düzenlemesi ve eski şemadan izole veritabanı geçişi.
// Yalnız sentetik veri kullanılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const PDFDocument = require('pdfkit');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f30-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
process.env.ECZAM_FATURA_KUYRUK_ESZAMANLI = '2';
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const AR = require('../server/alisRaporu');
const K = require('../server/faturaKuyrugu');
const { xlsxOku, zipDosyalari, dosyaOku } = require('../server/xlsxOku');

const WEB_KOK = path.join(__dirname, '..');
const FONT = path.join(WEB_KOK, 'server', 'fonts', 'DejaVuSans.ttf');
const AY = '2021-06';

let sunucu;
let admin;
let eczaci;
let kasiyer;

test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});

test.beforeEach(() => {
  app.locals.apiSinirlayici.sifirla();
  K.kancalar.analizdenOnce = null;
  K.kancalar.taslakYazarken = null;
});

test.after(async () => {
  await K.bosalinca();
  await sunucu.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});

let gorselSayac = 0;
function sentetikJpeg() {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from(`deneme-sayfa-${++gorselSayac}`),
    Buffer.alloc(220, 7),
    Buffer.from([0xff, 0xd9])
  ]);
}
const dataUrlJpeg = (buf) => `data:image/jpeg;base64,${buf.toString('base64')}`;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function pdfUret(satirlar) {
  return new Promise((coz, reddet) => {
    const d = new PDFDocument({ size: 'A4' });
    const parcalar = [];
    d.on('data', (p) => parcalar.push(p));
    d.on('end', () => coz(Buffer.concat(parcalar)));
    d.on('error', reddet);
    d.registerFont('govde', FONT);
    d.font('govde').fontSize(10);
    satirlar.forEach((s, i) => d.text(s, 40, 60 + i * 18, { lineBreak: false }));
    d.end();
  });
}

let pdfjs;
async function pdfMetniOku(tampon) {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  const belge = await pdfjs.getDocument({
    data: new Uint8Array(tampon),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0
  }).promise;
  const sayfalar = [];
  for (let i = 1; i <= belge.numPages; i++) {
    const icerik = await (await belge.getPage(i)).getTextContent();
    sayfalar.push(icerik.items.map((x) => x.str).join(' '));
  }
  await belge.destroy();
  return sayfalar.join('\n');
}

async function indir(istemci, yol, secenek = {}) {
  const res = await fetch(sunucu.base + yol, {
    ...secenek,
    headers: { Cookie: istemci.cerez(), ...(secenek.headers || {}) }
  });
  return { res, govde: Buffer.from(await res.arrayBuffer()) };
}

function faturaEkle({ sube, no, tarih, vkn, ad = 'Deneme Depo A', durum = 'onaylandi', tip = 'alis', matrah, kdv, toplam, kalemler = [] }) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, fatura_no, tarih, tedarikci_vkn, tedarikci_ad, durum, belge_tipi, belge_turu, para_birimi, kdv_haric, kdv, toplam, olusturma)
    VALUES (?, 'elle', ?, ?, ?, ?, ?, ?, ?, 'TRY', ?, ?, ?, ?)`)
    .run(sube, no, tarih, vkn, ad, durum, tip, tip, matrah, kdv, toplam, `${tarih} 09:00:00`).lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, kdv_orani, tutar, kdv_tutari)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (const [i, [oran, net, vergi]] of kalemler.entries()) {
    yaz.run(id, i + 1, `Deneme Urun ${no} ${i + 1}`, 1, oran, net, vergi);
  }
  return id;
}

function cariHareketEkle(sube, tedarikciId, tip, tutar, gun, sekil = null) {
  db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli, tarih, belge_no)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(tedarikciId, sube, tip, tutar, gun, sekil, `${gun} 09:00:00`, `R30-${tip}-${tutar}`);
}

function test9VerisiKur(sube) {
  const tedA = Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run('Deneme Depo A', '1000003001').lastInsertRowid);
  const tedB = Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run('Deneme Depo B', '1000003002').lastInsertRowid);
  faturaEkle({ sube, no: 'R30-A1', tarih: `${AY}-05`, vkn: '1000003001', matrah: 11000, kdv: 1100, toplam: 12100, kalemler: [[10, 11000, 1100]] });
  faturaEkle({ sube, no: 'R30-B1', tarih: `${AY}-05`, vkn: '1000003002', ad: 'Deneme Depo B', matrah: 5000, kdv: 1000, toplam: 6000, kalemler: [[20, 5000, 1000]] });
  faturaEkle({ sube, no: 'R30-I1', tarih: `${AY}-07`, vkn: '1000003001', tip: 'iade', matrah: 300, kdv: 60, toplam: 360, kalemler: [[20, 300, 60]] });
  faturaEkle({ sube, no: 'R30-F1', tarih: `${AY}-06`, vkn: '1000003001', tip: 'fiyat_farki', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]] });
  // Onaysız 900 TL kesinleşmiş toplama dahil edilmez.
  faturaEkle({ sube, no: 'R30-ONAYSIZ', tarih: `${AY}-08`, vkn: '1000003002', ad: 'Deneme Depo B', durum: 'okundu', matrah: 900, kdv: 0, toplam: 900 });
  cariHareketEkle(sube, tedA, 'fatura', 2000, '2021-05-31');
  cariHareketEkle(sube, tedA, 'fatura', 12100, `${AY}-05`);
  cariHareketEkle(sube, tedA, 'fatura', 110, `${AY}-06`);
  cariHareketEkle(sube, tedA, 'odeme', 360, `${AY}-07`, 'iade');
  cariHareketEkle(sube, tedA, 'odeme', 9000, `${AY}-20`, 'nakit');
  cariHareketEkle(sube, tedB, 'fatura', 6000, `${AY}-05`);
}

test('TEST 9: ekran API, JSON, PDF, XLSX, CSV, yazdırma, ZIP ve finans asistanı kuruşuna kadar aynı tutarları verir', async () => {
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  test9VerisiKur(sube);
  await AR.kapanisKuyrugunuIsle({ simdiAy: '2021-07', subeId: sube });

  // 1) Ekran API ve 2) JSON çıktısı
  const ekran = await admin.get(`/api/aylik-rapor/alis?ay=${AY}`);
  assert.equal(ekran.status, 200);
  const kimlik = ekran.data.rapor_kimligi;
  const [genel] = ekran.data.rapor.a_genel;
  assert.deepEqual(
    [genel.kdv_haric, genel.kdv, genel.toplam, genel.donem_basi_borc, genel.odeme, genel.donem_sonu_borc],
    [15800, 2050, 17850, 2000, 9000, 10850]
  );

  const json = await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=json`);
  assert.equal(json.status, 200);
  assert.deepEqual(json.data.rapor, ekran.data.rapor);
  assert.equal(json.headers.get('x-eczam-rapor-kimligi'), kimlik.no);

  // 3) PDF çıktısı
  const pdf = await indir(admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=pdf`);
  assert.equal(pdf.res.status, 200);
  assert.equal(pdf.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  const pdfMetin = await pdfMetniOku(pdf.govde);
  assert.match(pdfMetin, /17\.850,00/);
  assert.match(pdfMetin, /10\.850,00/);
  assert.ok(pdfMetin.includes(kimlik.no));

  // 4) Excel (XLSX) çıktısı
  const xlsx = await indir(admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=xlsx`);
  assert.equal(xlsx.res.status, 200);
  assert.equal(xlsx.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  const sayfalar = xlsxOku(xlsx.govde);
  const bilgiSayfasi = sayfalar.find((s) => s.ad === 'Rapor Bilgisi');
  const genelSayfasi = sayfalar.find((s) => s.ad === 'Genel Özet');
  assert.ok(bilgiSayfasi && bilgiSayfasi.satirlar.some((r) => r.includes(kimlik.no)));
  assert.ok(genelSayfasi.satirlar.some((r) => r[0] === 'KDV dahil net alış' && r[1] === 'TRY' && r[2] === '17850'));
  assert.ok(genelSayfasi.satirlar.some((r) => r[0] === 'Dönem sonu borcu' && r[1] === 'TRY' && r[2] === '10850'));

  // 5) CSV çıktısı
  const csv = await indir(admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=csv&tablo=genel_ozet`);
  assert.equal(csv.res.status, 200);
  assert.equal(csv.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  const csvMetin = csv.govde.toString('utf8');
  assert.match(csvMetin, /17850,00/);
  assert.match(csvMetin, /10850,00/);

  // 6) Yazdırma görünümü
  const yazdir = await indir(admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=yazdir`);
  assert.equal(yazdir.res.status, 200);
  const html = yazdir.govde.toString('utf8');
  assert.match(html, /17\.850,00/);
  assert.match(html, /10\.850,00/);
  assert.ok(html.includes(kimlik.no));

  // 7) Muhasebe ZIP paketi
  const zip = await indir(admin, '/api/aylik-rapor/alis/paket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ay: AY })
  });
  assert.equal(zip.res.status, 200);
  const bilgiJson = JSON.parse(dosyaOku(zip.govde, zipDosyalari(zip.govde), 'paket-bilgisi.json'));
  assert.equal(bilgiJson.rapor_kimligi.no, kimlik.no);

  // 8) Yapay zekâ / finans asistanı özeti (yerel kipte ortak rapor servisinden)
  const asistan = await admin.post('/api/asistan', {
    pencere: true,
    yerel: true,
    mesajlar: [{ rol: 'kullanici', metin: `Alış özeti: ${AY}` }]
  });
  assert.equal(asistan.status, 200);
  const { kart } = asistan.data;
  const deger = (etiket) => kart.ozet.find((s) => s.etiket === etiket)?.deger;
  assert.equal(deger('KDV hariç net alış'), 15800);
  assert.equal(deger('KDV dahil net alış'), 17850);
  assert.equal(deger('Ödeme'), 9000);
  assert.equal(deger('Dönem sonu borcu'), 10850);
  assert.equal(kart.kaynak.referans, kimlik.no);
});

test('TEST 10: şube izolasyonu ve rol sınırları belge, görsel, özgün dosya, kuyruk, arşiv ve raporlarda zorunludur', async () => {
  const anaSube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube İzole 30')").run().lastInsertRowid);

  // Admin geçici olarak Şube 2'ye alınıp belge, görsel, özgün PDF ve kuyruk işi oluşturur.
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube2);
  let sube2FaturaId;
  let sube2OzgunId;
  let sube2KuyrukId;
  try {
    const pdf = await pdfUret([
      'DENEME DEPO SUBE 2',
      'VKN: 2000003099',
      'Fatura No: S2-2026-0001',
      'Fatura Tarihi: 08.12.2026',
      '1 DENEME URUN SUBE 2 8699999000301 2 KUTU 50,00 %0 %10 10,00 100,00',
      'Mal Hizmet Toplam Tutarı: 100,00 TL',
      'Hesaplanan KDV: 10,00 TL',
      'Ödenecek Tutar: 110,00 TL'
    ]);
    const yukle = await admin.post('/api/faturalar', {
      sayfalar: [dataUrlJpeg(sentetikJpeg())],
      ozgun_belgeler: [{ ad: 'sube2-belge.pdf', veri: pdf.toString('base64') }]
    });
    assert.equal(yukle.status, 201, JSON.stringify(yukle.data));
    sube2FaturaId = yukle.data.id;
    sube2OzgunId = yukle.data.ozgun_belgeler[0].id;

    // Oturum önbellek başlıkları (Cache-Control + Vary) zorunlu
    const sayfaYanit = await indir(admin, `/api/faturalar/${sube2FaturaId}/sayfa/1`);
    assert.equal(sayfaYanit.res.status, 200);
    assert.match(sayfaYanit.res.headers.get('cache-control') || '', /no-store/);
    assert.match(sayfaYanit.res.headers.get('vary') || '', /Cookie/i);

    const kAc = await admin.post('/api/faturalar/kuyruk', { kip: 'ayri', belge_sayisi: 1 });
    assert.equal(kAc.status, 201);
    sube2KuyrukId = kAc.data.is.id;
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(anaSube);
  }

  // Ana şubeye dönen admin Şube 2'nin hiçbir belgesine, görseline, özgün dosyasına, kuyruğuna veya arşivine ulaşamaz.
  assert.equal((await admin.get(`/api/faturalar/${sube2FaturaId}`)).status, 404);
  assert.equal((await indir(admin, `/api/faturalar/${sube2FaturaId}/sayfa/1`)).res.status, 404);
  assert.equal((await indir(admin, `/api/faturalar/${sube2FaturaId}/ozgun/${sube2OzgunId}`)).res.status, 404);
  assert.equal((await admin.get(`/api/faturalar/kuyruk/${sube2KuyrukId}`)).status, 404);
  const arsiv = await admin.get('/api/faturalar/arsiv?q=S2-2026-0001');
  assert.equal(arsiv.status, 200);
  assert.equal(arsiv.data.kayitlar.length, 0);

  // Rol sınırları: kasiyer tüm fatura/kuyruk/arşiv/rapor/finans yollarında 403 alır.
  assert.equal((await kasiyer.get('/api/faturalar')).status, 403);
  assert.equal((await kasiyer.get('/api/faturalar/arsiv')).status, 403);
  assert.equal((await kasiyer.get('/api/faturalar/kuyruk')).status, 403);
  assert.equal((await kasiyer.get(`/api/aylik-rapor/alis?ay=${AY}`)).status, 403);
  assert.equal((await kasiyer.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=pdf`)).status, 403);
  assert.equal((await kasiyer.post('/api/aylik-rapor/alis/paket', { ay: AY })).status, 403);

  // Eczacı aylık alış raporu ve çıktı/ZIP uçlarına erişemez (403).
  assert.equal((await eczaci.get(`/api/aylik-rapor/alis?ay=${AY}`)).status, 403);
  assert.equal((await eczaci.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=json`)).status, 403);
  assert.equal((await eczaci.post('/api/aylik-rapor/alis/paket', { ay: AY })).status, 403);
});

test('TEST 11a: bağlantı kaybı sonrası aynı işlemin tekrar ve eşzamanlı gönderimi tek fatura kaydı oluşturur', async () => {
  const once = db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const gorsel = dataUrlJpeg(sentetikJpeg());
  const istekAnahtari = ['test', 'test', 'tekrar', '1'].join('-');
  const baslik = { 'Idempotency-Key': istekAnahtari };

  // İlk gönderim ve bağlantı kesintisi sonrası tekrar gönderim
  const ilk = await eczaci.post('/api/faturalar', { sayfalar: [gorsel] }, baslik);
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));

  const [tekrar1, tekrar2] = await Promise.all([
    eczaci.post('/api/faturalar', { sayfalar: [gorsel] }, baslik),
    eczaci.post('/api/faturalar', { sayfalar: [gorsel] }, baslik)
  ]);
  for (const yanit of [tekrar1, tekrar2]) {
    assert.equal(yanit.status, 201);
    assert.equal(yanit.data.id, ilk.data.id);
    assert.equal(yanit.headers.get('idempotency-replayed'), 'true');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once + 1);
});

test('TEST 11b: beklenmedik kapanma ve sunucu yeniden başlatmasında yarım kayıt kalmaz, belge kurtarılır', async () => {
  const once = db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const ozgunOnce = db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n;
  const isAc = await eczaci.post('/api/faturalar/kuyruk', { kip: 'ayri', belge_sayisi: 1 });
  assert.equal(isAc.status, 201);
  const isId = isAc.data.is.id;

  // 1) Taslak yazılırken beklenmedik kapanma benzetimi
  let kes = true;
  K.kancalar.taslakYazarken = () => {
    if (kes) {
      kes = false;
      throw new Error('beklenmedik kapanma benzetimi');
    }
  };
  const belge = sentetikJpeg();
  const ocrMetin = [
    'DENEME ECZA DEPOSU',
    'VKN: 1000003011',
    'Fatura No: KESINTI-2026-01',
    'Fatura Tarihi: 08.12.2026',
    '1 DENEME URUN KESINTI 8699999000311 4 KUTU 25,00 %0 %10 10,00 100,00',
    'Mal Hizmet Toplam Tutarı: 100,00 TL',
    'Hesaplanan KDV: 10,00 TL',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');
  const gonder = await eczaci.post(`/api/faturalar/kuyruk/${isId}/belge`, {
    sira: 1,
    ad: 'kesinti-belge.jpg',
    veri: belge.toString('base64'),
    ocr_metin: ocrMetin
  });
  assert.equal(gonder.status, 201);
  await K.bosalinca();

  // Yarım fatura veya özgün belge kaydı kalmamış olmalı.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n, ozgunOnce);
  const araDurum = (await eczaci.get(`/api/faturalar/kuyruk/${isId}`)).data;
  assert.equal(araDurum.gruplar[0].durum, 'hata');

  // 2) Yeniden deneme + işlenirken sunucu yeniden başlatma benzetimi
  assert.equal((await eczaci.post(`/api/faturalar/kuyruk/${isId}/yeniden`, {})).status, 200);
  db.prepare("UPDATE fatura_kuyruk_belgeleri SET durum = 'isleniyor' WHERE is_id = ?").run(isId);
  K.kurtar({ yenidenBaslatma: true });
  await K.bosalinca();
  K.kurtar();
  await K.bosalinca();

  const sonDurum = (await eczaci.get(`/api/faturalar/kuyruk/${isId}`)).data;
  assert.equal(sonDurum.is.durum, 'tamamlandi');
  assert.equal(sonDurum.ozet.taslak, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once + 1);
  const ozgun = db.prepare('SELECT sha256 FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(sonDurum.gruplar[0].fatura_id);
  assert.equal(ozgun.sha256, sha256(belge));
});

test('TEST 11c: iki kullanıcının eşzamanlı düzenlemesinde biri 200, diğeri 409 alır; veri ve satır kimliği korunur', async () => {
  const olusan = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Eszamanli',
    fatura_no: 'ESZ-2026-001',
    tarih: '2026-12-08',
    kdv_haric: 100,
    kdv: 10,
    toplam: 110
  });
  assert.equal(olusan.status, 201);
  const id = olusan.data.id;

  const hazirla = await eczaci.put(`/api/faturalar/${id}`, {
    revizyon: 1,
    gerekce: 'Başlangıç kalemi',
    kalemler: [{ urun_adi: 'Deneme Urun 1', miktar: 2, birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100 }]
  });
  assert.equal(hazirla.status, 200);
  const detay = (await eczaci.get(`/api/faturalar/${id}`)).data;
  const satirId = detay.kalemler[0].id;

  // Eczacı ve admin aynı revizyonla eşzamanlı düzenleme gönderir.
  const [y1, y2] = await Promise.all([
    eczaci.put(`/api/faturalar/${id}`, {
      revizyon: detay.revizyon,
      gerekce: 'Eczacı düzenlemesi',
      notlar: 'Eczacı notu',
      kalemler: [{ ...detay.kalemler[0], urun_adi: 'Deneme Urun Eczaci' }]
    }),
    admin.put(`/api/faturalar/${id}`, {
      revizyon: detay.revizyon,
      gerekce: 'Admin düzenlemesi',
      notlar: 'Admin notu',
      kalemler: [{ ...detay.kalemler[0], urun_adi: 'Deneme Urun Admin' }]
    })
  ]);

  const durumlar = [y1.status, y2.status].sort((a, b) => a - b);
  assert.deepEqual(durumlar, [200, 409]);
  const kazanan = y1.status === 200 ? y1 : y2;
  const kaybeden = y1.status === 409 ? y1 : y2;
  assert.equal(kaybeden.data.kod, 'revizyon_cakismasi');
  assert.equal(kaybeden.data.guncel_revizyon, detay.revizyon + 1);

  const son = (await admin.get(`/api/faturalar/${id}`)).data;
  assert.equal(son.revizyon, kazanan.data.revizyon);
  assert.equal(son.kalemler.length, 1);
  assert.equal(son.kalemler[0].id, satirId);
});

test('TEST 11d: eski şema sürümündeki izole veritabanı açılışta güncel şemaya geçer, eski kayıtlar korunur', () => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f30-goc-'));
  const dbYolu = path.join(dizin, 'eczane.db');
  const ac = () => JSON.parse(execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], {
    cwd: WEB_KOK,
    env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' },
    encoding: 'utf8'
  }).trim().split('\n').pop());

  try {
    const ilk = ac();
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 10);

    // Eski şema (sürüm 5) benzetimi: yeni fatura tabloları yok ama eski fatura ve cari hareket var.
    const eski = new DatabaseSync(dbYolu);
    try {
      eski.exec(`
        DROP TABLE IF EXISTS fatura_bildirim_okunmalari;
        DROP TABLE IF EXISTS fatura_bildirimleri;
        DROP TABLE IF EXISTS fatura_eslesme_gecmisi;
        DROP TABLE IF EXISTS fatura_tedarikci_sablonlari;
        DROP TABLE IF EXISTS fatura_alan_kaynaklari;
        DROP TABLE IF EXISTS fatura_dis_aktarim_onaylari;
        DROP TABLE IF EXISTS fatura_okuma_kayitlari;
        DROP TABLE IF EXISTS fatura_kuyruk_belgeleri;
        DROP TABLE IF EXISTS fatura_kuyruk_gruplari;
        DROP TABLE IF EXISTS fatura_kuyruk_isleri;
        DROP TABLE IF EXISTS fatura_ozgun_belgeleri;
        INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Eski Depo', '1000003098');
        INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, durum, toplam)
          VALUES (1, 'elle', 'ESKI-GOC-30', '2025-11-15', 'Deneme Eski Depo', '1000003098', 'onaylandi', 1250);
        INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi)
          VALUES ((SELECT id FROM tedarikciler WHERE vergi_no = '1000003098'), 1, 'fatura', 1250, 'ESKI-GOC-30', '2025-11-15');
        PRAGMA user_version = 5;
      `);
    } finally {
      eski.close();
    }

    const son = ac();
    assert.equal(son.v, son.hedef);

    const guncel = new DatabaseSync(dbYolu);
    try {
      for (const tablo of [
        'fatura_ozgun_belgeleri',
        'fatura_kuyruk_isleri',
        'fatura_kuyruk_gruplari',
        'fatura_kuyruk_belgeleri',
        'fatura_alan_kaynaklari',
        'fatura_eslesme_gecmisi',
        'fatura_tedarikci_sablonlari',
        'fatura_bildirimleri',
        'fatura_bildirim_okunmalari'
      ]) {
        assert.ok(
          guncel.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(tablo),
          `eksik tablo: ${tablo}`
        );
      }
      const faturaSutunlari = guncel.prepare('PRAGMA table_info(faturalar)').all().map((r) => r.name);
      for (const sutun of ['favori', 'etiketler', 'ocr_metin']) {
        assert.ok(faturaSutunlari.includes(sutun), `eksik sütun: faturalar.${sutun}`);
      }
      const eskiFatura = guncel.prepare("SELECT fatura_no, toplam FROM faturalar WHERE fatura_no = 'ESKI-GOC-30'").get();
      assert.deepEqual({ ...eskiFatura }, { fatura_no: 'ESKI-GOC-30', toplam: 1250 });
      const eskiCari = guncel.prepare("SELECT belge_no, tutar FROM tedarikci_hareketleri WHERE belge_no = 'ESKI-GOC-30'").get();
      assert.deepEqual({ ...eskiCari }, { belge_no: 'ESKI-GOC-30', tutar: 1250 });
    } finally {
      guncel.close();
    }
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
