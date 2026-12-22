'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const mobil = (ad) => fs.readFileSync(path.join(__dirname, '../public/mobil', ad), 'utf8');

async function faturaKur(e, kalemler) {
  const o = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Deneme Depo', fatura_no: 'PSF-1', tarih: '2026-12-08', kdv_haric: 200, kdv: 20, toplam: 220 });
  assert.equal(o.status, 201, JSON.stringify(o.data));
  const id = o.data.id;
  const h = await e.put(`/api/faturalar/${id}`, { revizyon: 1, gerekce: 'hazirlik', kalemler });
  assert.equal(h.status, 200, JSON.stringify(h.data));
  return id;
}
// Telefondaki kalemGovdesi'nin sunucuya gonderdigi alanlar (psf dahil degil: eski telefon sayfasi)
const telefonAlanlari = (k) => ({
  id: k.id, urun_adi: k.urun_adi, barkod: k.barkod, miktar: k.miktar, mf: k.mf, birim: k.birim, birim_fiyat: k.birim_fiyat,
  iskonto_orani: k.iskonto_orani, kdv_orani: k.kdv_orani, kdv_tutari: k.kdv_tutari, tutar: k.tutar,
  ilac_id: k.ilac_kaynak === 'hafiza' ? null : (k.ilac_id || null), parti_no: k.parti_no, skt: k.skt
});

test('B1: telefon alan göndermeyince sunucu satırın kayıtlı PSF değerini korur; açık null temizler', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const id = await faturaKur(e, [
    { urun_adi: 'Deneme A', miktar: 2, birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100, psf: 80, urun_kodu: 'KOD-A' },
    { urun_adi: 'Deneme B', miktar: 2, birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100, psf: 90 }
  ]);
  let d = (await e.get(`/api/faturalar/${id}`)).data;
  assert.deepEqual(d.kalemler.map((k) => k.psf), [80, 90]);
  // Telefon: yalnız A satırına parti yazıp kaydeder, psf göndermez
  const govde = d.kalemler.map((k, i) => telefonAlanlari(i === 0 ? { ...k, parti_no: 'P1' } : k));
  const r = await e.put(`/api/faturalar/${id}`, { kalemler: govde, revizyon: d.revizyon });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  d = (await e.get(`/api/faturalar/${id}`)).data;
  assert.deepEqual(d.kalemler.map((k) => k.psf), [80, 90], 'dokunulmayan PSF silinmemeli');
  assert.equal(d.kalemler[0].parti_no, 'P1');
  assert.equal(d.kalemler[0].urun_kodu, 'KOD-A', 'telefonun göndermediği ürün kodu da korunur');
  // Açık null PSF'yi temizler
  const temizle = d.kalemler.map((k, i) => ({ ...telefonAlanlari(k), ...(i === 1 ? { psf: null } : {}) }));
  assert.equal((await e.put(`/api/faturalar/${id}`, { kalemler: temizle, revizyon: d.revizyon })).status, 200);
  d = (await e.get(`/api/faturalar/${id}`)).data;
  assert.deepEqual(d.kalemler.map((k) => k.psf), [80, null]);
  // Açık değer PSF'yi değiştirir
  const yeni = d.kalemler.map((k, i) => ({ ...telefonAlanlari(k), ...(i === 1 ? { psf: 95.5 } : {}) }));
  assert.equal((await e.put(`/api/faturalar/${id}`, { kalemler: yeni, revizyon: d.revizyon })).status, 200);
  d = (await e.get(`/api/faturalar/${id}`)).data;
  assert.deepEqual(d.kalemler.map((k) => k.psf), [80, 95.5]);
});

test('B1: telefon formu PSF alanını kalem gövdesine taşır', () => {
  assert.match(mobil('mobil-islemler.js'), /const kalemGovdesi = \(kaynak\) => \(\{[\s\S]{0,700}psf: kaynak\.psf/);
});

test('B2: api() hatası hem durum/kod hem status/data taşır; işleyiciler bunlardan birini okur', () => {
  const js = mobil('mobil.js');
  assert.match(js, /h\.data = veri/);
  assert.match(js, /h\.status = res\.status/);
  const islem = mobil('mobil-islemler.js');
  assert.doesNotMatch(islem, /err\?\.data\?\.kod === 'revizyon_cakismasi' \|\| err\?\.status === 409/);
  for (const m of islem.matchAll(/err\?\.(\w+)(?:\?\.(\w+))?\s*===\s*'revizyon_cakismasi'/g)) {
    assert.ok(['kod', 'data'].includes(m[1]), m[0]);
  }
});

test('B2: 409 yanıtında api() hatası revizyon çakışmasını okunur biçimde taşır', async () => {
  const js = mobil('mobil.js');
  const bas = js.search(/if \(!res\.ok\) \{\r?\n\s+const h = new Error\(/);
  assert.ok(bas > 0);
  const blok = js.slice(bas, js.indexOf('throw h;', bas) + 8);
  const veri = { error: 'Fatura başka yerde değişti', kod: 'revizyon_cakismasi', guncel_revizyon: 3 };
  const res = { status: 409 };
  const sonuc = new Function("veri", "res", `${blok} }`);
  let hata;
  try { sonuc(veri, res); } catch (x) { hata = x; }
  assert.equal(hata.kod, 'revizyon_cakismasi');
  assert.equal(hata.durum, 409);
  assert.equal(hata.status, 409);
  assert.equal(hata.data.guncel_revizyon, 3);
});

test('B3: stoğa alma eşleşmeyen satırları adıyla sayar ve telefondaki "Ürünle eşleştir" düğmesini gösterir', () => {
  const js = mobil('mobil-islemler.js');
  assert.match(js, /FE\.stokEngeliMetni\(eslesmeyenler\)/);
  const { stokEngeliMetni } = require('../public/mobil/fatura-eslestirme');
  assert.equal(stokEngeliMetni([{ ad: 'Deneme A' }, { ad: 'Deneme B' }]),
    '2 satır katalogla eşleşmedi (Deneme A, Deneme B). Bu satırlarda “Ürünle eşleştir” düğmesine basıp ürünü seçin, sonra stoğa alın.');
  assert.match(stokEngeliMetni(['A', 'B', 'C', 'D', 'E'].map((ad) => ({ ad }))), /^5 satır .*\(A, B, C ve 2 satır daha\)/);
  assert.doesNotMatch(js, /bilgisayarda eşleştirilmeli/);
  assert.match(js, /satirlar\.filter\(\(s\) => !s\.ilac_id\)/);
  assert.doesNotMatch(js, /katalog ürünüyle eşleşmedi; önce eşleştirin/);
});

test('B6: servis çalışanı sayfa yüklemesinde zaman aşımıyla önbelleğe düşer; API ve güncelleme dokunulmaz', () => {
  const sw = mobil('sw.js');
  assert.match(sw, /AG_ZAMAN_ASIMI_MS\s*=\s*\d+/);
  const sure = Number(sw.match(/AG_ZAMAN_ASIMI_MS\s*=\s*([\d_]+)/)[1].replace(/_/g, ''));
  assert.ok(sure >= 2000 && sure <= 6000, `zaman aşımı makul olmalı: ${sure}`);
  assert.match(sw, /AbortController|AbortSignal/);
  // API hâlâ servis çalışanına girmez
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)\) return;/);
});

test('B6: ağ yanıt vermezse süre sonunda önbellek, hızlı ağda ağ yanıtı döner', async () => {
  const sw = mobil('sw.js');
  const ilk = sw.indexOf('async function agdanOnbellege');
  assert.ok(ilk > 0, 'agdanOnbellege işlevi var');
  const gov = sw.slice(ilk, sw.indexOf('\n}', ilk) + 2);
  const sabit = sw.match(/const AG_ZAMAN_ASIMI_MS[^\n]*/)[0];
  const calis = (fetchFn, onbellekFn) => new Function('fetch', 'onbellektenOku', 'AbortController', 'setTimeout', 'clearTimeout',
    `${sabit}\n${gov}\nreturn agdanOnbellege;`)(fetchFn, onbellekFn, AbortController, setTimeout, clearTimeout);
  // Süresiz bekleyen ağ: iptal sinyaliyle reddeder
  const askida = (istek, { signal }) => new Promise((_, red) => signal.addEventListener('abort', () => red(new Error('iptal'))));
  const onb = async () => 'onbellek';
  const hizli = async () => 'ag';
  const sahte = { mode: 'navigate' };
  const t0 = Date.now();
  const f = calis((i, o) => askida(i, o), onb);
  assert.equal(await f(sahte, () => {}), 'onbellek');
  assert.ok(Date.now() - t0 < 8000);
  assert.equal(await calis(hizli, onb)(sahte, () => {}), 'ag');
});

// B7: İngilizce çeviri kapsamı
function dilYukle() {
  const kaynak = mobil('mobil-dil.js');
  const p = {
    navigator: { language: 'en-US' },
    localStorage: { getItem: (k) => (k === 'eczam:web:dil' ? 'en' : null), setItem() {} },
    document: { documentElement: {}, body: null, addEventListener() {} },
    location: { reload() {} }, MutationObserver: class { observe() {} }, confirm() {}, prompt() {}, alert() {}
  };
  p.window = p;
  vm.runInNewContext(kaynak, p);
  return p.EczamDil;
}

test('B7: fatura bildirimleri ve işlem düğmeleri İngilizce çevrilir', () => {
  const dil = dilYukle();
  const eksik = [];
  const kontrol = (metin) => { if (/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(metin) && dil.t(metin) === metin) eksik.push(metin); };
  const islem = mobil('mobil-islemler.js');
  for (const m of islem.matchAll(/toast\('([^'$\\]{4,120})'\)/g)) kontrol(m[1]);
  const fi = mobil('fatura-islemleri.js');
  for (const m of fi.matchAll(/\b(?:ad|baslik|aciklama|tamam): '([^'$\\]{3,160})'/g)) kontrol(m[1]);
  for (const m of mobil('fatura-cevrimdisi.js').matchAll(/'((?:Çevrimdışına hazırla|Yeniden kontrol et))'/g)) kontrol(m[1]);
  kontrol('Cariye işle'); kontrol('Stok girişini geri al'); kontrol('Çevrimdışına hazırla'); kontrol('Faturayı iptal et'); kontrol('İptal et');
  assert.deepEqual([...new Set(eksik)], []);
});
