// Arka planda okunan fatura stoğa girmediyse listede ve ayrıntıda nedeni yazar; tedarikçi seçilince stok ve borç birlikte yazılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const XML = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
let s, a;
test.before(async () => { s = await sunucuBaslat(); a = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const yukle = async (no, ettn, toplam) => {
  const r = await fetch(s.base + '/api/faturalar/xml', {
    method: 'POST', headers: { Cookie: a.cerez(), 'Content-Type': 'application/xml', 'X-Otomatik-Stok': '1' },
    body: XML.replace('DEP2026000012345', no).replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', ettn).replace('4560012345', '7600000001').replaceAll('>521.40<', `>${toplam}<`)
  });
  assert.equal(r.status, 201);
  return (await r.json()).id;
};
const satir = async (id, sorgu = '?sayfali=1') => {
  const { data } = await a.get('/api/faturalar' + sorgu);
  const f = (data.kayitlar || data).find((x) => x.id === id);
  assert.equal(f.stok_bekleme_nedeni, undefined, 'liste ağır denetimi beklemez');
  const n = await a.get('/api/faturalar/stok-nedenleri?idler=' + id);
  assert.equal(n.status, 200);
  return { ...f, ...n.data[id] };
};
const neden = (f) => [f.stok_bekleme_nedeni, f.stok_bekleme_kodu];
const urunleriBagla = (id) => {
  const urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 10, 20)").run(`Neden ${id}`, `99000000${String(id).padStart(5, '0')}`).lastInsertRowid);
  // Örnekteki üçüncü satırın KDV oranı boştur; o ayrı bir engel olduğundan çıkarılır
  db.prepare('DELETE FROM fatura_kalemleri WHERE fatura_id = ? AND kdv_orani IS NULL').run(id);
  db.prepare('UPDATE fatura_kalemleri SET ilac_id = ?, barkod = NULL WHERE fatura_id = ?').run(urun, id);
  db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(id);
  return urun;
};

test('neden listede (masaüstü ve telefon) ve ayrıntıda aynıdır; tedarikçi seçilince kalkar, stok ve borç bir kez yazılır', async () => {
  const id = await yukle('NDN2026000000001', '11111111-5d6a-4e7f-9a0b-1c2d3e4f5a6b', '521.40');
  const ilk = await satir(id);
  assert.equal(ilk.mal_kabul_id, null);
  assert.ok(ilk.stok_bekleme_nedeni, 'okunan ama stoğa girmeyen faturanın nedeni listede yazmalı');
  assert.deepEqual(neden((await a.get('/api/faturalar/' + id)).data), neden(ilk));

  const urun = urunleriBagla(id);
  const TED = ['Tedarikçiyi seçin.', 'tedarikci_secin'];
  assert.deepEqual(neden(await satir(id)), TED);
  assert.deepEqual(neden(await satir(id, '?limit=10')), TED);
  const f = (await a.get('/api/faturalar/' + id)).data;
  assert.deepEqual(neden(f), TED);
  assert.equal((await satir(id)).stok_bekleme_kisa, 'tedarikçiyi seçin');

  const r = await a.put('/api/faturalar/' + id, { onayla: true, otomatik_stok: true, tedarikci_sor: true, skt_bos_onay: false,
    kontrol_onay: ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'], revizyon: f.revizyon, tedarikci_secimi: { yeni: { firma_adi: 'Neden Depo', vergi_no: '7600000001' } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.deepEqual(neden(await satir(id)), [undefined, undefined]);
  assert.ok(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun).stok > 0);
  assert.deepEqual(db.prepare('SELECT h.tutar FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE t.vergi_no = ?').all('7600000001').map((x) => x.tutar), [521.4]);
});

test('neden sorgusu bozuk listeyi reddeder, başka şubenin faturasını söylemez', async () => {
  for (const idler of ['', 'x', '1,,2', '0', '1;2', Array(201).fill(1).join(',')]) {
    assert.equal((await a.get('/api/faturalar/stok-nedenleri?idler=' + encodeURIComponent(idler))).status, 400, idler.slice(0, 10));
  }
  const id = await yukle('NDN2026000000009', '99999999-5d6a-4e7f-9a0b-1c2d3e4f5a6b', '561.40');
  urunleriBagla(id);
  assert.ok((await a.get('/api/faturalar/stok-nedenleri?idler=' + id)).data[id]);
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Neden Şubesi')").run().lastInsertRowid);
  db.prepare('UPDATE faturalar SET sube_id = ? WHERE id = ?').run(sube, id);
  assert.deepEqual((await a.get('/api/faturalar/stok-nedenleri?idler=' + id)).data, {});
});

test('eksik başlık alanı adıyla söylenir', async () => {
  const id = await yukle('NDN2026000000003', '33333333-5d6a-4e7f-9a0b-1c2d3e4f5a6b', '521.40');
  for (const [alan, deger, beklenen, kisa] of [['fatura_no', null, 'Fatura numarasını yazın.', 'fatura no eksik'], ['tarih', null, 'Fatura tarihini yazın.', 'tarihi kontrol edin'],
    ['tarih', '2999-01-01', 'Fatura tarihi ileri bir gün; belgeyle karşılaştırın.', 'tarihi kontrol edin'], ['toplam', null, 'Fatura toplamını yazın.', 'toplam eksik']]) {
    const eski = db.prepare(`SELECT ${alan} AS d FROM faturalar WHERE id = ?`).get(id).d;
    db.prepare(`UPDATE faturalar SET ${alan} = ? WHERE id = ?`).run(deger, id);
    const x = await satir(id);
    assert.deepEqual([x.stok_bekleme_nedeni, x.stok_bekleme_kisa], [beklenen, kisa]);
    db.prepare(`UPDATE faturalar SET ${alan} = ? WHERE id = ?`).run(eski, id);
  }
});

test('birimi boş ya da tanınmayan satırın listede kısa, ayrıntıda tam nedeni vardır', async () => {
  const id = await yukle('NDN2026000000004', '44444444-5d6a-4e7f-9a0b-1c2d3e4f5a6b', '541.40');
  urunleriBagla(id);
  for (const [birim, tam] of [['', /^1\. satırın birimi boş; KUTU ya da ADET yazın\.$/], ['KASA?', /^1\. satırın birimi "KASA\?" tanınmadı/]]) {
    db.prepare('UPDATE fatura_kalemleri SET birim = ? WHERE fatura_id = ?').run(birim, id);
    const x = await satir(id);
    assert.match(x.stok_bekleme_nedeni, tam);
    assert.equal(x.stok_bekleme_kisa, 'birim eksik');
  }
});

test('iptal edilen, iade ve elle girilen taslak faturada neden yazmaz; olası tekrar listede de ayrıntıda da yazar', async () => {
  const id = await yukle('NDN2026000000002', '22222222-5d6a-4e7f-9a0b-1c2d3e4f5a6b', '531.40');
  urunleriBagla(id);
  const kopya = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, toplam)
    SELECT sube_id, 'elle', 'okundu', tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, toplam + 1 FROM faturalar WHERE id = ?`).run(id).lastInsertRowid);
  const tekrar = await satir(id);
  assert.match(tekrar.stok_bekleme_nedeni, /Mükerrer/);
  assert.deepEqual(neden((await a.get('/api/faturalar/' + id)).data), neden(tekrar));
  assert.equal((await satir(kopya)).stok_bekleme_nedeni, undefined);
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(kopya);
  for (const [alan, deger] of [["belge_turu = 'iade', belge_tipi", 'iade'], ['iptal_tarihi', '2026-12-01 10:00:00']]) {
    db.prepare(`UPDATE faturalar SET ${alan} = ? WHERE id = ?`).run(deger, id);
    assert.equal((await satir(id, '?sayfali=1&iptaller=1')).stok_bekleme_nedeni, undefined, alan);
    db.prepare("UPDATE faturalar SET belge_turu = 'alis', belge_tipi = 'alis', iptal_tarihi = NULL WHERE id = ?").run(id);
  }
});
