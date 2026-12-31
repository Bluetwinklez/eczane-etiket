// Para–stok mutabakatı, rastgele faturalar. Tohum yazdırılır; kırılan koşu MUTABAKAT_TOHUM=<tohum> ile aynen yinelenir.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./mutabakatOrtam');
const { app, urun, tedarikci, belge, etki, adim, kaydet, tamam, elle, onayla, xml, stogaAl, geriAl } = M;

const TOHUM = Number(process.env.MUTABAKAT_TOHUM) || (Date.now() % 1_000_000_000);
const ADET = Number(process.env.MUTABAKAT_ADET) || 200;
let durum = TOHUM >>> 0;
function rastgele(n) {
  durum = (durum + 0x6d2b79f5) >>> 0;
  let t = Math.imul(durum ^ (durum >>> 15), 1 | durum);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
}
const sec = (d) => d[rastgele(d.length)];
const eksi = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, -v]));

test.before(M.kur);
test.after(M.kapat);

test(`rastgele ${ADET} fatura her yoldan tutar (MUTABAKAT_TOHUM=${TOHUM})`, async (t) => {
  t.diagnostic(`MUTABAKAT_TOHUM=${TOHUM}`);
  const urunler = Array.from({ length: 25 }, () => urun(rastgele(2) ? 0 : 1 + rastgele(80)));
  const depolar = Array.from({ length: 6 }, () => tedarikci().id);
  const tutarlar = new Map();
  for (let i = 1; i <= ADET; i++) {
    app.locals.apiSinirlayici.sifirla();
    const satirlar = Array.from({ length: 1 + rastgele(4) }, () => {
      const hane = sec([0, 2, 2, 4, 6]);
      const partili = rastgele(2);
      return {
        u: sec(urunler), miktar: 1 + rastgele(sec([3, 12, 60])), mf: rastgele(3) ? 0 : 1 + rastgele(4),
        fiyat: `${1 + rastgele(sec([5, 90, 900]))}${hane ? `.${String(rastgele(10 ** hane)).padStart(hane, '0')}` : ''}`,
        iskonto: sec([undefined, undefined, '3.23', '5', '12.5', '33.33']), kdv: sec([0, 1, 10, 20]),
        ...(partili ? { parti: `R-${rastgele(4)}`, skt: sec(['2029-01-31', '2029-06-30']) } : {})
      };
    });
    const depo = sec(depolar);
    let b = belge(depo, satirlar);
    // Aynı depoya aynı gün aynı tutarda ikinci fatura "mükerrer olabilir" diye haklı olarak durdurulur; tesadüfen çıkarsa başka güne yazılır
    const kimlik = `${depo}|${b.toplam}`;
    tutarlar.set(kimlik, (tutarlar.get(kimlik) || 0) + 1);
    if (tutarlar.get(kimlik) > 1) b = { ...b, tarih: `2026-11-${String(tutarlar.get(kimlik)).padStart(2, '0')}` };
    const yol = sec(['xml', 'onay', 'stoga-al']);
    const ad = `tohum ${TOHUM}, ${i}. fatura (${yol}) ${JSON.stringify(satirlar)}`;
    let id;
    if (yol === 'xml') {
      // Alış fiyatı değişen ürün varsa otomatik stok bekler: o zaman hiçbir şey yazılmamış olmalı, onay hepsini birlikte yazar
      const once = M.anlik();
      const r = tamam(await xml(b, true), 201);
      id = r.id;
      if (r.mal_kabul_id) assert.deepEqual(M.fark(once, M.anlik()), etki(b), ad);
      else {
        assert.equal(r.stok_bekleme_nedeni, 'Alış fiyatı değişen ürün var', ad);
        kaydet(id, b, 'yok');
        M.denetle(`${ad}: bekliyor`, [id]);
        assert.deepEqual(M.fark(once, M.anlik()), M.HIC, ad);
        await adim(`${ad}: onay`, async () => assert.ok(tamam(await onayla(id, { otomatik_stok: true, tedarikci_sor: true })).mal_kabul_id, ad), () => etki(b), []);
      }
    } else {
      id = await elle(b);
      if (yol === 'onay') await adim(ad, async () => assert.ok(tamam(await onayla(id, { otomatik_stok: true, tedarikci_sor: true })).mal_kabul_id, ad), () => etki(b), []);
      else {
        tamam(await onayla(id));
        await adim(ad, async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }), []);
      }
    }
    kaydet(id, b, 'stokta');
    M.denetle(ad, [id]);
    if (!rastgele(3)) {
      const once = M.anlik();
      kaydet(id, b, 'yok');
      tamam(await geriAl(id));
      const f = M.fark(once, M.anlik());
      const e = etki(b);
      assert.deepEqual({ ...f, alis: {} }, { stok: eksi(e.stok), parti: eksi(e.parti), cari: eksi(e.cari), alis: {} }, `${ad}: geri alma`);
      if (yol !== 'stoga-al') assert.deepEqual(f.alis, {}, `${ad}: geri almada fiyat`);
      M.denetle(ad, [id]);
      if (rastgele(2)) {
        kaydet(id, b, 'stokta');
        await adim(`${ad}: yeniden`, async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }), [id]);
      }
    }
    if (i % 50 === 0) M.denetle(`${i}. faturadan sonra hepsi`);
  }
  M.denetle('sonunda hepsi');
});
