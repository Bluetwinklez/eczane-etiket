const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('../public/mobil/raf-sayim-cekirdek');
const GS1 = require('../public/mobil/gs1');

const kaynak = (ad) => fs.readFileSync(path.join(__dirname, '../public/mobil', ad), 'utf8');

test('Karekod menüsü Tara sekmesindedir, eski adres menüyü açar ve işlemler ayrı seçilir', () => {
  const mobil = kaynak('mobil.js');
  const sekmeler = mobil.slice(mobil.indexOf('const SEKMELER'), mobil.indexOf('let bildirimSayisi'));
  assert.deepEqual([...sekmeler.matchAll(/k: '(\w+)'/g)].map((m) => m[1]), ['ozet', 'urunler', 'tara', 'bildirim', 'asistan']);
  assert.match(sekmeler, /k: 'tara', ad: 'Tara'/);
  assert.match(mobil, /tara: \(params\) => karekodMenuAcik \? EKRANLAR\.karekod\(params\) : taraEkrani\(params\)/);
  const raf = kaynak('raf-sayim.js');
  for (const yol of ['#/tara-islem?mod=sorgu', '#/tara-islem?mod=notlar', 'raflar', 'gecmis', 'skt', 'kontroller', 'ayarlar']) {
    assert.ok(raf.includes(yol), yol);
  }
  assert.match(kaynak('mobil.css'), /prefers-reduced-motion[\s\S]*karekod-zemin/);
});

async function menuyuAc({ rol, taslaklar = [], bolumler = [], sunucuBolumleri = [], bagli = true, sayim = null,
  ekran = '', raf = '', ozet = null, rafEtiketi = null, etiketAcik = true, kaydet = () => assert.fail('Beklenmeyen kayıt'),
  taramaAyarlari = {}, kameraBaslat = () => assert.fail('Menü kamerayı açtı') }) {
  const dugumler = new Map();
  const $ = (secici) => {
    if (!dugumler.has(secici)) dugumler.set(secici, {
      isConnected: true, value: '', focus() {}, querySelectorAll: () => [],
      dataset: {}, setAttribute() {}, classList: { add() {} }, addEventListener() {},
      remove() { this.isConnected = false; }
    });
    return dugumler.get(secici);
  };
  const ekranIcerikleri = [];
  const ctx = {
    Date, URLSearchParams, performance, navigator: { onLine: true }, location: { hash: '#/tara' },
    document: { body: {}, activeElement: null },
    MutationObserver: class { observe() {} disconnect() {} },
    window: { addEventListener() {}, removeEventListener() {}, EczamGS1: GS1,
      EczamRafSayimCekirdek: { ...C, depo: () => ({
        hepsi: async () => taslaklar, oku: async (k) => taslaklar.find((t) => t.anahtar === k), yaz: kaydet
      }) } }
  };
  const ayarlar = new Map([['eczam:raf-cihazi', 'deneme-cihaz'], ['eczam:karekod-tarama', taramaAyarlari]]);
  vm.createContext(ctx);
  vm.runInContext(kaynak('raf-sayim.js'), ctx);
  const ekranlar = ctx.window.EczamRafSayim({
    $, esc: String, oturum: { kullanici: { id: 1, sube_id: 1, rol } }, ekranTemizle: [], oturumTemizle: [],
    cerceve: (_, __, html) => ekranIcerikleri.push(html),
    sayfaAc: (html) => { $('#perde').innerHTML = html; return $('#perde'); },
    yerel: (ad, varsayilan) => ayarlar.get(ad) ?? varsayilan, yerelYaz: (ad, deger) => ayarlar.set(ad, deger),
    get: async (yol) => {
      if (yol.endsWith('/acik')) return {
        sayim, bolumler: sunucuBolumleri, raf_etiketi_acik: etiketAcik, yetki: { baslatabilir: rol === 'eczaci' }
      };
      if (yol.startsWith('/api/raf-sayim/etiketler/')) {
        assert.equal(yol, '/api/raf-sayim/etiketler/' + rafEtiketi?.id);
        return rafEtiketi;
      }
      if (yol.endsWith('/ozet')) return ozet;
      return bolumler;
    },
    sunucuErisiminiDogrula: async () => bagli,
    gorunurYoklama: () => ({ planla() {}, durdur() {} }), kameraBaslat,
    post: () => assert.fail('Menü sayımı değiştirdi')
  });
  await ekranlar.karekod(new URLSearchParams({ ekran, raf }));
  return { $, ctx, ayarlar, ekranIcerikleri, icerik: $('#km-icerik').innerHTML, baglanti: $('#km-baglanti').innerHTML };
}

test('raf özeti bekleyeni, filtreleri ve kapanış kontrolünü gösterir; Sayımda kal rafı kapatmaz', async () => {
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 4, bolumAdi: 'Deneme Raf 1' });
  C.okumaEkle(taslak, '8699504010012', { elle: true });
  const r = await menuyuAc({ rol: 'kasiyer', taslaklar: [taslak], sayim: { id: 4 }, ekran: 'ozet',
    raf: '4:' + taslak.bolum.istemci_id, ozet: { durum: 'acik', sayim_durumu: 'acik', okumalar: [], kontroller: [] } });
  assert.match(r.ekranIcerikleri.at(-1), /Raf özeti[\s\S]*Deneme Raf 1/);
  assert.match(r.ekranIcerikleri.at(-1), /Ürün, barkod, seri veya parti ara/);
  assert.match(r.$('#ro-bekleyen').innerHTML, /1 kutu gönderilmeyi bekliyor · Şimdi gönder/);
  r.$('#ro-filtre').onchange({ target: { value: 'onayli' } });
  assert.match(r.$('#ro-liste').innerHTML, /Bu filtreye uygun okuma yok/);
  r.$('#ro-filtre').onchange({ target: { value: 'bekleyen' } });
  assert.match(r.$('#ro-liste').innerHTML, /8699504010012/);
  r.$('.ro-ekran').onclick({ target: { closest: () => ({ id: 'ro-bitir', dataset: {} }) } });
  assert.match(r.$('#perde').innerHTML, /Kapanış kontrolü/);
  assert.match(r.$('#ro-kapanis-govde').innerHTML, /Bekleyen kutu[\s\S]*Sayıma eklenmeyen tekrar[\s\S]*İncelenecek kod/);
  assert.match(r.$('#ro-kapanis-govde').innerHTML, /Bekleyenleri gönder[\s\S]*Sayımda kal/);
  assert.doesNotMatch(r.$('#ro-kapanis-govde').innerHTML, /id="ro-kapanis-bitir"/);
  r.$('#ro-kapanis-kal').onclick();
  assert.equal(r.$('#perde').isConnected, false);
  assert.equal(taslak.bolum.durum, 'acik');
});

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

test('akıllı raf etiketi güncel adla doğru taslağa otomatik döner ve kutu eklemez', async () => {
  const { randomUUID } = require('node:crypto');
  const id = randomUUID();
  const t = C.yeniTaslak({ sahip: '1:1', sayimId: 4, bolumAdi: 'Deneme Raf Eski Adı' });
  t.bolum.raf_etiketi_id = id;
  let okundu;
  let durdu = false;
  const r = await menuyuAc({ rol: 'kasiyer', sayim: { id: 4 }, ekran: 'yeni', taslaklar: [t],
    rafEtiketi: { id, ad: 'Deneme Raf Yeni Adı' },
    kameraBaslat: async (_, geri) => { okundu = geri; return () => { durdu = true; }; },
    kaydet: async (taslak) => assert.equal(taslak.okumalar.length, 0)
  });
  await r.$('#km-etiket').onclick();
  await okundu('8699504010012');
  assert.equal(r.ctx.location.hash, '#/tara');
  await okundu(GS1.RAF_ETIKETI_ONEKI + id);
  assert.equal(r.$('#km-raf-ad').value, 'Deneme Raf Yeni Adı');
  assert.equal(t.bolum.ad, 'Deneme Raf Yeni Adı');
  assert.equal(durdu, true);
  assert.equal(r.ctx.location.hash, '#/raf-sayim-tara?t=' + encodeURIComponent(t.anahtar));
  assert.equal((await menuyuAc({ rol: 'kasiyer', sayim: { id: 4 }, ekran: 'yeni', etiketAcik: false }))
    .icerik.includes('id="km-etiket"'), false);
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

test('ek menü ayarları geçmiş taslağa erişimi ve rapor bağlantısını ayrı kapatır', async () => {
  const taslak = C.yeniTaslak({ sahip: '1:1', sayimId: 4, bolumAdi: 'Deneme Raf 1' });
  const secenekler = { rol: 'eczaci', taslaklar: [taslak], sayim: { id: 4 } };
  const acik = await menuyuAc(secenekler);
  assert.match(acik.icerik, /ekran=kurtarma/);
  assert.match(acik.icerik, /ekran=gunluk/);
  const kapali = await menuyuAc({ ...secenekler, taramaAyarlari: { ekstralar: { kurtarma: false, gunluk: false, saglik: false } } });
  assert.doesNotMatch(kapali.icerik, /ekran=kurtarma|ekran=gunluk/);
  assert.match(kapali.icerik, /Taramaya devam et/);
  assert.equal(kapali.$('#km-baglanti').hidden, true);
  const ayarlar = await menuyuAc({ ...secenekler, ekran: 'ayarlar' });
  for (const ad of ['sonOn', 'taramaGecmisi', 'yanlisRaf', 'eksikRaf', 'sktRaf', 'kalanRaf', 'rafYuzde', 'kalanSure',
    'calisan', 'gunluk', 'excel', 'pdf', 'kurtarma', 'otomatikTaslak', 'analiz', 'geriBildirim',
    'solEl', 'yuksekKontrast', 'hizliSayim', 'stok', 'saglik', 'manuelKontrol']) {
    assert.match(ayarlar.icerik, new RegExp('data-raf-ek="' + ad + '"'));
  }
});
