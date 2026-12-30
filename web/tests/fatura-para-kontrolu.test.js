// Onaylanan faturanın stok maliyeti, vadesi ve ürün bağı doğru olmalı ya da onaydan önce sorulmalı. Bütün veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { faturaSatirMaliyetleri, iskontoKonumu, belgeIskontosuUygulayici } = require('../server/faturaMaliyet');
const { adBenziyor } = require('../server/faturaEslesme');

let s, e, urun, baskaUrun, n = 0;
const VKN = '6540000321';
const HEPSI = ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'];
const ilacEkle = (ad, barkod = null) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 0, 200)').run(ad, barkod).lastInsertRowid);
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  urun = ilacEkle('ZORBALIN 500 MG 20 TABLET');
  baskaUrun = ilacEkle('MERCANOL SAC KREMI 50 ML');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no, vade_gun, varsayilan_odeme_sekli) VALUES ('Para Deneme Deposu', ?, 60, 'vadeli')").run(VKN);
});
test.after(() => s.kapat());

const satir = (ek = {}) => ({ urun_adi: 'ZORBALIN 500 MG 20 TABLET', miktar: 10, birim: 'KUTU', birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 100, tutar: 1000, ilac_id: urun, ...ek });
async function fatura(ek = {}, kalemler = [satir()]) {
  const id = (await e.post('/api/faturalar/elle', {})).data.id;
  n += 1;
  const r = await e.put(`/api/faturalar/${id}`, {
    tedarikci_ad: 'Para Deneme Deposu', tedarikci_vkn: VKN, fatura_no: `PRK-${n}`, tarih: `2026-10-${String(n).padStart(2, '0')}`,
    kdv_haric: 1000, kdv: 100, toplam: 1100, kalemler, ...ek
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return id;
}
const oku = async (id) => (await e.get(`/api/faturalar/${id}`)).data;
const madde = async (id, kod) => (await e.get(`/api/faturalar/${id}/kontrol`)).data.maddeler.find((m) => m.kod === kod);
const yaz = async (id, ek) => {
  const r = await e.put(`/api/faturalar/${id}`, { revizyon: (await oku(id)).revizyon, ...ek });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

// [belge toplamları, beklenen konum, kutu maliyeti]
const ISKONTO = [
  [{ kdv_haric: 900, kdv: 90, toplam: 990 }, 'once', 99],
  [{ kdv_haric: null, kdv: 90, toplam: 990 }, 'once', 99],
  [{ kdv_haric: null, kdv: null, toplam: 990 }, 'once', 99],
  [{ kdv_haric: null, kdv: 90, toplam: null }, 'once', 99],
  [{ kdv_haric: null, kdv: 100, toplam: 1100 }, 'sonra', 110],
  [{ kdv_haric: null, kdv: null, toplam: 1100 }, 'sonra', 110],
  [{ kdv_haric: null, kdv: 100, toplam: null }, 'sonra', 110],
  [{ kdv_haric: null, kdv: null, toplam: null }, null, 110]
];
test('toplam iskonto: KDV hariç boşken genel toplam ya da KDV kanıtlıyorsa maliyete işlenir', () => {
  for (const [belge, konum, maliyet] of ISKONTO) {
    const f = { kaynak: 'elle', para_birimi: 'TRY', iskonto: 100, ...belge };
    assert.equal(iskontoKonumu(f, [satir()]), konum, JSON.stringify(belge));
    assert.equal(faturaSatirMaliyetleri(f, [satir()])[0].birim_maliyet_dahil, maliyet, JSON.stringify(belge));
  }
  // Satır KDV'si satır tutarıyla uyuşmuyorsa yalnız KDV toplamı kanıt sayılmaz
  assert.equal(iskontoKonumu({ para_birimi: 'TRY', iskonto: 100, kdv: 90 }, [satir({ kdv_tutari: 90 })]), null);
});

test('toplam iskonto: ekran, alış geçmişi ve stok aynı maliyeti kullanır', async () => {
  const id = await fatura({ iskonto: 100, kdv_haric: null, kdv: 90, toplam: 990 });
  const f = await oku(id);
  assert.equal(f.kdv_haric, null);
  assert.equal(f.kalemler[0].maliyet.birim_maliyet_dahil, 99);
  assert.equal((await madde(id, 'toplam')).sorun, false);
  const k = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ?').get(id);
  const r = belgeIskontosuUygulayici(db)({ belge_id: id, satir_id: k.id, belge_iskontosu: 100, belge_kaynagi: 'elle', tutar: k.tutar, kdv_tutari: k.kdv_tutari });
  assert.deepEqual([r.tutar, r.kdv_tutari], [900, 90]);
  const onay = await yaz(id, { onayla: true, otomatik_stok: true, kontrol_onay: HEPSI });
  assert.ok(onay.mal_kabul_id, JSON.stringify(onay));
  assert.equal(db.prepare('SELECT birim_maliyet FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(onay.mal_kabul_id).birim_maliyet, 99);
});

test('toplam iskontonun yeri kanıtlanamıyorsa onaydan önce sorulur ve stok bekler', async () => {
  // KDV %0 ve yalnız KDV yazılı: iki okuma da aynı KDV'yi verir
  const id = await fatura({ iskonto: 100, kdv_haric: null, kdv: 0, toplam: null }, [satir({ kdv_orani: 0, kdv_tutari: 0 })]);
  const m = await madde(id, 'toplam');
  assert.equal(m.sorun, true);
  assert.match(m.sorun_baslik, /KDV hariç tutarı yazın/);
  assert.match(m.detay.join(' '), /Toplam iskonto 100,00 TL/);
  assert.equal((await e.put(`/api/faturalar/${id}`, { onayla: true })).status, 409);
  await yaz(id, { kdv_haric: 900 });
  assert.equal((await madde(id, 'toplam')).sorun, false);
  assert.equal((await oku(id)).kalemler[0].maliyet.birim_maliyet_dahil, 90);
});

test('1 TL altındaki fark geçer, not farkı kuruşuyla söyler, borç fatura toplamıdır', async () => {
  const id = await fatura({ kdv_haric: 1000.4, toplam: 1100.4 });
  const m = await madde(id, 'toplam');
  assert.equal(m.sorun, false);
  assert.match(m.detay.join(' '), /\(fark -0,40\)/);
  const onay = await yaz(id, { onayla: true, otomatik_stok: true, kontrol_onay: HEPSI });
  assert.ok(onay.mal_kabul_id, JSON.stringify(onay));
  assert.equal(db.prepare("SELECT SUM(tutar) AS t FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(onay.mal_kabul_id).t, 1100.4);
});

test('hesaplanan vade fatura tarihiyle birlikte değişir; ödeme şekli elle seçilmiş olsa da', async () => {
  const id = await fatura({ tarih: '2026-10-05' });
  assert.equal((await oku(id)).vade_tarihi, '2026-12-04');
  // Ekran eski vadeyi de geri gönderir
  await yaz(id, { tarih: '2026-11-05', vade_tarihi: '2026-12-04' });
  assert.equal((await oku(id)).vade_tarihi, '2027-01-04');
  for (const [odeme_sekli, ilk, sonra] of [['vadeli', '2027-01-04', '2026-11-09'], ['haftalik', '2026-11-12', '2026-09-17'], ['pesin', '2026-11-05', '2026-09-10']]) {
    await yaz(id, { tarih: '2026-11-05', odeme_sekli, vade_tarihi: (await oku(id)).vade_tarihi });
    assert.equal((await oku(id)).vade_tarihi, ilk, odeme_sekli);
    await yaz(id, { tarih: '2026-09-10', vade_tarihi: ilk });
    const f = await oku(id);
    assert.deepEqual([f.vade_tarihi, f.odeme_sekli, f.odeme_sekli_kaynak, f.vade_hesaplanan], [sonra, odeme_sekli, 'kullanici', 1]);
    assert.ok(!(f.uyarilar || []).some((u) => /[Vv]ade/.test(u)), JSON.stringify(f.uyarilar));
  }
});

test('elle yazılan ve belgede yazan vade tarih düzeltilince değişmez; fatura tarihinden önceyse işaret ister', async () => {
  const elle = await fatura({ tarih: '2026-10-06' });
  await yaz(elle, { vade_tarihi: '2026-10-20' });
  await yaz(elle, { tarih: '2026-11-06', vade_tarihi: '2026-10-20' });
  assert.deepEqual([(await oku(elle)).vade_tarihi, (await oku(elle)).vade_hesaplanan], ['2026-10-20', 0]);

  const belge = await fatura({ tarih: '2026-10-07', notlar: 'Vade tarihi: 25.10.2026' });
  assert.deepEqual([(await oku(belge)).vade_tarihi, (await oku(belge)).vade_hesaplanan], ['2026-10-25', 0]);
  await yaz(belge, { tarih: '2026-10-08' });
  assert.equal((await oku(belge)).vade_tarihi, '2026-10-25');

  const m = await madde(elle, 'vade');
  assert.deepEqual([m.sorun, m.sorun_baslik], [true, 'Vade tarihi fatura tarihinden önce']);
  assert.match(m.detay[0], /Vade 20\.10\.2026, fatura tarihi 06\.11\.2026/);
  const red = await e.put(`/api/faturalar/${elle}`, { onayla: true, kontrol_onay: HEPSI });
  assert.equal(red.status, 409);
  assert.deepEqual(red.data.eksik, ['vade']);
  await yaz(elle, { onayla: true, kontrol_onay: [...HEPSI, 'vade'] });
  assert.equal(await madde(belge, 'vade'), undefined);
});

test('aynı depo, tarih ve tutarda başka numaralı fatura işaret ister; işaretlenince stoğa girer', async () => {
  const govde = { tarih: '2026-09-21', kdv_haric: 700, kdv: 70, toplam: 770 };
  const kalem = () => [satir({ miktar: 7, tutar: 700, kdv_tutari: 70 })];
  const ilk = await fatura(govde, kalem());
  const id = await fatura(govde, kalem());
  const m = await madde(id, 'benzer_fatura');
  assert.equal(m.sorun, true);
  assert.match(m.detay[0], new RegExp(`#${ilk} numaralı fatura`));
  assert.equal((await madde(id, 'mukerrer')).sorun, false);
  const red = await e.put(`/api/faturalar/${id}`, { onayla: true, otomatik_stok: true, kontrol_onay: HEPSI });
  assert.equal(red.status, 409);
  assert.deepEqual(red.data.eksik, ['benzer_fatura']);
  const onay = await yaz(id, { onayla: true, otomatik_stok: true, kontrol_onay: [...HEPSI, 'benzer_fatura'] });
  assert.ok(onay.mal_kabul_id, JSON.stringify(onay));
  // Tutarı, tarihi ya da türü başka olan sorulmaz
  assert.equal(await madde(await fatura({ ...govde, toplam: 770.5 }, kalem()), 'benzer_fatura'), undefined);
  assert.equal(await madde(await fatura({ ...govde, belge_turu: 'iade' }, kalem()), 'benzer_fatura'), undefined);
});

test('ürün adı benzerliği: doz ya da ad başkaysa sorulur, barkodu aynı ürün sorulmaz', async () => {
  assert.equal(adBenziyor('ZORBALIN 500MG 20 TB', 'ZORBALIN 500 MG 20 TABLET'), true);
  assert.equal(adBenziyor('ZORBALIN 250 MG 20 TABLET', 'ZORBALIN 500 MG 20 TABLET'), false);
  assert.equal(adBenziyor('ZORBALIN 500 MG', 'MERCANOL SAC KREMI 50 ML'), false);
  assert.equal(adBenziyor('', 'MERCANOL SAC KREMI 50 ML'), true);
  const sor = async (q) => (await e.get(`/api/faturalar/yardim/urun-uyum?${new URLSearchParams(q)}`));
  assert.deepEqual((await sor({ ilac_id: baskaUrun, ad: 'ZORBALIN 500 MG' })).data, { katalog_ad: 'MERCANOL SAC KREMI 50 ML', benziyor: false });
  const barkodlu = ilacEkle('Barkodlu Deneme', '8690000123457');
  assert.equal((await sor({ ilac_id: barkodlu, ad: 'BASKA AD', barkod: '8690000123457' })).data.benziyor, true);
  assert.equal((await sor({ ilac_id: 99999999, ad: 'X' })).status, 404);
});

test('yanlış bağ değiştirilince sonraki faturalar doğru ürüne bağlanır', async () => {
  const bagsiz = () => [satir({ urun_adi: 'ZRB TABLET DEPO ADI', ilac_id: null })];
  const bagla = async (id, ilac_id) => assert.equal((await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id, revizyon: (await oku(id)).revizyon })).status, 200);
  await bagla(await fatura({}, bagsiz()), baskaUrun);
  const ikinci = await fatura({}, bagsiz());
  let k = (await oku(ikinci)).kalemler[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak, k.katalog_ad], [baskaUrun, 'hafiza', 'MERCANOL SAC KREMI 50 ML']);
  await bagla(ikinci, urun);
  k = (await oku(await fatura({}, bagsiz()))).kalemler[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak], [urun, 'hafiza']);
  // "Kaydet" ile değiştirilen bağ da öğrenileni düzeltir
  const ucuncu = await fatura({}, bagsiz());
  await yaz(ucuncu, { kalemler: (await oku(ucuncu)).kalemler.map((x) => ({ ...x, ilac_id: baskaUrun })) });
  k = (await oku(await fatura({}, bagsiz()))).kalemler[0];
  assert.equal(k.ilac_id, baskaUrun);
});

test('"Elle girilecek" yazan fotoğraf okunamadı sayacına ve süzgecine girer; elle açılan taslak girmez', async () => {
  const ozet = async () => (await e.get('/api/faturalar/ozet')).data.okunamayan_hepsi;
  const once = await ozet();
  const foto = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum) VALUES (1, 'foto', 'bekliyor')").run().lastInsertRowid);
  const hata = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum) VALUES (1, 'foto', 'hata')").run().lastInsertRowid);
  await e.post('/api/faturalar/elle', {});
  assert.equal(await ozet(), once + 2);
  const liste = (await e.get('/api/faturalar?durum=okunamayan')).data.map((f) => f.id);
  assert.deepEqual(liste.sort((a, b) => a - b), [foto, hata]);
});
