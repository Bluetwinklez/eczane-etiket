// Birim sütunu olmayan basılı fatura: onaylayan kişiye bir kez sorulur; "hepsi kutu" yalnız boş satırlara, onayla birlikte yazılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const T = require('../public/js/views/faturaTopluOnay.js');

const BARKOD = '8690000000012';
let s;
let a;
let urun;
let sayac = 0;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Birim Deneme', ?, 100, 150)").run(BARKOD).lastInsertRowid);
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Birim Deposu', '7700000101')").run();
});
test.after(() => s.kapat());

// satirlar: { birim, psf, birim_fiyat }
function fatura(satirlar, { durum = 'okundu', belge_turu = 'alis', tarih = '2026-12-10' } = {}) {
  const no = `BOS-${++sayac}`;
  const haric = satirlar.reduce((t, k) => t + 3 * (k.birim_fiyat ?? 100), 0);
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, belge_turu)
    VALUES (1, 'foto', ?, 'Birim Deposu', '7700000101', ?, ?, 'TRY', ?, ?, ?, ?)`).run(durum, no, tarih, haric, haric / 10, haric * 1.1, belge_turu).lastInsertRowid);
  satirlar.forEach((k, i) => {
    const f = k.birim_fiyat ?? 100;
    db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, psf, tutar, kdv_orani, kdv_tutari)
      VALUES (?, ?, 'Birim Deneme', ?, ?, 3, ?, ?, ?, ?, 10, ?)`).run(id, i + 1, BARKOD, urun, k.birim ?? null, f, k.psf ?? null, 3 * f, 3 * f / 10);
  });
  return { id, no };
}
const oku = async (id) => (await a.get(`/api/faturalar/${id}`)).data;
const onayla = async (id, ek = {}, istemci = a) => istemci.put(`/api/faturalar/${id}`, {
  onayla: true, otomatik_stok: true, kontrol_onay: ['toplam', 'kdv', 'mukerrer', 'benzer_fatura', 'katalog', 'fiyat', 'skt'], revizyon: (await oku(id)).revizyon, ...ek
});
const birimler = (id) => db.prepare('SELECT birim FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id).map((k) => k.birim);
const kayit = (id) => ({ ...db.prepare('SELECT durum, revizyon, mal_kabul_id FROM faturalar WHERE id = ?').get(id) });
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;

test('sorulur ve hiçbir şey yazılmaz; "hepsi kutu" yalnız boş satırı yazar, onay ve stok aynı işlemde biter, onaylayan geçmişte görünür', async () => {
  const { id } = fatura([{ psf: 150 }, { birim: 'Adet' }]);
  const once = kayit(id);
  const stokOnce = stok();
  const soru = await onayla(id, { birim_sor: true });
  assert.equal(soru.status, 409, JSON.stringify(soru.data));
  assert.deepEqual([soru.data.kod, soru.data.satirlar, soru.data.hepsi, soru.data.supheli], ['birim_bos', [1], false, []]);
  assert.deepEqual([kayit(id), birimler(id), stok()], [once, [null, 'Adet'], stokOnce]);

  const r = await onayla(id, { birim_sor: true, birim_kutu: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.deepEqual(birimler(id), ['KUTU', 'Adet']);
  assert.equal(stok(), stokOnce + 6);
  const { data: gecmis } = await a.get(`/api/faturalar/${id}/gecmis`);
  const olay = gecmis.kayitlar.find((o) => o.islem_turu === 'onay');
  assert.match(olay.gerekce, /birim yazmıyordu; 1 satırın kutu olduğunu onayladı/);
  assert.ok(olay.kullanici_id || olay.kullanici_ad || olay.kullanici, JSON.stringify(olay));

  // Aynı istek yinelenirse stok ikinci kez artmaz
  await onayla(id, { birim_kutu: true });
  assert.equal(stok(), stokOnce + 6);
});

test('soru istenmeden onaylanınca birim kendiliğinden kutu yazılır ve stoğa girer', async () => {
  const { id } = fatura([{}]);
  const once = stok();
  const r = await onayla(id);
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.deepEqual([birimler(id), stok()], [['KUTU'], once + 3]);
  assert.match((await oku(id)).uyarilar.join(' '), /birim yazmıyordu, kutu sayıldı: 1\. satır/);
});

test('"kendim yazacağım" denince birim yazılmaz; sonra tek istekle stoğa girer', async () => {
  for (const ek of [{ birim_sor: true, birim_kutu: false }]) {
    const { id } = fatura([{}]);
    const stokOnce = stok();
    const r = await onayla(id, ek);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stok_bekleme_nedeni, '1. satırın birimi boş; KUTU ya da ADET yazın.');
    assert.deepEqual([birimler(id), kayit(id).durum, stok()], [[null], 'onaylandi', stokOnce]);
    const f = await oku(id);
    assert.deepEqual([f.stok_bekleme_kisa, f.stok_bekleme_kodu], ['birim eksik', 'birim_bos']);
    assert.ok((await onayla(id, { birim_kutu: true })).data.mal_kabul_id);
    assert.equal(stok(), stokOnce + 3);
  }
});

test('birim fiyatı PSF üstündeki satır kutu sayılmaz, nedeni açık yazılır; PSF altındaki ve kuruş farkı olan satır etkilenmez', async () => {
  const { id } = fatura([{ birim_fiyat: 100, psf: 128.5 }, { birim_fiyat: 1200, psf: 150 }, { birim_fiyat: 100, psf: 99.95 }]);
  const stokOnce = stok();
  const soru = await onayla(id, { birim_sor: true });
  assert.deepEqual([soru.data.satirlar, soru.data.supheli, soru.data.hepsi], [[1, 3], [2], true]);
  const r = await onayla(id, { birim_kutu: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.stok_bekleme_nedeni, /^2\. satırın birimi boş ve birim fiyatı \(1\.200,00\) PSF'den \(150,00\) yüksek; koli olabilir\. Birimini kendiniz yazın\.$/);
  assert.deepEqual([birimler(id), stok()], [['KUTU', null, 'KUTU'], stokOnce]);
  const f = await oku(id);
  assert.deepEqual([f.stok_bekleme_kisa, f.stok_bekleme_kodu], ['birim eksik', undefined]);

  // Yalnız şüpheli satır boşsa soru sorulmaz
  const tek = fatura([{ birim_fiyat: 1200, psf: 150 }]);
  const t = await onayla(tek.id, { birim_sor: true });
  assert.match(t.data.stok_bekleme_nedeni, /koli olabilir/);
});

test('stok istenmeden onayda soru çıkmaz, birim boş kalır', async () => {
  const { id } = fatura([{}]);
  const r = await onayla(id, { birim_sor: true, otomatik_stok: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([birimler(id), kayit(id).durum], [[null], 'onaylandi']);
});

test('koli ve tanınmayan birim, iade faturası, eski sürüm numarası ve yetkisiz kullanıcı için boş satır yazılmaz', async () => {
  const dolu = fatura([{ birim: 'TOP' }, {}]);
  assert.match((await onayla(dolu.id, { birim_kutu: true })).data.stok_bekleme_nedeni, /1\. satırın birimi "TOP" tanınmadı/);
  assert.deepEqual(birimler(dolu.id), ['TOP', 'KUTU']);

  const iade = fatura([{}], { belge_turu: 'iade' });
  await onayla(iade.id, { birim_sor: true, birim_kutu: true });
  assert.deepEqual(birimler(iade.id), [null]);

  const eski = fatura([{}]);
  const cakisma = await onayla(eski.id, { birim_kutu: true, revizyon: 999 });
  assert.deepEqual([cakisma.status, cakisma.data.kod], [409, 'revizyon_cakismasi']);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await onayla(eski.id, { birim_kutu: true }, kasiyer)).status, 403);
  assert.deepEqual([birimler(eski.id), kayit(eski.id).durum], [[null], 'okundu']);
});

test('kaydetmede birim bayrağı etkisizdir; kendiliğinden onayda boş birim kutu yazılır', async () => {
  const { id } = fatura([{}]);
  const r = await a.put(`/api/faturalar/${id}`, { birim_kutu: true, revizyon: (await oku(id)).revizyon });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([birimler(id), kayit(id).mal_kabul_id], [[null], null]);
  const f = await oku(id);
  assert.equal(f.stok_bekleme_kisa, 'birim eksik');
  assert.equal(f.stok_bekleme_kodu, undefined, 'onaysız faturada soru onay düğmesinde sorulur');
  const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
  db.prepare("UPDATE faturalar SET fatura_no = fatura_no || '-X', tarih = '2026-10-05' WHERE id = ?").run(id);
  db.exec('BEGIN IMMEDIATE');
  const bekleyen = otomatikStogaAl(id, 1, 1);
  db.exec('ROLLBACK');
  assert.ok(bekleyen.mal_kabul_id, JSON.stringify(bekleyen));
  assert.deepEqual(birimler(id), [null], 'geri alınan işlemde iz kalmaz');
});

test('toplu onay bütün seçim için bir kez sorar', async () => {
  const api = (yontem) => async (url, govde) => {
    const r = await a[yontem](url, govde);
    if (r.status >= 400) throw Object.assign(new Error(r.data.error), { status: r.status, data: r.data });
    return r.data;
  };
  // Önceki testlerin 1.200 TL'lik satırı alış fiyatını oynatmasın diye temiz fiyat
  db.prepare('UPDATE ilaclar SET alis_fiyati = 110 WHERE id = ?').run(urun);
  for (const [yanit, tur, birim] of [[true, 'stok', 'KUTU'], [false, 'bekliyor', null]]) {
    // Her faturanın günü ayrı: aynı depo, gün ve tutar olursa toplu onay elle bakılsın diye bırakır
    const idler = [1, 2, 3].map((g) => fatura([{}], { tarih: `2026-11-${birim ? 10 + g : 20 + g}` }).id);
    let kez = 0;
    const secimler = await Promise.all(idler.map(async (id) => ({ id, ad: `F${id}`, revizyon: (await oku(id)).revizyon })));
    const sonuc = await T.calistir({ get: api('get'), put: api('put') }, secimler, { stok: true, birimSor: async () => { kez++; return yanit; } });
    assert.deepEqual([kez, sonuc.map((x) => x.tur)], [1, [tur, tur, tur]], JSON.stringify(sonuc));
    assert.deepEqual(idler.map((id) => birimler(id)[0]), [birim, birim, birim]);
  }
});
