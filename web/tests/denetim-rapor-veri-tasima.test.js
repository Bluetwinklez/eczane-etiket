const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

function geciciYedekDizini() {
  const onceki = process.env.ECZANEM_YEDEK_DIZINI;
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-denetim-vt-'));
  process.env.ECZANEM_YEDEK_DIZINI = dizin;
  return {
    temizle() {
      if (onceki === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
      else process.env.ECZANEM_YEDEK_DIZINI = onceki;
      fs.rmSync(dizin, { recursive: true, force: true });
    }
  };
}

test('veri taşıma: fiyat hatası olan satır aktarılmaz, özet ve hata CSVsi tutarlı, alan adları insan okur', async () => {
  const yedek = geciciYedekDizini();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const csv = [
      'Ürün Adı;Barkod;Satış Fiyatı;Alış Fiyatı;Stok',
      'Deneme Urun 1;8699504998001;45,50;30;5',
      'Deneme Urun 2;8699504998002;80;50;3',
      'Deneme Urun 3;ABC;-5;2;x'
    ].join('\n');

    const analizRes = await fetch(s.base + '/api/veri-tasima/analiz?ad=deneme.csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: Buffer.from(csv, 'utf8')
    });
    assert.equal(analizRes.status, 200);
    const analiz = await analizRes.json();
    const tablo = analiz.tablolar[0];

    const kuru = await admin.post('/api/veri-tasima/kuru-calistir', {
      token: analiz.token,
      islemler: [{ id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme }]
    });
    assert.equal(kuru.status, 200);
    assert.equal(kuru.data.turler.urun.eklendi, 2);
    assert.equal(kuru.data.turler.urun.hatali, 1);
    const urunKuru = kuru.data.tablolar[0];
    assert.equal(urunKuru.hatali_satirlar.length, 3);
    assert.ok(urunKuru.hatali_satirlar.some((h) => h.satir === 4 && h.alan_adi === 'Satış fiyatı (PSF)'));
    assert.ok(urunKuru.hatalar.some((m) => m.includes('Satış fiyatı (PSF)')));
    assert.ok(!urunKuru.hatalar.some((m) => m.includes('satis_fiyati')));

    const isId = randomBytes(18).toString('hex');
    const baslat = await admin.post('/api/veri-tasima/aktarim', {
      is_id: isId,
      token: analiz.token,
      islemler: [{ id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme }]
    });
    assert.equal(baslat.status, 202);
    assert.ok(baslat.data.yedek_dosyasi, 'aktarım öncesi otomatik yedek alınmalı');

    const durum = (await admin.get(`/api/veri-tasima/aktarim/${isId}`)).data;
    assert.equal(durum.durum, 'tamamlandi');
    assert.equal(durum.sonuclar[0].eklendi, 2);
    assert.equal(durum.sonuclar[0].hatali, 1);
    assert.ok(durum.sonuclar[0].hatalar.some((m) => m.includes('Satış fiyatı (PSF)')));
    assert.ok(!durum.sonuclar[0].hatalar.some((m) => m.includes('satis_fiyati')));

    assert.ok(db.prepare("SELECT id FROM ilaclar WHERE ad = 'Deneme Urun 1'").get());
    assert.ok(db.prepare("SELECT id FROM ilaclar WHERE ad = 'Deneme Urun 2'").get());
    assert.equal(db.prepare("SELECT id FROM ilaclar WHERE ad = 'Deneme Urun 3'").get(), undefined);

    const hataCsvRes = await fetch(`${s.base}/api/veri-tasima/aktarim/${isId}/hatalar.csv`, {
      headers: { Cookie: admin.cerez() }
    });
    assert.equal(hataCsvRes.status, 200);
    const hataCsvBuf = Buffer.from(await hataCsvRes.arrayBuffer());
    assert.ok(hataCsvBuf.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'UTF-8 BOM olmali');
    const hataCsv = hataCsvBuf.toString('utf8');
    assert.equal(hataCsv.charCodeAt(0), 0xfeff);
    assert.ok(hataCsv.includes('4;Barkod;ABC;'));
    assert.ok(hataCsv.includes("4;Satış fiyatı (PSF);'-5;"));
    assert.ok(hataCsv.includes('4;Stok adedi;x;'));
    assert.ok(!hataCsv.includes(';satis_fiyati;'));
  } finally {
    await s.kapat();
    yedek.temizle();
  }
});

test('kâr-zarar CSVsi kuruşa yuvarlı, virgüllü ondalık ve BOMlu UTF-8 döner', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const ilacId = Number(
      db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Deneme Urun Kar', '8699504998101', 96, 133.69)").run().lastInsertRowid
    );
    const satisId = Number(
      db.prepare("INSERT INTO satislar (sube_id, kullanici_id, tarih, toplam_tutar, odeme_tipi) VALUES (1, 1, '2026-12-17 10:00:00', 133.69, 'nakit')").run().lastInsertRowid
    );
    db.prepare(
      "INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'Deneme Urun Kar', 1, 133.69, 96, 133.69)"
    ).run(satisId, ilacId);

    const json = (await admin.get('/api/raporlar/kar-zarar?baslangic=2026-12-17&bitis=2026-12-17')).data;
    assert.equal(json.length, 1);
    assert.equal(json[0].kar, 37.69);
    assert.equal(json[0].net_kar, 37.69);

    const csvRes = await fetch(s.base + '/api/raporlar/kar-zarar?baslangic=2026-12-17&bitis=2026-12-17&format=csv', {
      headers: { Cookie: admin.cerez() }
    });
    assert.equal(csvRes.status, 200);
    const csvBuf = Buffer.from(await csvRes.arrayBuffer());
    assert.ok(csvBuf.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'UTF-8 BOM olmali');
    const csv = csvBuf.toString('utf8');
    assert.equal(csv.charCodeAt(0), 0xfeff);
    assert.ok(csv.includes('2026-12-17;133,69;0,00;133,69;96,00;37,69;0,00;37,69;0'), csv);
    assert.ok(!csv.includes('37.6899'));
  } finally {
    await s.kapat();
  }
});

test('toplu mesaj segmentleri, ölü stok metni Türkçe karakterli ve İngilizce sözlükte karşılıklı', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const seg = (await admin.get('/api/bildirimler/toplu/segmentler')).data;
    const adlar = seg.map((x) => x.ad);
    assert.ok(adlar.includes('Tüm onaylı müşteriler'));
    assert.ok(adlar.includes('Son 180 günde medikal ürün alanlar'));
    assert.ok(adlar.includes('500+ puanı olanlar'));
    assert.ok(!adlar.some((a) => /Tum onayli|180 gunde|puani/.test(a)));

    const ilacId = Number(
      db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Deneme Urun Olu', '8699504998201', 10, 20)").run().lastInsertRowid
    );
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 5)').run(ilacId);
    const olu = (await admin.get('/api/raporlar/olu-stok')).data;
    const satir = olu.find((r) => r.id === ilacId);
    assert.equal(satir.son_satis, 'Hiç satılmadı');

    const kod = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ad), 'utf8');
    const sandbox = {
      document: { documentElement: { lang: '' } },
      window: {},
      localStorage: { getItem: () => 'en', setItem: () => {} },
      location: { reload: () => {} }
    };
    const { WebDil } = vm.runInNewContext(kod('web-dil.js') + '\n({ WebDil })', sandbox);
    for (const metin of [...adlar, 'Hiç satılmadı']) {
      assert.notEqual(WebDil.t(metin), metin, `İngilizce çeviri eksik: ${metin}`);
    }
  } finally {
    await s.kapat();
  }
});

test('sayı ve boyut biçimleri tr-TR uyumlu, negatif sıfır görünmez', () => {
  const oku = (...parca) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ...parca), 'utf8');
  const sandbox = {
    document: { documentElement: { lang: '' } },
    window: {},
    localStorage: { getItem: () => 'tr', setItem: () => {} },
    location: { reload: () => {} }
  };
  const { UI } = vm.runInNewContext(oku('web-dil.js') + oku('ui.js') + '\n({ UI })', sandbox);
  assert.equal(UI.tl(-0), '0,00 TL');
  assert.equal(UI.tl(-0.001), '0,00 TL');

  assert.doesNotMatch(oku('views', 'yedekleme.js'), /\.toFixed\(/);
  assert.doesNotMatch(oku('views', 'sistem.js'), /\.toFixed\(/);
  assert.doesNotMatch(oku('views', 'kasaKapanisi.js'), /<tr><td>İade<\/td><td class="num">-\$\{UI\.tl\(x\.iade\)\}<\/td><\/tr>/);
  assert.match(oku('views', 'raporlar.js'), /toLocaleString\(WebDil\.yerel/);
});

test('depo bazında kâr: mal kabulden önceki satış sonradan alınan depoya yazılmaz ve yöntem açıklanır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const depoId = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Depo Sonra')").run().lastInsertRowid);
    const ilacId = Number(
      db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Deneme Urun Depo', '8699504998301', 40, 100)").run().lastInsertRowid
    );
    const s1 = Number(
      db.prepare("INSERT INTO satislar (sube_id, kullanici_id, tarih, toplam_tutar, odeme_tipi) VALUES (1, 1, '2026-01-10 10:00:00', 100, 'nakit')").run().lastInsertRowid
    );
    db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'Deneme Urun Depo', 1, 100, 40, 100)").run(s1, ilacId);

    const mkId = Number(
      db.prepare("INSERT INTO mal_kabulleri (sube_id, tedarikci_id, kullanici_id, tarih) VALUES (1, ?, 1, '2026-01-20 10:00:00')").run(depoId).lastInsertRowid
    );
    db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 10, 0, 40, 40)').run(mkId, ilacId);

    const s2 = Number(
      db.prepare("INSERT INTO satislar (sube_id, kullanici_id, tarih, toplam_tutar, odeme_tipi) VALUES (1, 1, '2026-01-25 10:00:00', 100, 'nakit')").run().lastInsertRowid
    );
    db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'Deneme Urun Depo', 1, 100, 40, 100)").run(s2, ilacId);

    const rows = (await admin.get('/api/raporlar/depo-kar?baslangic=2026-01-01&bitis=2026-01-31')).data;
    const bilinmiyor = rows.find((r) => r.depo === 'Depo bilinmiyor (mal kabulü yok)');
    const sonra = rows.find((r) => r.depo === 'Deneme Depo Sonra');
    assert.ok(bilinmiyor && bilinmiyor.satilan_adet === 1, 'mal kabul öncesi satış depoya yazılmaz');
    assert.ok(sonra && sonra.satilan_adet === 1, 'mal kabul sonrası satış ilgili depoya yazılır');

    const raporView = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'views', 'raporlar.js'), 'utf8');
    assert.match(raporView, /Hesaplama yöntemi:/);
  } finally {
    await s.kapat();
  }
});

test('müşteri telefonu en az 10 hane olmalı; eski kayıt bozulmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    assert.equal((await admin.post('/api/musteriler', { ad_soyad: 'Deneme Kisa', telefon: '123' })).status, 400);
    assert.equal((await admin.post('/api/musteriler', { ad_soyad: 'Deneme Eksik Ulke', telefon: '+90 12345678' })).status, 400);
    assert.equal((await admin.post('/api/musteriler', { ad_soyad: 'Deneme Eksik Sifir', telefon: '0555123456' })).status, 400);
    assert.equal((await admin.post('/api/musteriler', { ad_soyad: 'Deneme Ulke', telefon: '+90 555 123 45 67' })).status, 201);
    assert.equal((await admin.post('/api/musteriler', { ad_soyad: 'Deneme Sifir', telefon: '0555 123 45 67' })).status, 201);

    const eskiId = Number(db.prepare("INSERT INTO musteriler (ad_soyad, telefon) VALUES ('Eski Telefonlu', '123')").run().lastInsertRowid);
    assert.equal((await admin.put(`/api/musteriler/${eskiId}`, { ad_soyad: 'Eski Telefonlu', telefon: '123', adres: 'Yeni Adres' })).status, 200);
    assert.equal((await admin.put(`/api/musteriler/${eskiId}`, { ad_soyad: 'Eski Telefonlu', telefon: '456' })).status, 400);
  } finally {
    await s.kapat();
  }
});

test('açık sayım listesinde farklı ürün ve fark değeri canlı hesaplanır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const ilacId = Number(
      db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Deneme Urun Sayim', '8699504998401', 50, 80)").run().lastInsertRowid
    );
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 10)').run(ilacId);

    const olustur = await admin.post('/api/sayimlar', { aciklama: 'Canlı fark testi' });
    assert.equal(olustur.status, 201);
    const sayimId = olustur.data.id;

    const kaydet = await admin.put(`/api/sayimlar/${sayimId}/kalemler`, { ilac_id: ilacId, sayilan: 7 });
    assert.equal(kaydet.status, 200);

    const liste = (await admin.get('/api/sayimlar')).data;
    const acik = liste.find((x) => x.id === sayimId);
    const detay = (await admin.get(`/api/sayimlar/${sayimId}`)).data;
    assert.equal(acik.farkli_urun, 1);
    assert.equal(acik.fark_degeri, -150);
    assert.equal(acik.farkli_urun, detay.ozet.fazla + detay.ozet.eksik);
    assert.equal(acik.fark_degeri, detay.ozet.fark_degeri);
  } finally {
    await s.kapat();
  }
});
