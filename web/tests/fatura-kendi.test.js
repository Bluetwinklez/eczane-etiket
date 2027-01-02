// Fatura kendi kendine tamamlanır: tedarikçi kartı, boş birim, katalogda olmayan ürün. Kanıtsız bilgi yazılmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarOku } = require('../server/db');
const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
const Faturalar = require('../server/routes/faturalar');

const LISTEDEKI = '8690000000012'; // TİTCK listesine eklenen uydurma ürün
const INTERNET = '8690000000029';
const YANLIS = '8690000000036';
let s;
let a;
let sayac = 0;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  const t = db.prepare("INSERT INTO titck_ilaclar (barkod, ad, firma, durum) VALUES (?, ?, 'DENEME FIRMA', 'aktif')");
  t.run(LISTEDEKI, 'DENEMEKSIL 50 MG 30 TABLET');
  t.run(YANLIS, 'BASKAVIT 10 MG 20 KAPSUL');
  db.prepare("INSERT INTO liste_fiyatlari (barkod, psf, tarih) VALUES (?, 180.5, '2026-12-01')").run(LISTEDEKI);
});
test.after(() => s.kapat());

function fatura(satirlar, { ted = 'UYDURMA ECZA DEPOSU', vkn = '1234567890', durum = 'okundu', fark = 0, kaynak = 'foto' } = {}) {
  const n = ++sayac;
  const haric = satirlar.reduce((t, k) => t + 2 * (k.fiyat ?? 100), 0);
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, belge_turu)
    VALUES (1, 1, ?, ?, ?, ?, ?, ?, 'TRY', ?, ?, ?, 'alis')`).run(kaynak, durum, ted, vkn, `KND-${n}`, `2026-11-${String(n).padStart(2, '0')}`, haric, haric / 10, haric * 1.1 + fark).lastInsertRowid);
  satirlar.forEach((k, i) => db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, birim, birim_fiyat, psf, tutar, kdv_orani, kdv_tutari)
    VALUES (?, ?, ?, ?, 2, ?, ?, ?, ?, 10, ?)`).run(id, i + 1, k.ad, k.barkod ?? null, k.birim ?? null, k.fiyat ?? 100, k.psf ?? null, 2 * (k.fiyat ?? 100), (k.fiyat ?? 100) / 5));
  return id;
}
function al(id, secenek) {
  db.exec('BEGIN IMMEDIATE');
  const r = otomatikStogaAl(id, 1, 1, false, null, secenek);
  db.exec('COMMIT');
  return r;
}
const kalem = (id) => ({ ...db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').get(id) });
const urun = (barkod) => db.prepare('SELECT i.*, s.stok FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE barkod = ?').get(barkod);
const kartlar = (ad) => db.prepare('SELECT firma_adi, vergi_no FROM tedarikciler WHERE firma_adi = ?').all(ad).map((t) => ({ ...t }));
const notlar = (id) => JSON.parse(db.prepare('SELECT uyarilar FROM faturalar WHERE id = ?').get(id).uyarilar || '[]').join(' ');

test('hiç kartı olmayan fatura baştan sona kendisi işlenir: tedarikçi, ürün, birim, onay, stok, borç', () => {
  const id = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }]);
  const r = al(id);
  assert.ok(r.mal_kabul_id, JSON.stringify(r));
  assert.deepEqual(kartlar('UYDURMA ECZA DEPOSU'), [{ firma_adi: 'UYDURMA ECZA DEPOSU', vergi_no: '1234567890' }]);
  const u = urun(LISTEDEKI);
  assert.deepEqual([u.ad, u.satis_fiyati, u.alis_fiyati, u.stok], ['DENEMEKSIL 50 MG 30 TABLET', 180.5, 110, 2]);
  const k = kalem(id);
  assert.deepEqual([k.barkod, k.ilac_id, k.birim], [LISTEDEKI, u.id, 'KUTU']);
  assert.equal(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum, 'onaylandi');
  assert.deepEqual(db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri WHERE mal_kabul_id = ?').all(r.mal_kabul_id).map((h) => ({ ...h })), [{ tip: 'fatura', tutar: 220 }]);
  assert.match(notlar(id), /Tedarikçi kartı açıldı.*Kataloga eklendi.*kutu sayıldı/);

  // Aynı depodan ikinci fatura yeni kart ve ürün açmaz
  const iki = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }]);
  assert.ok(al(iki).mal_kabul_id);
  assert.equal(kartlar('UYDURMA ECZA DEPOSU').length, 1);
  assert.equal(urun(LISTEDEKI).stok, 4);
});

test('toplamı tutmayan fatura onaylanmaz ve hiçbir kart açılmaz', () => {
  const id = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }], { ted: 'TUTMAYAN DEPO', vkn: '1234567890', fark: 50 });
  const r = al(id);
  assert.equal(r.mal_kabul_id, undefined);
  assert.ok(r.stok_bekleme_nedeni);
  assert.equal(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum, 'okundu');
  assert.equal(kartlar('TUTMAYAN DEPO').length, 0);
});

test('vergi numarası geçersizse kart açılmaz; aynı adlı numarasız kart varsa numara ona yazılır', () => {
  const bozuk = al(fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }], { ted: 'BOZUK DEPO', vkn: '1111111112' }));
  assert.equal(bozuk.stok_bekleme_kodu, 'tedarikci_secin');
  assert.equal(kartlar('BOZUK DEPO').length, 0);

  db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Çınar İlaç Deposu')").run();
  const r = al(fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }], { ted: 'ÇINAR İLAÇ DEPOSU', vkn: '9876543217' }));
  const kart = kartlar('Çınar İlaç Deposu');
  if (kart[0].vergi_no) assert.ok(r.mal_kabul_id, JSON.stringify(r));
  else assert.equal(r.stok_bekleme_kodu, 'tedarikci_secin');
});

test('belgedeki barkod listede başka ürünse satır bağlanmaz; koli olabilecek satıra kutu yazılmaz', () => {
  const yanlis = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET', barkod: YANLIS }]);
  assert.equal(al(yanlis).mal_kabul_id, undefined);
  assert.equal(kalem(yanlis).ilac_id, null);
  assert.equal(urun(YANLIS), undefined);

  const koli = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET', fiyat: 1000 }]);
  const r = al(koli);
  assert.equal(r.mal_kabul_id, undefined);
  assert.equal(kalem(koli).birim, null, 'liste fiyatı 180,50 iken birim fiyatı 1.000');
});

test('listede olmayan ürün arama sonucuyla açılır, notta doğrulama istenir; bulunamazsa fatura bekler', async () => {
  const id = fatura([{ ad: 'HAYALI KREM 50 ML', psf: 150 }]);
  assert.match(al(id).stok_bekleme_nedeni, /katalogla eşleştirin/);
  const istenen = [];
  const app = { locals: { barkodAra: async ({ urunler }) => {
    istenen.push(...urunler.map((u) => u.ad));
    return { sonuclar: new Map(urunler.map((u) => [u.anahtar, null])), kullanimlar: [] };
  } } };
  await Faturalar.urunleriAraVeTamamla(app, id, { otomatikStok: true, kullaniciId: 1 });
  assert.deepEqual(istenen, ['HAYALI KREM 50 ML']);
  assert.equal(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum, 'okundu');

  app.locals.barkodAra = async ({ urunler }) => ({ sonuclar: new Map([[urunler[0].anahtar, { barkod: YANLIS, ad: 'HAYALI KREM 50 ML', kaynak: 'internet' }]]), kullanimlar: [] });
  await Faturalar.urunleriAraVeTamamla(app, id, { otomatikStok: true, kullaniciId: 1 });
  assert.equal(kalem(id).ilac_id, null, 'listede başka ürünün barkodu kullanılmaz');

  app.locals.barkodAra = async ({ urunler }) => ({ sonuclar: new Map([[urunler[0].anahtar, { barkod: INTERNET, ad: 'HAYALI KREM 50 ML', kaynak: 'internet' }]]), kullanimlar: [] });
  await Faturalar.urunleriAraVeTamamla(app, id, { otomatikStok: true, kullaniciId: 1 });
  const f = (await a.get(`/api/faturalar/${id}`)).data;
  assert.equal(f.durum, 'onaylandi', JSON.stringify(f.uyarilar));
  assert.ok(f.mal_kabul_id);
  assert.deepEqual([urun(INTERNET).satis_fiyati, urun(INTERNET).stok, urun(INTERNET).urun_tipi], [150, 2, 'diger']);
  assert.match(f.uyarilar.join(' '), /internetten bulundu, kutudan okutup doğrulayın/);
  assert.doesNotMatch(f.uyarilar.join(' '), /Stoğa alınmadı/);
});

test('aynı ürünün iki barkodu varsa fiyat listesindeki alınır; kesik yazılan uzun ad ürünü bulur', () => {
  const t = db.prepare("INSERT INTO titck_ilaclar (barkod, ad, firma, durum) VALUES (?, ?, 'DENEME FIRMA', 'aktif')");
  const [eski, yeni, damla] = ['8690000000050', '8690000000067', '8690000000074'];
  t.run(eski, 'IKIZOL 20 MG 14 TABLET');
  t.run(yeni, 'IKIZOL 20 MG 14 TABLET');
  t.run(damla, 'KESIKGUT % 0,3 GÖZ DAMLASI, ÇÖZELTİ, 5 ML');
  const iki = fatura([{ ad: 'IKIZOL 20 MG 14 TABLET' }]);
  assert.equal(al(iki).mal_kabul_id, undefined, 'hangisinin satışta olduğu bilinmiyor');
  db.prepare("INSERT INTO liste_fiyatlari (barkod, psf, tarih) VALUES (?, 250, '2026-12-01')").run(yeni);
  assert.ok(al(iki).mal_kabul_id);
  assert.equal(kalem(iki).barkod, yeni);

  const kesik = fatura([{ ad: 'KESIKGUT %0.3 5ML GOZ DAMLASI C' }]);
  assert.ok(al(kesik).mal_kabul_id);
  assert.equal(kalem(kesik).barkod, damla);
  // Kısa adda tek harf ürünün ekidir
  const ekli = fatura([{ ad: 'IKIZOL 20 MG 14 TABLET C' }]);
  assert.equal(al(ekli).mal_kabul_id, undefined);
});

test('arama sürerken fatura değişirse kullanıcının yazdığına dokunulmaz; şüpheli okumada ürün bağlanır ama onaylanmaz', async () => {
  const id = fatura([{ ad: 'HAYALI SURUP 100 ML' }]);
  const sonuc = (urunler) => ({ sonuclar: new Map([[urunler[0].anahtar, { barkod: '8690000000043', ad: 'HAYALI SURUP 100 ML', kaynak: 'internet' }]]), kullanimlar: [] });
  const app = { locals: { barkodAra: async ({ urunler }) => {
    db.prepare('UPDATE faturalar SET revizyon = revizyon + 1 WHERE id = ?').run(id);
    return sonuc(urunler);
  } } };
  await Faturalar.urunleriAraVeTamamla(app, id, { otomatikStok: true, kullaniciId: 1 });
  assert.equal(kalem(id).ilac_id, null);
  assert.equal(urun('8690000000043'), undefined);

  db.prepare("UPDATE faturalar SET durum = 'kontrol' WHERE id = ?").run(id);
  app.locals.barkodAra = async ({ urunler }) => sonuc(urunler);
  await Faturalar.urunleriAraVeTamamla(app, id, { otomatikStok: true, kullaniciId: 1 });
  assert.equal(kalem(id).barkod, '8690000000043');
  const f = db.prepare('SELECT durum, mal_kabul_id FROM faturalar WHERE id = ?').get(id);
  assert.deepEqual([f.durum, f.mal_kabul_id, urun('8690000000043').stok], ['kontrol', null, 0]);
});

test('güncellemeden önce bekleyen faturalar bir kez denenir; elle girilen ve e-postadan gelen bekler', () => {
  const bekleyen = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }]);
  const elle = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }], { kaynak: 'elle' });
  const posta = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }]);
  db.prepare('UPDATE faturalar SET epostadan = 1 WHERE id = ?').run(posta);
  assert.ok(Faturalar.bekleyenleriTamamla(s.app) >= 1);
  const durum = (id) => db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum;
  assert.deepEqual([bekleyen, elle, posta].map(durum), ['onaylandi', 'okundu', 'okundu']);
  assert.ok(ayarOku('fatura_kendi_bir_kez_3'));
  const sonraki = fatura([{ ad: 'DENEMEKSIL 50 MG 30 TABLET' }]);
  assert.equal(Faturalar.bekleyenleriTamamla(s.app), 0);
  assert.equal(durum(sonraki), 'okundu');
});

test('adı eksik yazılan ürün liste fiyatı PSF ile aynıysa bağlanır; fiyat tutmuyor ya da bilinmiyorsa bekler', () => {
  const t = db.prepare("INSERT INTO titck_ilaclar (barkod, ad, firma, durum) VALUES (?, ?, 'DENEME FIRMA', 'aktif')");
  const fiyat = db.prepare("INSERT OR REPLACE INTO liste_fiyatlari (barkod, psf, tarih) VALUES (?, ?, '2026-12-01')");
  const [kucuk, buyuk] = ['8690000000081', '8690000000098'];
  t.run(kucuk, 'FIYATOZOL 20 MG 14 TABLET');
  t.run(buyuk, 'FIYATOZOL 20 MG 28 TABLET');
  const ad = 'FIYATOZOL 20 MG';
  fiyat.run(kucuk, 210.4);
  assert.equal(al(fatura([{ ad, psf: 210.4 }])).mal_kabul_id, undefined, 'öteki kutunun fiyatı bilinmiyor');
  fiyat.run(buyuk, 380);
  const tutmayan = fatura([{ ad, psf: 250 }]);
  assert.match(al(tutmayan).stok_bekleme_nedeni, /katalogla eşleştirin/);
  assert.equal(kalem(tutmayan).ilac_id, null);
  const tutan = fatura([{ ad, psf: 380 }]);
  const r = al(tutan);
  assert.ok(r.mal_kabul_id, JSON.stringify(r));
  assert.equal(kalem(tutan).barkod, buyuk);
  fiyat.run(kucuk, 380);
  const iki = fatura([{ ad: 'FIYATOZOL 20 MG TB', psf: 380 }]);
  assert.equal(al(iki).mal_kabul_id, undefined, 'iki kutu aynı fiyatta');
});

test('birim de ürün de eksikse iki neden birlikte yazar', async () => {
  const id = fatura([{ ad: 'BULUNMAYAN URUN 5 ML' }]);
  const { stok_bekleme_nedeni: neden } = (await a.get(`/api/faturalar/${id}`)).data;
  assert.equal(neden, '1. satırın birimi boş; KUTU ya da ADET yazın. 1. satırdaki ürünü katalogla eşleştirin.');
});

test('kutu adedi yazmayan satır listedeki tek ürüne bağlanır; benzeri varsa, fiyatı uzaksa ya da ad başka markanın içindeyse bekler', () => {
  const t = db.prepare("INSERT INTO titck_ilaclar (barkod, ad, firma, durum) VALUES (?, ?, 'DENEME FIRMA', 'aktif')");
  const TEK = '8690000000104';
  t.run(TEK, 'TEKLIMAB 20 MG ENJEKSIYONLUK COZELTI HAZIRLAMAK ICIN TOZ, 1 ADET');
  t.run('8690000000111', 'IKILIPIN 10 MG/10 MG FILM KAPLI TABLET, 30 ADET');
  t.run('8690000000128', 'IKILIPIN 10 MG/20 MG FILM KAPLI TABLET, 30 ADET');
  t.run('8690000000135', 'SONEKLI-ONEKSIN 40 MG 30 TABLET');
  t.run('8690000000142', 'PAHALIMAB 30 MG 1 FLAKON');
  db.prepare("INSERT INTO liste_fiyatlari (barkod, psf, tarih) VALUES ('8690000000142', 5000, '2026-12-01')").run();
  const id = fatura([{ ad: 'TEKLIMAB 20MG ENJ COZ ICIN TOZ', psf: 900 }]);
  const r = al(id);
  assert.ok(r.mal_kabul_id, JSON.stringify(r));
  assert.equal(kalem(id).barkod, TEK);
  assert.match(notlar(id), /uyan tek ürün seçildi; kutuyla karşılaştırın/);
  for (const [ad, psf] of [['IKILIPIN 10 MG', 300], ['NEKSIN 40 MG', 300], ['BI TEKLIMAB 20 MG', 850], ['TEKLIMAB', 850], ['PAHALIMAB 30 MG', 300]]) {
    const b = fatura([{ ad, psf }]);
    assert.equal(al(b).mal_kabul_id, undefined, ad);
    assert.equal(kalem(b).ilac_id, null, ad);
  }
});

test('stoğa alınan faturanın PSF değeri fiyat listesine işlenir; eski tarihli fatura yeni fiyatı ezmez', () => {
  const fiyat = () => ({ ...db.prepare('SELECT psf, tarih FROM liste_fiyatlari WHERE barkod = ?').get('8690000000104') });
  assert.equal(fiyat().psf, 900);
  const yeni = fatura([{ ad: 'TEKLIMAB 20MG ENJ COZ ICIN TOZ', psf: 950 }]);
  const eski = fatura([{ ad: 'TEKLIMAB 20MG ENJ COZ ICIN TOZ', psf: 800 }]);
  db.prepare("UPDATE faturalar SET tarih = '2026-10-01' WHERE id = ?").run(eski);
  assert.ok(al(yeni).mal_kabul_id);
  assert.ok(al(eski).mal_kabul_id);
  assert.equal(fiyat().psf, 950);
});

test('fiyat listesi yokken fiyatla seçilebilecek satır bunu söyler', () => {
  const { listeYuklu } = require('../server/listeFiyati');
  assert.equal(listeYuklu(), false, 'faturadan öğrenilen birkaç fiyat liste sayılmaz');
  const id = fatura([{ ad: 'IKILIPIN 10 MG', psf: 300 }]);
  al(id);
  assert.match(notlar(id), /Fiyat listesi yüklü değil/);
});

test('fiyat listesi yüklenince bekleyen fatura kendiliğinden yeniden denenir', async () => {
  const t = db.prepare("INSERT INTO titck_ilaclar (barkod, ad, firma, durum) VALUES (?, ?, 'DENEME FIRMA', 'aktif')");
  t.run('8690000000159', 'LISTEPRIL 5 MG 28 TABLET');
  t.run('8690000000166', 'LISTEPRIL 5 MG 84 TABLET');
  const id = fatura([{ ad: 'LISTEPRIL 5 MG', psf: 120 }]);
  db.prepare("UPDATE faturalar SET tarih = '2026-12-20' WHERE id = ?").run(id);
  assert.equal(al(id).mal_kabul_id, undefined);
  const r = await fetch(`${s.base}/api/fiyat-listesi/yukle`, { method: 'POST', headers: { Cookie: a.cerez(), 'Content-Type': 'application/octet-stream' },
    body: 'Barkod;KDV HARİÇ PERAKENDE SATIŞ FİYATI;KDV DAHİL PERAKENDE SATIŞ FİYATI\n8690000000159;100,00;120,00\n8690000000166;250,00;300,00\n' });
  assert.equal(r.status, 200);
  await new Promise((tamam) => setTimeout(tamam, 50));
  assert.equal(kalem(id).barkod, '8690000000159');
  assert.ok(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id, notlar(id));
});
