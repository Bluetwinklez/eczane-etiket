// Kullanicidan gelen deger nesne anahtari olarak kullanilirken "toString", "constructor", "__proto__" gibi
// Object.prototype adlari gecerli sayilmamali: 500 hatasi ya da NaN/garip kayit uretmemeli.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

const ADLAR = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf'];

test('hasta takibi olcum tipi, ITS hareket tipi ve hasta maliyeti turu prototip adlarini reddeder', async () => {
  for (const ad of ADLAR) {
    assert.equal((await admin.post('/api/takip/olcumler', { tip: ad, musteri_id: 1, deger1: 5 })).status, 400, `takip ${ad}`);
    assert.equal((await admin.get('/api/its/hareketler?tip=' + ad)).status, 400, `its ${ad}`);
    const m = await admin.get('/api/ilac-bilgi/1/hasta-maliyet?hasta=' + ad);
    assert.ok([400, 409].includes(m.status), `hasta-maliyet ${ad}: ${m.status}`);
  }
});

test('tum POST/PUT govdelerinde ve GET sorgularinda prototip adlari 500 uretmez', async () => {
  const fs = require('fs');
  const path = require('path');
  const app = fs.readFileSync(path.join(__dirname, '..', 'server', 'app.js'), 'utf8');
  const bolumler = [...app.matchAll(/app\.use\('\/api\/([a-z-]+)'[^\n]*require\('\.\/routes\/([a-zA-Z]+)'\)/g)].map((m) => [m[1], m[2]]);
  for (const [, ad, dosya] of app.matchAll(/const ([a-zA-Z]+)Routes = require\('\.\/routes\/([a-zA-Z]+)'\)/g)) {
    const m = app.match(new RegExp("app\\.use\\('/api/([a-z-]+)'[^\\n]*\\b" + ad + 'Routes\\)'));
    if (m) bolumler.push([m[1], dosya]);
  }
  // Oturumu bozan, veri silen ya da dis servise (SGK, TITCK, depo, e-posta, SMS, Medula/ITS, yazar kasa) baglanan adresler
  // taranmaz: test internete cikmamali (CI'da gercek SGK sunucusuna istek gidip 502 donuyordu)
  const ATLA = /sifre|cikis|yedek|geri-yukle|sifirla|guncelleme|logout|oturum|2fa|iki-adim|kurulum|demo|asistan|urun-rehberi|faturalar|\/indir|eposta|depo-gonder|fiyat-stok|sms-test|esitle|its\/gonder|its\/tekrar|gun-sonu\/gonder|okc\/satis/;
  const hatalar = [];
  for (const [on, dosya] of bolumler) {
    let src;
    try { src = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', dosya + '.js'), 'utf8'); } catch { continue; }
    const alanlar = new Set();
    for (const m of src.matchAll(/req\.(?:body|query)\.([a-zA-Z_]+)/g)) alanlar.add(m[1]);
    for (const m of src.matchAll(/router\.(get|post|put)\('([^']+)'/g)) {
      const url = '/api/' + on + (m[2] === '/' ? '' : m[2].replace(/:[a-zA-Z_]+/g, '1'));
      if (ATLA.test(url)) continue;
      for (const ad of ADLAR) {
        const govde = Object.fromEntries([...alanlar].map((a) => [a, ad]));
        const r = m[1] === 'get'
          ? await admin.get(url + '?' + [...alanlar].map((a) => `${a}=${ad}`).join('&'))
          : await admin[m[1]](url, govde);
        // 500 = sunucudaki yakalanmamis hata; 502/503 dis servis yanitidir
        if (r.status === 500) hatalar.push(`${m[1]} ${url} ${ad} -> ${r.status}`);
      }
    }
  }
  assert.deepEqual(hatalar, []);
});
