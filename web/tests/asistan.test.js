const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { mesajlariHazirla } = require('../server/asistan');

// Gercek API cagrilmaz: tool runner sahte istemciyle taklit edilir
function sahteIstemci(davranis) {
  const cagrilar = [];
  return {
    cagrilar,
    beta: {
      messages: {
        toolRunner: async (params) => {
          cagrilar.push(params);
          return davranis(params);
        }
      }
    }
  };
}
const arac = (params, ad) => params.tools.find((t) => t.name === ad);

test('asistan: anahtar yoksa kapali, varsa acik gorunur', async () => {
  const s = await sunucuBaslat();
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    assert.equal((await c.get('/api/asistan/durum')).data.etkin, false);
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'merhaba' }] });
    assert.equal(r.status, 503);
    assert.equal(r.data.kapali, true);
    process.env.ANTHROPIC_API_KEY = 'test-anahtar';
    assert.equal((await c.get('/api/asistan/durum')).data.etkin, true);
  } finally {
    await s.kapat();
  }
});

test('asistan: giris yapmadan kullanilamaz', async () => {
  const s = await sunucuBaslat();
  try {
    const r = await fetch(s.base + '/api/asistan/durum');
    assert.equal(r.status, 401);
  } finally {
    await s.kapat();
  }
});

test('asistan: eski sohbet yerel ürün kartı ve yalnız güvenli stok özeti döner', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  const sahte = sahteIstemci(async (params) => {
    assert.deepEqual(params.tools.map(t => t.name), ['rapor_ozet']);
    assert.deepEqual(params.messages, [{ role: 'user', content: 'Stok özetini hazırla.' }]);
    assert.doesNotMatch(JSON.stringify(params), /TOKEN_SENTETIK/);
    const rapor = JSON.parse(await arac(params, 'rapor_ozet').run({})).guvenilmeyen_veri;
    assert.ok(Object.hasOwn(rapor, 'toplam'));
    assert.ok(Object.hasOwn(rapor, 'kritik_stok'));
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Stok özeti.' }] };
  });
  app.locals.asistanIstemcisi = sahte;
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', {
      pencere: false, mesajlar: [{ rol: 'kullanici', metin: 'Ürün ara: Parol' }]
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.yanit, /Parol/i);
    assert.ok(r.data.urunler.length >= 1 && r.data.urunler.length <= 3);
    assert.deepEqual(Object.keys(r.data.urunler[0]).sort(), ['ad', 'gorsel_surum', 'id', 'receteli', 'satis_fiyati', 'stok']);
    assert.equal(sahte.cagrilar.length, 0);
    const rapor = await c.post('/api/asistan', { mesajlar: [
      { rol: 'kullanici', metin: 'TOKEN_SENTETIK' }, { rol: 'asistan', metin: 'TOKEN_SENTETIK' },
      { rol: 'kullanici', metin: 'Stok durumu' }
    ] });
    assert.equal(rapor.status, 200);
    assert.deepEqual(rapor.data, { yanit: 'Stok özeti.', urunler: [] });
    assert.equal(sahte.cagrilar.length, 1);
    const p = sahte.cagrilar[0];
    assert.equal(p.model, 'claude-opus-5-5');
    assert.equal(p.fallbacks, 'default');
    assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
    const kayit = await c.get('/api/islem-kayitlari?limit=50');
    if (kayit.status === 200) assert.doesNotMatch(JSON.stringify(kayit.data), /TOKEN_SENTETIK/);
  } finally {
    delete app.locals.asistanIstemcisi;
    await s.kapat();
  }
});

test('asistan: reddedilen istek kibar yanit verir', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = sahteIstemci(async () => ({ stop_reason: 'refusal', content: [] }));
  try {
    const c = await girisliIstemci(s.base, 'kasiyer');
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }] });
    assert.equal(r.status, 200);
    assert.match(r.data.yanit, /yanıt veremiyorum/);
  } finally {
    delete app.locals.asistanIstemcisi;
    await s.kapat();
  }
});

test('asistan: gecersiz gecmis 400, asiri kullanim 429', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = sahteIstemci(async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'tamam' }] }));
  try {
    const c = await girisliIstemci(s.base, 'admin');
    assert.equal((await c.post('/api/asistan', { mesajlar: 'x' })).status, 400);
    assert.equal((await c.post('/api/asistan', { mesajlar: [{ rol: 'asistan', metin: 'a' }] })).status, 400);
    let son;
    for (let i = 0; i < 21; i++) son = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'soru ' + i }] });
    assert.equal(son.status, 429);
  } finally {
    delete app.locals.asistanIstemcisi;
    await s.kapat();
  }
});

test('asistan: mesaj gecmisi kirpilir ve temizlenir', () => {
  const uzun = Array.from({ length: 30 }, (_, i) => ({ rol: i % 2 ? 'asistan' : 'kullanici', metin: 'm' + i }));
  uzun.push({ rol: 'kullanici', metin: 'x'.repeat(5000) });
  const m = mesajlariHazirla(uzun);
  assert.ok(m.length <= 20);
  assert.equal(m[0].role, 'user');
  assert.equal(m[m.length - 1].content.length, 2000);
  assert.equal(mesajlariHazirla([{ rol: 'sistem', metin: 'x' }]), null);
});

test('asistan: kasiyer kâr görmez, eczacı görür (güvenli satış özeti)', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  const sonuclar = [];
  app.locals.asistanIstemcisi = sahteIstemci(async (params) => {
    assert.deepEqual(params.tools.map(t => t.name), ['rapor_ozet']);
    sonuclar.push(JSON.parse(await arac(params, 'rapor_ozet').run({})).guvenilmeyen_veri);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'tamam' }] };
  });
  try {
    for (const rol of ['kasiyer', 'eczaci']) {
      const c = await girisliIstemci(s.base, rol);
      assert.equal((await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'Satış özeti' }] })).status, 200);
    }
    assert.equal(sonuclar.length, 2);
    assert.ok(!Object.hasOwn(sonuclar[0], 'tahmini_kar'));
    assert.ok(Object.hasOwn(sonuclar[1], 'tahmini_kar'));
    assert.ok(sonuclar.every(r => !Object.hasOwn(r, 'en_cok_satanlar')));
  } finally {
    delete app.locals.asistanIstemcisi;
    await s.kapat();
  }
});

test('oneriler: kasiyer yanıtında kâr, sermaye ve zarar yok', async () => {
  const s = await sunucuBaslat();
  try {
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const metin = JSON.stringify((await kasiyer.get('/api/oneriler')).data);
    for (const alan of ['"kar"', 'bagli_sermaye', 'tahmini_zarar', 'olası zarar', 'bağlı sermaye']) assert.ok(!metin.includes(alan), alan);
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    assert.ok(JSON.stringify((await eczaci.get('/api/oneriler')).data).includes('"kar"'));
  } finally {
    await s.kapat();
  }
});

test('asistan: yazilan TC, telefon, e-posta, IBAN ve kayitli musteri adi saglayiciya gitmez', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  const sahte = sahteIstemci(async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Genel bilgi verebilirim.' }] }));
  app.locals.asistanIstemcisi = sahte;
  try {
    const { db } = require('../server/db');
    db.prepare("INSERT INTO musteriler (ad_soyad, telefon) VALUES ('Gizli Hastaoğlu', '05329998877')").run();
    const c = await girisliIstemci(s.base, 'kasiyer');
    const soru =
      "GİZLİ HASTAOĞLU'nun TC'si 10000000146, tel 0532 999 88 77, e-posta gizli@ornek.com, " +
      'IBAN TR12 0006 1005 1978 6457 8413 26. Parol 8699504010012 ile birlikte alınır mı?';
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: soru }] });
    assert.equal(r.status, 200);
    // Kişi araması artık bu bilgisayarda yanıtlanır; dış hizmete yine hiçbir şey gitmez.
    assert.match(r.data.yanit, /Gizlilik|bu bilgisayarda kaldı/);
    assert.equal(sahte.cagrilar.length, 0);
    const rapor = await c.post('/api/asistan', { pencere: false, mesajlar: [
      { rol: 'kullanici', metin: soru + ' TOKEN_SENTETIK Zornek Deneksoy' },
      { rol: 'asistan', metin: r.data.yanit },
      { rol: 'kullanici', metin: 'Stok durumu' }
    ] });
    assert.equal(rapor.status, 200);
    assert.equal(sahte.cagrilar.length, 1);
    assert.deepEqual(sahte.cagrilar[0].messages, [{ role: 'user', content: 'Stok özetini hazırla.' }]);
  } finally {
    delete app.locals.asistanIstemcisi;
    await s.kapat();
  }
});

test('kisisel veri gizleme: barkod, tarih ve fiyat bozulmaz; yalnizca tam ad eslesir', () => {
  const { metniGizle } = require('../server/kisiselVeriMaske');
  const adlar = new Map([['ali', [['ali', 'veli']]]]);
  assert.equal(metniGizle('Barkod 8699504010012, SKT 2026-12-07, fiyat 1.234,50 ₺, 30 tablet', adlar), 'Barkod 8699504010012, SKT 2026-12-07, fiyat 1.234,50 ₺, 30 tablet');
  assert.equal(metniGizle('Ali Velioğlu geldi, Ali Veli gitti. Ali kaldı.', adlar), 'Ali Velioğlu geldi, [HASTA] gitti. Ali kaldı.');
  assert.equal(metniGizle('Ara: +90 (212) 555-12-12 veya 05321234567', adlar), 'Ara: [TELEFON] veya [TELEFON]');
});
