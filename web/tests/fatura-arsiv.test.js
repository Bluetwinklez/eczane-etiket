'use strict';

// Fatura paketi 24: dijital arşiv araması, favori/etiket/not yönetimi ve izinli ürün-belge bağlantıları.
// Parti/lot, tutar aralığı, ürün/tedarikçi kodu, ödeme durumu, not, etiket ve OCR araması şube kapsamlıdır.
// OCR indeksine yazılan metin kişisel veriden arındırılır; başka şubenin belgesi, sayfası ve özgün dosyası dönmez.
// Bütün deneme verileri uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f24-gorsel-'));
process.env.ECZAM_FATURA_OZGUN_DIZINI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f24-ozgun-'));

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { ocrMetniTemizle, etiketleriNormalizeEt } = require('../server/faturaArsiv');

// En küçük geçerli 1x1 PNG (bayt doğrulaması geçer)
const KUCUK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
  'base64'
);
const KUCUK_PNG_VERI = `data:image/png;base64,${KUCUK_PNG.toString('base64')}`;

let s;
let eczaci;
let adminSube2;
let kasiyer;
let sube1;
let sube2;
let ilac1;

function urunEkle(ad, barkod, kategori) {
  return Number(
    db.prepare('INSERT INTO ilaclar (ad, barkod, kategori, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 50, 75)')
      .run(ad, barkod, kategori).lastInsertRowid
  );
}

let siraNo = 0;
async function elleFaturaOlustur(istemci, { baslik = {}, kalemler = [] }) {
  const olustur = await istemci.post('/api/faturalar/elle', {});
  assert.equal(olustur.status, 201, JSON.stringify(olustur.data));
  const id = olustur.data.id;
  siraNo += 1;
  const guncelle = await istemci.put(`/api/faturalar/${id}`, {
    tedarikci_ad: 'Deneme Arsiv Deposu',
    tedarikci_vkn: '2424242424',
    fatura_no: `ARS-${siraNo}`,
    tarih: '2026-12-10',
    vade_tarihi: '2027-01-15',
    kdv_haric: 100,
    kdv: 10,
    toplam: 110,
    kalemler,
    ...baslik
  });
  assert.equal(guncelle.status, 200, JSON.stringify(guncelle.data));
  return id;
}

test.before(async () => {
  s = await sunucuBaslat();
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
  sube1 = db.prepare("SELECT sube_id FROM kullanicilar WHERE rol = 'eczaci' LIMIT 1").get().sube_id;
  sube2 = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Deneme Sube 24')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'admin'").run(sube2);
  adminSube2 = await girisliIstemci(s.base, 'admin');

  ilac1 = urunEkle('Deneme Arsiv Ilac 500 mg', '8699900240011', 'Agri Kesici');
  urunEkle('Deneme Arsiv Surup 100 ml', '8699900240028', 'Pediatri');
});

test.after(async () => {
  await s.kapat();
  fs.rmSync(process.env.ECZAM_FATURA_KLASORU, { recursive: true, force: true });
  fs.rmSync(process.env.ECZAM_FATURA_OZGUN_DIZINI, { recursive: true, force: true });
});

test('parti, tutar, ürün kodu, not, etiket, favori ve OCR aramaları filtrelenir', async () => {
  const f1 = await elleFaturaOlustur(eczaci, {
    baslik: {
      tedarikci_ad: 'Deneme Alfa Deposu',
      tedarikci_vkn: '2400000001',
      fatura_no: 'ARS-LOT-01',
      tarih: '2026-11-15',
      kdv_haric: 1000,
      kdv: 100,
      toplam: 1100,
      notlar: 'Soğuk zincir kontrolü yapıldı'
    },
    kalemler: [
      {
        urun_adi: 'Deneme Arsiv Ilac 500 mg',
        barkod: '8699900240011',
        urun_kodu: 'DEP-KOD-77',
        parti_no: 'LOT-24-İZMİR',
        skt: '2028-06-01',
        miktar: 10,
        birim_fiyat: 100,
        kdv_orani: 10,
        kdv_tutari: 100,
        tutar: 1000
      }
    ]
  });

  const f2 = await elleFaturaOlustur(eczaci, {
    baslik: {
      tedarikci_ad: 'Deneme Beta Deposu',
      tedarikci_vkn: '2400000002',
      fatura_no: 'ARS-UCUZ-02',
      tarih: '2026-12-05',
      kdv_haric: 200,
      kdv: 20,
      toplam: 220,
      notlar: 'Standart raf teslimi'
    },
    kalemler: [
      {
        urun_adi: 'Deneme Arsiv Surup 100 ml',
        barkod: '8699900240028',
        urun_kodu: 'BETA-99',
        parti_no: 'LOT-BETA-02',
        miktar: 4,
        birim_fiyat: 50,
        kdv_orani: 10,
        kdv_tutari: 20,
        tutar: 200
      }
    ]
  });

  // Fotoğraf + OCR metni ile üçüncü fatura
  const foto = await eczaci.post('/api/faturalar', {
    sayfalar: [KUCUK_PNG_VERI],
    okuma: 'yerel',
    ocr_metin: 'DENEME OCR DEPOSU\nFATURA NO: ARS-OCR-03\nTARIH: 12.12.2026\nOZEL KAMPANYA NOTU: KIS DONEMI SEVK\nDeneme Arsiv Ilac 500 mg 5 ADET 100,00 500,00\nGENEL TOPLAM: 550,00 TL'
  });
  assert.equal(foto.status, 201, JSON.stringify(foto.data));
  const f3 = foto.data.id;

  // Favori ve etiket ekleme (PUT /:id/arsiv)
  const meta = await eczaci.put(`/api/faturalar/${f1}/arsiv`, {
    favori: true,
    etiketler: ['Soğuk Zincir', 'Denetim', 'soğuk zincir']
  });
  assert.equal(meta.status, 200, JSON.stringify(meta.data));
  assert.equal(meta.data.favori, true);
  assert.deepEqual(meta.data.etiketler, ['Soğuk Zincir', 'Denetim']);

  // 1) Parti / lot araması (Türkçe büyük/küçük harf duyarsız)
  const partiRes = await eczaci.get('/api/faturalar/arsiv?parti_no=lot-24-izmir');
  assert.equal(partiRes.status, 200);
  assert.deepEqual(partiRes.data.kayitlar.map((x) => x.id), [f1]);

  // 2) Tutar aralığı araması
  const tutarRes = await eczaci.get('/api/faturalar/arsiv?tutar_min=900&tutar_max=1500');
  assert.equal(tutarRes.status, 200);
  assert.deepEqual(tutarRes.data.kayitlar.map((x) => x.id), [f1]);

  // Geçersiz tutar aralığı 400 döner
  const kotuTutar = await eczaci.get('/api/faturalar/arsiv?tutar_min=500&tutar_max=100');
  assert.equal(kotuTutar.status, 400);

  // 3) Ürün / tedarikçi kodu araması
  const kodRes = await eczaci.get('/api/faturalar/arsiv?urun_kodu=dep-kod-77');
  assert.equal(kodRes.status, 200);
  assert.deepEqual(kodRes.data.kayitlar.map((x) => x.id), [f1]);

  // 4) Not araması (Türkçe karakter)
  const notRes = await eczaci.get('/api/faturalar/arsiv?not=so%C4%9Fuk%20zincir');
  assert.equal(notRes.status, 200);
  assert.deepEqual(notRes.data.kayitlar.map((x) => x.id), [f1]);

  // 5) Etiket ve favori araması
  const etiketRes = await eczaci.get('/api/faturalar/arsiv?etiket=denetim&favori=1');
  assert.equal(etiketRes.status, 200);
  assert.deepEqual(etiketRes.data.kayitlar.map((x) => x.id), [f1]);

  // 6) OCR metin araması
  const ocrRes = await eczaci.get('/api/faturalar/arsiv?ocr=KIS%20DONEMI%20SEVK');
  assert.equal(ocrRes.status, 200);
  assert.deepEqual(ocrRes.data.kayitlar.map((x) => x.id), [f3]);

  // 7) Arşiv gruplamaları (yıllık, aylık, tedarikçi, kategori, belge_turu)
  const katRes = await eczaci.get('/api/faturalar/arsiv?gorunum=kategori');
  assert.equal(katRes.status, 200);
  assert.ok(katRes.data.gruplar.some((g) => g.etiket === 'Pediatri'));
  assert.ok(katRes.data.kayitlar.some((x) => x.id === f2));
});

test('OCR metin indeksinde hassas kişisel veri (TCKN, IBAN, telefon, e-posta) maskelenir', async () => {
  const ham = 'Deneme Fatura Metni TC 12345678901 IBAN TR330006100519786457841326 Tel 0532 111 22 33 ornek@deneme.invalid ARAMA_ANAHTAR_24';
  const temiz = ocrMetniTemizle(ham);
  assert.ok(temiz.includes('ARAMA_ANAHTAR_24'));
  assert.ok(!temiz.includes('12345678901'));
  assert.ok(!temiz.includes('TR330006100519786457841326'));
  assert.ok(!temiz.includes('ornek@deneme.invalid'));

  const yukle = await eczaci.post('/api/faturalar', {
    // Dosya sonundaki ek bayt resmi değiştirmez ama sayfaları ve önceki testin belgesini birbirinden ayırır
    sayfalar: [1, 2].map((n) => `data:image/png;base64,${Buffer.concat([KUCUK_PNG, Buffer.from([n])]).toString('base64')}`),
    ocr_metin: ham
  });
  assert.equal(yukle.status, 201, JSON.stringify(yukle.data));

  const tcAra = await eczaci.get('/api/faturalar/arsiv?ocr=12345678901');
  assert.equal(tcAra.status, 200);
  assert.doesNotMatch(db.prepare('SELECT ocr_metin FROM faturalar WHERE id = ?').get(yukle.data.id).ocr_metin, /12345678901/);
  assert.equal(tcAra.data.kayitlar.length, 0, JSON.stringify(tcAra.data.kayitlar.map((k) => k.id)));

  const guvenliAra = await eczaci.get('/api/faturalar/arsiv?ocr=ARAMA_ANAHTAR_24');
  assert.equal(guvenliAra.status, 200);
  assert.ok(guvenliAra.data.kayitlar.some((x) => x.id === yukle.data.id));
});

test('başka şubeden belge, sayfa veya ürün faturası dönmez; özgün belge izin varsa açılır', async () => {
  // Şube 1: özgün belge ekli fatura
  const fSube1 = await elleFaturaOlustur(eczaci, {
    baslik: {
      tedarikci_ad: 'Deneme Sube 1 Deposu',
      fatura_no: 'S1-OZGUN-01',
      notlar: 'Sube1 ozel notu'
    },
    kalemler: [
      {
        urun_adi: 'Deneme Arsiv Ilac 500 mg',
        barkod: '8699900240011',
        parti_no: 'LOT-S1-ONLY',
        miktar: 2,
        birim_fiyat: 50,
        kdv_orani: 10,
        kdv_tutari: 10,
        tutar: 100
      }
    ]
  });
  const ozgunEkle1 = await fetch(`${s.base}/api/faturalar/${fSube1}/ozgun?ad=sube1-belge.png`, {
    method: 'POST',
    headers: { Cookie: eczaci.cerez(), 'Content-Type': 'image/png' },
    body: KUCUK_PNG
  });
  assert.equal(ozgunEkle1.status, 201);
  const ozgun1 = await ozgunEkle1.json();

  // Şube 2: farklı şubede aynı ürün ve farklı özgün belge
  const fSube2 = await elleFaturaOlustur(adminSube2, {
    baslik: {
      tedarikci_ad: 'Deneme Sube 2 Deposu',
      fatura_no: 'S2-GIZLI-01',
      notlar: 'Sube2 gizli arsiv notu'
    },
    kalemler: [
      {
        urun_adi: 'Deneme Arsiv Ilac 500 mg',
        barkod: '8699900240011',
        parti_no: 'LOT-S2-GIZLI',
        miktar: 5,
        birim_fiyat: 50,
        kdv_orani: 10,
        kdv_tutari: 25,
        tutar: 250
      }
    ]
  });
  const ozgunEkle2 = await fetch(`${s.base}/api/faturalar/${fSube2}/ozgun?ad=sube2-gizli.png`, {
    method: 'POST',
    headers: { Cookie: adminSube2.cerez(), 'Content-Type': 'image/png' },
    body: KUCUK_PNG
  });
  assert.equal(ozgunEkle2.status, 201);
  const ozgun2 = await ozgunEkle2.json();

  // Şube 1 eczacısı Şube 2'nin partisini, notunu ve belgesini göremez
  const s1Parti = await eczaci.get('/api/faturalar/arsiv?parti_no=LOT-S2-GIZLI');
  assert.equal(s1Parti.status, 200);
  assert.equal(s1Parti.data.kayitlar.length, 0);

  const s1Not = await eczaci.get('/api/faturalar/arsiv?not=Sube2%20gizli');
  assert.equal(s1Not.status, 200);
  assert.equal(s1Not.data.kayitlar.length, 0);

  // Şube 1 eczacısı Şube 2'nin arşiv bilgisini güncelleyemez ve özgün belgesini açamaz
  assert.equal((await eczaci.put(`/api/faturalar/${fSube2}/arsiv`, { favori: true })).status, 404);
  const kacakIndir = await fetch(`${s.base}/api/faturalar/${fSube2}/ozgun/${ozgun2.id}`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(kacakIndir.status, 404);
  const kacakSayfa = await fetch(`${s.base}/api/faturalar/${fSube2}/sayfa/1`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(kacakSayfa.status, 404);

  // Ürün belge bağlantıları: yalnız oturumdaki şubenin belgeleri ve izinli özgün indirme bağlantısı döner
  const urunRes = await eczaci.get(`/api/faturalar/arsiv/urun/${ilac1}`);
  assert.equal(urunRes.status, 200, JSON.stringify(urunRes.data));
  assert.equal(urunRes.data.belge_izni, true);
  assert.ok(urunRes.data.belgeler.some((b) => b.fatura_id === fSube1));
  assert.ok(!urunRes.data.belgeler.some((b) => b.fatura_id === fSube2));
  const bagliBelge = urunRes.data.belgeler.find((b) => b.fatura_id === fSube1);
  assert.equal(bagliBelge.ozgun_belgeler.length, 1);
  assert.equal(bagliBelge.ozgun_belgeler[0].izinli, true);
  assert.equal(bagliBelge.ozgun_belgeler[0].indir_url, `/api/faturalar/${fSube1}/ozgun/${ozgun1.id}`);

  // İzinli kullanıcı özgün belgeyi açar, baytlar birebir tutar
  const izinliIndir = await fetch(`${s.base}${bagliBelge.ozgun_belgeler[0].indir_url}`, {
    headers: { Cookie: eczaci.cerez() }
  });
  assert.equal(izinliIndir.status, 200);
  assert.ok(Buffer.from(await izinliIndir.arrayBuffer()).equals(KUCUK_PNG));

  // Yetkisiz rol (kasiyer) arşive, ürün belgelerine ve özgün belgeye erişemez
  assert.equal((await kasiyer.get('/api/faturalar/arsiv')).status, 403);
  assert.equal((await kasiyer.get(`/api/faturalar/arsiv/urun/${ilac1}`)).status, 403);
  assert.equal((await kasiyer.put(`/api/faturalar/${fSube1}/arsiv`, { favori: true })).status, 403);
  const kasiyerIndir = await fetch(`${s.base}/api/faturalar/${fSube1}/ozgun/${ozgun1.id}`, {
    headers: { Cookie: kasiyer.cerez() }
  });
  assert.equal(kasiyerIndir.status, 403);
  assert.ok(sube1 > 0);
});

test('ödeme durumu filtresi ve etiket doğrulama sınırları çalışır', async () => {
  const fIade = await elleFaturaOlustur(eczaci, {
    baslik: {
      tedarikci_ad: 'Deneme Odeme Deposu',
      fatura_no: 'ARS-IADE-01',
      belge_tipi: 'iade',
      toplam: 150
    },
    kalemler: [
      { urun_adi: 'Deneme Arsiv Ilac 500 mg', miktar: 1, birim_fiyat: 150, kdv_orani: 0, kdv_tutari: 0, tutar: 150 }
    ]
  });

  const iadeRes = await eczaci.get('/api/faturalar/arsiv?odeme_durumu=iade');
  assert.equal(iadeRes.status, 200);
  assert.ok(iadeRes.data.kayitlar.some((x) => x.id === fIade && x.odeme_durumu === 'iade'));

  assert.equal((await eczaci.get('/api/faturalar/arsiv?odeme_durumu=uydurma')).status, 400);

  // Etiket sınırı (en fazla 15 etiket)
  const cokEtiket = Array.from({ length: 16 }, (_, i) => `etiket-${i}`);
  assert.ok(etiketleriNormalizeEt(cokEtiket).hata);
});

test('Paket 24: SEMA_SURUMU 9 veritabanında açılış göçü arşiv sütun ve indekslerini kurar', () => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f24-sema-'));
  const dbYolu = path.join(dizin, 'eczane.db');
  const ac = () => JSON.parse(execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' }).trim().split('\n').pop());
  try {
    const ilk = ac();
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 10);

    // Eski sürüme (SEMA_SURUMU 9) döndür ve Paket 24 sütun/indekslerini kaldır
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`
        DROP INDEX IF EXISTS idx_faturalar_sube_vade;
        DROP INDEX IF EXISTS idx_faturalar_sube_toplam;
        DROP INDEX IF EXISTS idx_faturalar_sube_favori;
        DROP INDEX IF EXISTS idx_faturalar_sube_vkn;
        DROP INDEX IF EXISTS idx_faturalar_sube_no;
        DROP INDEX IF EXISTS idx_fatura_kalemleri_parti;
        DROP INDEX IF EXISTS idx_fatura_kalemleri_urun_kodu;
        DROP INDEX IF EXISTS idx_fatura_kalemleri_barkod;
        ALTER TABLE faturalar DROP COLUMN favori;
        ALTER TABLE faturalar DROP COLUMN etiketler;
        ALTER TABLE faturalar DROP COLUMN ocr_metin;
        PRAGMA user_version = 9;
      `);
    } finally {
      vt.close();
    }

    // Açılışta göçün uygulandığını doğrula
    const gocSonrasi = ac();
    assert.equal(gocSonrasi.v, gocSonrasi.hedef);

    const kontrol = new DatabaseSync(dbYolu);
    try {
      const sutunlar = kontrol.prepare('PRAGMA table_info(faturalar)').all().map((s) => s.name);
      assert.ok(sutunlar.includes('favori'));
      assert.ok(sutunlar.includes('etiketler'));
      assert.ok(sutunlar.includes('ocr_metin'));

      const indeksler = kontrol.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((i) => i.name);
      for (const ad of [
        'idx_faturalar_sube_vade', 'idx_faturalar_sube_toplam', 'idx_faturalar_sube_favori',
        'idx_fatura_kalemleri_parti', 'idx_fatura_kalemleri_urun_kodu', 'idx_fatura_kalemleri_barkod'
      ]) {
        assert.ok(indeksler.includes(ad), `eksik indeks: ${ad}`);
      }
    } finally {
      kontrol.close();
    }
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
