// Aynı işlem kimliğiyle tekrar gelen istek (çift tıklama, kaybolan yanıt) ikinci para, stok ya da kişi kaydı açmaz.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { disIslem } = require('../server/icIslem');

let server;
let admin;
let sube;
let digerSube;
let ilac;
let musteri;
let tedarikci;
let no = 0;
const yeniKimlik = () => `cift-${++no}`;
const { yerelGun: gun } = require('../server/zaman');
const gonder = (yol, govde, anahtar) => admin.post(yol, govde, { 'Idempotency-Key': anahtar });
const say = (tablo) => db.prepare(`SELECT COUNT(*) AS n FROM ${tablo}`).get().n;
const stok = (id = ilac, s = sube) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(id, s).stok;
const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const olustur = async (yol, govde) => iyi(await admin.post(yol, govde));
const satisYap = () => olustur('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'nakit' });
const borclandir = (id, tutar) => db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ?, 'borc', ?, 'Deneme borcu')").run(id, sube, tutar);

before(async () => {
  server = await sunucuBaslat();
  admin = await girisliIstemci(server.base, 'admin');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  digerSube = db.prepare('SELECT id FROM subeler WHERE id <> ? LIMIT 1').get(sube).id;
  ilac = (await olustur('/api/ilaclar', { ad: 'Deneme Ürünü', barkod: '8690000000999', satis_fiyati: 100, alis_fiyati: 50, stok: 1000, parti_no: 'P1', skt: '2031-01-01' })).id;
  musteri = (await olustur('/api/musteriler', { ad_soyad: 'Deneme Kişi' })).id;
  tedarikci = (await olustur('/api/tedarikciler', { firma_adi: 'Deneme Depo' })).id;
  borclandir(musteri, 100000);
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => server.kapat());

// tablo: kaydın yazıldığı tablo; istek: her çağrıda yeni hedef gerekiyorsa onu hazırlar. ikinci: yeni kimlikle ikinci kayıt mümkün mü.
const partiId = () => db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 ORDER BY id LIMIT 1').get(ilac, sube).id;
const bankaCikisi = async () => {
  const hesap = (await olustur('/api/banka/hesaplar', { ad: `Banka ${++no}` })).id;
  const id = db.prepare("INSERT INTO banka_hareketleri (sube_id, hesap_id, tarih, aciklama, tutar, anahtar) VALUES (?, ?, ?, 'Deneme', ?, 'x')").run(sube, hesap, gun(), -(7000 + no)).lastInsertRowid;
  return `/api/banka/hareketler/${id}/kayit`;
};
const acikFatura = async () => (await olustur('/api/faturalar/elle', { tedarikci_ad: 'Deneme Depo', fatura_no: `EL${++no}` })).id;
const YOLLAR = [
  { ad: 'emanet', tablo: 'emanetler', istek: () => ['/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu', ilac_id: ilac, adet: 2 }], ikinci: true, stok: 2 },
  { ad: 'emanet kapatma', tablo: 'stok_hareketleri', tek: true, stok: -2, istek: async () => {
    const e = await olustur('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu', ilac_id: ilac, adet: 2 });
    return [`/api/emanetler/${e.id}/kapat`, { sekil: 'urun_iade' }];
  } },
  { ad: 'hediye çeki', tablo: 'hediye_cekleri', son: 'hediye_ceki_hareketleri', istek: () => ['/api/hediye-cekleri', { tutar: 100 }], ikinci: true },
  { ad: 'hediye çeki iptali', tablo: 'hediye_ceki_hareketleri', tek: true, istek: async () => [`/api/hediye-cekleri/${(await olustur('/api/hediye-cekleri', { tutar: 50 })).id}/iptal`, {}] },
  { ad: 'ortak hesap', tablo: 'musteri_gruplari', istek: () => ['/api/musteri-gruplari', { ad: `Aile ${++no}`, tur: 'aile' }] },
  { ad: 'ortak hesap tahsilatı', tablo: 'cari_hareketler', ikinci: true, istek: async () => {
    const g = await olustur('/api/musteri-gruplari', { ad: `Aile ${++no}`, tur: 'aile' });
    const m = await olustur('/api/musteriler', { ad_soyad: `Üye ${no}` });
    iyi(await admin.put(`/api/musteri-gruplari/${g.id}/uyeler/${m.id}`));
    borclandir(m.id, 500);
    return [`/api/musteri-gruplari/${g.id}/tahsilat`, { tutar: 20 }];
  } },
  { ad: 'veresiye tahsilatı', tablo: 'cari_hareketler', istek: () => [`/api/veresiye/${musteri}/tahsilat`, { tutar: 25 }], ikinci: true },
  { ad: 'veresiye tahsilatını geri alma', tablo: 'cari_hareketler', istek: async () => {
    const t = await olustur(`/api/veresiye/${musteri}/tahsilat`, { tutar: 25 });
    return [`/api/veresiye/tahsilat/${t.id}/geri-al`, {}];
  } },
  { ad: 'çek/senet', tablo: 'cek_senetler', son: 'cari_hareketler', istek: () => ['/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'Deneme', tutar: 60 + ++no, vade_tarihi: gun(30), musteri_id: musteri }] },
  { ad: 'çek/senedi hesaba işleme', tablo: 'cari_hareketler', tek: true, istek: async () => {
    const c = await olustur('/api/cek-senet', { tur: 'senet', yon: 'alinan', taraf: 'Deneme', tutar: 60 + ++no, vade_tarihi: gun(30) });
    return [`/api/cek-senet/${c.id}/hesaba-isle`, { musteri_id: musteri }];
  } },
  { ad: 'ödeme planı', tablo: 'odeme_planlari', son: 'odeme_plani_taksitleri', istek: async () => {
    const m = await olustur('/api/musteriler', { ad_soyad: `Taksitli ${++no}` });
    borclandir(m.id, 300);
    return [`/api/veresiye/${m.id}/plan`, { taksit_sayisi: 3, ilk_vade: gun() }];
  } },
  { ad: 'tedarikçi hareketi', tablo: 'tedarikci_hareketleri', istek: () => [`/api/tedarikciler/${tedarikci}/hareketler`, { tip: 'fatura', tutar: 200 }], ikinci: true },
  { ad: 'alış iadesi', tablo: 'tedarikci_hareketleri', istek: () => ['/api/muhasebe/alis-iadesi', { tedarikci_id: tedarikci, tutar: 10 }], ikinci: true },
  { ad: 'cari ters kayıt', tablo: 'tedarikci_hareketleri', istek: async () => {
    const h = await olustur(`/api/tedarikciler/${tedarikci}/hareketler`, { tip: 'fatura', tutar: 40 });
    return [`/api/muhasebe/hareket/${h.hareket.id}/ters-islem`, { gerekce: 'Yanlış tutar' }];
  } },
  { ad: 'stok girişi', tablo: 'stok_hareketleri', istek: () => [`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 3 }], ikinci: true, stok: 3 },
  { ad: 'stok çıkışı', tablo: 'stok_hareketleri', istek: () => [`/api/ilaclar/${ilac}/stok`, { tip: 'cikis', adet: 3 }], ikinci: true, stok: -3 },
  { ad: 'yeni ürün', tablo: 'ilaclar', son: 'ilac_stok', istek: () => ['/api/ilaclar', { ad: 'Barkodsuz ürün', satis_fiyati: 10 }], ikinci: true },
  { ad: 'toplu fiyat', tablo: 'fiyat_gecmisi', ikinci: true, istek: async () => {
    const kategori = `Kat ${++no}`;
    await olustur('/api/ilaclar', { ad: `Fiyatlı ${no}`, satis_fiyati: 100, kategori });
    return ['/api/ilaclar/toplu-fiyat', { hedef: { tip: 'kategori', deger: kategori }, yuzde: 10 }];
  } },
  { ad: 'ürün listesi aktarma', tablo: 'ilaclar', son: 'ilac_stok', istek: () => ['/api/ilaclar/ice-aktar', { csv: `ad;satis_fiyati\nAktarılan ${++no};12` }] },
  { ad: 'satış', tablo: 'satislar', son: 'stok_hareketleri', stok: -1, ikinci: true, istek: () => ['/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'nakit' }] },
  { ad: 'bekletilen sepet', tablo: 'bekleyen_sepetler', istek: () => ['/api/satislar/bekleyen', { veri: { sepet: [{ ilac_id: ilac, adet: 1 }] } }], ikinci: true },
  { ad: 'iade', tablo: 'iadeler', son: 'iade_kalemleri', stok: 1, ikinci: true, istek: async () => {
    const s = await olustur('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 3 }], odeme_tipi: 'nakit' });
    return ['/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet: 1 }] }];
  } },
  { ad: 'satış iptali', tablo: 'iadeler', son: 'iade_kalemleri', stok: 1, istek: async () => [`/api/iadeler/iptal/${(await satisYap()).id}`, { neden: 'Yanlış ürün' }] },
  { ad: 'mal kabul', tablo: 'mal_kabulleri', son: 'mal_kabul_kalemleri', stok: 4, istek: () => ['/api/mal-kabul', { fatura_no: `MK${++no}`, tedarikci_id: tedarikci, kalemler: [{ ilac_id: ilac, adet: 4, alis_fiyati: 50 }] }] },
  { ad: 'faturasız mal kabul', tablo: 'mal_kabulleri', son: 'mal_kabul_kalemleri', stok: 4, ikinci: true, istek: () => ['/api/mal-kabul', { faturasiz_kabul_onay: true, kalemler: [{ ilac_id: ilac, adet: 4, alis_fiyati: 50 }] }] },
  { ad: 'mal kabul geri alma', tablo: 'stok_hareketleri', stok: -4, istek: async () => {
    const k = await olustur('/api/mal-kabul', { fatura_no: `MK${++no}`, tedarikci_id: tedarikci, kalemler: [{ ilac_id: ilac, adet: 4, alis_fiyati: 50 }] });
    return [`/api/mal-kabul/${k.id}/geri-al`, { gerekce: 'Yanlış giriş' }];
  } },
  { ad: 'sipariş', tablo: 'siparisler', son: 'siparis_kalemleri', ikinci: true, istek: () => ['/api/siparisler', { tedarikci_id: tedarikci, kalemler: [{ ilac_id: ilac, istenen_adet: 5, tahmini_birim_fiyat: 50 }] }] },
  { ad: 'sipariş önerisi', tablo: 'siparisler', son: 'siparis_kalemleri', ikinci: true, istek: () => ['/api/siparisler/oneri', { gruplar: [{ tedarikci_id: tedarikci, kalemler: [{ ilac_id: ilac, istenen_adet: 5, tahmini_birim_fiyat: 50 }] }] }] },
  { ad: 'transfer', tablo: 'transferler', son: 'transfer_kalemleri', stok: -2, ikinci: true, istek: () => ['/api/transferler', { hedef_sube_id: digerSube, kalemler: [{ ilac_id: ilac, adet: 2 }] }] },
  { ad: 'transfer iptali', tablo: 'stok_hareketleri', stok: 2, istek: async () => [`/api/transferler/${(await olustur('/api/transferler', { hedef_sube_id: digerSube, kalemler: [{ ilac_id: ilac, adet: 2 }] })).id}/iptal`, {}] },
  { ad: 'transferi eksik teslim alma', tablo: 'stok_hareketleri', son: 'transfer_eksikleri', istek: async () => {
    const t = await olustur('/api/transferler', { hedef_sube_id: digerSube, kalemler: [{ ilac_id: ilac, adet: 2 }] });
    return [`/api/transferler/${t.id}/teslim-al`, { kalemler: [{ id: t.kalemler[0].id, gelen: 1 }] }];
  } },
  { ad: 'transfer eksiğini çözme', tablo: 'transfer_eksik_cozumleri', son: 'stok_hareketleri', stok: 1, istek: async () => {
    const t = await olustur('/api/transferler', { hedef_sube_id: digerSube, kalemler: [{ ilac_id: ilac, adet: 2 }] });
    const { eksikler: [e] } = await olustur(`/api/transferler/${t.id}/teslim-al`, { kalemler: [{ id: t.kalemler[0].id, gelen: 0 }] });
    return [`/api/transferler/${t.id}/eksik-coz`, { eksik_id: e.id, kalan: 2, adet: 1, sekil: 'gonderende' }];
  } },
  { ad: 'depoya iade', tablo: 'depo_iadeleri', son: 'depo_iade_kalemleri', stok: -1, ikinci: true, istek: () => ['/api/depo-iade', { tedarikci_id: tedarikci, kalemler: [{ parti_id: partiId(), adet: 1 }] }] },
  { ad: 'depoya iadeyi geri alma', tablo: 'stok_hareketleri', son: 'tedarikci_hareketleri', stok: 1, istek: async () => [`/api/depo-iade/${(await olustur('/api/depo-iade', { tedarikci_id: tedarikci, kalemler: [{ parti_id: partiId(), adet: 1 }] })).id}/geri-al`, { neden: 'Yanlış iade' }] },
  { ad: 'imhayı geri alma', tablo: 'stok_hareketleri', stok: 1, istek: async () => [`/api/kalite/imhalar/${(await olustur('/api/kalite/imhalar', { yontem: 'diger', kalemler: [{ parti_id: partiId(), adet: 1 }] })).id}/geri-al`, { neden: 'Yanlış imha' }] },
  { ad: 'imha', tablo: 'imhalar', son: 'imha_kalemleri', stok: -1, ikinci: true, istek: () => ['/api/kalite/imhalar', { yontem: 'diger', kalemler: [{ parti_id: partiId(), adet: 1 }] }] },
  { ad: 'geri çağırma', tablo: 'geri_cagirmalar', ikinci: true, istek: () => ['/api/kalite/geri-cagirmalar', { ilac_id: ilac, parti_no: 'P1' }] },
  { ad: 'elle fatura', tablo: 'faturalar', ikinci: true, istek: () => ['/api/faturalar/elle', {}] },
  { ad: 'fatura iptali', tablo: 'fatura_gecmisi', son: 'faturalar', olay: 'UPDATE', istek: async () => [`/api/faturalar/${await acikFatura()}/iptal`, { gerekce: 'Yanlış fatura' }] },
  { ad: 'SGK faturası', tablo: 'sgk_faturalari', istek: () => ['/api/sgk-alacak/faturalar', { donem: gun().slice(0, 7), grup: 'A', tur: 'ek', dokum_no: `D${++no}`, odenecek: 100 }] },
  { ad: 'banka hesabı', tablo: 'banka_hesaplari', ikinci: true, istek: () => ['/api/banka/hesaplar', { ad: `Banka ${++no}` }] },
  { ad: 'bankadan gider', tablo: 'giderler', son: 'banka_hareketleri', olay: 'UPDATE', istek: async () => [await bankaCikisi(), { tur: 'gider', kategori: 'kira' }] },
  { ad: 'bankadan tedarikçi ödemesi', tablo: 'tedarikci_hareketleri', son: 'banka_hareketleri', olay: 'UPDATE', istek: async () => [await bankaCikisi(), { tur: 'tedarikci_odeme', tedarikci_id: tedarikci, avans_onay: true }] },
  { ad: 'hasta raporu', tablo: 'hasta_raporlari', ikinci: true, istek: () => ['/api/takip/raporlar', { musteri_id: musteri, ilac: 'Deneme', baslangic: '2026-01-01', bitis: '2027-01-01' }] },
  { ad: 'ölçüm', tablo: 'musteri_olcumleri', ikinci: true, istek: () => ['/api/takip/olcumler', { musteri_id: musteri, tip: 'tansiyon', deger1: 120, deger2: 80 }] },
  { ad: 'kampanya', tablo: 'kampanyalar', ikinci: true, istek: () => ['/api/kampanyalar', { ad: 'Deneme', tip: 'yuzde', hedef_tip: 'kategori', hedef_deger: 'Yok', indirim_yuzdesi: 5 }] },
  { ad: 'ileri tarihli fiyat', tablo: 'ileri_fiyatlar', istek: () => ['/api/fiyat-listesi/ileri', { ilac_id: ilac, yeni_fiyat: 110, tarih: '2031-01-01' }], ikinci: true },
  { ad: 'sayım', tablo: 'sayimlar', istek: async () => {
    db.prepare("UPDATE sayimlar SET durum = 'iptal' WHERE durum = 'acik'").run();
    return ['/api/sayimlar', {}];
  } },
  { ad: 'şube', tablo: 'subeler', ikinci: true, istek: () => ['/api/subeler', { ad: `Şube ${++no}` }] }
];

for (const y of YOLLAR) {
  test(`${y.ad}: aynı kimlik tek kayıt, hata sonrası ve eşzamanlı tekrar güvenli`, async () => {
    // 1) Yazma yarıda kalırsa ne kayıt ne kimlik kalır; aynı kimlikle yeniden denenince yazılır
    let [yol, govde] = await y.istek();
    let anahtar = yeniKimlik();
    let once = say(y.tablo);
    let stokOnce = stok();
    const kimlikOnce = say('mobil_istekler');
    db.exec(`CREATE TEMP TRIGGER cift_kayit_hata BEFORE ${y.olay || 'INSERT'} ON main.${y.son || y.tablo} BEGIN SELECT RAISE(ABORT, 'deneme hatasi'); END`);
    try {
      const hata = await gonder(yol, govde, anahtar);
      assert.ok(hata.status >= 400, `${hata.status}`);
    } finally {
      db.exec('DROP TRIGGER cift_kayit_hata');
    }
    assert.equal(db.isTransaction, false);
    assert.deepEqual([say(y.tablo), stok(), say('mobil_istekler')], [once, stokOnce, kimlikOnce], 'yarım kayıt kaldı');
    const ilk = await gonder(yol, govde, anahtar);
    iyi(ilk);
    const artis = say(y.tablo) - once;
    assert.ok(artis > 0);
    assert.equal(stok() - stokOnce, y.stok || 0);

    // 2) Aynı kimlik: aynı yanıt, yeni kayıt yok; başka içerik reddedilir
    const tekrar = await gonder(yol, govde, anahtar);
    assert.equal(tekrar.headers.get('idempotency-replayed'), 'true');
    assert.deepEqual([tekrar.status, tekrar.data], [ilk.status, ilk.data]);
    assert.equal((await gonder(yol, { ...govde, ek: 1 }, anahtar)).status, 409);
    assert.deepEqual([say(y.tablo) - once, stok() - stokOnce], [artis, y.stok || 0]);

    // 3) Yeni kimlik bilinçli ikinci kayıttır
    if (y.ikinci) {
      const ikinci = await gonder(yol, govde, yeniKimlik());
      iyi(ikinci);
      assert.equal(ikinci.headers.get('idempotency-replayed'), null);
      assert.equal(say(y.tablo) - once, 2 * artis);
    }

    // 4) Aynı anda gelen iki istek tek kayıt açar
    [yol, govde] = await y.istek();
    anahtar = yeniKimlik();
    once = say(y.tablo);
    stokOnce = stok();
    const cift = await Promise.all([gonder(yol, govde, anahtar), gonder(yol, govde, anahtar)]);
    cift.forEach(iyi);
    assert.deepEqual(cift[0].data, cift[1].data);
    assert.equal(cift.filter((r) => r.headers.get('idempotency-replayed') === 'true').length, 1);
    assert.deepEqual([say(y.tablo) - once, stok() - stokOnce], [artis, y.stok || 0]);
  });
}

test('araya giren await’li istekler başka isteğin işlemine katılmaz', async () => {
  const once = say('hediye_cekleri');
  const cevaplar = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 3 === 0
    ? admin.post('/api/sgk-alacak/oku', { metin: 'Fatura No\tTutar\n1\t10,00' })
    : gonder('/api/hediye-cekleri', { tutar: i % 3 === 1 ? 30 : -1 }, yeniKimlik()))));
  assert.equal(cevaplar.filter((r) => r.status === 201).length, 4);
  assert.equal(say('hediye_cekleri'), once + 4);
  assert.equal(db.isTransaction, false);
});

test('iç işlem: rota işlemi kayıt noktasına çevrilir, dış işlem geri alınınca hiçbir şey kalmaz', () => {
  const once = say('gorevler');
  const ekle = () => db.prepare("INSERT INTO gorevler (sube_id, baslik) VALUES (?, 'iç işlem')").run(sube);
  let durum;
  disIslem(db, () => {
    assert.equal(db.isTransaction, false);
    db.exec('BEGIN IMMEDIATE');
    assert.equal(db.isTransaction, true);
    assert.throws(() => db.exec('BEGIN IMMEDIATE'), /within a transaction/);
    ekle();
    db.exec('ROLLBACK');
    assert.throws(() => db.exec('ROLLBACK'), /no transaction/);
    db.exec('BEGIN');
    ekle();
    db.exec('SAVEPOINT x');
    ekle();
    db.exec('ROLLBACK TO x; RELEASE x');
    db.exec('COMMIT');
    assert.throws(() => db.exec('COMMIT'), /no transaction/);
    durum = say('gorevler') - once;
  });
  assert.equal(durum, 1);
  assert.equal(db.isTransaction, true);
  db.exec('ROLLBACK');
  assert.equal(say('gorevler'), once);
  assert.equal(disIslem(db, () => db.exec('BEGIN')).acikKaldi, true);
  db.exec('ROLLBACK');
});

test('sunucuda hiçbir işlem await boyunca açık tutulmaz', () => {
  const dosyalar = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? dosyalar(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const bulunan = [];
  for (const dosya of dosyalar(path.join(__dirname, '../server'))) {
    const satirlar = fs.readFileSync(dosya, 'utf8').split(/\r?\n/);
    satirlar.forEach((s, i) => {
      if (!/^\s*(?:if \(\w+\) )?db\.exec\('BEGIN/.test(s)) return;
      const girinti = s.match(/^\s*/)[0].length;
      const blok = satirlar.slice(i + 1);
      const son = blok.findIndex((x) => x.trim() && x.match(/^\s*/)[0].length < girinti);
      const kapanis = blok.slice(0, son < 0 ? undefined : son).findLastIndex((x) => /COMMIT|ROLLBACK/.test(x));
      if (kapanis < 0 || blok.slice(0, kapanis).some((x) => /\bawait\b/.test(x))) bulunan.push(`${path.basename(dosya)}:${i + 1}`);
    });
  }
  assert.deepEqual(bulunan, []);
});

test('ön izleme kimlik saklamaz; anonimleştirilen kişinin bilgisi saklanan yanıtta kalmaz', async () => {
  const once = say('mobil_istekler');
  iyi(await gonder('/api/ilaclar/toplu-fiyat', { hedef: { tip: 'tumu' }, yuzde: 5, onizleme: true }, yeniKimlik()));
  assert.equal(say('mobil_istekler'), once);

  const anahtar = yeniKimlik();
  const govde = { ad_soyad: 'Silinecek "Kişi" Adı', telefon: '05320000000' };
  const m = iyi(await gonder('/api/musteriler', govde, anahtar));
  require('../server/kvkk').anonimlestir([m.id]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mobil_istekler WHERE yanit LIKE '%Silinecek%'").get().n, 0);
  const tekrar = await gonder('/api/musteriler', govde, anahtar);
  assert.deepEqual([tekrar.status, tekrar.data], [201, { id: m.id }]);
});

const oku = (dosya) => fs.readFileSync(path.join(__dirname, '../public', dosya), 'utf8');
const ISTEMCILER = {
  bilgisayar: (c) => vm.runInContext(oku('js/api.js') + '\nglobalThis.gonder = Api.post;', c),
  telefon: (c) => {
    const kaynak = oku('mobil/mobil.js');
    const kimlik = kaynak.match(/[ ]{2}(?:const|function) mobilIslemKimligi[\s\S]*?\n[ ]{2}}\)?;?\r?\n/)[0];
    vm.runInContext(kimlik + kaynak.slice(kaynak.indexOf('  // Yanıtı bilinmeyen aynı kayıt'), kaynak.indexOf('  const get = (u, o)')) + '\nglobalThis.gonder = (u, b) => api("POST", u, b);', c);
  }
};
for (const [ad, kur] of Object.entries(ISTEMCILER)) {
  test(`${ad}: yanıtı kaybolan kayıt aynı kimlikle yeniden gider, kesin yanıttan sonra yenisi üretilir`, async () => {
    const kimlikler = [];
    let sonuc;
    const pencere = { dispatchEvent() {}, crypto: globalThis.crypto };
    const c = vm.createContext({
      window: pencere, crypto: globalThis.crypto, CustomEvent: class {}, location: { pathname: '/', origin: '', hash: '' }, navigator: { onLine: true },
      AbortController, setTimeout, clearTimeout, queueMicrotask, Date, Math, oturum: { kullanici: { id: 1 } }, cevrimiciMi: true, sunucuYanitVerdi: true,
      HASSAS_ONBELLEK: /x/, baglantiSebebiCoz: () => ({ kisaMesaj: 'Bağlantı yok' }), kuyruguBosalt: async () => {}, katalogGuncelle() {},
      fetch: async (_, o) => { kimlikler.push(o.headers['Idempotency-Key']); return sonuc(); }
    });
    kur(c);
    const yanit = (status, json = async () => ({})) => ({ status, ok: status < 400, headers: { get: () => 'application/json' }, json });
    const dene = async (s, govde = { tutar: 5 }) => { sonuc = s; await c.gonder('/api/hediye-cekleri', govde).catch(() => {}); };
    await dene(() => { throw new TypeError('ağ'); });
    await dene(() => yanit(500));
    await dene(() => yanit(201, async () => { throw new TypeError('gövde kesildi'); }));
    await dene(() => yanit(201));
    await dene(() => yanit(400));
    await dene(() => yanit(201));
    await dene(() => yanit(201), { tutar: 6 });
    assert.match(kimlikler[0], /^[a-zA-Z0-9._-]{8,128}$/);
    assert.equal(new Set(kimlikler.slice(0, 4)).size, 1);
    assert.equal(new Set(kimlikler).size, 4);
  });
}
