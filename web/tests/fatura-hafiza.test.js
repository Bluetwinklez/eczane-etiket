// Tedarikciye gore urun adi hafizasi: eczaci barkodla eslesmeyen bir fatura satirini katalogdaki urune elle baglayinca
// program ogrenir; ayni tedarikcinin sonraki faturalarinda ayni ad (ya da katalogda olmayan ayni barkod) kendiliginden baglanir.
// Baska tedarikcide baglanmaz; "Unut" ile baglanti kaldirilip hafizadan silinir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-hafiza-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const ORNEK = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
let sayac = 0;
function xml() {
  sayac += 1;
  return ORNEK.replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', `3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f8${String(sayac).padStart(3, '0')}`)
    .replace('DEP2026000012345', `HAF20260000${String(sayac).padStart(5, '0')}`);
}
async function xmlYukle(base, e) {
  const res = await fetch(base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: xml() });
  return { status: res.status, data: await res.json() };
}
const satir = (urun_adi) => ({ urun_adi, miktar: 2, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 2, tutar: 20 });

test('urun adi hafizasi: elle baglanan ad ayni tedarikcide kendiliginden baglanir, baska tedarikcide baglanmaz, unutulur', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const parol = (await e.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
    const elleFatura = async (tedarikci, vkn, adlar) => {
      const id = (await e.post('/api/faturalar/elle', {})).data.id;
      const r = await e.put(`/api/faturalar/${id}`, { tedarikci_ad: tedarikci, tedarikci_vkn: vkn, fatura_no: `H-${id}`, tarih: '2026-12-01', kalemler: adlar.map(satir) });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return id;
    };
    const kalemler = async (id) => (await e.get(`/api/faturalar/${id}`)).data.kalemler;

    // 1) Ilk fatura: depo kendi adini yaziyor, barkod yok -> bagli degil
    const ilk = await elleFatura('Hafıza Deposu A.Ş.', '1234567890', ['İYİ PAROL 500MG 20 TB (DEPO KODU 77)']);
    assert.equal((await kalemler(ilk))[0].ilac_id, null);
    // Eczaci tek tikla baglar -> ogrenilir
    assert.equal((await e.put(`/api/faturalar/${ilk}/kalem/1/ilac`, { ilac_id: parol.id })).status, 200);
    let k = (await kalemler(ilk))[0];
    assert.deepEqual([k.ilac_id, k.ilac_kaynak], [parol.id, 'elle']);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM fatura_urun_hafizasi WHERE tedarikci_anahtar = 'v:1234567890'").get().c, 1);

    // 2) Ayni VKN, ad buyuk/kucuk harf ve bosluk farkli (Turkce I/İ dahil) -> kendiliginden baglanir
    const ikinci = await elleFatura('HAFIZA DEPOSU', '1234567890', ['iyi parol  500mg 20 tb (depo kodu 77)', 'Bilinmeyen Ürün']);
    const ks = await kalemler(ikinci);
    assert.deepEqual([ks[0].ilac_id, ks[0].ilac_kaynak], [parol.id, 'hafiza']);
    assert.equal(ks[1].ilac_id, null, 'ogrenilmemis ad baglanmaz');
    // Kaydet (ekran hafizadan gelen satirin ilac_id'sini gondermez): baglanti kalir, kullanim sayisi artmaz
    const kullanimOnce = db.prepare("SELECT kullanim FROM fatura_urun_hafizasi WHERE tedarikci_anahtar = 'v:1234567890'").get().kullanim;
    assert.equal((await e.put(`/api/faturalar/${ikinci}`, { kalemler: ks.map((x) => ({ ...x, ilac_id: x.ilac_kaynak === 'hafiza' ? null : x.ilac_id })) })).status, 200);
    k = (await kalemler(ikinci))[0];
    assert.deepEqual([k.ilac_id, k.ilac_kaynak], [parol.id, 'hafiza']);
    assert.equal(db.prepare("SELECT kullanim FROM fatura_urun_hafizasi WHERE tedarikci_anahtar = 'v:1234567890'").get().kullanim, kullanimOnce);
    // Hafizadan baglanan satir kontrol listesinde "bagli" sayilir
    const katalog = (await e.get(`/api/faturalar/${ikinci}/kontrol`)).data.maddeler.find((m) => m.kod === 'katalog');
    assert.ok(katalog.detay.every((d) => !/^1\. satır/.test(d)), JSON.stringify(katalog.detay));

    // 3) Baska tedarikci (VKN farkli), ayni ad -> baglanmaz
    const baska = await elleFatura('Başka Depo', '9999999999', ['İYİ PAROL 500MG 20 TB (DEPO KODU 77)']);
    assert.equal((await kalemler(baska))[0].ilac_id, null);
    // VKN yoksa tedarikci adiyla calisir
    const vknsiz = await elleFatura('Mahalle Deposu', '', ['Özel Ad X']);
    assert.equal((await e.put(`/api/faturalar/${vknsiz}/kalem/1/ilac`, { ilac_id: parol.id })).status, 200);
    const vknsiz2 = await elleFatura('MAHALLE  DEPOSU', '', ['özel ad x']);
    assert.equal((await kalemler(vknsiz2))[0].ilac_kaynak, 'hafiza');

    // 4) e-Fatura: katalogda olmayan barkod (3. satir) elle baglanir; ayni depodan sonraki XML'de barkodla hatirlanir
    const x1 = await xmlYukle(s.base, e);
    assert.equal(x1.status, 201, JSON.stringify(x1.data));
    const yeni = (await kalemler(x1.data.id)).find((x) => x.barkod === '8690000009999');
    assert.equal(yeni.ilac_id, null);
    assert.equal((await e.put(`/api/faturalar/${x1.data.id}/kalem/${yeni.sira}/ilac`, { ilac_id: parol.id })).status, 200);
    const x2 = await xmlYukle(s.base, e);
    const yeni2 = (await kalemler(x2.data.id)).find((x) => x.barkod === '8690000009999');
    assert.deepEqual([yeni2.ilac_id, yeni2.ilac_kaynak], [parol.id, 'hafiza']);
    // Barkodu katalogda olan satir yine barkodla baglanir
    assert.ok((await kalemler(x2.data.id)).filter((x) => x.barkod !== '8690000009999').every((x) => x.ilac_kaynak === 'barkod'));
    // Stoga alma onizlemesi hafizadan gelen baglantiyi kullanir
    const on = (await e.get(`/api/faturalar/${x2.data.id}/mal-kabul-onizleme`)).data;
    assert.ok(on.satirlar.some((x) => x.barkod === '8690000009999' && x.ilac_id === parol.id));

    // 5) Unut: baglanti kaldirilir, hafizadan silinir; sonraki faturada baglanmaz
    assert.equal((await e.put(`/api/faturalar/${ikinci}/kalem/1/ilac`, { ilac_id: null })).status, 200);
    assert.equal((await kalemler(ikinci))[0].ilac_id, null);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM fatura_urun_hafizasi WHERE tedarikci_anahtar = 'v:1234567890'").get().c, 0);
    const ucuncu = await elleFatura('Hafıza Deposu A.Ş.', '1234567890', ['İYİ PAROL 500MG 20 TB (DEPO KODU 77)']);
    assert.equal((await kalemler(ucuncu))[0].ilac_id, null);

    // Kasiyer giremez
    const kas = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kas.put(`/api/faturalar/${ilk}/kalem/1/ilac`, { ilac_id: parol.id })).status, 403);
  } finally {
    await s.kapat();
  }
});
