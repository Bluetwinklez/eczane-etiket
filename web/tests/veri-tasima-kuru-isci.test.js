// Veri taşıma önizlemesi ve kuru çalıştırması işçide yapılır: kasalar beklemez, asıl dosyada yazma kilidi alınmaz.
// Süre ölçülmez: işçi ilk okumasında bir bariyerde durdurulur, o sırada gerçek bir satış yapılır.
require('./ozelGecici');
const { test, before, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const workerThreads = require('node:worker_threads');
const { createHash } = require('node:crypto');
const { setTimeout: bekle } = require('node:timers/promises');

const { Worker, setEnvironmentData } = workerThreads;
const GECSIN = 2;
const bariyer = new Int32Array(new SharedArrayBuffer(4));
bariyer[0] = GECSIN;
setEnvironmentData('eczamTestOkumaBariyeri', bariyer.buffer);
const yapici = mock.method(workerThreads, 'Worker', class extends Worker {
  constructor(dosya, secenekler) {
    super(dosya, { ...secenekler, execArgv: ['--require', require.resolve('./fixtures/okuma-bariyeri')] });
  }
});
const { ortamKur } = require('./gecmisSatisOrtam');
const agirIs = require('../server/agirIs');
const V = require('../server/veriTasima');

const VT = '/api/veri-tasima';
let o, admin, sube2;
before(async () => {
  o = await ortamKur();
  yapici.mock.restore();
  admin = o.admin;
  sube2 = Number(o.vt.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube 2')").run().lastInsertRowid);
});
beforeEach(() => o.app.locals.apiSinirlayici.sifirla());
after(async () => {
  birak();
  await o.kapat();
});

const birak = () => {
  Atomics.store(bariyer, 0, GECSIN);
  Atomics.notify(bariyer, 0);
};
// İstek işçide durana ya da yanıtlanana kadar bekler; işçide durduysa true
async function durdur(istek) {
  await Promise.race([Atomics.waitAsync(bariyer, 0, 0, 20_000).value, istek]);
  return Atomics.load(bariyer, 0) === 1;
}
const kosulBekle = async (kosul, neden) => {
  for (let i = 0; i < 500 && !kosul(); i++) await bekle(20);
  assert.ok(kosul(), neden);
};
const TABLOLAR = ['ilaclar', 'ilac_stok', 'ilac_partileri', 'stok_hareketleri', 'fiyat_gecmisi', 'musteriler', 'cari_hareketler', 'tedarikciler', 'tedarikci_hareketleri'];
const vtOzeti = () => {
  const h = createHash('sha256');
  for (const t of TABLOLAR) h.update(JSON.stringify([o.vt.prepare(`SELECT * FROM ${t}`).all(), o.vt.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(t)]));
  return h.digest('hex');
};
const ESLESME = { 0: 'barkod', 1: 'ad', 2: 'stok', 3: 'satis_fiyati', 4: 'parti_no' };
const urunDosyasi = (satirlar) => ['Barkod;Ürün Adı;Stok;Satış Fiyatı;Parti No', ...satirlar.map((s) => s.join(';'))].join('\n');

test('önizleme ve kuru çalıştırma sürerken satış yapılabilir, veritabanı değişmez', async () => {
  const urun = o.vt.prepare('SELECT i.id, i.ad, i.barkod FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE s.stok > 5 AND i.barkod IS NOT NULL ORDER BY i.id LIMIT 1').get();
  const { token } = await o.yukle('stok.csv', urunDosyasi([[urun.barkod, urun.ad, 900, '55,50', ''], ['8690000990017', 'Yeni Deneme Ürünü', 3, '10,00', 'P1']]));
  const islem = { id: 0, tur: 'urun', eslestirme: ESLESME };
  for (const [yol, govde] of [['/onizle', { token, ...islem }], ['/kuru-calistir', { token, islemler: [islem] }]]) {
    Atomics.store(bariyer, 0, 0);
    let bitti = false;
    const istek = admin.post(VT + yol, govde).finally(() => { bitti = true; });
    try {
      assert.ok(await durdur(istek), `${yol} istek iş parçacığında çalıştı; kasalar donar`);
      const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }], odeme_tipi: 'nakit' });
      assert.equal(satis.status, 201, JSON.stringify(satis.data));
      assert.equal(bitti, false);
      const once = vtOzeti();
      birak();
      const r = await istek;
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const rapor = r.data.tablolar?.[0] || r.data;
      assert.deepEqual([rapor.eklendi, rapor.guncellendi, rapor.hatali], [1, 1, 0]);
      assert.equal(vtOzeti(), once);
    } finally {
      birak();
      await istek;
    }
  }
});

test('istemci ayrılınca işçideki deneme durur, sonraki deneme çalışır', async () => {
  const { token } = await o.yukle('iptal.csv', urunDosyasi([['8690000990024', 'İptal Ürünü', 3, '10,00', '']]));
  const islem = { id: 0, tur: 'urun', eslestirme: ESLESME };
  for (const [yol, govde] of [['/onizle', { token, ...islem }], ['/kuru-calistir', { token, islemler: [islem] }]]) {
    const iptal = new AbortController();
    Atomics.store(bariyer, 0, 0);
    const istek = fetch(o.base + VT + yol, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cerez() }, body: JSON.stringify(govde), signal: iptal.signal
    }).catch((err) => err);
    assert.ok(await durdur(istek), `${yol} işçide çalışmalı`);
    assert.equal(agirIs.durum().calisan, 1);
    iptal.abort();
    assert.equal((await istek).name, 'AbortError');
    // Bariyer hâlâ kapalı: iş kendiliğinden bitemez, ancak sonlandırılabilir
    await kosulBekle(() => agirIs.durum().calisan === 0, `${yol}: iptal edilen iş durmalı`);
    birak();
    assert.equal((await admin.post(VT + yol, govde)).status, 200);
  }
});

test('işçinin raporu işlem geri alınarak yapılan denemeyle bayt bayt aynıdır', async () => {
  const [a, b, c] = o.vt.prepare('SELECT id, ad, barkod FROM ilaclar WHERE barkod IS NOT NULL ORDER BY id LIMIT 3').all();
  o.vt.prepare("INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, durum) VALUES (1, ?, 'KOTU1', 'acik')").run(a.id);
  o.vt.exec("INSERT INTO ilaclar (ad, barkod) VALUES ('Çift A', '012345678905'), ('Çift B', '0012345678905')");
  o.vt.exec("INSERT INTO musteriler (ad_soyad, telefon) VALUES ('Devirli Kişi', '05320000001')");
  o.vt.exec("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) SELECT MAX(id), 1, 'borc', 5, 'Veri taşıma: devir bakiyesi' FROM musteriler");
  const urun = {
    tur: 'urun', eslestirme: { ...ESLESME, 5: 'skt', 6: 'alis_fiyati' }, haric: [{ sutun: 7, deger: 'silindi' }],
    t: {
      kaynak: 'stok', basliklar: ['Barkod', 'Ad', 'Stok', 'Fiyat', 'Parti', 'SKT', 'Alış', 'Durum'], kesildi: true, toplam_satir: 120000,
      satirlar: [
        [a.barkod, a.ad, '4', '99,90', 'kotu1', '01.01.2030', '5,00', ''], [a.barkod, a.ad, '6', '99,90', 'IYI', '01.02.2030', '5,00', ''],
        [b.barkod, b.ad, '0', '-5', '', '', '', ''], [c.barkod, c.ad, '2,5', '1.234', '', '32.13.2030', '3', ''], ['8,69E+12', 'Bozuk', '1', '1', '', '', '', ''],
        ['12345678905', 'Belirsiz', '3', '2,50', '', '', '1,50', ''], ['12', 'Kısa', '-1', 'on lira', '', '', '', ''], ['', '', '3', '', '', '', '', ''],
        ['8690000990031', '', '3', '4', '', '', '', ''], ['8690000990048', 'Yeni <b>"Ürün"</b>', 7, 12.5, null, '01.01.1900', 3, ''], ['8690000990055', 'Silinen', '3', '4', '', '', '', 'Silindi']
      ]
    }
  };
  const musteri = {
    tur: 'musteri', eslestirme: { 0: 'ad_soyad', 1: 'telefon', 2: 'bakiye', 3: 'dogum_tarihi' }, haric: [],
    t: { kaynak: 'kisi', basliklar: ['Ad', 'Telefon', 'Bakiye', 'Doğum'], satirlar: [['Devirli Kişi', '05320000001', '10,00', ''], ['Aynı Ad', '', '1', ''], ['Aynı Ad', '', '2', '40.40.1990'], ['', '', '3', ''], ['Bozuk', '', 'çok', '']] }
  };
  const tedarikci = {
    tur: 'tedarikci', eslestirme: { 0: 'firma_adi', 1: 'vergi_no', 2: 'bakiye', 3: 'vade_gun' }, haric: [],
    t: { kaynak: 'depo', basliklar: ['Firma', 'Vergi No', 'Bakiye', 'Vade'], satirlar: [['Yeni Depo', '1234567890', '100,25', '45'], ['Yeni Depo', '1234567890', '-40', '900'], ['', '', '5', ''], ['Bozuk Depo', '', 'x', '']] }
  };
  const SEC = { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, stogaDokunma: false, geriCagirmaOnay: false, fiyatGuncelle: true, kuru: true };
  const once = vtOzeti();
  for (const ek of [{}, { subeId: sube2 }, { stokUzerineYaz: false, fiyatGuncelle: false }, { stogaDokunma: true }]) {
    const secenekler = { ...SEC, ...ek };
    for (const hazir of [[urun], [musteri], [tedarikci], [tedarikci, musteri, urun]]) {
      const eski = o.icinde(() => V.kuruCalistir(hazir, secenekler));
      assert.equal(JSON.stringify(await o.icinde(() => agirIs.calistir('veriKuruCalistir', { hazir, secenekler }))), JSON.stringify(eski));
      const [h] = hazir;
      const eskiTek = o.icinde(() => V.aktar(h.tur, h.t, h.eslestirme, { ...secenekler, haric: h.haric }));
      assert.equal(JSON.stringify(await o.icinde(() => agirIs.calistir('veriKuruCalistir', { hazir: [h], secenekler, tek: true }))), JSON.stringify(eskiTek));
      if (h === urun && !ek.subeId && !ek.stogaDokunma) assert.ok(eskiTek.geri_cagirma.length && eskiTek.hatali >= 4 && eskiTek.haric_satir === 1 && eskiTek.uyarilar.length > 4);
    }
  }
  assert.equal(vtOzeti(), once);
  // Kısıt hatası da aynı metinle gelir
  o.vt.exec("CREATE UNIQUE INDEX deneme_tek_telefon ON musteriler(telefon) WHERE ad_soyad LIKE 'Kısıt%'");
  try {
    const kisit = { ...musteri, t: { ...musteri.t, satirlar: [['Kısıt Bir', '05330000001', '', ''], ['Kısıt İki', '05330000001', '', '']] } };
    let beklenen;
    assert.throws(() => o.icinde(() => V.kuruCalistir([kisit], SEC)), (err) => { beklenen = err; return /UNIQUE/.test(err.message); });
    await assert.rejects(o.icinde(() => agirIs.calistir('veriKuruCalistir', { hazir: [kisit], secenekler: SEC })), { message: beklenen.message, code: beklenen.code });
  } finally {
    o.vt.exec('DROP INDEX deneme_tek_telefon');
  }
});

test('geri çağırma denemesi sürerken yinelenen aktarım isteği ikinci aktarım açmaz', async () => {
  const u = o.vt.prepare('SELECT id, ad, barkod FROM ilaclar WHERE barkod IS NOT NULL ORDER BY id DESC LIMIT 1').get();
  o.vt.prepare("INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, durum) VALUES (1, ?, 'KOTU2', 'acik')").run(u.id);
  // Partinin numarası dosyada var ama başka üründe: deneme yapılır, uyarı çıkmaz, aktarım başlar
  const { token } = await o.yukle('yinele.csv', urunDosyasi([['8690000990062', 'Yinelenen Ürün', 3, '10,00', 'KOTU2']]));
  const govde = { token, islemler: [{ id: 0, tur: 'urun', eslestirme: ESLESME }] };
  const sayi = () => o.vt.prepare('SELECT COUNT(*) AS n FROM veri_aktarimlari').get().n;
  const once = sayi();
  const id = 'b'.repeat(36);
  Atomics.store(bariyer, 0, 0);
  const ilk = admin.post(VT + '/aktarim', { ...govde, is_id: id });
  assert.ok(await durdur(ilk), 'geri çağırma denemesi işçide çalışmalı');
  const yineleme = admin.post(VT + '/aktarim', { ...govde, is_id: id });
  assert.equal((await admin.post(VT + '/aktarim', { ...govde, is_id: 'c'.repeat(36) })).status, 409);
  birak();
  const [a, b] = await Promise.all([ilk, yineleme]);
  assert.deepEqual([a.status, b.status], [202, 202], JSON.stringify([a.data, b.data]));
  assert.equal(b.data.aktarim_id, a.data.aktarim_id);
  assert.equal((await o.bitmesini(id)).durum, 'tamamlandi');
  assert.equal(sayi(), once + 1);
});
