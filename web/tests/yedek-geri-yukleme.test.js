const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const PDFDocument = require('pdfkit');
const GECICI_KOK = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-geri-'));
process.env.ECZANEM_YEDEK_DIZINI = path.join(GECICI_KOK, 'yedek');
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI_KOK, 'gorsel');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI_KOK, 'ozgun');
fs.mkdirSync(process.env.ECZANEM_YEDEK_DIZINI, { recursive: true });
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const FB = require('../server/faturaBelge');
const OG = require('../server/faturaOgrenme');

async function hazirla() {
  const s = await sunucuBaslat();
  const admin = await girisliIstemci(s.base, 'admin');
  const yedek = (await admin.get('/api/yedekleme/export')).data;
  const sayi = async () => (await admin.get('/api/ilaclar')).data.length;
  return { s, admin, yedek, sayi };
}
const kopya = (v) => JSON.parse(JSON.stringify(v));

function ogrenmeVeKullanimEkle(subeId, faturaId) {
  const vkn = '1234567890';
  db.prepare("INSERT INTO fatura_ogrenme_depolari (sube_id, vkn, durum) VALUES (?, ?, 'ogreniyor')").run(subeId, vkn);
  assert.equal(OG.sifirla(subeId, vkn), true);
  const ekle = db.prepare(`INSERT INTO fatura_yz_kullanimi
    (fatura_id, sube_id, saglayici, model, giris, cikis, onbellek_okuma, onbellek_yazma, basarili)
    VALUES (?, ?, 'anthropic', ?, ?, ?, ?, ?, ?)`);
  ekle.run(faturaId, subeId, 'sentetik-model', 12, 5, 3, 2, 1);
  ekle.run(null, subeId, null, 7, null, null, null, 0);
}

test('geri yukleme: bos veya cekirdek tablosu eksik yedek reddedilir, veri aynen kalir', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    assert.ok(once > 0);
    const bos = await admin.post('/api/yedekleme/import', { tablolar: {} });
    assert.equal(bos.status, 400);
    assert.match(bos.data.error, /subeler/);
    const eksik = kopya(yedek);
    delete eksik.tablolar.ilaclar;
    assert.equal((await admin.post('/api/yedekleme/import', eksik)).status, 400);
    assert.equal(await sayi(), once);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: bilinmeyen kolon (SQL enjeksiyonu denemesi) ve yoneticisiz yedek reddedilir', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    const kotu = kopya(yedek);
    kotu.tablolar.ilaclar[0]['ad) VALUES (1); DROP TABLE ilaclar; --'] = 'x';
    const r = await admin.post('/api/yedekleme/import', kotu);
    assert.equal(r.status, 400);
    assert.match(r.data.error, /bilinmeyen kolon/);
    const yoneticisiz = kopya(yedek);
    yoneticisiz.tablolar.kullanicilar = yoneticisiz.tablolar.kullanicilar.filter((k) => k.rol !== 'admin');
    const y = await admin.post('/api/yedekleme/import', yoneticisiz);
    assert.equal(y.status, 400);
    assert.match(y.data.error, /yönetici/);
    assert.equal(await sayi(), once);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: kirik iliskili yedek geri alinir, mevcut veri degismez', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    const kirik = kopya(yedek);
    const ilac = kirik.tablolar.ilaclar[0];
    kirik.tablolar.satislar = [];
    kirik.tablolar.satis_kalemleri = [{ id: 1, satis_id: 999999, ilac_id: ilac.id, ilac_adi: ilac.ad, adet: 1, birim_fiyat: 1, alis_fiyati: 0, ara_toplam: 1 }];
    const r = await admin.post('/api/yedekleme/import', kirik);
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.match(r.data.error, /kırık kayıt/);
    assert.ok(r.data.guvenlik_yedegi);
    assert.equal(await sayi(), once);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: tam yedek geri doner, once guvenlik yedegi alinir; eski surumdeki eksik tablo raporlanir', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    assert.equal(yedek.yedek_surumu, 2);
    const r = await admin.post('/api/yedekleme/import', yedek);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.guvenlik_yedegi, /^eczanem-otomatik-.*\.json$/);
    assert.ok(fs.existsSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, r.data.guvenlik_yedegi)));
    assert.deepEqual(r.data.eksik_tablolar, []);
    assert.equal(await sayi(), once);
    const eski = kopya(yedek);
    delete eski.tablolar.e_arsiv_faturalari;
    eski.tablolar.bilinmeyen_tablo = [];
    const e = await admin.post('/api/yedekleme/import', eski);
    assert.equal(e.status, 200, JSON.stringify(e.data));
    assert.ok(e.data.eksik_tablolar.includes('e_arsiv_faturalari'));
    assert.deepEqual(e.data.yok_sayilan_tablolar, ['bilinmeyen_tablo']);
  } finally {
    await s.kapat();
  }
});

function ornekPdfUret(faturaNo) {
  return new Promise((coz, reddet) => {
    const d = new PDFDocument({ size: 'A4' });
    const parcalar = [];
    d.on('data', (p) => parcalar.push(p));
    d.on('end', () => coz(Buffer.concat(parcalar)));
    d.on('error', reddet);
    d.text('DENEME ECZA DEPOSU');
    d.text(`Fatura No: ${faturaNo}`);
    d.text('Fatura Tarihi: 08.12.2026');
    d.text('1 DENEME URUN YEDEK 8699999000321 5 KUTU 20,00 %0 %10 10,00 100,00');
    d.text('Mal Hizmet Toplam Tutari: 100,00 TL');
    d.text('Hesaplanan KDV: 10,00 TL');
    d.text('Odenecek Tutar: 110,00 TL');
    d.end();
  });
}

test('geri yukleme: fatura, kalem, ozgun belge dosyasi, mal kabul ve cari baglantilari eksiksiz geri gelir', async () => {
  const { s, admin } = await hazirla();
  try {
    const subeId = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const tedId = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Yedek Depo', '1000003055')").run().lastInsertRowid);
    const pdf = await ornekPdfUret('YDK-2026-001');
    const pdfOzet = createHash('sha256').update(pdf).digest('hex');
    const sayfa = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 5), Buffer.from([0xff, 0xd9])]).toString('base64');

    const yukle = await admin.post('/api/faturalar', {
      sayfalar: [sayfa],
      ozgun_belgeler: [{ ad: 'yedek-belge.pdf', veri: pdf.toString('base64') }]
    });
    assert.equal(yukle.status, 201, JSON.stringify(yukle.data));
    const faturaId = yukle.data.id;
    const ozgunId = yukle.data.ozgun_belgeler[0].id;

    // Eski belge, mal kabul ve cari bağlantılarını kur
    const mkId = Number(db.prepare(
      "INSERT INTO mal_kabulleri (sube_id, tedarikci_id, fatura_no, fatura_id, toplam_tutar) VALUES (?, ?, 'YDK-2026-001', ?, 110)"
    ).run(subeId, tedId, faturaId).lastInsertRowid);
    const cariId = Number(db.prepare(
      "INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, fatura_id) VALUES (?, ?, 'fatura', 110, 'YDK-2026-001', '2026-12-08', ?)"
    ).run(tedId, subeId, faturaId).lastInsertRowid);
    db.prepare('UPDATE faturalar SET durum = ?, tedarikci_hareket_id = ?, mal_kabul_id = ? WHERE id = ?')
      .run('onaylandi', cariId, mkId, faturaId);

    const yedek = (await admin.get('/api/yedekleme/export')).data;
    assert.ok(yedek.fatura_ozgun_dosyalari && yedek.fatura_ozgun_dosyalari.dosyalar.length >= 1);

    // Diskteki özgün dosyayı kaldır ve geçici bir kayıt ekleyerek geri yüklemenin etkisini doğrula
    const dosyaYolu = FB.dosyaYolu(subeId, pdfOzet, 'pdf');
    assert.ok(fs.existsSync(dosyaYolu));
    fs.unlinkSync(dosyaYolu);
    assert.ok(!fs.existsSync(dosyaYolu));
    db.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no, durum) VALUES (?, 'elle', 'SILINECEK-30', 'bekliyor')").run(subeId);

    const geri = await admin.post('/api/yedekleme/import', yedek);
    assert.equal(geri.status, 200, JSON.stringify(geri.data));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM faturalar WHERE fatura_no = 'SILINECEK-30'").get().n, 0);

    const faturaSon = db.prepare('SELECT durum, tedarikci_hareket_id, mal_kabul_id FROM faturalar WHERE id = ?').get(faturaId);
    assert.deepEqual({ ...faturaSon }, { durum: 'onaylandi', tedarikci_hareket_id: cariId, mal_kabul_id: mkId });
    const cariSon = db.prepare('SELECT fatura_id, tutar, belge_no FROM tedarikci_hareketleri WHERE id = ?').get(cariId);
    assert.deepEqual({ ...cariSon }, { fatura_id: faturaId, tutar: 110, belge_no: 'YDK-2026-001' });
    const mkSon = db.prepare('SELECT fatura_id, fatura_no FROM mal_kabulleri WHERE id = ?').get(mkId);
    assert.deepEqual({ ...mkSon }, { fatura_id: faturaId, fatura_no: 'YDK-2026-001' });

    // Özgün belge dosyası diskte ve indirme ucunda birebir aynı baytla geri dönmüş olmalı
    assert.ok(fs.existsSync(dosyaYolu));
    const indirRes = await fetch(`${s.base}/api/faturalar/${faturaId}/ozgun/${ozgunId}`, {
      headers: { Cookie: admin.cerez() }
    });
    assert.equal(indirRes.status, 200);
    const inen = Buffer.from(await indirRes.arrayBuffer());
    assert.equal(createHash('sha256').update(inen).digest('hex'), pdfOzet);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: öğrenme sıfırlama yedeği ve belge silinse de yapay zekâ kullanımı eksiksiz döner', async () => {
  const { s, admin } = await hazirla();
  try {
    const subeId = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const faturaId = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no) VALUES (?, 'elle', 'YZ-YDK-001')").run(subeId).lastInsertRowid);
    ogrenmeVeKullanimEkle(subeId, faturaId);
    const yedek = (await admin.get('/api/yedekleme/export')).data;
    assert.equal(yedek.tablolar.fatura_ogrenme_yedegi.length, 1);
    assert.equal(yedek.tablolar.fatura_yz_kullanimi.length, 2);

    assert.equal(OG.geriAl(subeId), true);
    db.exec('DELETE FROM fatura_yz_kullanimi');
    const geri = await admin.post('/api/yedekleme/import', yedek);
    assert.equal(geri.status, 200, JSON.stringify(geri.data));
    assert.deepEqual(geri.data.eksik_tablolar, []);
    for (const tablo of ['fatura_ogrenme_yedegi', 'fatura_yz_kullanimi']) {
      assert.deepEqual(kopya(db.prepare(`SELECT * FROM ${tablo} ORDER BY rowid`).all()), yedek.tablolar[tablo]);
    }
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(OG.geriAl(subeId), true);
    assert.equal(OG.depoGetir(subeId, '1234567890').durum, 'ogreniyor');
    assert.equal(OG.geriAl(subeId), false);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: eski surum (yeni fatura tablolari eksik) yedekte eski fatura ve cari baglantilari korunur', async () => {
  const { s, admin } = await hazirla();
  try {
    const subeId = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
    const tedId = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Eski Yedek Depo', '1000003056')").run().lastInsertRowid);
    const faturaId = Number(db.prepare(
      "INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, durum, toplam) VALUES (?, 'elle', 'ESKI-YDK-30', '2025-10-10', 'Deneme Eski Yedek Depo', '1000003056', 'onaylandi', 450)"
    ).run(subeId).lastInsertRowid);
    const cariId = Number(db.prepare(
      "INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, fatura_id) VALUES (?, ?, 'fatura', 450, 'ESKI-YDK-30', '2025-10-10', ?)"
    ).run(tedId, subeId, faturaId).lastInsertRowid);
    db.prepare('UPDATE faturalar SET tedarikci_hareket_id = ? WHERE id = ?').run(cariId, faturaId);

    const eskiYedek = kopya((await admin.get('/api/yedekleme/export')).data);
    const yeniTablolar = [
      'fatura_ozgun_belgeleri',
      'fatura_kuyruk_isleri',
      'fatura_kuyruk_gruplari',
      'fatura_kuyruk_belgeleri',
      'fatura_alan_kaynaklari',
      'fatura_eslesme_gecmisi',
      'fatura_tedarikci_sablonlari',
      'fatura_ogrenme_yedegi',
      'fatura_yz_kullanimi',
      'fatura_bildirimleri',
      'fatura_bildirim_okunmalari'
    ];
    for (const t of yeniTablolar) delete eskiYedek.tablolar[t];
    delete eskiYedek.fatura_ozgun_dosyalari;

    // Eski yedekte bulunmayan yeni tablolar, mevcut kurulumdaki kayıtları taşımamalı.
    db.prepare("DELETE FROM fatura_ogrenme_depolari WHERE sube_id = ? AND vkn = '1234567890'").run(subeId);
    ogrenmeVeKullanimEkle(subeId, faturaId);

    const r = await admin.post('/api/yedekleme/import', eskiYedek);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    for (const t of yeniTablolar) {
      assert.ok(r.data.eksik_tablolar.includes(t), `eksik tablo raporlanmalı: ${t}`);
    }
    const f = db.prepare('SELECT fatura_no, toplam, tedarikci_hareket_id FROM faturalar WHERE id = ?').get(faturaId);
    assert.deepEqual({ ...f }, { fatura_no: 'ESKI-YDK-30', toplam: 450, tedarikci_hareket_id: cariId });
    const c = db.prepare('SELECT fatura_id, tutar, belge_no FROM tedarikci_hareketleri WHERE id = ?').get(cariId);
    assert.deepEqual({ ...c }, { fatura_id: faturaId, tutar: 450, belge_no: 'ESKI-YDK-30' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ogrenme_yedegi').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_yz_kullanimi').get().n, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    await s.kapat();
  }
});
