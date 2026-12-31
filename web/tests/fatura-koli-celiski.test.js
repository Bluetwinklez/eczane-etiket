// Faturada yazan koli içeriği hatırlanandan farklıysa stok bekler, Mal Kabul'deki yanıt yeni içerik olur. Bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { carpanYaz, yazanAdet } = require('../server/koliCarpani');

test('yazan koli içeriği yalnız koli/paket kelimesine bitişik sayıdan okunur', () => {
  for (const [birim, urun_adi, tur, beklenen] of [
    ['KOLİ', "DENEME SARGI 12Lİ KOLİ", 'koli', 12], ['KOLİ', "DENEME SARGI 24'LÜ KOLİ", 'koli', 24], ['KOLI', '12 LI KOLI DENEME', 'koli', 12],
    ["12'Lİ KOLİ", 'DENEME', 'koli', 12], ['KOLİ(12)', 'DENEME', 'koli', 12], ['KOLİ', 'DENEME KOLİ (12)', 'koli', 12], ['KOLİ', 'DENEME KOLİ İÇİ 12 KUTU', 'koli', 12],
    ['KOLİ', 'DENEME 12 KUTU/KOLİ', 'koli', 12], ['PAKET', "DENEME 6'LI PAKET", 'paket', 6],
    ['KOLİ', 'DENEME 20 TABLET', 'koli', null], ['KOLİ', 'DENEME 20 LI TB', 'koli', null], ['KOLİ', "DENEME 20'Lİ TB KOLİ", 'koli', null],
    ['KOLİ', 'DENEME KOLİ 500 MG', 'koli', null], ['KOLİ', "DENEME KOLİ 20'Lİ TB", 'koli', null], ['KOLİ', "DENEME MASKE 50'Lİ KUTU", 'koli', null],
    ['KOLİ', "DENEME MENDİL 10'LU PAKET", 'koli', null], ['KOLİ', 'DENEME 1 KOLİ', 'koli', null], ['KUTU', 'DENEME 20 TB', 'koli', null]
  ]) assert.equal(yazanAdet({ birim, urun_adi }, tur), beklenen, `${birim} | ${urun_adi}`);
});

let s, e, no = 0;
const DEPO = { tedarikci_ad: 'KOLI DENEME DEPO', tedarikci_vkn: '1234567890' };
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)").run(DEPO.tedarikci_ad, DEPO.tedarikci_vkn);
});
test.after(() => s.kapat());
const ean = (n) => { const g = `869777${String(n).padStart(6, '0')}`; const t = [...g].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0); return g + ((10 - (t % 10)) % 10); };
function urun(ad, carpan, { satis = 0, tur = 'koli' } = {}) {
  no += 1;
  const barkod = ean(no);
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 0, ?)').run(ad, barkod, satis).lastInsertRowid);
  if (carpan) carpanYaz({ subeId: 1, fatura: DEPO, ilacId: id, tur, kutuAdedi: carpan });
  return { id, barkod };
}
const stok = (u) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u.id)?.stok || 0;
const carpan = (u, tur = 'koli') => db.prepare('SELECT kutu_adedi FROM urun_koli_carpanlari WHERE ilac_id = ? AND birim = ?').get(u.id, tur)?.kutu_adedi;
// miktar koli × fiyat, KDV %0: hesap elle izlenebilsin
function fatura(u, ad, { miktar = 2, mf = null, fiyat = 240, birim = 'KOLİ' } = {}) {
  no += 1;
  const tutar = miktar * fiyat;
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, durum, belge_tipi, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', ?, '2026-03-02', ?, ?, 'okundu', 'alis', 'TRY', ?, 0, ?)`).run(`KC-${no}`, DEPO.tedarikci_ad, DEPO.tedarikci_vkn, tutar, tutar).lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id, ilac_kaynak)
    VALUES (?, 1, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'barkod')`).run(id, ad, u.barkod, miktar, mf, birim, fiyat, tutar, u.id);
  return id;
}
const onayla = async (id) => {
  const k = (await e.get(`/api/faturalar/${id}/kontrol`)).data.maddeler.filter((m) => m.sorun).map((m) => m.kod);
  const r = await e.put(`/api/faturalar/${id}`, { onayla: true, otomatik_stok: true, kontrol_onay: k });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};
const onizle = async (id) => (await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).data.satirlar[0];
const malKabul = async (id, kutu) => {
  if (kutu) {
    const s0 = await onizle(id);
    assert.equal((await e.put('/api/mal-kabul/koli-carpani', { fatura_id: id, fatura_kalem_id: s0.fatura_kalem_id, ilac_id: s0.ilac_id, kutu_adedi: kutu })).status, 200);
  }
  const x = await onizle(id);
  return e.post('/api/mal-kabul', { fatura_id: id, kalemler: [{ fatura_kalem_id: x.fatura_kalem_id, ilac_id: x.ilac_id, adet: x.adet, mf: x.mf, alis_fiyati: x.birim_fiyat_kdv_dahil ?? 1, koli_carpani: x.koli.kutu_adedi }] });
};

test('sayı yazmayan koli ve aynı sayı sormadan girer: 2 koli × 12 = 24 kutu, kutu maliyeti 20,00', async () => {
  const u = urun('DENEME SARGI', 12);
  assert.equal((await onayla(fatura(u, 'DENEME SARGI KOLİ'))).stok_adedi, 24);
  assert.equal(db.prepare('SELECT alis_fiyati FROM mal_kabul_kalemleri WHERE ilac_id = ?').get(u.id).alis_fiyati, 20);
  assert.equal((await onayla(fatura(u, "DENEME SARGI 12'Lİ KOLİ"))).stok_adedi, 24);
  assert.equal(stok(u), 48);
});

test('"12Lİ KOLİ" kayıtlı 6 ile 72 kutu yazılmaz; Mal Kabul yanıtı 12 olur, 10 + 2 mal fazlası koli = 144 kutu', async () => {
  const u = urun('DENEME SARGI', 6);
  const id = fatura(u, 'DENEME SARGI 12Lİ KOLİ', { miktar: 10, mf: 2 });
  const r = await onayla(id);
  assert.equal(r.stok_bekleme_nedeni, '1. satır: Bu ürün için kayıtlı koli içeriği 6 kutu, faturada 12 yazıyor. Mal Kabul ekranında 1 koli içinde kaç kutu olduğunu girin.');
  assert.equal(stok(u), 0);
  assert.equal((await e.get(`/api/faturalar/${id}`)).data.stok_bekleme_kisa, 'koli içeriğini girin');
  // Mal Kabul ekranı eski 6'yı doldurmaz; boş gönderilirse sunucu da kabul etmez
  const x = await onizle(id);
  assert.deepEqual([x.koli.kutu_adedi, x.koli.kayitli, x.koli.yazan], [null, 6, 12]);
  const bos = await malKabul(id);
  assert.deepEqual([bos.status, bos.data.kod], [409, 'koli_carpani_gerekli']);
  assert.match(bos.data.error, /kayıtlı koli içeriği 6 kutu, faturada 12 yazıyor/);
  const mk = await malKabul(id, 12);
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  assert.deepEqual({ ...db.prepare('SELECT adet, mf FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(mk.data.id) }, { adet: 120, mf: 24 });
  assert.equal(stok(u), 144);
  assert.equal(carpan(u), 12);
  assert.equal((await onayla(fatura(u, 'DENEME SARGI 12Lİ KOLİ', { miktar: 1 }))).stok_adedi, 12, 'sonraki fatura sorulmaz');
});

test('kullanıcı yazıya rağmen eski adedi girerse aynı yazı yeniden sorulmaz; giriş geri alınınca yine sorulur', async () => {
  const u = urun('DENEME MENDİL', 6);
  const id = fatura(u, "DENEME MENDİL 24'LÜ KOLİ");
  assert.ok((await onayla(id)).stok_bekleme_nedeni);
  const mk = await malKabul(id, 6);
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  assert.equal(stok(u), 12);
  assert.equal(carpan(u), 6);
  assert.equal((await onayla(fatura(u, "DENEME MENDİL 24'LÜ KOLİ"))).stok_adedi, 12);
  assert.ok((await onayla(fatura(u, "DENEME MENDİL 36'LI KOLİ"))).stok_bekleme_nedeni);
  const { carpanlariGeriAl } = require('../server/koliCarpani');
  carpanlariGeriAl(mk.data.id);
  assert.equal(carpan(u), 6);
  assert.ok((await onayla(fatura(u, "DENEME MENDİL 24'LÜ KOLİ"))).stok_bekleme_nedeni);
});

test('tablet sayısı ve her kutuya "paket" diyen depo soru çıkarmaz', async () => {
  const u = urun('DENEME 20 TABLET', 12);
  assert.equal((await onayla(fatura(u, 'DENEME 20 LI TB'))).stok_adedi, 24);
  const p = urun("DENEME MENDİL 10'LU", null);
  db.prepare("INSERT OR IGNORE INTO depo_paket_varsayilanlari (sube_id, tedarikci_anahtar) VALUES (1, 'v:1234567890')").run();
  assert.equal((await onayla(fatura(p, "DENEME MENDİL 10'LU PAKET", { birim: 'PAKET' }))).stok_adedi, 2);
  const q = urun('DENEME PAMUK', null);
  assert.ok((await onayla(fatura(q, 'DENEME PAMUK', { birim: "12'Lİ PAKET" }))).stok_bekleme_nedeni);
  assert.equal(stok(q), 0);
});

test('kutu maliyeti satış fiyatını ya da son alışı çok aşarsa bekler; Mal Kabul ile girince sonraki fatura sorulmaz', async () => {
  // 2.400 / 12 = 200,00 > satış 50,00
  const u = urun('DENEME BANDAJ', 12, { satis: 50 });
  const id = fatura(u, 'DENEME BANDAJ KOLİ', { fiyat: 2400 });
  assert.equal((await onayla(id)).stok_bekleme_nedeni, '1. satır: Kayıtlı koli içeriği 12 kutu; kutu maliyeti 200,00 TL çıkıyor, satış fiyatı 50,00 TL. Mal Kabul ekranında 1 koli içinde kaç kutu olduğunu kontrol edin.');
  assert.equal(stok(u), 0);
  assert.equal((await malKabul(id)).status, 201);
  assert.equal((await onayla(fatura(u, 'DENEME BANDAJ KOLİ', { fiyat: 2400 }))).stok_adedi, 24);
  // Son alış 200,00: 1.188 / 12 = 99,00 yarısından az; 1.200 / 12 = 100,00 sınırda, geçer
  assert.match((await onayla(fatura(u, 'DENEME BANDAJ KOLİ', { fiyat: 1188 }))).stok_bekleme_nedeni, /kutu maliyeti 99,00 TL çıkıyor, son alış 200,00 TL/);
  assert.equal((await onayla(fatura(u, 'DENEME BANDAJ KOLİ', { fiyat: 1200 }))).stok_adedi, 24);
});
