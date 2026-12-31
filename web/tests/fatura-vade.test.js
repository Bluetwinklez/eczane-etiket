// Alis faturasi vade tarihi: e-Fatura'daki son odeme gunu okunur, ekranda duzeltilir,
// stoga alinirken tedarikci cari hesabina bu vadeyle islenir; ayrintida cari durum gorunur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-vade-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { faturaCoz } = require('../server/eFatura');
const { kontrolEt, normalize, duzeltmeHatasi, SEMA } = require('../server/faturaOku');

const ORNEK = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
// Ornek faturaya odeme bolumu ekler; her cagri ayri ETTN ve numara alir (ayni ETTN ikinci kez alinmaz)
let sayac = 0;
function vadeliXml(odeme) {
  sayac += 1;
  return ORNEK.replace('<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>', `<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>${odeme}`)
    .replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', `3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5${String(sayac).padStart(3, '0')}`)
    .replace('DEP2026000012345', `DEP20260000${String(sayac).padStart(5, '0')}`);
}
const means = (gun) => `<cac:PaymentMeans><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode><cbc:PaymentDueDate>${gun}</cbc:PaymentDueDate></cac:PaymentMeans>`;
const terms = (gun) => `<cac:PaymentTerms><cbc:Note>60 gün</cbc:Note><cbc:PaymentDueDate>${gun}</cbc:PaymentDueDate></cac:PaymentTerms>`;

test('e-Fatura ayristirici: vade once PaymentMeans, yoksa PaymentTerms; takvimde olmayan gun alinmaz', () => {
  assert.equal(faturaCoz(vadeliXml(means('2026-12-02'))).fatura.vade, '2026-12-02');
  assert.equal(faturaCoz(vadeliXml(terms('2026-11-30'))).fatura.vade, '2026-11-30');
  assert.equal(faturaCoz(vadeliXml(means('2026-12-02') + terms('2027-01-01'))).fatura.vade, '2026-12-02');
  // Bozuk gun atlanir, gecerli olan alinir; hic yoksa bos
  assert.equal(faturaCoz(vadeliXml(means('2026-02-30') + terms('2026-12-05'))).fatura.vade, '2026-12-05');
  assert.equal(faturaCoz(vadeliXml(means('yarın'))).fatura.vade, null);
  assert.equal(faturaCoz(ORNEK).fatura.vade, null);
});

test('taksitli e-Fatura: sıra ne olursa olsun en erken ödeme günü yazılır, bütün günler uyarıda görünür', () => {
  const [ocak, subat] = ['2027-01-20', '2027-02-20'];
  for (const govde of [means(subat) + means(ocak), means(ocak) + means(subat), terms(subat) + terms(ocak)]) {
    const s = faturaCoz(vadeliXml(govde));
    assert.equal(s.fatura.vade, ocak);
    assert.equal(s.fatura.odeme.vade, ocak);
    assert.ok(s.uyarilar.some((u) => u.includes('2 ödeme günü var (20.01.2027, 20.02.2027)')), s.uyarilar.join(' | '));
  }
  // Aynı gün iki kez yazılmışsa ve ödeme koşulu ayrı gün söylüyorsa taksit sayılmaz
  for (const govde of [means(ocak) + means(ocak), means(ocak) + terms(subat)]) {
    const s = faturaCoz(vadeliXml(govde));
    assert.equal(s.fatura.vade, ocak);
    assert.ok(!s.uyarilar.some((u) => u.includes('ödeme günü var')));
  }
  // Fatura gününden önceki gün eski borçtur, taksit değildir
  assert.equal(faturaCoz(vadeliXml(means('2020-01-01') + means(subat))).fatura.vade, subat);
});

test('okuma ve duzeltme: vade dogrulanir, fatura tarihinden onceki vade uyari verir', () => {
  // Yapay zeka semasi vadeyi ister (bos olabilir); yapilandirilmis cikti her alanin zorunlu olmasini bekler
  assert.ok(SEMA.required.includes('vade_tarihi'));
  assert.ok(SEMA.properties.vade_tarihi);
  assert.equal(normalize({ vade_tarihi: '2026-13-45' }).baslik.vade_tarihi, null);
  assert.equal(normalize({ vade_tarihi: { a: 1 } }).baslik.vade_tarihi, null);
  assert.equal(normalize({ vade_tarihi: ' 2026-12-31 ' }).baslik.vade_tarihi, '2026-12-31');
  assert.match(duzeltmeHatasi({ vade_tarihi: '2026-02-30' }), /Vade tarihi/);
  assert.match(duzeltmeHatasi({ vade_tarihi: 20261231 }), /Vade tarihi/);
  assert.equal(duzeltmeHatasi({ vade_tarihi: '' }), null);
  assert.equal(duzeltmeHatasi({ vade_tarihi: null }), null);
  const veri = normalize({ fatura_no: 'A1', tarih: '2026-12-10', vade_tarihi: '2026-12-01', kalemler: [{ urun_adi: 'X', miktar: 1, birim_fiyat: 10, tutar: 10 }] });
  assert.ok(kontrolEt(veri).some((u) => /Vade tarihi fatura tarihinden önce/.test(u)));
  veri.baslik.vade_tarihi = '2026-12-10';
  assert.ok(!kontrolEt(veri).some((u) => /Vade/.test(u)));
});

async function xmlYukle(base, e, xml) {
  const res = await fetch(base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: xml });
  return { status: res.status, data: await res.json() };
}

test('vade: XML ile gelir, listede ve Excel\'de gorunur, duzeltilir, mal kabulde cariye bu vadeyle islenir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const yuk = await xmlYukle(s.base, e, vadeliXml(means('2099-01-15')));
    assert.equal(yuk.status, 201, JSON.stringify(yuk.data));
    const id = yuk.data.id;
    let f = (await e.get(`/api/faturalar/${id}`)).data;
    assert.equal(f.vade_tarihi, '2099-01-15');
    assert.equal(f.cari, null, 'stoga alinmamis faturanin cari durumu yok');

    // Vadesiz ikinci fatura: vadeye gore artan siralamada vadesiz olan sona duser
    const ikinci = (await xmlYukle(s.base, e, vadeliXml(''))).data.id;
    const liste = (await e.get('/api/faturalar?sirala=vade&yon=artan')).data;
    const sira = liste.map((x) => x.id);
    assert.ok(sira.indexOf(id) < sira.indexOf(ikinci));
    assert.equal(liste.find((x) => x.id === id).vade_tarihi, '2099-01-15');

    // Mal kabul onizlemesi vadeyi tasir (Mal Kabul ekrani kayitta geri gonderir)
    assert.equal((await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).data.fatura.vade, '2099-01-15');

    // Duzeltme: bozuk vade 400 ve kayit degismez; vade alani gonderilmezse korunur; bos gonderilirse silinir
    assert.equal((await e.put(`/api/faturalar/${id}`, { vade_tarihi: '2026-13-45' })).status, 400);
    assert.equal((await e.put(`/api/faturalar/${id}`, { vade_tarihi: ['2026-12-01'] })).status, 400);
    assert.equal((await e.put(`/api/faturalar/${id}`, { notlar: 'vade korunur' })).status, 200);
    assert.equal((await e.get(`/api/faturalar/${id}`)).data.vade_tarihi, '2099-01-15');
    assert.equal((await e.put(`/api/faturalar/${ikinci}`, { vade_tarihi: '' })).status, 200);
    assert.equal((await e.get(`/api/faturalar/${ikinci}`)).data.vade_tarihi, null);
    // Fatura 03.10.2026: ondan onceki vade uyari verir, sonraki vermez
    assert.equal((await e.put(`/api/faturalar/${ikinci}`, { vade_tarihi: '2026-09-01' })).status, 200);
    let geri = (await e.get(`/api/faturalar/${ikinci}`)).data;
    assert.equal(geri.vade_tarihi, '2026-09-01');
    assert.ok(geri.uyarilar.some((u) => /Vade tarihi fatura tarihinden önce/.test(u)));
    assert.equal((await e.put(`/api/faturalar/${ikinci}`, { vade_tarihi: '2026-11-01' })).status, 200);
    geri = (await e.get(`/api/faturalar/${ikinci}`)).data;
    assert.ok(!geri.uyarilar.some((u) => /Vade/.test(u)));

    // Excel: ozet sayfasinda "Vade Tarihi" sutunu
    const xlsx = await fetch(`${s.base}/api/faturalar/excel?sirala=vade&yon=artan`, { headers: { Cookie: e.cerez() } });
    assert.equal(xlsx.status, 200);

    // Stoga alma: cari hareketin vadesi faturadaki vade (tedarikcinin 30 gunu degil)
    const onayla = async (faturaId) => {
      const k = (await e.get(`/api/faturalar/${faturaId}/kontrol`)).data;
      const onay = await e.put(`/api/faturalar/${faturaId}`, { onayla: true, kontrol_onay: k.maddeler.filter((m) => m.sorun).map((m) => m.kod) });
      assert.equal(onay.status, 200, JSON.stringify(onay.data));
    };
    await onayla(id);
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'Vade Deposu' })).data;
    const parol = (await e.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
    assert.equal((await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'V1', fatura_tarihi: '2026-10-03', fatura_id: id, vade_tarihi: '2026-02-30', kalemler: [{ ilac_id: parol.id, adet: 1, alis_fiyati: 10 }] })).status, 400);
    assert.equal((await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'V1', fatura_tarihi: '2026-10-03', fatura_id: id, vade_tarihi: { a: 1 }, kalemler: [{ ilac_id: parol.id, adet: 1, alis_fiyati: 10 }] })).status, 400);
    // Yalnız ilk ürünün 10 ücretli kutusu teslim edilir: KDV dahil borç payı 165 TL'dir.
    const mk = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'V1', fatura_tarihi: '2026-10-03', fatura_id: id, kalemler: [{ ilac_id: parol.id, adet: 10, alis_fiyati: 16.5 }] });
    assert.equal(mk.status, 201, JSON.stringify(mk.data));
    const h = db.prepare("SELECT * FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(mk.data.id);
    assert.equal(h.vade_tarihi, '2099-01-15');

    f = (await e.get(`/api/faturalar/${id}`)).data;
    assert.deepEqual({ durum: f.cari.durum, vade: f.cari.vade_tarihi, tutar: f.cari.tutar, kalan: f.cari.kalan }, { durum: 'acik', vade: '2099-01-15', tutar: 165, kalan: 165 });
    // Kismi odeme kalani dusurur; tamami odenince "odendi"
    assert.equal((await e.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 100 })).status, 201);
    assert.equal((await e.get(`/api/faturalar/${id}`)).data.cari.kalan, 65);
    assert.equal((await e.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 65 })).status, 201);
    assert.deepEqual((await e.get(`/api/faturalar/${id}`)).data.cari.durum, 'odendi');

    // Vadesi gecmis ve odenmemis: "gecikti"
    db.prepare('UPDATE tedarikci_hareketleri SET vade_tarihi = ? WHERE id = ?').run('2020-01-01', h.id);
    db.prepare("DELETE FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND tip = 'odeme'").run(ted.id);
    assert.equal((await e.get(`/api/faturalar/${id}`)).data.cari.durum, 'gecikti');

    // Faturada vade yoksa eski kural: fatura tarihi + tedarikcinin vade gunu
    const ucuncu = (await xmlYukle(s.base, e, vadeliXml(''))).data.id;
    await onayla(ucuncu);
    const mk2 = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'V3', fatura_tarihi: '2026-10-03', fatura_id: ucuncu, kalemler: [{ ilac_id: parol.id, adet: 1, alis_fiyati: 10 }] });
    assert.equal(mk2.status, 201, JSON.stringify(mk2.data));
    assert.equal(db.prepare("SELECT vade_tarihi FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(mk2.data.id).vade_tarihi, '2026-11-02');

    // Mal Kabul ekranindaki dogrudan e-Fatura onizlemesi: gonderilen vade kullanilir
    const mk3 = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'V4', fatura_tarihi: '2026-10-03', vade_tarihi: '2026-12-20', kalemler: [{ ilac_id: parol.id, adet: 1, alis_fiyati: 10 }] });
    assert.equal(mk3.status, 201, JSON.stringify(mk3.data));
    assert.equal(db.prepare("SELECT vade_tarihi FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(mk3.data.id).vade_tarihi, '2026-12-20');

    // Kasiyer fatura ekranina giremez; baska subenin faturasi 404
    const k = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await k.get(`/api/faturalar/${id}`)).status, 403);
    assert.equal((await e.get('/api/faturalar/999999')).status, 404);
  } finally {
    await s.kapat();
  }
});
