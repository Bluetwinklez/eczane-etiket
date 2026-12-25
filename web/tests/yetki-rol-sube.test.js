// Yetki denetimi: rol x uc x sube tablosu.
// - Oturumsuz istek 401, kasiyer/eczaci icin rol siniri 403 doner.
// - A subesindeki kullanici, kimlik tahmin ederek B subesinin kaydini okuyamaz/degistiremez/silemez.
// - Kasiyer maliyet ve hasta TC'sini hicbir yanittan (liste, tek kayit, yazma yaniti) almaz.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

const SIFRE = 'Deneme2026x!Aa';
const YENI_SIFRE = 'Yeni2026xyz!Bb';
const TC = '10000000146';
const ALIS = 7777.77;
const KIMLIK = 9001;

let sunucu;
let anon;
let admin;
let eczaci;
let kasiyer;
let eczaciB;
let kasiyerB;
let subeB;
let ilacId;
let musteriId;

// Her istekten once sinirlayici sayaclari bosaltilir: tablo cok sayida istek yapar
const sifirla = () => app.locals.apiSinirlayici.sifirla();
async function istek(c, yontem, yol, govde) {
  sifirla();
  if (yontem === 'GET') return c.get(yol);
  if (yontem === 'DELETE') return c.del(yol);
  if (yontem === 'PUT') return c.put(yol, govde ?? {});
  return c.post(yol, govde ?? {});
}

async function subeKullanicisi(ad, rol) {
  const r = await admin.post('/api/kullanicilar', { kullanici_adi: ad, sifre: SIFRE, ad_soyad: `${ad} Deneme`, rol, sube_id: subeB });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const c = istemci(sunucu.base);
  const g = await c.girisYap(ad, SIFRE);
  assert.equal(g.status, 200);
  const d = await c.post('/api/auth/sifre-degistir', { mevcut_sifre: SIFRE, yeni_sifre: YENI_SIFRE });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  return c;
}

// Tablodaki NOT NULL alanlari uydurma degerlerle doldurup B subesine ait tek satir ekler
function bSatiri(tablo) {
  const cols = db.prepare(`PRAGMA table_info("${tablo}")`).all();
  const ddl = db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(tablo).sql;
  const izinli = {};
  for (const m of ddl.matchAll(/CHECK\s*\(\s*(\w+)\s+IN\s*\(\s*'([^']*)'/g)) izinli[m[1]] = m[2];
  const degerler = {};
  for (const c of cols) {
    if (c.name === 'id') degerler.id = KIMLIK;
    else if (/sube/.test(c.name)) degerler[c.name] = subeB;
    else if (izinli[c.name] !== undefined) degerler[c.name] = izinli[c.name];
    else if (c.notnull && c.dflt_value == null && !c.pk) {
      degerler[c.name] = /INT|REAL|NUM/i.test(c.type) ? 1 : /^ay$/.test(c.name) ? '2026-01' : /gun|tarih/.test(c.name) ? '2026-01-01' : 'x';
    }
  }
  const anahtarlar = Object.keys(degerler);
  db.prepare(`INSERT INTO "${tablo}" (${anahtarlar.map((a) => `"${a}"`).join(',')}) VALUES (${anahtarlar.map(() => '?').join(',')})`)
    .run(...anahtarlar.map((a) => degerler[a]));
}
const satirOku = (tablo) => JSON.stringify(db.prepare(`SELECT * FROM "${tablo}" WHERE id = ?`).get(KIMLIK) ?? null);

const IDOR_TABLOLARI = [
  'musteri_olcumleri', 'hasta_raporlari', 'giderler', 'siparisler', 'gorevler', 'nobetler', 'banka_hesaplari', 'banka_hareketleri',
  'cek_senetler', 'kasa_hareketleri', 'emanetler', 'sayimlar', 'sicaklik_sensorleri', 'istekler', 'tedarik_kampanyalari', 'faturalar', 'fatura_bildirimleri',
  'sigorta_kurumlari', 'hediye_cekleri', 'vardiya_notlari', 'duyurular', 'recete_kontrolleri', 'satislar', 'transferler', 'mal_kabulleri',
  'iadeler', 'depo_iadeleri', 'e_arsiv_faturalari', 'bekleyen_sepetler', 'sicaklik_kayitlari', 'geri_cagirmalar', 'imhalar'
];

before(async () => {
  sunucu = await sunucuBaslat();
  anon = istemci(sunucu.base);
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  subeB = (await admin.post('/api/subeler', { ad: 'Yetki Deneme Şubesi' })).data.id;
  eczaciB = await subeKullanicisi('yetki_eczaci_b', 'eczaci');
  kasiyerB = await subeKullanicisi('yetki_kasiyer_b', 'kasiyer');
  sifirla();
  const ilac = await admin.post('/api/ilaclar', { ad: 'Yetki Deneme Urun 1', barkod: '8690000000017', kategori: 'Test', receteli: false,
    kritik_stok: 5, alis_fiyati: ALIS, satis_fiyati: 99.99, stok: 50 });
  assert.equal(ilac.status, 201, JSON.stringify(ilac.data));
  ilacId = ilac.data.id;
  sifirla();
  const musteri = await admin.post('/api/musteriler', { ad_soyad: 'Yetki Deneme Musteri', telefon: '05550000000', tc_no: TC });
  assert.equal(musteri.status, 201, JSON.stringify(musteri.data));
  musteriId = musteri.data.id;

  const fk = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    for (const tablo of IDOR_TABLOLARI) bSatiri(tablo);
  } finally {
    db.exec(`PRAGMA foreign_keys = ${fk ? 'ON' : 'OFF'}`);
  }
});
after(() => sunucu.kapat());

// ---- 1. Oturumsuz erisim ----
const YENI_UCLAR = [
  ['GET', '/api/raporlar/alis-stok-analizi'],
  ['GET', '/api/raporlar/alis-stok-analizi/urun/1'],
  ['GET', '/api/raporlar/depo-maliyet-kiyasi'],
  ['GET', '/api/raporlar/maliyet-degisimleri'],
  ['GET', '/api/raporlar/satis-ozeti'],
  ['POST', '/api/raporlar/satis-ozeti/yeniden-kur'],
  ['GET', '/api/faturalar/alis-gecmisi/esik'],
  ['PUT', '/api/faturalar/alis-gecmisi/esik'],
  ['GET', '/api/faturalar/alis-gecmisi/urun/1'],
  ['GET', '/api/faturalar/alis-gecmisi/depo-kiyasi'],
  ['GET', '/api/faturalar/alis-gecmisi/donem'],
  ['GET', '/api/tedarikciler/kampanyalar'],
  ['GET', '/api/tedarikciler/kampanyalar/eksikler'],
  ['GET', '/api/tedarikciler/kampanyalar/fatura/1'],
  ['POST', '/api/tedarikciler/kampanyalar'],
  ['PUT', '/api/tedarikciler/kampanyalar/1'],
  ['DELETE', '/api/tedarikciler/kampanyalar/1'],
  ['GET', '/api/tedarikciler/1/kampanya-uyumu'],
  ['GET', '/api/tedarikciler/1/fiyat-uygunlugu'],
  ['GET', '/api/tedarikciler/1/cari'],
  ['GET', '/api/tedarikciler/vadeler/liste'],
  ['POST', '/api/giderler/faturadan'],
  ['GET', '/api/giderler/ozet'],
  ['GET', '/api/giderler/fatura-onerisi/1'],
  ['GET', '/api/siparisler/alis-onerileri'],
  ['GET', '/api/veri-tasima/aktarimlar'],
  ['POST', '/api/veri-tasima/aktarim'],
  ['GET', '/api/musteriler/disa-aktar'],
  ['GET', '/api/ilaclar/disa-aktar'],
  ['GET', '/api/uts'],
  ['GET', '/api/uts/csv'],
  ['GET', '/api/its/csv'],
  ['GET', '/api/kullanicilar'],
  ['GET', '/api/yedekleme'],
  ['GET', '/api/islem-kayitlari'],
  ['GET', '/api/ilaclar'],
  ['GET', '/api/satislar'],
  ['GET', '/api/musteriler'],
  ['GET', '/api/musteriler/1'],
  ['GET', '/api/tedarikciler'],
  ['GET', '/api/bildirimler'],
  ['GET', '/api/e-arsiv/satis/1/xml'],
  ['DELETE', '/api/takip/olcumler/1'],
  ['GET', '/api/bildirim-merkezi/fatura'],
  ['GET', '/api/bildirim-merkezi/fatura/tercihler'],
  ['PUT', '/api/bildirim-merkezi/fatura/tercihler'],
  ['POST', '/api/bildirim-merkezi/fatura/okundu'],
  ['POST', '/api/bildirim-merkezi/fatura/1/okundu']
];

test('oturumsuz istek: yeni ve hassas uclarin hepsi 401 doner', async () => {
  for (const [yontem, yol] of YENI_UCLAR) {
    const r = await istek(anon, yontem, yol);
    assert.equal(r.status, 401, `${yontem} ${yol} -> ${r.status}`);
  }
});

// ---- 2. Rol siniri (rol x uc) ----
// Kasiyer yonetim, maliyet, rapor, yedek ve kullanici uclarinin hicbirine giremez.
const KASIYER_YASAK = [
  ...YENI_UCLAR.filter(([, yol]) => !/^\/api\/(ilaclar|satislar|musteriler|tedarikciler|bildirimler)(\/\d+)?$/.test(yol) && !yol.startsWith('/api/bildirim-merkezi/') &&
    !yol.startsWith('/api/e-arsiv/satis/') && !yol.startsWith('/api/takip/')),
  ['GET', '/api/raporlar/kar'],
  ['GET', '/api/raporlar/urun-kar'],
  ['GET', '/api/raporlar/tedarikci-fiyat'],
  ['GET', '/api/stok-analizi'],
  ['GET', '/api/faturalar'],
  ['GET', '/api/faturalar/ozet'],
  ['GET', '/api/faturalar/excel'],
  ['GET', '/api/faturalar/csv'],
  ['GET', '/api/giderler'],
  ['GET', '/api/siparisler'],
  ['GET', '/api/mal-kabul'],
  ['GET', '/api/depo-iade'],
  ['GET', '/api/depo-iade/adaylar'],
  ['GET', '/api/iadeler'],
  ['GET', '/api/muhasebe/ozet'],
  ['GET', '/api/aylik-rapor'],
  ['GET', '/api/sistem/olcum'],
  ['GET', '/api/sistem/durum'],
  ['GET', '/api/sistem/ayarlar/disa-aktar'],
  ['GET', '/api/ilaclar/degisenler/../disa-aktar'],
  ['GET', '/api/kalite/imhalar'],
  ['GET', '/api/musteriler/cift-kayitlar'],
  ['GET', '/api/musteri-gruplari'],
  ['GET', '/api/banka/hesaplar'],
  ['GET', '/api/cek-senet'],
  ['GET', '/api/okc/ayar'],
  ['GET', '/api/hediye-cekleri'],
  ['GET', '/api/e-arsiv'],
  ['GET', '/api/e-arsiv/ayarlar'],
  ['PUT', '/api/ayarlar'],
  ['PUT', '/api/ayarlar/donem-kilidi'],
  ['POST', '/api/ilaclar'],
  ['POST', '/api/ilaclar/toplu-fiyat'],
  ['POST', '/api/fiyat-listesi/geri-al'],
  ['DELETE', '/api/ilaclar/1'],
  ['DELETE', '/api/musteriler/1'],
  ['POST', '/api/bildirimler/toplu'],
  ['PUT', '/api/takip/raporlar/1'],
  ['DELETE', '/api/takip/raporlar/1'],
  ['PUT', '/api/asistan/izinler']
].filter(([, yol]) => !yol.includes('..'));

test('kasiyer: yonetim, maliyet, kar, yedek, kullanici ve rapor uclarinin hepsi 403', async () => {
  for (const [yontem, yol] of KASIYER_YASAK) {
    const r = await istek(kasiyer, yontem, yol);
    assert.equal(r.status, 403, `kasiyer ${yontem} ${yol} -> ${r.status}`);
  }
});

const ECZACI_YASAK = [
  ['GET', '/api/raporlar/satis-ozeti'],
  ['POST', '/api/raporlar/satis-ozeti/yeniden-kur'],
  ['GET', '/api/kullanicilar'],
  ['GET', '/api/yedekleme'],
  ['GET', '/api/islem-kayitlari'],
  ['GET', '/api/veri-tasima/aktarimlar'],
  ['POST', '/api/veri-tasima/aktarim'],
  ['GET', '/api/aylik-rapor'],
  ['GET', '/api/sistem/olcum'],
  ['PUT', '/api/ayarlar'],
  ['PUT', '/api/ayarlar/donem-kilidi'],
  ['DELETE', '/api/ilaclar/1'],
  ['DELETE', '/api/musteriler/1'],
  ['PUT', '/api/faturalar/depo/1'],
  ['PUT', '/api/siparisler/depolar/1/ayar'],
  ['GET', '/api/musteriler/kvkk/disa-aktar']
];

test('eczaci: yalnizca yoneticiye ait uclar 403 doner', async () => {
  for (const [yontem, yol] of ECZACI_YASAK) {
    const r = await istek(eczaci, yontem, yol);
    assert.equal(r.status, 403, `eczaci ${yontem} ${yol} -> ${r.status}`);
  }
});

test('eczaci: kendi rolundeki yeni raporlar ve maliyet uclari acik (403/401 degil)', async () => {
  for (const yol of [
    '/api/raporlar/alis-stok-analizi', '/api/raporlar/depo-maliyet-kiyasi', '/api/raporlar/maliyet-degisimleri',
    '/api/faturalar/alis-gecmisi/donem', '/api/tedarikciler/kampanyalar', '/api/giderler/ozet', '/api/siparisler/alis-onerileri',
    '/api/musteriler/disa-aktar', '/api/ilaclar/disa-aktar', '/api/uts/csv'
  ]) {
    const r = await istek(eczaci, 'GET', yol);
    assert.ok(![401, 403].includes(r.status), `eczaci GET ${yol} -> ${r.status}`);
  }
});

// ---- 3. Kasiyer maliyet ve hasta TC'sini hicbir yanittan almaz ----
const goruldu = (r, deger) => JSON.stringify(r.data ?? '').includes(String(deger));

test('kasiyer: urun yanitlarinda alis fiyati yok (liste, arama, tek kayit, muadil, oneri)', async () => {
  for (const yol of ['/api/ilaclar', '/api/ilaclar/ara?q=Yetki', `/api/ilaclar/${ilacId}`, `/api/ilaclar/${ilacId}/muadiller`,
    `/api/ilaclar/${ilacId}/partiler`, '/api/ilaclar/uyarilar', '/api/ilaclar/degisenler?tam=1', '/api/oneriler',
    `/api/ilac-bilgi/${ilacId}`, '/api/titck/pasif-stok', '/api/fiyat-listesi/farklar']) {
    const r = await istek(kasiyer, 'GET', yol);
    assert.ok(r.status < 500, `${yol} -> ${r.status}`);
    assert.equal(goruldu(r, ALIS), false, `${yol} alis fiyatini sizdirdi`);
    assert.doesNotMatch(JSON.stringify(r.data ?? ''), /"(alis_fiyati|birim_maliyet|maliyet)"/, `${yol} maliyet alani sizdirdi`);
  }
  // Pozitif kontrol: eczaci ayni urunde alis fiyatini gorur
  const e = await istek(eczaci, 'GET', `/api/ilaclar/${ilacId}`);
  assert.equal(e.data.alis_fiyati, ALIS);
});

test('kasiyer: satis olusturma yanitinda hasta TC ve alis fiyati yok (kartin TC si satisa otomatik yazilir)', async () => {
  const r = await istek(kasiyer, 'POST', '/api/satislar', { kalemler: [{ ilac_id: ilacId, adet: 1 }], odeme_tipi: 'nakit', musteri_id: musteriId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(goruldu(r, TC), false, 'satis yaniti TC sizdirdi');
  assert.equal(goruldu(r, ALIS), false);
  assert.equal(db.prepare('SELECT hasta_tc FROM satislar WHERE id = ?').get(r.data.id).hasta_tc, TC);
  // Satis ekrani, liste ve musterinin satis dokumu ayni kurali uygular
  for (const yol of [`/api/satislar/${r.data.id}`, '/api/satislar', `/api/musteriler/${musteriId}/satislar`, `/api/satislar/${r.data.id}/kullanim-etiketleri`]) {
    const g = await istek(kasiyer, 'GET', yol);
    assert.equal(g.status, 200, yol);
    assert.equal(goruldu(g, TC), false, `${yol} TC sizdirdi`);
    assert.equal(goruldu(g, ALIS), false, `${yol} alis fiyatini sizdirdi`);
  }
  // Pozitif kontrol: eczaci TC yi gorur
  const e = await istek(eczaci, 'GET', `/api/satislar/${r.data.id}`);
  assert.equal(e.data.hasta_tc, TC);
  sonSatisId = r.data.id;
});
let sonSatisId;

test('kasiyer: e-Arsiv faturasinda musteri TC si maskelenir (ozet), eczaci tam gorur', async () => {
  assert.ok(sonSatisId, 'onceki test satis olusturmali');
  const ayar = await istek(admin, 'PUT', '/api/e-arsiv/ayarlar', { unvan: 'Yetki Deneme Eczanesi', vkn: '1234567890', vergi_dairesi: 'Deneme', il: 'Ankara' });
  assert.equal(ayar.status, 200, JSON.stringify(ayar.data));
  const f = await istek(kasiyer, 'POST', `/api/e-arsiv/satis/${sonSatisId}`, { alici: {} });
  assert.equal(f.status, 201, JSON.stringify(f.data));
  assert.equal(goruldu(f, TC), false, 'e-Arsiv olusturma yaniti TC sizdirdi');
  assert.equal(f.data.alici_kimlik, '100*****146');
  const g = await istek(kasiyer, 'GET', `/api/e-arsiv/satis/${sonSatisId}`);
  assert.equal(g.data.alici_kimlik, '100*****146');
  const e = await istek(eczaci, 'GET', `/api/e-arsiv/satis/${sonSatisId}`);
  assert.equal(e.data.alici_kimlik, TC);
});

test('kasiyer: musteri uclarinda TC gorunmez; TC ile arama da yapamaz', async () => {
  for (const yol of ['/api/musteriler', `/api/musteriler/${musteriId}`, `/api/musteriler/${musteriId}/kullanim-karti`, `/api/musteriler?q=${TC}&sayfali=1`]) {
    const r = await istek(kasiyer, 'GET', yol);
    assert.equal(r.status, 200, yol);
    assert.equal(goruldu(r, TC), false, `${yol} TC sizdirdi`);
  }
  const ara = await istek(kasiyer, 'GET', `/api/musteriler?q=${TC}`);
  assert.deepEqual(ara.data, []);
  const g = await istek(eczaci, 'GET', `/api/musteriler?q=${TC}`);
  assert.equal(g.data.length, 1);
});

// ---- 4. Sube sinirlari (IDOR) ----
// A subesindeki kullanici B subesinin 9001 numarali kaydina dokunamaz; kayit degismeden kalir.
const IDOR = [
  // [rol, yontem, yol, tablo]
  ['eczaci', 'DELETE', `/api/takip/olcumler/${KIMLIK}`, 'musteri_olcumleri'],
  ['eczaci', 'PUT', `/api/takip/raporlar/${KIMLIK}`, 'hasta_raporlari'],
  ['eczaci', 'DELETE', `/api/takip/raporlar/${KIMLIK}`, 'hasta_raporlari'],
  ['eczaci', 'PUT', `/api/giderler/${KIMLIK}`, 'giderler'],
  ['eczaci', 'DELETE', `/api/giderler/${KIMLIK}`, 'giderler'],
  ['eczaci', 'GET', `/api/siparisler/${KIMLIK}`, 'siparisler'],
  ['eczaci', 'GET', `/api/siparisler/${KIMLIK}/form`, 'siparisler'],
  ['eczaci', 'GET', `/api/siparisler/${KIMLIK}/csv`, 'siparisler'],
  ['eczaci', 'POST', `/api/siparisler/${KIMLIK}/kapat`, 'siparisler'],
  ['eczaci', 'PUT', `/api/siparisler/${KIMLIK}/durum`, 'siparisler'],
  ['eczaci', 'DELETE', `/api/siparisler/${KIMLIK}`, 'siparisler'],
  ['kasiyer', 'PUT', `/api/gorevler/${KIMLIK}`, 'gorevler'],
  ['kasiyer', 'DELETE', `/api/gorevler/${KIMLIK}`, 'gorevler'],
  ['eczaci', 'DELETE', `/api/nobetler/${KIMLIK}`, 'nobetler'],
  ['eczaci', 'PUT', `/api/banka/hesaplar/${KIMLIK}`, 'banka_hesaplari'],
  ['eczaci', 'GET', `/api/banka/hesaplar/${KIMLIK}/hareketler`, 'banka_hesaplari'],
  ['eczaci', 'POST', `/api/banka/hareketler/${KIMLIK}/geri-al`, 'banka_hareketleri'],
  ['eczaci', 'GET', `/api/banka/hareketler/${KIMLIK}/geri-al`, 'banka_hareketleri'],
  ['eczaci', 'GET', `/api/banka/hareketler/${KIMLIK}/kayit`, 'banka_hareketleri'],
  ['eczaci', 'POST', `/api/banka/hareketler/${KIMLIK}/kayit`, 'banka_hareketleri', { tur: 'gider', kategori: 'kira' }],
  ['admin', 'DELETE', `/api/banka/hareketler/${KIMLIK}`, 'banka_hareketleri'],
  ['eczaci', 'PUT', `/api/cek-senet/${KIMLIK}/durum`, 'cek_senetler'],
  ['eczaci', 'POST', `/api/cek-senet/${KIMLIK}/hesaba-isle`, 'cek_senetler'],
  ['kasiyer', 'DELETE', `/api/kasa-kapanislari/hareketler/${KIMLIK}`, 'kasa_hareketleri'],
  ['eczaci', 'POST', `/api/emanetler/${KIMLIK}/kapat`, 'emanetler'],
  ['eczaci', 'PUT', `/api/emanetler/${KIMLIK}/kabul`, 'emanetler'],
  ['eczaci', 'GET', `/api/sayimlar/${KIMLIK}`, 'sayimlar'],
  ['eczaci', 'POST', `/api/sayimlar/${KIMLIK}/iptal`, 'sayimlar'],
  ['eczaci', 'DELETE', `/api/kalite/sensorler/${KIMLIK}`, 'sicaklik_sensorleri'],
  ['kasiyer', 'PUT', `/api/istekler/${KIMLIK}/durum`, 'istekler'],
  ['kasiyer', 'POST', `/api/istekler/${KIMLIK}/haber-ver`, 'istekler'],
  ['eczaci', 'POST', `/api/istekler/${KIMLIK}/hasta-onayla`, 'istekler'],
  ['eczaci', 'PUT', `/api/tedarikciler/kampanyalar/${KIMLIK}`, 'tedarik_kampanyalari'],
  ['eczaci', 'DELETE', `/api/tedarikciler/kampanyalar/${KIMLIK}`, 'tedarik_kampanyalari'],
  ['eczaci', 'GET', `/api/tedarikciler/kampanyalar/fatura/${KIMLIK}`, 'faturalar'],
  ['eczaci', 'GET', `/api/faturalar/${KIMLIK}`, 'faturalar'],
  ['eczaci', 'GET', `/api/faturalar/${KIMLIK}/gecmis`, 'faturalar'],
  ['eczaci', 'GET', `/api/faturalar/${KIMLIK}/sayfa/1`, 'faturalar'],
  ['eczaci', 'GET', `/api/faturalar/${KIMLIK}/excel`, 'faturalar'],
  ['eczaci', 'GET', `/api/faturalar/${KIMLIK}/kontrol`, 'faturalar'],
  ['eczaci', 'GET', `/api/faturalar/${KIMLIK}/mal-kabul-onizleme`, 'faturalar'],
  ['eczaci', 'PUT', `/api/faturalar/${KIMLIK}`, 'faturalar'],
  ['eczaci', 'POST', `/api/faturalar/${KIMLIK}/iptal`, 'faturalar', { gerekce: 'Yetki denemesi gerekçesi' }],
  ['eczaci', 'POST', `/api/faturalar/${KIMLIK}/ters-islem`, 'faturalar', { gerekce: 'Yetki denemesi gerekçesi' }],
  ['eczaci', 'DELETE', `/api/faturalar/${KIMLIK}`, 'faturalar'],
  ['eczaci', 'GET', `/api/giderler/fatura-onerisi/${KIMLIK}`, 'faturalar'],
  ['eczaci', 'POST', '/api/giderler/faturadan', 'faturalar', { fatura_id: KIMLIK }],
  ['eczaci', 'PUT', `/api/ozel-sigorta/kurumlar/${KIMLIK}`, 'sigorta_kurumlari'],
  ['eczaci', 'GET', `/api/ozel-sigorta/kurumlar/${KIMLIK}/satislar`, 'sigorta_kurumlari'],
  ['eczaci', 'GET', `/api/hediye-cekleri/${KIMLIK}`, 'hediye_cekleri'],
  ['admin', 'POST', `/api/hediye-cekleri/${KIMLIK}/iptal`, 'hediye_cekleri'],
  ['kasiyer', 'PUT', `/api/vardiyalar/notlar/${KIMLIK}`, 'vardiya_notlari', { tamamlandi: true }],
  ['eczaci', 'DELETE', `/api/sistem/duyurular/${KIMLIK}`, 'duyurular'],
  ['kasiyer', 'GET', `/api/recete-kontrol/${KIMLIK}`, 'recete_kontrolleri'],
  ['kasiyer', 'POST', `/api/recete-kontrol/${KIMLIK}/yeniden`, 'recete_kontrolleri'],
  ['eczaci', 'DELETE', `/api/recete-kontrol/${KIMLIK}`, 'recete_kontrolleri'],
  ['kasiyer', 'GET', `/api/satislar/${KIMLIK}`, 'satislar'],
  ['kasiyer', 'GET', `/api/satislar/${KIMLIK}/kullanim-etiketleri`, 'satislar'],
  ['kasiyer', 'GET', `/api/urun-rehberi/hasta-notu/${KIMLIK}`, 'satislar'],
  ['kasiyer', 'GET', `/api/e-arsiv/satis/${KIMLIK}`, 'satislar'],
  ['kasiyer', 'POST', `/api/e-arsiv/satis/${KIMLIK}`, 'satislar'],
  ['kasiyer', 'GET', `/api/e-arsiv/satis/${KIMLIK}/xml`, 'satislar'],
  ['eczaci', 'GET', `/api/iadeler/satis/${KIMLIK}`, 'satislar'],
  ['eczaci', 'POST', '/api/iadeler', 'satislar', { satis_id: KIMLIK, kalemler: [{ satis_kalem_id: 1, adet: 1 }] }],
  ['eczaci', 'GET', `/api/transferler/${KIMLIK}`, 'transferler'],
  ['eczaci', 'POST', `/api/transferler/${KIMLIK}/teslim-al`, 'transferler'],
  ['eczaci', 'POST', `/api/transferler/${KIMLIK}/iptal`, 'transferler'],
  ['eczaci', 'POST', `/api/transferler/${KIMLIK}/eksik-coz`, 'transferler', { eksik_id: 1, kalan: 1, adet: 1, sekil: 'gonderende' }],
  ['eczaci', 'GET', `/api/mal-kabul/${KIMLIK}`, 'mal_kabulleri'],
  ['kasiyer', 'DELETE', `/api/satislar/bekleyen/${KIMLIK}`, 'bekleyen_sepetler'],
  ['kasiyer', 'POST', `/api/satislar/bekleyen/${KIMLIK}/geri-al`, 'bekleyen_sepetler'],
  ['eczaci', 'GET', `/api/kalite/imhalar/${KIMLIK}/tutanak`, 'imhalar'],
  ['eczaci', 'GET', `/api/kalite/imhalar/${KIMLIK}/geri-al`, 'imhalar'],
  ['eczaci', 'POST', `/api/kalite/imhalar/${KIMLIK}/geri-al`, 'imhalar', { neden: 'Yanlış kayıt' }],
  ['eczaci', 'GET', `/api/depo-iade/${KIMLIK}/geri-al`, 'depo_iadeleri'],
  ['eczaci', 'POST', `/api/depo-iade/${KIMLIK}/geri-al`, 'depo_iadeleri', { neden: 'Yanlış kayıt' }],
  ['eczaci', 'POST', `/api/bildirim-merkezi/fatura/${KIMLIK}/okundu`, 'fatura_bildirimleri'],
  ['kasiyer', 'POST', `/api/bildirim-merkezi/fatura/${KIMLIK}/okundu`, 'fatura_bildirimleri'],
  ['admin', 'POST', `/api/bildirim-merkezi/fatura/${KIMLIK}/okundu`, 'fatura_bildirimleri']
];

const istemciler = () => ({ eczaci, kasiyer, admin });

test('sube siniri: A subesindeki kullanici B subesinin kaydina kimlik tahminiyle dokunamaz', async () => {
  const sorunlar = [];
  for (const [rol, yontem, yol, tablo, govde] of IDOR) {
    const once = satirOku(tablo);
    assert.notEqual(once, 'null', `${tablo} B subesi satiri eklenemedi`);
    const r = await istek(istemciler()[rol], yontem, yol, govde);
    const sonra = satirOku(tablo);
    if (![403, 404].includes(r.status) || sonra !== once) sorunlar.push(`${rol} ${yontem} ${yol} -> ${r.status}${sonra !== once ? ' (KAYIT DEGISTI)' : ''}`);
  }
  assert.deepEqual(sorunlar, []);
});

test('sube siniri: B subesindeki kullanici kendi kaydini silebilir (testin ayirt ediciligi)', async () => {
  const r = await istek(eczaciB, 'DELETE', `/api/takip/olcumler/${KIMLIK}`);
  assert.equal(r.status, 204);
  assert.equal(satirOku('musteri_olcumleri'), 'null');
});

// Liste adresleri baska subenin kaydini dondurmez
const LISTELER = [
  '/api/satislar', '/api/giderler', '/api/siparisler', '/api/gorevler', '/api/nobetler', '/api/banka/hesaplar', '/api/cek-senet',
  '/api/kasa-kapanislari', '/api/kasa-kapanislari/hareketler', '/api/emanetler', '/api/sayimlar', '/api/istekler', '/api/transferler', '/api/transferler/eksikler',
  '/api/faturalar', '/api/faturalar/ozet', '/api/tedarikciler/kampanyalar?tumu=1', '/api/ozel-sigorta/kurumlar', '/api/hediye-cekleri',
  '/api/vardiyalar/notlar', '/api/sistem/duyurular', '/api/recete-kontrol', '/api/kalite/sensorler', '/api/kalite/sicaklik',
  '/api/kalite/imhalar', '/api/kalite/geri-cagirmalar', '/api/iadeler', '/api/mal-kabul', '/api/depo-iade', '/api/takip/raporlar',
  '/api/e-arsiv', '/api/satislar/bekleyen', '/api/hedefler', '/api/vardiyalar', '/api/okc/ayar', '/api/uts', '/api/its'
];

test('sube siniri: liste adresleri (sube_id sorgusu verilse de) B subesinin satirini dondurmez', async () => {
  const sorunlar = [];
  for (const rol of ['eczaci', 'kasiyer']) {
    for (const yol of LISTELER) {
      const ek = `${yol.includes('?') ? '&' : '?'}sube_id=${subeB}`;
      const r = await istek(istemciler()[rol], 'GET', yol + ek);
      if (r.status >= 400) continue;
      const metin = JSON.stringify(r.data ?? '');
      if (new RegExp(`"(sube_id|kaynak_sube_id|hedef_sube_id)":${subeB}\\b`).test(metin) || new RegExp(`"id":${KIMLIK}\\b`).test(metin)) {
        sorunlar.push(`${rol} ${yol}`);
      }
    }
  }
  assert.deepEqual(sorunlar, []);
});

test('sube siniri: toplu rapor ve disa aktarma uclari sube_id sorgusunu yoneticiden baska kimse icin yok sayar', async () => {
  for (const yol of ['/api/raporlar/alis-stok-analizi', '/api/raporlar/depo-maliyet-kiyasi', '/api/raporlar/maliyet-degisimleri',
    '/api/raporlar/tedarikci-fiyat', '/api/giderler/ozet', '/api/faturalar/aylik', '/api/satislar/panel-ozet']) {
    const normal = await istek(eczaci, 'GET', yol);
    const sorgulu = await istek(eczaci, 'GET', `${yol}${yol.includes('?') ? '&' : '?'}sube_id=${subeB}`);
    assert.equal(sorgulu.status, normal.status, yol);
    assert.equal(JSON.stringify(sorgulu.data), JSON.stringify(normal.data), `${yol} sube_id sorgusunu uyguladi`);
  }
});

test('B subesinin kasiyeri A subesinin satis ve siparis kaydini goremez', async () => {
  const satis = db.prepare('SELECT id FROM satislar WHERE sube_id = 1 ORDER BY id DESC LIMIT 1').get();
  assert.ok(satis);
  for (const yol of [`/api/satislar/${satis.id}`, `/api/satislar/${satis.id}/kullanim-etiketleri`, `/api/e-arsiv/satis/${satis.id}`]) {
    const r = await istek(kasiyerB, 'GET', yol);
    assert.ok([403, 404].includes(r.status), `${yol} -> ${r.status}`);
  }
});
