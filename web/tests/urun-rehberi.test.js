const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { normalize, ORNEKLER } = require('../server/urunRehberi');

test('ornek urunlerde rehber hazir gelir, katalog eslesmesi ve temel bilgiler doner', async () => {
  const s = await sunucuBaslat();
  try {
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ilaclar = (await kasiyer.get('/api/ilaclar')).data;
    const voltaren = ilaclar.find((i) => i.ad === 'Voltaren Emulgel 50g');
    const r = (await kasiyer.get(`/api/urun-rehberi/${voltaren.id}`)).data;
    assert.equal(r.kaynak, 'ornek');
    assert.match(r.rehber.ozet, /diklofenak/i);
    assert.ok(r.rehber.kullanim.length >= 2);
    assert.ok(Array.isArray(r.rehber.birlikte_onerilebilir[0].urunler));
    assert.equal(r.duzenleyebilir, false);
    assert.equal(r.bilgi.min_yas, 14);
    assert.equal((await kasiyer.get('/api/urun-rehberi/999999')).status, 404);
    assert.equal((await kasiyer.put(`/api/urun-rehberi/${voltaren.id}`, { ozet: 'x' })).status, 403);
  } finally {
    await s.kapat();
  }
});

test('yapay zekayla olusturma, tek uretim, yetki ve eczaci duzeltmesi', async () => {
  const s = await sunucuBaslat();
  let cagri = 0;
  app.locals.rehberUretici = async (ilac) => {
    cagri += 1;
    await new Promise((r) => setTimeout(r, 50));
    return { olusturan: 'anthropic', veri: { ...ORNEKLER['Parol 500mg 20 Tablet'], ozet: `${ilac.ad} özeti`, kullanim: ['<b>1 tablet</b>', '', 5] } };
  };
  try {
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const ilac = (await kasiyer.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Nurofen'));
    assert.equal((await kasiyer.get(`/api/urun-rehberi/${ilac.id}`)).data.rehber, null);

    delete process.env.ANTHROPIC_API_KEY;
    assert.equal((await kasiyer.post(`/api/urun-rehberi/${ilac.id}/olustur`)).status, 503);
    process.env.ANTHROPIC_API_KEY = 'test';
    const [a, b] = await Promise.all([kasiyer.post(`/api/urun-rehberi/${ilac.id}/olustur`), eczaci.post(`/api/urun-rehberi/${ilac.id}/olustur`)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(cagri, 1, 'ayni anda tek uretim');
    assert.equal(a.data.rehber.ozet, `${ilac.ad} özeti`);
    assert.deepEqual(a.data.rehber.kullanim, ['<b>1 tablet</b>'], 'bos ve metin olmayan maddeler atilir');
    assert.equal(a.data.kaynak, 'yapay-zeka');

    // Var olani kasiyer yenileyemez
    assert.equal((await kasiyer.post(`/api/urun-rehberi/${ilac.id}/olustur`)).status, 403);

    const d = await eczaci.put(`/api/urun-rehberi/${ilac.id}`, { ...a.data.rehber, ozet: 'Eczacı düzeltmesi', bilinmeyen: 'x' });
    assert.equal(d.status, 200);
    assert.equal(d.data.kaynak, 'eczaci');
    assert.equal(d.data.rehber.ozet, 'Eczacı düzeltmesi');
    assert.equal(d.data.rehber.bilinmeyen, undefined);
    assert.equal((await eczaci.put(`/api/urun-rehberi/${ilac.id}`, {})).status, 400);

    app.locals.rehberUretici = async () => {
      throw Object.assign(new Error('Bu ürün hakkında yeterli bilgi bulunamadı'), { kullanici: true });
    };
    const h = await eczaci.post(`/api/urun-rehberi/${ilac.id}/olustur`);
    assert.equal(h.status, 422);
    assert.equal((await eczaci.get(`/api/urun-rehberi/${ilac.id}`)).data.rehber.ozet, 'Eczacı düzeltmesi', 'hata eski bilgiyi silmez');
    assert.equal((await eczaci.del(`/api/urun-rehberi/${ilac.id}`)).status, 204);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.rehberUretici;
    await s.kapat();
  }
});

test('normalize sinirlari', () => {
  const r = normalize({ ozet: 'a'.repeat(5000), ne_icin: Array(40).fill('x'), sik_sorulan: [{ soru: 'S', cevap: '' }, { soru: 'S2', cevap: 'C2' }], birlikte_onerilebilir: [{ urun: '', neden: 'n' }] });
  assert.equal(r.ozet.length, 600);
  assert.equal(r.ne_icin.length, 12);
  assert.deepEqual(r.sik_sorulan, [{ soru: 'S2', cevap: 'C2' }]);
  assert.deepEqual(r.birlikte_onerilebilir, []);
});
