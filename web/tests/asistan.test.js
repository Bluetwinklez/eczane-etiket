const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { mesajlariHazirla, SISTEM } = require('../server/asistan');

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

test('asistan: araclarla stok sorusu yanitlanir, urun karti doner', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  const sahte = sahteIstemci(async (params) => {
    const urunler = JSON.parse(await arac(params, 'urun_ara').run({ sorgu: 'Parol' }));
    const ozet = JSON.parse(await arac(params, 'satis_ozeti').run({ gun: 7 }));
    const uyari = JSON.parse(await arac(params, 'stok_uyarilari').run({}));
    assert.ok(Array.isArray(urunler) && urunler.length > 0);
    assert.ok('ciro' in ozet && 'en_cok_satanlar' in ozet);
    assert.ok('bitmek_uzere' in uyari && 'gun_sonu' in uyari);
    // KVKK: arac sonuclarinda musteri kisisel verisi yok
    const hepsi = JSON.stringify([urunler, ozet, uyari]);
    for (const alan of ['ad_soyad', 'telefon', 'tc_no', 'musteri']) assert.ok(!hepsi.includes(alan), alan);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: `${urunler[0].ad} stokta ${urunler[0].stok} adet var.` }] };
  });
  app.locals.asistanIstemcisi = sahte;
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', {
      mesajlar: [
        { rol: 'asistan', metin: 'Size nasıl yardımcı olabilirim?' },
        { rol: 'kullanici', metin: 'Parol stokta var mı?' }
      ]
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.yanit, /Parol/);
    assert.equal(r.data.urunler.length, 1);
    assert.deepEqual(Object.keys(r.data.urunler[0]).sort(), ['ad', 'gorsel_surum', 'id', 'receteli', 'satis_fiyati', 'stok']);
    const p = sahte.cagrilar[0];
    assert.equal(p.model, 'claude-opus-5-5');
    assert.equal(p.fallbacks, 'default');
    assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(p.system[0].text, SISTEM);
    // Bastaki asistan mesaji atilir; ilk mesaj kullanicidan baslar
    assert.deepEqual(p.messages, [{ role: 'user', content: 'Parol stokta var mı?' }]);
    // Sohbet islem kaydina yazilmaz
    const kayit = await c.get('/api/islem-kayitlari?limit=50');
    if (kayit.status === 200) assert.ok(!JSON.stringify(kayit.data).includes('/api/asistan'));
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
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'x' }] });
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

test('asistan: kasiyer kâr ve maliyet görmez, eczacı görür (araç sonuçları rolüne göre süzülür)', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-anahtar';
  const s = await sunucuBaslat();
  const sonuclar = {};
  app.locals.asistanIstemcisi = sahteIstemci(async (params) => {
    const ozet = await arac(params, 'satis_ozeti').run({ gun: 30 });
    const uyari = await arac(params, 'stok_uyarilari').run({});
    sonuclar[params.messages[0].content] = { ozet, uyari, aciklama: arac(params, 'satis_ozeti').description };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'tamam' }] };
  });
  try {
    for (const rol of ['kasiyer', 'eczaci']) {
      const c = await girisliIstemci(s.base, rol);
      assert.equal((await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: rol }] })).status, 200);
    }
    const k = sonuclar.kasiyer;
    for (const alan of ['tahmini_kar', '"kar"', 'bagli_sermaye', 'tahmini_zarar', 'olası zarar', 'bağlı sermaye']) {
      assert.ok(!k.ozet.includes(alan) && !k.uyari.includes(alan), 'kasiyerde ' + alan);
    }
    assert.ok(!k.aciklama.includes('kâr'));
    const e = sonuclar.eczaci;
    assert.ok(e.ozet.includes('tahmini_kar') && e.uyari.includes('"kar"'));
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
    const giden = JSON.stringify(sahte.cagrilar[0].messages);
    for (const gizli of ['Gizli', 'GİZLİ', 'HASTAOĞLU', '10000000146', '999 88 77', 'gizli@ornek.com', 'TR12 0006']) {
      assert.ok(!giden.includes(gizli), `${gizli} gitmemeli: ${giden}`);
    }
    for (const yer of ["[HASTA]'nun", '[TC]', '[TELEFON]', '[E-POSTA]', '[IBAN]', 'Parol 8699504010012']) assert.ok(giden.includes(yer), yer);
    assert.match(sahte.cagrilar[0].system[0].text, /\[HASTA\]/, 'model yer tutuculari bilir');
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
