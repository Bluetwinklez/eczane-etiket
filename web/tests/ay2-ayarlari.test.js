const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { ayarYaz } = require('../server/db');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

test('e-Arşiv boş veya bozuk KDV ile ayarı değiştirmez, sıfır geçerlidir', async () => {
  const url = '/api/e-arsiv/ayarlar';
  assert.equal((await admin.put(url, { kdv: { ilac: 7 } })).status, 200);
  for (const ilac of ['', ' ', null, false, [], -1]) {
    assert.equal((await admin.put(url, { kdv: { ilac } })).status, 400, JSON.stringify(ilac));
    assert.equal((await admin.get(url)).data.kdv.ilac, 7);
  }
  assert.equal((await admin.put(url, { kdv: { ilac: '0' } })).data.kdv.ilac, 0);
});

test('gün sonu geçersiz etkinleştirmeyi kaydetmez', async () => {
  const url = '/api/gun-sonu/ayar';
  for (const girdi of [{ aktif: true }, { aktif: 'false', adres: 'test@example.test' }, { adres: ['test@example.test'] }]) {
    assert.equal((await admin.put(url, girdi)).status, 400);
    const ayar = (await admin.get(url)).data;
    assert.deepEqual([ayar.aktif, ayar.adres], [false, '']);
  }
  assert.equal((await admin.put(url, { aktif: true, adres: 'test@example.test' })).status, 200);
  assert.equal((await admin.put(url, { adres: '' })).status, 400);
  assert.equal((await admin.get(url)).data.adres, 'test@example.test');
});

test('İTS bildirim anahtarları yalnız boolean kabul eder', async () => {
  const url = '/api/kamu/its/ayar';
  assert.equal((await admin.put(url, { bildirimler: { satis: false } })).status, 200);
  for (const bildirimler of [null, [], 'false', { satis: 'false' }, { satis: 0 }]) {
    assert.equal((await admin.put(url, { bildirimler })).status, 400);
  }
  assert.equal(require('../server/kamu/its').ayarlar(1).bildirimler.satis, false);
});

test('yerel yedek etkin ayarı ve denetim sınırları, bulut sınırıyla uyumlu', async (t) => {
  const ortam = process.env.ECZANEM_YEDEK_SAKLA;
  const otomatik = process.env.ECZANEM_OTOMATIK_YEDEK;
  t.after(() => {
    if (ortam === undefined) delete process.env.ECZANEM_YEDEK_SAKLA;
    else process.env.ECZANEM_YEDEK_SAKLA = ortam;
    if (otomatik === undefined) delete process.env.ECZANEM_OTOMATIK_YEDEK;
    else process.env.ECZANEM_OTOMATIK_YEDEK = otomatik;
  });
  process.env.ECZANEM_OTOMATIK_YEDEK = '0';
  const url = '/api/yedekleme/otomatik/ayar';
  for (const değer of ['-1', '2.5', '3651', ' 42 ']) {
    process.env.ECZANEM_YEDEK_SAKLA = değer;
    const r = await admin.get(url);
    assert.equal(r.status, 200);
    assert.deepEqual([r.data.aktif, r.data.sakla], [false, değer.trim() === '42' ? 42 : 14]);
    assert.ok(r.data.klasor);
  }
  assert.equal((await admin.put('/api/yedekleme/bulut', { sakla: true })).status, 400);
  assert.equal((await admin.put('/api/yedekleme/bulut', { sakla: 3650 })).data.sakla, 3650);
  assert.equal((await admin.put('/api/yedekleme/bulut', { sakla: 3651 })).status, 400);
  const { AYARLAR } = require('../server/ayarDenetimi');
  assert.equal(AYARLAR.ECZAM_DEPO_AYAR_ANAHTARI.denet('x'.repeat(31)), false);
  assert.equal(AYARLAR.ECZAM_DEPO_AYAR_ANAHTARI.denet('x'.repeat(32)), true);
});

test('depo anahtarında kenar boşlukları uzunluk denetimini aşmaz', (t) => {
  const eski = process.env.ECZAM_DEPO_AYAR_ANAHTARI;
  t.after(() => {
    if (eski === undefined) delete process.env.ECZAM_DEPO_AYAR_ANAHTARI;
    else process.env.ECZAM_DEPO_AYAR_ANAHTARI = eski;
  });
  process.env.ECZAM_DEPO_AYAR_ANAHTARI = ' ' + 'x'.repeat(31);
  const { ayarla } = require('../server/depolar');
  assert.throws(() => ayarla(1, { tur: 'eposta', kimlik: { ornek: 'ECZAM_DEPO_KIMLIK_ORNEK' } }), /şifreleme anahtarı/);
});

test('ÖKC eski canlı kaydı servis yokken etkin görünmez; deneme seçilebilir', async () => {
  const url = '/api/okc/ayar';
  ayarYaz('okc:1', JSON.stringify({ mod: 'canli', servis: 'eski', terminal: 'ESKI' }));
  const d = (await admin.get(url)).data;
  assert.deepEqual([d.mod, d.servisler, d.canli_destekleniyor], ['kapali', [], false]);
  assert.match(d.canli_mesaj, /henüz desteklenmiyor/);
  assert.equal((await admin.put(url, { mod: 'canli', servis: 'eski', terminal: 'ESKI' })).status, 400);
  assert.equal((await admin.put(url, { mod: 'deneme' })).data.mod, 'deneme');
});

test('eski renk anahtarının tanımı kaldırıldı', () => {
  const kaynak = readFileSync(require.resolve('../public/js/sistemAraclari.js'), 'utf8');
  assert.equal(kaynak.includes('eczanem-renk'), false);
});

test('depoda servis yokken canlı bağlantı sunulmaz ve deneme kayıt oluşturmaz', async () => {
  const url = '/api/faturalar/depo/1';
  ayarYaz('depo-fatura:1:1', JSON.stringify({ mod: 'canli', servis: 'eski' }));
  const d = (await admin.get(url)).data;
  assert.deepEqual([d.mod, d.servisler, d.canli_hazir], ['kapali', [], false]);
  assert.equal((await admin.put(url, { mod: 'deneme' })).status, 200);
  const { yerelGun } = require('../server/zaman');
  const tarih = yerelGun();
  const onizleme = (await admin.post(url + '/cek', { baslangic: tarih, bitis: tarih })).data;
  assert.equal(onizleme.onizleme, true);
  assert.deepEqual(onizleme.eklenen, []);
});

test('JSON yedek dönem kilidi ve belge tercihini geri yükler', () => {
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  const { ayarOku } = require('../server/db');
  ayarYaz('donem_kilidi', '2026-01-31');
  ayarYaz('yedek_belgeler_dahil', '0');
  const yedek = yedekVerisi();
  assert.equal(yedek.ayarlar.donem_kilidi, '2026-01-31');
  assert.equal(yedek.ayarlar.yedek_belgeler_dahil, '0');
  ayarYaz('donem_kilidi', '');
  ayarYaz('yedek_belgeler_dahil', '1');
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.equal(ayarOku('donem_kilidi'), '2026-01-31');
  assert.equal(ayarOku('yedek_belgeler_dahil'), '0');
});

test('yedek bağlantı tercihlerini taşır ve parolaları dışarı çıkarmaz', () => {
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  const { ayarOku } = require('../server/db');
  ayarYaz('bulut_yedek', JSON.stringify({ aktif: true, klasor: 'makineye-ozel', sifre: 'sahte-parola', sakla: 40 }));
  ayarYaz('gun_sonu_eposta', JSON.stringify({ aktif: true, adres: 'b@example.test', saat: '18:00' }));
  ayarYaz('kamu:medula:1', JSON.stringify({ mod: 'canli', eczane_kodu: '123', otomatik: true, sifre: 'sahte-parola' }));
  ayarYaz('kamu:its:1', JSON.stringify({ mod: 'deneme', gln: '1234567890123', bildirimler: { satis: false } }));
  const yedek = yedekVerisi();
  assert.deepEqual(JSON.parse(yedek.ayarlar.bulut_yedek), { sakla: 40 });
  assert.deepEqual(JSON.parse(yedek.ayarlar.gun_sonu_eposta), { aktif: false, adres: 'b@example.test', saat: '18:00' });
  assert.deepEqual(JSON.parse(yedek.ayarlar['kamu:medula:1']), { mod: 'kapali', eczane_kodu: '123', otomatik: true });
  assert.equal(JSON.parse(yedek.ayarlar['kamu:its:1']).bildirimler.satis, false);
  assert.equal(JSON.stringify(yedek.ayarlar).includes('sahte-parola'), false);
  ayarYaz('bulut_yedek', JSON.stringify({ aktif: false, klasor: 'yerel', sifre: 'yerel-sifre', sakla: 2 }));
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.deepEqual(JSON.parse(ayarOku('bulut_yedek')), { aktif: false, klasor: 'yerel', sifre: 'yerel-sifre', sakla: 40 });
  assert.equal(JSON.parse(ayarOku('kamu:medula:1')).mod, 'kapali');
});

test('HTTPS ortam değişkeni panelden uygulanamayacak seçimi reddeder', async (t) => {
  const eski = process.env.ECZAM_HTTP_YONLENDIR;
  t.after(() => {
    if (eski === undefined) delete process.env.ECZAM_HTTP_YONLENDIR;
    else process.env.ECZAM_HTTP_YONLENDIR = eski;
  });
  process.env.ECZAM_HTTP_YONLENDIR = '0';
  const r = await admin.put('/api/sistem/https', { yonlendirme: 'hepsi' });
  assert.match(r.data.error ?? '', /ECZAM_HTTP_YONLENDIR/);
  assert.equal(r.status, 409);
});

test('hızlı tema düğmesi kayıtlı sistem tercihini değiştirmez', () => {
  const kaynak = readFileSync(require.resolve('../public/js/ui.js'), 'utf8');
  const depo = new Map([['eczanem-tema', 'sistem']]);
  const kok = new Map();
  const ctx = {
    window: {},
    WebDil: { t: String },
    localStorage: { getItem: (k) => depo.get(k), setItem: (k, v) => depo.set(k, v) },
    document: { documentElement: {
      getAttribute: (k) => kok.get(k), setAttribute: (k, v) => kok.set(k, v), removeAttribute: (k) => kok.delete(k)
    } }
  };
  const ui = vm.runInNewContext(kaynak + '\nUI;', ctx);
  assert.equal(ui.temaDegistir(), true);
  assert.equal(kok.get('data-theme'), 'dark');
  assert.equal(depo.get('eczanem-tema'), 'sistem');
  depo.set('eczanem-tema', 'dark');
  assert.equal(ui.temaDegistir(), false);
  assert.equal(depo.get('eczanem-tema'), 'light');
});

test('ayar formları boş sayı alanlarını sunucudan gizlemez', () => {
  const k = readFileSync(require.resolve('../public/js/views/kullanicilar.js'), 'utf8');
  const e = readFileSync(require.resolve('../public/js/views/eArsiv.js'), 'utf8');
  assert.match(k, /kasiyer_indirim_limiti: e\.target\.kasiyer_indirim_limiti\.value/);
  assert.match(e, /kdv\[t\] = v\['kdv_' \+ t\]/);
});

test('depo fatura ekranında canlı seçenek sadece servisle eklenir', async () => {
  const kaynak = readFileSync(require.resolve('../public/js/views/faturalar.js'), 'utf8');
  const kod = kaynak.slice(kaynak.indexOf('  async function depodanFaturaAc'), kaynak.indexOf('  // ---- Fatura goruntuleyici'));
  const uygulama = readFileSync(require.resolve('../public/js/app.js'), 'utf8');
  const sayfaKodu = uygulama.slice(uygulama.indexOf('const SAKLI_SAYFALAR'), uygulama.indexOf('async function rotayiRenderEt'));
  const secenekler = new Map();
  const f = {
    depo: { value: '', addEventListener: (_, cb) => { f.degistir = cb; } },
    mod: { add: (o) => secenekler.set(o.value, o), querySelector: () => secenekler.has('canli') ? { remove: () => secenekler.delete('canli') } : null },
    servis: {}, addEventListener() {}
  };
  const bilgi = {};
  const alan = { '#fa-depo-son': {}, '[data-canli]': bilgi, '[data-servis]': {}, '[data-ayar]': { addEventListener() {} }, '[data-kapat]': { addEventListener() {} } };
  let html;
  let durum = { mod: 'kapali', servisler: [] };
  const ctx = {
    Api: { get: async (adres) => adres === '/api/tedarikciler' ? [{ id: 1, firma_adi: 'Deneme' }] : durum },
    UI: { esc: String, openModal: (metin) => { html = metin; return { querySelector: (s) => s === 'form' ? f : alan[s] }; }, toast: assert.fail, kilitli: (f) => f },
    document: { activeElement: null },
    WebDil: { t: String }, ayBasi: () => '2026-01-01', bugun: () => '2026-01-01',
    Option: class { constructor(_, value) { this.value = value; } }
  };
  const ac = vm.runInNewContext(`${sayfaKodu}\n${kod}\ndepodanFaturaAc;`, ctx);
  const kok = { isConnected: true };
  await ac(kok, { kok, kullanici: { rol: 'admin' } });
  assert.equal(html.includes('<option value="canli">'), false);
  assert.match(html, /henüz desteklenmiyor/);
  f.depo.value = '1';
  await f.degistir();
  assert.equal(bilgi.hidden, false);
  assert.equal(f.servis.disabled, true);
  assert.equal(secenekler.has('canli'), false);
  durum = { mod: 'deneme', servisler: ['onayli'] };
  await f.degistir();
  assert.equal(bilgi.hidden, true);
  assert.equal(secenekler.has('canli'), true);
});

test('web etiket boyutu sonraki pencerede korunur', async () => {
  const kaynak = readFileSync(require.resolve('../public/js/views/kullanimEtiketleri.js'), 'utf8');
  const depo = new Map();
  let secim;
  let dinle;
  const ctx = {
    window: { KullanimEtiketi: { kullanimMetni: String } },
    Api: { get: async () => ({ kalemler: [], tarih: '2026-01-01 12:00' }) },
    WebDil: { t: String },
    localStorage: { getItem: (k) => depo.get(k), setItem: (k, v) => depo.set(k, v) },
    UI: { esc: String, kilitli: (f) => f, openModal: () => {
      secim = { value: 'a4' };
      return {
        querySelector: (s) => s === '#ke-boyut' ? secim : { addEventListener() {} },
        querySelectorAll: () => [],
        addEventListener: (ad, cb) => { if (ad === 'change') dinle = cb; }
      };
    } }
  };
  vm.runInNewContext(kaynak, ctx);
  await ctx.window.KullanimEtiketleriAc(1);
  assert.equal(secim.value, 'a4');
  secim.value = 'termal';
  dinle({ target: Object.assign(secim, { classList: { contains: () => false } }) });
  await ctx.window.KullanimEtiketleriAc(1);
  assert.equal(secim.value, 'termal');
});
