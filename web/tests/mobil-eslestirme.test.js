'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const FE = require('../public/mobil/fatura-eslestirme');

const mobil = (ad) => fs.readFileSync(path.join(__dirname, '../public/mobil', ad), 'utf8');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const satir = (urun_adi, ek = {}) => ({ urun_adi, miktar: 2, birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100, ...ek });
let sayac = 0;
async function faturaKur(e, kalemler, ek = {}) {
  const o = await e.post('/api/faturalar/elle', {});
  assert.equal(o.status, 201, JSON.stringify(o.data));
  const id = o.data.id;
  sayac += 1;
  const r = await e.put(`/api/faturalar/${id}`, {
    tedarikci_ad: 'Eşleştirme Deposu', tedarikci_vkn: '1234567890', fatura_no: `ESL-${sayac}`, tarih: '2026-12-08',
    kdv_haric: 100 * kalemler.length, kdv: 10 * kalemler.length, toplam: 110 * kalemler.length, kalemler, ...ek
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return id;
}
const oku = async (e, id) => (await e.get(`/api/faturalar/${id}`)).data;

test('yalnız değişen başlık alanları gönderilir; vade günü tarih değişince yeniden hesaplanır', () => {
  const veri = { tedarikci_ad: 'Depo', tedarikci_vkn: null, tarih: '2026-12-08', vade_tarihi: '2027-01-07', vade_gunu: 30, toplam: 110, notlar: null };
  const ayni = { tedarikci_ad: ' Depo ', tedarikci_vkn: '', tarih: '2026-12-08', vade_tarihi: '2027-01-07', toplam: '110', notlar: '' };
  assert.deepEqual(FE.baslikDegisiklikleri(veri, ayni), {});
  assert.deepEqual(FE.baslikDegisiklikleri(veri, { ...ayni, toplam: '120.5', notlar: 'Not' }), { toplam: '120.5', notlar: 'Not' });
  assert.deepEqual(FE.baslikDegisiklikleri(veri, { ...ayni, vade_tarihi: '' }), { vade_tarihi: '', vade_gunu: null });
  assert.deepEqual(FE.baslikDegisiklikleri(veri, { ...ayni, tarih: '2026-12-09' }), { tarih: '2026-12-09', vade_gunu: null });
  // Vade tarihi hiç yoksa yazılı vade günü korunur; sunucu vadeyi ondan bulur
  assert.deepEqual(FE.baslikDegisiklikleri({ ...veri, vade_tarihi: null }, { ...ayni, vade_tarihi: '', tarih: '2026-12-09' }), { tarih: '2026-12-09' });
});

test('stokta, kısmen stokta, cariye işlenmiş, iptal edilmiş ya da okunan fatura telefonda salt okunurdur', () => {
  assert.equal(FE.duzenlenebilirMi({ durum: 'kontrol' }), true);
  assert.equal(FE.duzenlenebilirMi({ durum: 'onaylandi', tedarikci_hareket_id: 3, ters_islem_hareket_id: 4 }), true);
  for (const kilit of [{ mal_kabul_id: 1 }, { bagli_mal_kabul_id: 1 }, { tedarikci_hareket_id: 3 }, { iptal_tarihi: '2026-12-08' }, { durum: 'okunuyor' }]) {
    assert.equal(FE.duzenlenebilirMi({ durum: 'onaylandi', ...kilit }), false, JSON.stringify(kilit));
    assert.equal(FE.duzenlenebilirMi(null), false);
  }
});

test('kart: bağlı olmayan satırda eşleştirme, elle bağlıda değiştir/kaldır; kilitliyken düğme yok, metin kaçışlı', () => {
  const bos = FE.kartHtml({ sira: 2, ilac_id: null }, esc, true);
  assert.match(bos, /data-esle="2">Ürünle eşleştir/);
  assert.doesNotMatch(FE.kartHtml({ sira: 2, ilac_id: null }, esc, false), /<button/);
  const elle = FE.kartHtml({ sira: 1, ilac_id: 5, ilac_kaynak: 'elle', katalog_ad: '<b>X</b>' }, esc, true);
  assert.match(elle, /data-esle="1"/);
  assert.match(elle, /data-esle-kaldir="1"/);
  assert.doesNotMatch(elle, /<b>/);
  assert.doesNotMatch(FE.kartHtml({ sira: 1, ilac_id: 5, ilac_kaynak: 'elle' }, esc, false), /<button/);
  assert.doesNotMatch(FE.kartHtml({ sira: 1, ilac_id: 5, ilac_kaynak: 'barkod' }, esc, true), /<button/, 'barkodla bağlanan satırı sunucu da değiştirtmez');
  assert.equal(FE.uyarilarHtml({ uyarilar: [], tutarsiz_alanlar: [{ alan: 'tutar', kalem_sira: 1, mesaj: 'satır' }] }, esc), '');
  assert.match(FE.uyarilarHtml({ uyarilar: ['<i>a</i>'], tutarsiz_alanlar: [{ alan: 'kdv', kalem_sira: null, mesaj: 'başlık' }] }, esc), /<li>&#60;i&#62;a[\s\S]*<li>başlık<\/li>/);
});

test('yeni dosya sayfada ve çevrimdışı kabukta; durum metinleri İngilizceye çevrilir', () => {
  const html = mobil('index.html');
  assert.ok(html.indexOf('fatura-eslestirme.js') > 0 && html.indexOf('fatura-eslestirme.js') < html.indexOf('mobil-islemler.js'));
  assert.match(mobil('sw.js').match(/const KABUK = \[([\s\S]*?)\];/)[1], /fatura-eslestirme\.js/);
  const vm = require('node:vm');
  const w = { navigator: {}, localStorage: { getItem: () => 'en', setItem() {} }, document: { documentElement: {}, body: null, addEventListener() {} }, MutationObserver: class { observe() {} }, confirm() {}, prompt() {}, alert() {} };
  w.window = w;
  vm.runInNewContext(mobil('mobil-dil.js'), w);
  const { t } = w.EczamDil;
  assert.match(t(FE.stokEngeliMetni([{ ad: 'Deneme A' }])), /^1 line is not matched.*\(Deneme A\).*Match to product/);
  assert.equal(t('Ürün bağlandı. 2 satır daha eşleşmeyi bekliyor. Fatura değiştiği için yeniden onay bekliyor.'),
    'Product linked. 2 more lines need matching. The invoice changed and needs approval again.');
  for (const [, m] of mobil('fatura-eslestirme.js').matchAll(/\['\w+', '([^']+)', 'type/g)) assert.notEqual(t(m), m, `çevrilmemiş: ${m}`);
});

test('eşleştirme: öneri gelir, bağlanır, öğrenilir, değiştirilir, kaldırılır; eski revizyon reddedilir', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const [parol, baska] = [db.prepare("SELECT id, ad FROM ilaclar WHERE ad LIKE 'Parol%'").get(), db.prepare("SELECT id, ad FROM ilaclar WHERE ad NOT LIKE 'Parol%' LIMIT 1").get()];
  const id = await faturaKur(e, [satir('PAROL 500 MG 20 TABLET DEPO ADI')]);
  const kontrol = (await e.get(`/api/faturalar/${id}/kontrol`)).data;
  assert.ok(FE.satirOnerileri(kontrol, 1), 'eşleşmeyen satır öneri listesinde');
  assert.equal(FE.satirOnerileri(kontrol, 9), null);

  let d = await oku(e, id);
  assert.equal(d.kalemler[0].katalog_ad, null);
  const eskiRevizyon = d.revizyon;
  assert.equal((await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id: baska.id, revizyon: d.revizyon })).status, 200);
  const cakisma = await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id: parol.id, revizyon: eskiRevizyon });
  assert.equal(cakisma.status, 409);
  assert.equal(cakisma.data.kod, 'revizyon_cakismasi');
  d = await oku(e, id);
  assert.equal(d.kalemler[0].katalog_ad, baska.ad);
  assert.equal((await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id: parol.id, revizyon: d.revizyon })).status, 200);

  // Öğrenme: aynı tedarikçinin sonraki faturasında kendiliğinden bağlanır
  const ikinci = await faturaKur(e, [satir('PAROL 500 MG 20 TABLET DEPO ADI')]);
  let k = (await oku(e, ikinci)).kalemler[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak], [parol.id, 'hafiza']);
  // Kaldırınca unutulur
  d = await oku(e, ikinci);
  assert.equal((await e.put(`/api/faturalar/${ikinci}/kalem/1/ilac`, { ilac_id: null, revizyon: d.revizyon })).status, 200);
  const ucuncu = await faturaKur(e, [satir('PAROL 500 MG 20 TABLET DEPO ADI')]);
  k = (await oku(e, ucuncu)).kalemler[0];
  assert.equal(k.ilac_id, null);

  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.put(`/api/faturalar/${ucuncu}/kalem/1/ilac`, { ilac_id: parol.id })).status, 403);
  assert.equal((await kasiyer.put(`/api/faturalar/${ucuncu}`, { notlar: 'x' })).status, 403);
});

test('sonradan kataloğa eklenen ürün: satır yalnız kendi barkodunun ürününe bağlanır, hafızaya yazılmaz', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const barkod = '8699999000017';
  db.prepare("INSERT OR REPLACE INTO titck_ilaclar (barkod, ad, durum) VALUES (?, 'DENEME YENİ ÜRÜN', 'aktif')").run(barkod);
  const id = await faturaKur(e, [satir('Deneme Yeni', { barkod })]);
  const d = await oku(e, id);
  assert.equal(d.kalemler[0].ilac_id, null);
  const titck = (await e.get(`/api/titck/barkod/${barkod}`)).data;
  assert.equal(titck.katalogda, false);
  // Telefon satış fiyatını sorar, alış olarak satırın KDV dahil birim fiyatını gönderir
  const alis = d.kalemler[0].maliyet.net_birim_dahil;
  assert.equal(alis, 55);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.post('/api/titck/urune-ekle', { barkod, satis_fiyati: 80, alis_fiyati: alis })).status, 403);
  const urun = await e.post('/api/titck/urune-ekle', { barkod, satis_fiyati: 80, alis_fiyati: alis });
  assert.equal(urun.status, 201, JSON.stringify(urun.data));

  const hafiza = () => db.prepare('SELECT COUNT(*) AS c FROM fatura_urun_hafizasi').get().c;
  const once = hafiza();
  const parol = db.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Parol%'").get().id;
  assert.equal((await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id: parol, revizyon: d.revizyon })).status, 409, 'barkodu başka ürünü gösteren satır yanlış ürüne bağlanmaz');
  const r = await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id: urun.data.id, revizyon: d.revizyon });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const k = (await oku(e, id)).kalemler[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak], [urun.data.id, 'barkod']);
  assert.equal(hafiza(), once);
  assert.equal((await e.put(`/api/faturalar/${id}/kalem/1/ilac`, { ilac_id: null, revizyon: r.data.revizyon })).status, 409, 'barkod eşleşmesi kaldırılamaz');
});

test('başlık düzeltme: gönderilmeyen alanlar ve satırlar kalır, uyarı döner, onay düşer; kilitli ve geçersiz kayıt reddedilir', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const id = await faturaKur(e, [satir('Deneme A', { psf: 80, urun_kodu: 'K1' })], {
    ettn: 'sentetik-ettn', mal_hizmet_toplam: 100, vade_tarihi: '2027-01-07', kdv_dilimleri: [{ oran: 10, matrah: 100, kdv: 10 }], notlar: 'eski not'
  });
  let d = await oku(e, id);
  assert.equal(d.vade_gunu, 30);
  const gonder = async (degerler) => {
    d = await oku(e, id);
    return e.put(`/api/faturalar/${id}`, { ...FE.baslikDegisiklikleri(d, degerler), revizyon: d.revizyon });
  };
  assert.equal((await gonder({ tedarikci_ad: 'Yeni Depo', vade_tarihi: '2026-12-18', toplam: '150' })).status, 200);
  const sonra = await oku(e, id);
  assert.deepEqual([sonra.tedarikci_ad, sonra.vade_tarihi, sonra.vade_gunu, sonra.toplam], ['Yeni Depo', '2026-12-18', 10, 150]);
  for (const alan of ['tedarikci_vkn', 'fatura_no', 'tarih', 'ettn', 'mal_hizmet_toplam', 'kdv_haric', 'kdv', 'para_birimi', 'notlar', 'belge_turu', 'odeme_sekli']) {
    assert.deepEqual(sonra[alan], d[alan], alan);
  }
  assert.deepEqual(sonra.kdv_dilimleri, d.kdv_dilimleri);
  assert.deepEqual(sonra.kalemler.map((k) => [k.id, k.urun_adi, k.psf, k.urun_kodu, k.tutar]), d.kalemler.map((k) => [k.id, k.urun_adi, k.psf, k.urun_kodu, k.tutar]));
  assert.match(FE.uyarilarHtml(sonra, esc), /<li>/, 'toplam tutmayınca sunucu uyarısı gösterilir');
  // Vade silinince eski vade günü onu geri getirmez
  assert.equal((await gonder({ vade_tarihi: '' })).status, 200);
  assert.equal((await oku(e, id)).vade_tarihi, null);

  assert.equal((await gonder({ toplam: '99999999999999999' })).status, 400);
  assert.equal((await gonder({ tarih: '2026-02-31' })).status, 400);
  const eski = await e.put(`/api/faturalar/${id}`, { notlar: 'x', revizyon: 1 });
  assert.equal(eski.data.kod, 'revizyon_cakismasi');

  db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(id);
  assert.equal((await gonder({ notlar: 'yeni' })).status, 200);
  assert.notEqual((await oku(e, id)).durum, 'onaylandi');
  db.prepare("UPDATE faturalar SET iptal_tarihi = '2026-12-10' WHERE id = ?").run(id);
  assert.equal((await gonder({ notlar: 'iptalden sonra' })).status, 409);
  assert.equal((await oku(e, id)).notlar, 'yeni');
});
