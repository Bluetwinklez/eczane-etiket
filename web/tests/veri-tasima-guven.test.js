const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { TABLO_SIRASI, yedekVerisi, geriYukle } = require('../server/yedek');
const V = require('../server/veriTasima');
const { yerelGun } = require('../server/zaman');

async function dosyaYukle(base, istemci, ad, icerik, token) {
  const url = `${base}/api/veri-tasima/analiz?ad=${encodeURIComponent(ad)}${token ? `&token=${token}` : ''}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: istemci.cerez() },
    body: Buffer.from(icerik, 'utf8')
  });
  return { status: res.status, data: await res.json() };
}

function geciciYedekDiziniAyarla() {
  const onceki = process.env.ECZANEM_YEDEK_DIZINI;
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-vt-guven-'));
  process.env.ECZANEM_YEDEK_DIZINI = dizin;
  return {
    dizin,
    temizle() {
      if (onceki === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
      else process.env.ECZANEM_YEDEK_DIZINI = onceki;
      fs.rmSync(dizin, { recursive: true, force: true });
    }
  };
}

test('yeni veri aktarim tablolari TABLO_SIRASI icindedir', () => {
  assert.ok(TABLO_SIRASI.includes('veri_aktarimlari'));
  assert.ok(TABLO_SIRASI.includes('veri_aktarim_kayitlari'));
  assert.ok(
    TABLO_SIRASI.indexOf('veri_aktarimlari') < TABLO_SIRASI.indexOf('veri_aktarim_kayitlari'),
    'ana tablo cocuk tablodan once gelmeli'
  );
});

test('kuru calistirma hicbir satir yazmaz ve dogru sayilar ile hatali satirlari doner', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const onceIlac = db.prepare('SELECT COUNT(*) AS n FROM ilaclar').get().n;
    const onceStok = db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri').get().n;
    const onceMusteri = db.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n;
    const onceCari = db.prepare('SELECT COUNT(*) AS n FROM cari_hareketler').get().n;

    const urunCsv = [
      'Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok',
      '8699504010012;Parol;15;29,50;10', // mevcut urun (fiyat guncellenecek)
      '8699504600001;Kuru Yeni Urun;40;60;5', // yeni urun
      '8,69950E+12;Bozuk Barkodlu;10;20;3', // hatali satir
      ';;;;2' // urun kimligi yok, atlanacak
    ].join('\n');
    const musteriCsv = [
      'Ad Soyad;Telefon;Bakiye',
      'Kuru Test Musteri;05559990001;125,50',
      ';05559990002;'
    ].join('\n');

    const a1 = await dosyaYukle(s.base, admin, 'kuru-urun.csv', urunCsv);
    assert.equal(a1.status, 200);
    const a2 = await dosyaYukle(s.base, admin, 'kuru-musteri.csv', musteriCsv, a1.data.token);
    assert.equal(a2.status, 200);

    const tUrun = a1.data.tablolar[0];
    const tMusteri = a2.data.tablolar[0];

    const sayaclar = () => db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all();
    const onceSayaclar = sayaclar();
    const kuru = await admin.post('/api/veri-tasima/kuru-calistir', {
      token: a1.data.token,
      islemler: [
        { id: tUrun.id, tur: 'urun', eslestirme: tUrun.eslestirme },
        { id: tMusteri.id, tur: 'musteri', eslestirme: tMusteri.eslestirme }
      ]
    });
    assert.equal(kuru.status, 200);
    assert.equal(kuru.data.turler.urun.eklendi, 1);
    assert.equal(kuru.data.turler.urun.guncellendi, 1);
    assert.equal(kuru.data.turler.urun.atlandi, 1);
    assert.equal(kuru.data.turler.urun.hatali, 1);
    assert.equal(kuru.data.turler.musteri.eklendi, 1);
    assert.equal(kuru.data.turler.musteri.atlandi, 1);

    const urunRapor = kuru.data.tablolar.find((x) => x.tur === 'urun');
    assert.ok(urunRapor.hatali_satirlar.some((h) => h.satir === 4 && /bozulmuş/i.test(h.neden)));

    // Genel HTTP denetim kaydı ayrı middleware tarafından yazılır.
    const islemSayaci = onceSayaclar.find((r) => r.name === 'islem_kayitlari');
    islemSayaci.seq++;
    assert.deepEqual(sayaclar(), onceSayaclar);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM veri_aktarimlari').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM veri_aktarim_kayitlari').get().n, 0);
    // Veritabanina tek bir satir bile yazilmamis olmali
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilaclar').get().n, onceIlac);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri').get().n, onceStok);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n, onceMusteri);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cari_hareketler').get().n, onceCari);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '8699504600001'").get().n, 0);
  } finally {
    await s.kapat();
  }
});

test('geri alma eklenenleri siler ve guncellenenleri eski degerine dondurur', async () => {
  const yedek = geciciYedekDiziniAyarla();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const parolOnce = db.prepare("SELECT id, satis_fiyati, alis_fiyati FROM ilaclar WHERE barkod = '8699504010012'").get();
    const parolStokOnce = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(parolOnce.id).stok;

    const urunCsv = [
      'Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok',
      `8699504010012;Parol;${parolOnce.alis_fiyati + 3};${parolOnce.satis_fiyati + 12};${parolStokOnce + 7}`,
      '8699504610001;Geri Alinacak Urun;30;45;8'
    ].join('\n');
    const musteriCsv = [
      'Ad Soyad;Telefon;Bakiye',
      'Geri Alinacak Musteri;05558880001;'
    ].join('\n');

    const a1 = await dosyaYukle(s.base, admin, 'geri-urun.csv', urunCsv);
    const a2 = await dosyaYukle(s.base, admin, 'geri-musteri.csv', musteriCsv, a1.data.token);
    const aktarim = await admin.post('/api/veri-tasima/aktar', {
      token: a1.data.token,
      islemler: [
        { id: a1.data.tablolar[0].id, tur: 'urun', eslestirme: a1.data.tablolar[0].eslestirme },
        { id: a2.data.tablolar[0].id, tur: 'musteri', eslestirme: a2.data.tablolar[0].eslestirme }
      ]
    });
    assert.equal(aktarim.status, 200);
    assert.ok(aktarim.data.aktarim_id > 0);
    assert.ok(aktarim.data.yedek_dosyasi, 'aktarim oncesi yedek dosyasi kaydedilir');

    // Aktarimin yazildigini dogrula
    assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE id = ?").get(parolOnce.id).satis_fiyati, parolOnce.satis_fiyati + 12);
    assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(parolOnce.id).stok, parolStokOnce + 7);
    assert.ok(db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504610001'").get());
    assert.ok(db.prepare("SELECT id FROM musteriler WHERE ad_soyad = 'Geri Alinacak Musteri'").get());

    // Geri al
    const geri = await admin.post(`/api/veri-tasima/aktarimlar/${aktarim.data.aktarim_id}/geri-al`, {});
    assert.equal(geri.status, 200);
    assert.equal(geri.data.durum, 'geri_alindi');
    assert.equal(geri.data.silinen, 2);
    assert.equal(geri.data.eski_haline_donen, 1);
    assert.equal(geri.data.korunan_sayisi, 0);

    // Eklenenler silindi, guncellenenler eski haline dondu
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '8699504610001'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM musteriler WHERE ad_soyad = 'Geri Alinacak Musteri'").get().n, 0);
    assert.equal(db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(parolOnce.id).satis_fiyati, parolOnce.satis_fiyati);
    assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(parolOnce.id).stok, parolStokOnce);

    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM veri_aktarim_kayitlari WHERE aktarim_id = ?').get(aktarim.data.aktarim_id).n, 0);

    // Ayni aktarim ikinci kez geri alinamaz
    const tekrar = await admin.post(`/api/veri-tasima/aktarimlar/${aktarim.data.aktarim_id}/geri-al`, {});
    assert.equal(tekrar.status, 409);
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});

test('sonradan degisen kayit (satis, stok hareketi, bakiye degisimi) geri alinmaz ve mali kayit silinmez', async () => {
  const yedek = geciciYedekDiziniAyarla();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const urunCsv = [
      'Barkod;Ürün Adı;Satış Fiyatı;Stok',
      '8699504620001;Satilan Urun;50;10',
      '8699504620002;Dokunulmayan Urun;30;6'
    ].join('\n');
    const musteriCsv = [
      'Ad Soyad;Telefon;Bakiye',
      'Tahsilatli Musteri;05557770001;300',
      'Dokunulmayan Musteri;05557770002;100'
    ].join('\n');

    const a1 = await dosyaYukle(s.base, admin, 'koruma-urun.csv', urunCsv);
    const a2 = await dosyaYukle(s.base, admin, 'koruma-musteri.csv', musteriCsv, a1.data.token);
    const aktarim = await admin.post('/api/veri-tasima/aktar', {
      token: a1.data.token,
      islemler: [
        { id: a1.data.tablolar[0].id, tur: 'urun', eslestirme: a1.data.tablolar[0].eslestirme },
        { id: a2.data.tablolar[0].id, tur: 'musteri', eslestirme: a2.data.tablolar[0].eslestirme }
      ]
    });
    assert.equal(aktarim.status, 200);

    const satilanUrun = db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504620001'").get();
    const tahsilatliMusteri = db.prepare("SELECT id FROM musteriler WHERE ad_soyad = 'Tahsilatli Musteri'").get();

    // Satis yap (satilanUrun icin)
    const satis = await admin.post('/api/satislar', {
      odeme_tipi: 'nakit',
      kalemler: [{ ilac_id: satilanUrun.id, adet: 1 }]
    });
    assert.equal(satis.status, 201);

    // Tahsilat yap (tahsilatliMusteri bakiyesi degissin)
    const tahsilat = await admin.post(`/api/veresiye/${tahsilatliMusteri.id}/tahsilat`, {
      tutar: 50,
      odeme_tipi: 'nakit'
    });
    assert.equal(tahsilat.status, 201);

    // Geri al: dokunulmayanlar silinmeli, satilan urun ve tahsilatli musteri korunmali
    const geri = await admin.post(`/api/veri-tasima/aktarimlar/${aktarim.data.aktarim_id}/geri-al`, {});
    assert.equal(geri.status, 200);
    assert.equal(geri.data.durum, 'kismi_geri_alindi');
    assert.equal(geri.data.silinen, 1);
    assert.equal(geri.data.korunan_sayisi, 3);
    assert.ok(geri.data.korunanlar.some((k) => k.tablo === 'ilaclar' && /Sonradan değişti/.test(k.neden)));
    assert.ok(geri.data.korunanlar.some((k) => k.tablo === 'musteriler' && /Sonradan değişti/.test(k.neden)));

    // Korunan kayitlar ve mali/satis kayitlari hala yerinde
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilaclar WHERE id = ?').get(satilanUrun.id).n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM satislar WHERE id = ?').get(satis.data.id).n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM musteriler WHERE id = ?').get(tahsilatliMusteri.id).n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cari_hareketler WHERE musteri_id = ?').get(tahsilatliMusteri.id).n, 2);
    // Dokunulmayan ürün silindi, devir bakiyesi olan müşteri korundu
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '8699504620002'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cari_hareketler c JOIN musteriler m ON m.id = c.musteri_id WHERE m.ad_soyad = 'Dokunulmayan Musteri' AND c.tutar = 100").get().n, 1);
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});

test('otomatik yedek basarisizsa aktarim baslamaz ve neden gosterilir', async () => {
  const onceki = process.env.ECZANEM_YEDEK_DIZINI;
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-vt-yedek-hata-'));
  const engelDosya = path.join(dizin, 'klasor-olamaz');
  fs.writeFileSync(engelDosya, 'engel');
  // Yedek dizinini normal bir dosya yoluna ayarlayarak mkdirSync hatasi uret
  process.env.ECZANEM_YEDEK_DIZINI = engelDosya;
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const csv = 'Barkod;Ürün Adı;Satış Fiyatı;Stok\n8699504630001;Yedek Engelli Urun;25;4';
    const a = await dosyaYukle(s.base, admin, 'yedek-engelli.csv', csv);
    assert.equal(a.status, 200);

    const r = await admin.post('/api/veri-tasima/aktar', {
      token: a.data.token,
      islemler: [{ id: a.data.tablolar[0].id, tur: 'urun', eslestirme: a.data.tablolar[0].eslestirme }]
    });
    assert.equal(r.status, 500);
    assert.equal(r.data.kod, 'yedek_alinamadi');
    assert.match(r.data.error, /yedek alınamadı/i);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '8699504630001'").get().n, 0);
  } finally {
    await s.kapat();
    if (onceki === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = onceki;
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});

test('ayni dosya ikinci kez aktarilirken 409 uyarisi doner; yine_de_aktar ile uygulanir', async () => {
  const yedek = geciciYedekDiziniAyarla();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const csv = 'Barkod;Ürün Adı;Satış Fiyatı;Stok\n8699504640001;Cift Uyari Urun;40;5';

    const a1 = await dosyaYukle(s.base, admin, 'cift.csv', csv);
    const ilk = await admin.post('/api/veri-tasima/aktar', {
      token: a1.data.token,
      islemler: [{ id: a1.data.tablolar[0].id, tur: 'urun', eslestirme: a1.data.tablolar[0].eslestirme }]
    });
    assert.equal(ilk.status, 200);

    // Ayni icerikli dosya yeniden yuklenip aktarilmaya calisiliyor
    const a2 = await dosyaYukle(s.base, admin, 'cift-kopya.csv', csv);
    assert.ok(a2.data.onceki_aktarim, 'analiz asamasinda da onceki aktarim bildirilir');

    const engelli = await admin.post('/api/veri-tasima/aktar', {
      token: a2.data.token,
      islemler: [{ id: a2.data.tablolar[0].id, tur: 'urun', eslestirme: a2.data.tablolar[0].eslestirme }]
    });
    assert.equal(engelli.status, 409);
    assert.equal(engelli.data.kod, 'cift_aktarim');
    assert.equal(engelli.data.onceki_aktarim.id, ilk.data.aktarim_id);

    const onayli = await admin.post('/api/veri-tasima/aktar', {
      token: a2.data.token,
      islemler: [{ id: a2.data.tablolar[0].id, tur: 'urun', eslestirme: a2.data.tablolar[0].eslestirme }],
      yine_de_aktar: true
    });
    assert.equal(onayli.status, 200);
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});

test('karsilastirma ozeti dosya ve yazilan toplamlari dogru hesaplar, fark satirlarini listeler', async () => {
  const yedek = geciciYedekDiziniAyarla();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const urunCsv = [
      'Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok',
      '8699504650001;Karsilastirma Urun 1;10;20;5', // stok 5, deger 50
      '8699504650002;Karsilastirma Urun 2;25,50;40;4', // stok 4, deger 102
      '8,69950E+12;Hatali Urun;10;20;3' // hatali -> dosyada 3 stok / 30 TL, yazilanda 0
    ].join('\n');
    const musteriCsv = [
      'Ad Soyad;Telefon;Bakiye',
      'Karsilastirma Musteri 1;05556660001;120,50',
      'Karsilastirma Musteri 2;05556660002;79,50',
      ';05556660003;' // ad yok, atlanacak
    ].join('\n');

    const a1 = await dosyaYukle(s.base, admin, 'kars-urun.csv', urunCsv);
    const a2 = await dosyaYukle(s.base, admin, 'kars-musteri.csv', musteriCsv, a1.data.token);
    const r = await admin.post('/api/veri-tasima/aktar', {
      token: a1.data.token,
      islemler: [
        { id: a1.data.tablolar[0].id, tur: 'urun', eslestirme: a1.data.tablolar[0].eslestirme },
        { id: a2.data.tablolar[0].id, tur: 'musteri', eslestirme: a2.data.tablolar[0].eslestirme }
      ]
    });
    assert.equal(r.status, 200);
    const k = r.data.karsilastirma;
    assert.equal(k.dosya.urun_sayisi, 3);
    assert.equal(k.yazilan.urun_sayisi, 2);
    assert.equal(k.fark.urun_sayisi, 1);
    assert.equal(k.dosya.toplam_stok, 12);
    assert.equal(k.yazilan.toplam_stok, 9);
    assert.equal(k.fark.toplam_stok, 3);
    assert.equal(k.dosya.stok_degeri, 182);
    assert.equal(k.yazilan.stok_degeri, 152);
    assert.equal(k.fark.stok_degeri, 30);
    assert.equal(k.dosya.musteri_sayisi, 3);
    assert.equal(k.yazilan.musteri_sayisi, 2);
    assert.equal(k.dosya.toplam_veresiye_bakiyesi, 200);
    assert.equal(k.yazilan.toplam_veresiye_bakiyesi, 200);
    assert.equal(k.fark_satir_sayisi, 2);
    assert.ok(k.fark_satirlari.some((f) => f.durum === 'hatali' && f.satir === 4));
    assert.ok(k.fark_satirlari.some((f) => f.durum === 'atlandi' && f.satir === 4));
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});

test('yonetici olmayan kullanicilar gecmis aktarimlari goremez ve geri alamaz', async () => {
  const yedek = geciciYedekDiziniAyarla();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');

    const a = await dosyaYukle(s.base, admin, 'yetki.csv', 'Barkod;Ürün Adı;Stok\n8699504660001;Yetki Urun;2');
    const aktarim = await admin.post('/api/veri-tasima/aktar', {
      token: a.data.token,
      islemler: [{ id: a.data.tablolar[0].id, tur: 'urun', eslestirme: a.data.tablolar[0].eslestirme }]
    });
    assert.equal(aktarim.status, 200);

    assert.equal((await eczaci.get('/api/veri-tasima/aktarimlar')).status, 403);
    assert.equal((await kasiyer.get('/api/veri-tasima/aktarimlar')).status, 403);
    assert.equal((await eczaci.post(`/api/veri-tasima/aktarimlar/${aktarim.data.aktarim_id}/geri-al`, {})).status, 403);
    assert.equal((await kasiyer.post(`/api/veri-tasima/aktarimlar/${aktarim.data.aktarim_id}/geri-al`, {})).status, 403);

    const liste = await admin.get('/api/veri-tasima/aktarimlar');
    assert.equal(liste.status, 200);
    assert.ok(liste.data.aktarimlar.some((x) => x.id === aktarim.data.aktarim_id));
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});


function aktarimOlustur() {
  return V.aktarimKaydiOlustur({ subeId: 1, kullaniciId: 1, dosyaAdi: 'sentetik.csv', dosyaOzeti: 'sentetik', tekilOzetler: ['sentetik'] });
}

function tabloAktar(aktarimId, tur, satirlar, alanlar, ekSecenek = {}) {
  const eslestirme = Object.fromEntries(alanlar.map((alan, i) => [i, alan]));
  return V.aktar(tur, { satirlar, basliklar: alanlar }, eslestirme, {
    subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true, aktarimId, ...ekSecenek
  });
}

test('birden fazla tablonun ortak urun degisiklikleri ters sirayla geri alinir; aradaki stok hareketi korunur', () => {
  const id = aktarimOlustur();
  const urun = db.prepare("SELECT id, satis_fiyati FROM ilaclar WHERE barkod = '8699504010012'").get();
  const stok = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1');
  const eskiStok = stok.get(urun.id).stok;
  const alanlar = ['barkod', 'ad', 'satis_fiyati', 'stok'];
  const a = tabloAktar(id, 'urun', [
    ['8699504010012', 'Parol', urun.satis_fiyati + 5, eskiStok + 2],
    ['8699504691001', 'Arada hareket gören', 30, 5]
  ], alanlar);
  const arada = db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504691001'").get().id;
  const hareket = db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet) VALUES (?, 1, 'giris', 1)").run(arada).lastInsertRowid;
  const b = tabloAktar(id, 'urun', [['8699504010012', 'Parol', urun.satis_fiyati + 9, eskiStok + 4]], alanlar);
  V.aktarimKaydiTamamla(id, [a, b]);
  const geri = V.aktarimiGeriAl(id, 1);
  assert.equal(geri.eski_haline_donen, 1);
  assert.equal(geri.korunan_sayisi, 1);
  assert.equal(geri.korunanlar[0].kayit_id, String(arada));
  assert.equal(stok.get(urun.id).stok, eskiStok);
  assert.equal(db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(urun.id).satis_fiyati, urun.satis_fiyati);
  assert.equal(db.prepare('SELECT adet FROM stok_hareketleri WHERE id = ?').get(hareket).adet, 1);
});

test('mevcut cari hareket tutari sonradan duzenlenirse kart geri alinmaz', () => {
  const musteri = db.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Bakiye düzeltme örneği')").run().lastInsertRowid;
  const hareket = db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar) VALUES (?, 1, 'borc', 25)").run(musteri).lastInsertRowid;
  const id = aktarimOlustur();
  V.aktarimKaydiTamamla(id, [tabloAktar(id, 'musteri', [['Bakiye düzeltme örneği', 'test@example.invalid']], ['ad_soyad', 'email'])]);
  db.prepare('UPDATE cari_hareketler SET tutar = ? WHERE id = ?').run(30, hareket);
  const geri = V.aktarimiGeriAl(id, 1);
  assert.match(geri.korunanlar[0].neden, /bakiye değişmiş/);
  assert.equal(db.prepare('SELECT email FROM musteriler WHERE id = ?').get(musteri).email, 'test@example.invalid');
  assert.equal(db.prepare('SELECT tutar FROM cari_hareketler WHERE id = ?').get(hareket).tutar, 30);
});

test('geri alma yazma hatasinda onceki silmeyi, durumu ve izleri geri cevirir', () => {
  const id = aktarimOlustur();
  V.aktarimKaydiTamamla(id, [tabloAktar(id, 'urun', [
    ['8699504692001', 'Silmesi engellenen'], ['8699504692002', 'Önce silinen']
  ], ['barkod', 'ad'])]);
  db.exec("CREATE TEMP TRIGGER geri_alma_engeli BEFORE DELETE ON ilaclar WHEN old.barkod = '8699504692001' BEGIN SELECT RAISE(ABORT, 'test engeli'); END");
  try {
    assert.throws(() => V.aktarimiGeriAl(id, 1), /test engeli/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod IN ('8699504692001', '8699504692002')").get().n, 2);
    assert.equal(db.prepare('SELECT durum FROM veri_aktarimlari WHERE id = ?').get(id).durum, 'tamamlandi');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM veri_aktarim_kayitlari WHERE aktarim_id = ?').get(id).n, 2);
  } finally {
    db.exec('DROP TRIGGER geri_alma_engeli');
  }
});

test('90 gunu gecen ve geri alinan izler yedeklenmez, yeni iz yedekten doner ve kisisel alanlar kopyalanmaz', () => {
  const yeni = aktarimOlustur();
  const eski = aktarimOlustur();
  const alinmis = aktarimOlustur();
  const alanlar = ['ad_soyad', 'email', 'saglik_notu'];
  for (const [id, ad] of [[yeni, 'Yeni iz örneği'], [eski, 'Eski iz örneği'], [alinmis, 'Alınmış iz örneği']]) {
    V.aktarimKaydiTamamla(id, [tabloAktar(id, 'musteri', [[ad, 'deneme@example.invalid', 'Sentetik not']], alanlar)]);
  }
  db.prepare('UPDATE veri_aktarimlari SET zaman = ? WHERE id = ?').run(yerelGun(-91) + ' 10:00:00', eski);
  db.prepare("UPDATE veri_aktarimlari SET durum = 'kismi_geri_alindi' WHERE id = ?").run(alinmis);
  const izler = db.prepare('SELECT * FROM veri_aktarim_kayitlari WHERE aktarim_id = ?');
  const yeniIz = izler.get(yeni);
  assert.ok(yeniIz);
  assert.equal(yeniIz.eski_deger, null);
  assert.doesNotMatch(yeniIz.yeni_deger, /Yeni iz örneği|@example|Sentetik not/);
  const yedek = yedekVerisi();
  assert.ok(yedek.tablolar.veri_aktarimlari.some((r) => r.id === eski));
  assert.ok(yedek.tablolar.veri_aktarim_kayitlari.some((r) => r.aktarim_id === yeni));
  assert.ok(yedek.tablolar.veri_aktarim_kayitlari.every((r) => ![eski, alinmis].includes(r.aktarim_id)));
  assert.equal(V.aktarimlariListele().find((r) => r.id === eski).geri_alinabilir, false);
  assert.equal(V.aktarimlariListele().find((r) => r.id === yeni).geri_alinabilir, true);
  assert.equal(izler.all(eski).length + izler.all(alinmis).length, 0);
  assert.throws(() => V.aktarimiGeriAl(eski, 1), { status: 409 });
  db.prepare('DELETE FROM veri_aktarim_kayitlari WHERE aktarim_id = ?').run(yeni);
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.deepEqual(izler.get(yeni), yeniIz);
  assert.equal(V.aktarimiGeriAl(yeni, 1).silinen, 1);
});

test('dosya birlesik aktarimda kullanildiginda tek basina da mukerrer taninir', async () => {
  const yedek = geciciYedekDiziniAyarla();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const csv = 'Barkod;Ürün Adı;Stok\n8699504693001;Birleşik örnek A;3';
    const a = await dosyaYukle(s.base, admin, 'a.csv', csv);
    const b = await dosyaYukle(s.base, admin, 'b.csv', csv.replace('3001', '3002'), a.data.token);
    const islemler = [...a.data.tablolar, ...b.data.tablolar].map((t) => ({ id: t.id, tur: 'urun', eslestirme: t.eslestirme }));
    const ilk = await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler });
    assert.equal(ilk.status, 200);
    const tekrar = await dosyaYukle(s.base, admin, 'yeniden.csv', csv);
    assert.equal(tekrar.data.onceki_aktarim?.id, ilk.data.aktarim_id);
    assert.equal((await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler: islemler.slice(0, 1) })).status, 409);
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});

test('korunan alis fiyati karsilastirmada dosya ve yazilan stok degerini ayirir', () => {
  const urun = db.prepare("SELECT alis_fiyati FROM ilaclar WHERE barkod = '8699504010012'").get();
  const dosyaFiyati = urun.alis_fiyati + 15;
  const r = tabloAktar(null, 'urun', [['8699504010012', dosyaFiyati, 3]], ['barkod', 'alis_fiyati', 'stok'], { kuru: true, fiyatGuncelle: false });
  assert.equal(r.karsilastirma.dosya.stok_degeri, dosyaFiyati * 3);
  assert.equal(r.karsilastirma.yazilan.stok_degeri, urun.alis_fiyati * 3);
  assert.equal(r.karsilastirma.fark.stok_degeri, 45);
  assert.match(r.karsilastirma.fark_satirlari[0].neden, /alış fiyatı korundu/);
});


test('geri alma dugmesi cift tikta tek uygulama penceresi acar ve tek istek gonderir', async () => {
  const Views = {};
  const pencereler = [];
  const istekler = [];
  let tamamlandi = false;
  const dugme = { dataset: { geriAl: '1' }, addEventListener(_ad, dinleyici) { this.tikla = dinleyici; } };
  const gecmis = {
    isConnected: true,
    querySelectorAll(secici) { return secici === '[data-geri-al]' && !tamamlandi ? [dugme] : []; }
  };
  const bos = { querySelectorAll: () => [], querySelector: () => null, addEventListener() {} };
  const container = { querySelector: (secici) => secici === '#vt-gecmis' ? gecmis : bos };
  const UI = {
    kilitli: (f) => f,
    esc: String,
    tarih: String,
    closeModal(modal) { modal.isConnected = false; },
    toast(mesaj) { throw new Error(mesaj); }
  };
  const SayfaIsleri = {
    taslak() {},
    istek(sayfa, is) {
      assert.equal(sayfa, container);
      return is();
    },
    izle(sayfa, is) {
      return this.istek(sayfa, is);
    },
    pencereAc(sayfa) {
      assert.equal(sayfa, container);
      const olaylar = new Map();
      const modal = {
        dataset: {},
        isConnected: true,
        parentNode: {},
        addEventListener() {},
        querySelector: (secici) => ({ addEventListener: (_ad, dinleyici) => olaylar.set(secici, dinleyici) }),
        olaylar
      };
      pencereler.push(modal);
      return modal;
    }
  };
  const Api = {
    get: async (url) => url.endsWith('/alanlar')
      ? { alanlar: {} }
      : { aktarimlar: [{ id: 1, durum: tamamlandi ? 'geri_alindi' : 'tamamlandi', geri_alinabilir: !tamamlandi, dosya_adi: 'ornek.csv' }] },
    post: async (url) => {
      istekler.push(url);
      tamamlandi = true;
      return { silinen: 1, eski_haline_donen: 0, korunan_sayisi: 0 };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/views/veriTasima.js'), 'utf8'), {
    Views, UI, Api, SayfaIsleri, document: { body: {} }, sessionStorage: { getItem: () => null },
    MutationObserver: class { observe() {} disconnect() {} },
    confirm() { assert.fail('Tarayıcı onayı kullanılmamalı'); }
  });
  await Views.veriTasima.render(container);
  await new Promise((resolve) => setImmediate(resolve));
  const ilk = dugme.tikla();
  const ikinci = dugme.tikla();
  assert.equal(dugme.disabled, true);
  assert.equal(pencereler.length, 1);
  assert.equal(pencereler[0].dataset.sayfadaSakla, '');
  const onay = pencereler[0].olaylar.get('[data-action="onay"]');
  onay();
  onay();
  await Promise.all([ilk, ikinci]);
  assert.deepEqual(istekler, ['/api/veri-tasima/aktarimlar/1/geri-al']);
  assert.equal(pencereler[1].dataset.sayfadaSakla, '');
});

test('devir borcu olan tedarikci ve mali hareketi geri almada korunur', () => {
  const id = aktarimOlustur();
  V.aktarimKaydiTamamla(id, [tabloAktar(id, 'tedarikci', [['Sentetik depo', 125]], ['firma_adi', 'bakiye'])]);
  const once = db.prepare("SELECT h.* FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE t.firma_adi = 'Sentetik depo'").get();
  assert.equal(once.tutar, 125);
  const geri = V.aktarimiGeriAl(id, 1);
  assert.equal(geri.durum, 'kismi_geri_alindi');
  assert.match(geri.korunanlar[0].neden, /Mali kayıt korunuyor/);
  assert.deepEqual(db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ?').get(once.id), once);
});
