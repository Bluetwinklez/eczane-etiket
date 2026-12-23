// Alış faturası onaylanınca mal stoğa giriyorsa borç da yazılır. Tedarikçi bilinmiyorsa hiçbiri yazılmaz, kullanıcıya sorulur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let s;
let a;
let urun;
const KONTROL = ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'];
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
const hareketler = (ted) => db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ? ORDER BY id').all(ted).map((h) => ({ ...h }));
const kart = (ad, vkn = null) => Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
const kartSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM tedarikciler').get().n;
const oku = async (id) => (await a.get(`/api/faturalar/${id}`)).data;

async function taslak(no, vkn, ad = 'Deneme Deposu', ek = {}) {
  const { data } = await a.post('/api/faturalar/elle', {});
  const f = await oku(data.id);
  const r = await a.put(`/api/faturalar/${data.id}`, {
    tedarikci_ad: ad, tedarikci_vkn: vkn, fatura_no: no, tarih: '2026-12-01', belge_turu: 'alis', kdv_haric: 300, kdv: 30, toplam: 330,
    kalemler: [{ urun_adi: 'Borç Deneme', barkod: '8691234500015', birim: 'KUTU', miktar: 3, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 30, tutar: 300, ilac_id: urun }],
    revizyon: f.revizyon, ...ek
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return data.id;
}
const onayla = async (id, ek = {}) => a.put(`/api/faturalar/${id}`, { onayla: true, otomatik_stok: true, tedarikci_sor: true, kontrol_onay: KONTROL, revizyon: (await oku(id)).revizyon, ...ek });

test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Borç Deneme', '8691234500015', 100, 150)").run().lastInsertRowid);
});
test.after(() => s.kapat());

test('numarasız "Selçuk Ecza Deposu" kartı varken XML faturası sormadan stoğa girmez; kart seçilince stok ve 521,40 borç birlikte yazılır', async () => {
  const depo = kart('Selçuk Ecza Deposu');
  const xml = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));
  const y = await fetch(`${s.base}/api/faturalar/xml`, { method: 'POST', headers: { 'content-type': 'application/xml', cookie: a.cerez() }, body: xml });
  assert.equal(y.status, 201);
  const { id } = await y.json();
  const f = await oku(id);
  const kalemler = f.kalemler.map((k) => ({ ...k, ilac_id: urun, kdv_orani: k.kdv_orani ?? 10, kdv_tutari: k.kdv_tutari ?? 0 }));
  // Barkodu katalogda olan satırlar kendi ürününe girer: her satır kaydedildiği üründe sayılır
  const stoklar = () => new Map(db.prepare('SELECT ilac_id, stok FROM ilac_stok WHERE sube_id = 1').all().map((x) => [x.ilac_id, x.stok]));
  const oncekiler = stoklar();
  const once = stok();
  const r = await onayla(id, { kalemler });
  assert.deepEqual([r.status, r.data.kod], [409, 'tedarikci_secin'], JSON.stringify(r.data));
  assert.equal(r.data.tedarikci.vkn, '4560012345');
  const aday = r.data.tedarikci.kartlar.find((k) => k.id === depo);
  assert.deepEqual([aday.benzer, aday.ayni_vkn], [true, false]);
  assert.notEqual((await oku(id)).durum, 'onaylandi');
  assert.equal(stok(), once);
  assert.deepEqual(hareketler(depo), []);

  const tamam = await onayla(id, { kalemler, tedarikci_secimi: { id: depo, vkn_ekle: true } });
  assert.equal(tamam.status, 200, JSON.stringify(tamam.data));
  assert.ok(tamam.data.mal_kabul_id, JSON.stringify(tamam.data));
  const beklenen = new Map();
  for (const k of (await oku(id)).kalemler) beklenen.set(k.ilac_id, (beklenen.get(k.ilac_id) || 0) + k.miktar + (k.mf || 0));
  assert.deepEqual([...beklenen.values()].reduce((t, n) => t + n, 0), tamam.data.stok_adedi);
  const artan = [...stoklar()].map(([ilac, n]) => [ilac, n - (oncekiler.get(ilac) || 0)]).filter(([, n]) => n);
  assert.deepEqual(new Map(artan), beklenen);
  assert.deepEqual(hareketler(depo), [{ tip: 'fatura', tutar: 521.4 }]);
  assert.equal(db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(depo).vergi_no, '4560012345');
  assert.equal((await onayla(id, { tedarikci_secimi: { id: depo } })).status, 409);
  assert.deepEqual(hareketler(depo), [{ tip: 'fatura', tutar: 521.4 }]);
});

test('faturadaki bilgilerle yeni kart açılır; stok geri alınınca borç da kapanır', async () => {
  const id = await taslak('TED-YENI', '1111111111', 'Yepyeni Depo');
  const once = stok();
  const r = await onayla(id, { tedarikci_secimi: { yeni: { firma_adi: 'Yepyeni Depo', vergi_no: '1111111111' } } });
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  const ted = db.prepare("SELECT id FROM tedarikciler WHERE vergi_no = '1111111111'").get().id;
  assert.equal(stok(), once + 3);
  assert.deepEqual(hareketler(ted), [{ tip: 'fatura', tutar: 330 }]);
  const geri = await a.post(`/api/faturalar/${id}/stok-girisini-geri-al`, { gerekce: 'deneme', revizyon: (await oku(id)).revizyon });
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  assert.equal(stok(), once);
  assert.equal(hareketler(ted).reduce((t, h) => t + (h.tip === 'odeme' ? -h.tutar : h.tutar), 0), 0);
});

test('aynı numara iki karttaysa hiçbiri kendiliğinden seçilmez; ekran sormadan onayda neden yazılır', async () => {
  const [bir, iki] = [kart('İkiz Depo A', '2222222222'), kart('İkiz Depo B', '2222222222')];
  const id = await taslak('TED-IKIZ', '2222222222', 'İkiz Depo');
  const once = stok();
  const r = await onayla(id, { tedarikci_sor: undefined });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.stok_bekleme_nedeni, /^Tedarikçiyi seçin/);
  assert.equal(stok(), once);
  const f = await oku(id);
  assert.equal(f.durum, 'onaylandi');
  const kalemler = f.kalemler.map((k) => ({ ilac_id: k.ilac_id, adet: 3, mf: 0, alis_fiyati: 110 }));
  // Ham API de borcu sessizce atlayamaz
  const ham = await a.post('/api/mal-kabul', { fatura_id: id, kalemler });
  assert.deepEqual([ham.status, ham.data.kod], [409, 'tedarikci_secin']);
  assert.equal(stok(), once);
  const secili = await a.post('/api/mal-kabul', { fatura_id: id, kalemler, tedarikci_secimi: { id: iki } });
  assert.equal(secili.status, 201, JSON.stringify(secili.data));
  assert.equal(stok(), once + 3);
  assert.deepEqual([hareketler(bir), hareketler(iki)], [[], [{ tip: 'fatura', tutar: 330 }]]);
});

test('peşin faturada seçilen karta borç ve ödeme birlikte yazılır, bakiye sıfır kalır', async () => {
  const id = await taslak('TED-PESIN', '3333333333', 'Peşin Depo', { odeme_sekli: 'pesin' });
  const r = await onayla(id, { tedarikci_secimi: { yeni: { firma_adi: 'Peşin Depo', vergi_no: '3333333333' } } });
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  const ted = db.prepare("SELECT id FROM tedarikciler WHERE vergi_no = '3333333333'").get().id;
  assert.deepEqual(hareketler(ted), [{ tip: 'fatura', tutar: 330 }, { tip: 'odeme', tutar: 330 }]);
});

test('bozuk seçim hiçbir şey yazmaz: kayıtlı numarayla ikinci kart, olmayan kart, boş ad', async () => {
  kart('Asıl Depo', '4444444444');
  kart('Asıl Depo Şube', '4444444444');
  const id = await taslak('TED-BOZUK', '4444444444', 'Asıl Depo');
  const [once, kartlar] = [stok(), kartSayisi()];
  for (const [secim, durum] of [[{ yeni: { firma_adi: 'Kopya', vergi_no: '4444444444' } }, 409], [{ id: 999999 }, 404], [{ yeni: { firma_adi: ' ' } }, 400], [{ yeni: { firma_adi: 'X', vergi_no: '12' } }, 400], ['1', 400]]) {
    assert.equal((await onayla(id, { tedarikci_secimi: secim })).status, durum, JSON.stringify(secim));
  }
  assert.deepEqual([stok(), kartSayisi()], [once, kartlar]);
  assert.notEqual((await oku(id)).durum, 'onaylandi');
});

test('eskiden borcu yazılmadan stoğa girmiş fatura listelenir, bildirilir ve borcu bir kez yazılır; kendiliğinden değişmez', async () => {
  const id = await taslak('TED-ESKI', '5555555555', 'Eski Depo');
  const gecici = kart('Geçici');
  assert.ok((await onayla(id, { tedarikci_secimi: { id: gecici } })).data.mal_kabul_id);
  // Eski sürümün bıraktığı kayıt: stok var, tedarikçi ve borç yok
  db.prepare('UPDATE faturalar SET tedarikci_hareket_id = NULL WHERE id = ?').run(id);
  db.prepare('DELETE FROM tedarikci_hareketleri WHERE tedarikci_id = ?').run(gecici);
  db.prepare('UPDATE mal_kabulleri SET tedarikci_id = NULL WHERE fatura_id = ?').run(id);
  const once = stok();
  const { data: liste } = await a.get('/api/faturalar/borcu-yazilmayanlar');
  assert.deepEqual(liste.map((f) => [f.id, f.tutar]), [[id, 330]]);
  assert.match(JSON.stringify((await a.get('/api/bildirim-merkezi')).data), /fatura_borcu_yazilmadi/);
  assert.equal((await oku(id)).borc_yazilmadi, 330);
  const yol = `/api/faturalar/${id}/tedarikci-hesabina-isle`;
  const { revizyon } = liste[0];
  const sor = await a.post(yol, { revizyon });
  assert.deepEqual([sor.status, sor.data.kod, sor.data.tedarikci.vkn], [409, 'tedarikci_secin', '5555555555']);
  const depo = kart('Eski Depo');
  const yaz = await a.post(yol, { revizyon, tedarikci_secimi: { id: depo } });
  assert.equal(yaz.status, 201, JSON.stringify(yaz.data));
  assert.deepEqual(hareketler(depo), [{ tip: 'fatura', tutar: 330 }]);
  assert.equal(stok(), once);
  assert.equal(db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(depo).vergi_no, null);
  assert.deepEqual((await a.get('/api/faturalar/borcu-yazilmayanlar')).data, []);
  assert.equal((await a.post(yol, { revizyon: yaz.data.revizyon, tedarikci_secimi: { id: depo } })).status, 409);
  assert.deepEqual(hareketler(depo), [{ tip: 'fatura', tutar: 330 }]);
});

test('stoksuz "Cariye işle" aynı numaralı iki karttan birine kendiliğinden borç yazmaz', async () => {
  const [bir, iki] = [kart('Gider A', '6666666666'), kart('Gider B', '6666666666')];
  const id = await taslak('TED-GIDER', '6666666666', 'Gider', { belge_turu: 'fiyat_farki', fiyat_farki_yonu: 'borc_artiran', onayla: true, kontrol_onay: KONTROL });
  const r = await a.post(`/api/faturalar/${id}/tedarikci-hesabina-isle`, { revizyon: (await oku(id)).revizyon });
  assert.deepEqual([r.status, r.data.kod], [409, 'tedarikci_secin']);
  assert.deepEqual([hareketler(bir), hareketler(iki)], [[], []]);
});
