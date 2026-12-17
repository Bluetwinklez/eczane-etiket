const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('../public/mobil/raf-sayim-cekirdek');

const kaynak = (ad) => fs.readFileSync(path.join(__dirname, '../public/mobil', ad), 'utf8');

test('Karekod dördüncü sekmedir, eski adres menüyü açar ve işlemler ayrı seçilir', () => {
  const mobil = kaynak('mobil.js');
  const sekmeler = mobil.slice(mobil.indexOf('const SEKMELER'), mobil.indexOf('let bildirimSayisi'));
  assert.deepEqual([...sekmeler.matchAll(/k: '(\w+)'/g)].map((m) => m[1]), ['ozet', 'urunler', 'asistan', 'tara', 'bildirim']);
  assert.match(sekmeler, /'Karekod'/);
  assert.match(mobil, /tara: \(params\) => karekodMenuAcik \? EKRANLAR\.karekod\(params\) : taraEkrani\(params\)/);
  const raf = kaynak('raf-sayim.js');
  for (const yol of ['#/tara-islem?mod=sorgu', '#/tara-islem?mod=notlar', 'raflar', 'gecmis', 'skt', 'kontroller', 'ayarlar']) {
    assert.ok(raf.includes(yol), yol);
  }
  assert.match(kaynak('mobil.css'), /prefers-reduced-motion[\s\S]*karekod-zemin/);
});

async function menuyuAc({ rol, taslaklar = [], bolumler = [], sunucuBolumleri = [], bagli = true, sayim = null,
  ekran = '', kameraBaslat = () => assert.fail('Menü kamerayı açtı') }) {
  const dugumler = new Map();
  const $ = (secici) => {
    if (!dugumler.has(secici)) dugumler.set(secici, { isConnected: true, focus() {} });
    return dugumler.get(secici);
  };
  const ctx = {
    Date, URLSearchParams, navigator: { onLine: true }, location: { hash: '#/tara' },
    window: { addEventListener() {}, removeEventListener() {}, EczamGS1: { karekodMu: () => false },
      EczamRafSayimCekirdek: { ...C, depo: () => ({ hepsi: async () => taslaklar }) } }
  };
  const ayarlar = new Map([['eczam:raf-cihazi', 'deneme-cihaz']]);
  vm.createContext(ctx);
  vm.runInContext(kaynak('raf-sayim.js'), ctx);
  const ekranlar = ctx.window.EczamRafSayim({
    $, esc: String, oturum: { kullanici: { id: 1, sube_id: 1, rol } }, ekranTemizle: [], oturumTemizle: [],
    cerceve() {}, yerel: (ad, varsayilan) => ayarlar.get(ad) ?? varsayilan, yerelYaz: (ad, deger) => ayarlar.set(ad, deger),
    get: async (yol) => yol.endsWith('/acik') ? { sayim, bolumler: sunucuBolumleri, yetki: { baslatabilir: rol === 'eczaci' } } : bolumler,
    sunucuErisiminiDogrula: async () => bagli,
    gorunurYoklama: () => ({ planla() {}, durdur() {} }), kameraBaslat,
    post: () => assert.fail('Menü sayımı değiştirdi')
  });
  await ekranlar.karekod(new URLSearchParams({ ekran }));
  return { $, ctx, ayarlar, icerik: $('#km-icerik').innerHTML, baglanti: $('#km-baglanti').innerHTML };
}

test('ilk kullanım rolü, bağlantı sunucu yanıtı ve tamamlanan raf gerçek kayıttan gösterilir', async () => {
  assert.match((await menuyuAc({ rol: 'eczaci' })).icerik, /Yeni sayım başlat/);
  const calisan = await menuyuAc({ rol: 'kasiyer', bagli: false });
  assert.match(calisan.icerik, /Açık sayıma katıl/);
  assert.doesNotMatch(calisan.icerik, /Yeni sayım başlat/);
  assert.match(calisan.baglanti, /Sunucuya ulaşılamıyor/);
  const tamamlanan = await menuyuAc({ rol: 'eczaci', bolumler: [{ sayim_id: 4, istemci_id: 'deneme-raf', ad: 'Deneme Raf', durum: 'bitti', onayli: 3 }] });
  assert.match(tamamlanan.icerik, /RAF TAMAMLANDI[\s\S]*Deneme Raf[\s\S]*3 onaylı/);
});

test('yarım kalan taslağın gerçek sayaçları ve devam bağlantısı görünür', async () => {
  const t = C.yeniTaslak({ sahip: '1:1', sayimId: 4, bolumAdi: 'Deneme Raf 1' });
  t.okumalar.push({ id: 'deneme', yerel_kayit: true, gonderildi: false, sonuc: null });
  const gorunum = await menuyuAc({ rol: 'kasiyer', taslaklar: [t], sayim: { id: 4 } });
  assert.match(gorunum.icerik, /0 onaylı · 1 bekliyor/);
  assert.ok(gorunum.icerik.includes('#/raf-sayim-tara?t=' + encodeURIComponent(t.anahtar)));
});

test('Raflarım birden fazla taslağı son kayıt zamanı ile birlikte gösterir', async () => {
  const taslaklar = [1, 2].map((n) => C.yeniTaslak({ sahip: '1:1', sayimId: 4, bolumAdi: 'Deneme Raf ' + n, simdi: Date.UTC(2026, 11, n) }));
  const r = await menuyuAc({ rol: 'kasiyer', taslaklar, sayim: { id: 4 }, ekran: 'raflar' });
  assert.equal((r.icerik.match(/Son kayıt/g) || []).length, 2);
  assert.ok(r.icerik.indexOf('Deneme Raf 2') < r.icerik.indexOf('Deneme Raf 1'));
  for (const t of taslaklar) assert.ok(r.icerik.includes(encodeURIComponent('4:' + t.bolum.istemci_id)));
});

test('raf etiketi formu doldurur, bağlantıyı yürütmez ve başka telefonun rafını açmaz', async () => {
  let okundu;
  let durdu = false;
  const r = await menuyuAc({ rol: 'kasiyer', sayim: { id: 4 }, ekran: 'yeni',
    sunucuBolumleri: [{ ad: 'Deneme Raf 1', cihaz_id: 'deneme-diger-cihaz', durum: 'acik' }],
    kameraBaslat: async (_, geri) => { okundu = geri; return () => { durdu = true; }; }
  });
  assert.equal(okundu, undefined);
  await r.$('#km-etiket').onclick();
  okundu('https://example.test/raf');
  assert.match(r.$('#km-raf-uyari').textContent, /etiketi okunamadı/);
  okundu('RAF: Deneme Raf 1');
  assert.equal(r.$('#km-raf-ad').value, 'Deneme Raf 1');
  assert.equal(durdu, true);
  await r.$('#km-yeni').onsubmit({ preventDefault() {} });
  assert.match(r.$('#km-raf-uyari').textContent, /başka bir telefonda/);
  assert.equal(r.ctx.location.hash, '#/tara');
});

test('tarama ayarları cihazda kaydedilir ve menü anahtarı eski Tara ekranını geri getirir', async () => {
  const r = await menuyuAc({ rol: 'kasiyer', ekran: 'ayarlar' });
  r.$('#km-ses').checked = false;
  r.$('#km-titresim').checked = true;
  r.$('#km-ses').onchange();
  assert.equal(r.ayarlar.get('eczam:karekod-tarama').ses, false);
  assert.equal(r.ayarlar.get('eczam:karekod-tarama').titresim, true);
  assert.match(kaynak('mobil.js'), /yerel\('eczam:karekod-menu', true\) !== false/);
  assert.match(kaynak('raf-sayim-tarayici.js'), /if \(!sesAcik \|\| !ses\) return/);
});
