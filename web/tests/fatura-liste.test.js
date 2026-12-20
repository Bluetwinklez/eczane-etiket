// Alis faturalari listesi: durum / tedarikci suzgeci, siralama, ozet kartlari, urunle arama,
// suzgecle ayni Excel ve CSV. Faturalar dogrudan veritabanina yazilir (yapay zeka gerekmez).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-liste-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { xlsxOku } = require('../server/xlsxOku');

let sunucu;
let eczaci;
let kasiyer;
const ID = {};

function faturaEkle(ad, alanlar, kalemler = []) {
  const v = { sube_id: 1, kaynak: 'foto', durum: 'okundu', sayfa_sayisi: 0, ...alanlar };
  const kolonlar = Object.keys(v);
  const id = Number(db.prepare(`INSERT INTO faturalar (${kolonlar.join(', ')}) VALUES (${kolonlar.map(() => '?').join(', ')})`).run(...Object.values(v)).lastInsertRowid);
  kalemler.forEach((k, i) => db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, birim_fiyat, kdv_orani, kdv_tutari, tutar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, i + 1, k[0], k[1], k[2], k[3], 10, k[4], k[5]));
  ID[ad] = id;
  return id;
}

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  faturaEkle('a', { tedarikci_ad: 'Selçuk Ecza', fatura_no: 'SEL-1', tarih: '2026-11-03', kdv_haric: 100, kdv: 10, toplam: 110, durum: 'kontrol' },
    [['PAROL 500 MG 20 TABLET', '8699546090115', 2, 50, 10, 100]]);
  faturaEkle('b', { tedarikci_ad: 'Alliance Healthcare', fatura_no: 'ALL-7', tarih: '2026-11-10', kdv_haric: 1000, kdv: 100, toplam: 1100, durum: 'onaylandi' },
    [['AUGMENTIN BID 1000 MG', '8699522700117', 5, 200, 100, 1000]]);
  faturaEkle('c', { tedarikci_ad: 'Selçuk Ecza', fatura_no: '=HYPERLINK("x")', tarih: '2026-11-20', kdv_haric: 300, kdv: 30, toplam: 330, durum: 'hata', hata: 'Okunamadı' });
  faturaEkle('d', { tedarikci_ad: null, fatura_no: null, tarih: '2026-11-25', durum: 'bekliyor' });
  faturaEkle('eski', { tedarikci_ad: 'Selçuk Ecza', fatura_no: 'SEL-0', tarih: '2025-01-01', toplam: 999, durum: 'okundu' });
  // Baska subenin faturasi hicbir listede gorunmemeli
  faturaEkle('baska', { sube_id: 2, tedarikci_ad: 'Selçuk Ecza', fatura_no: 'BASKA', tarih: '2026-11-15', toplam: 5000 });
});
test.after(() => sunucu.kapat());

const KASIM = 'bas=2026-11-01&bit=2026-11-30';
const idler = (liste) => liste.map((f) => f.id);

test('fatura listesi: kasiyer giremez, baska subenin faturasi gorunmez', async () => {
  for (const yol of ['/api/faturalar', '/api/faturalar/ozet', '/api/faturalar/excel', '/api/faturalar/csv']) {
    assert.equal((await kasiyer.get(yol)).status, 403, yol);
  }
  const liste = (await eczaci.get(`/api/faturalar?${KASIM}`)).data;
  assert.deepEqual(idler(liste).sort(), [ID.a, ID.b, ID.c, ID.d].sort());
  assert.equal((await eczaci.get(`/api/faturalar/${ID.baska}`)).status, 404);
});

test('fatura listesi: durum ve tedarikci suzgeci', async () => {
  const al = async (ek) => idler((await eczaci.get(`/api/faturalar?${KASIM}&${ek}`)).data).sort();
  assert.deepEqual(await al('durum=kontrol'), [ID.a, ID.d].sort(), 'kontrol edilecek: kontrol + elle girilecek');
  assert.deepEqual(await al('durum=hata'), [ID.c]);
  assert.deepEqual(await al('durum=onaylandi'), [ID.b]);
  assert.deepEqual(await al('durum=stokta'), []);
  assert.deepEqual(await al('tedarikci=' + encodeURIComponent('Selçuk Ecza')), [ID.a, ID.c].sort());
  assert.deepEqual(await al('tedarikci=' + encodeURIComponent('—')), [ID.d], 'tedarikcisi okunamamis faturalar');
  // Bilinmeyen deger suzgeci bozmaz, sunucu hatasi vermez
  assert.equal((await al('durum=yok&sirala=DROP')).length, 4);
  const dizi = await eczaci.get(`/api/faturalar?${KASIM}&durum[]=hata&tedarikci[]=x&sirala[]=toplam`);
  assert.ok(dizi.status < 500);
});

test('fatura listesi: siralama ve urunle arama', async () => {
  const sira = async (ek) => idler((await eczaci.get(`/api/faturalar?${KASIM}&${ek}`)).data);
  assert.deepEqual(await sira('sirala=toplam&yon=azalan'), [ID.b, ID.c, ID.a, ID.d]);
  assert.deepEqual(await sira('sirala=toplam&yon=artan'), [ID.d, ID.a, ID.c, ID.b]);
  assert.deepEqual(await sira('sirala=tarih&yon=artan'), [ID.a, ID.b, ID.c, ID.d]);
  assert.deepEqual((await sira('sirala=kalem&yon=azalan')).slice(0, 2).sort(), [ID.a, ID.b].sort());
  // "Bu urun hangi faturayla geldi?" — urun adi ya da barkodla
  assert.deepEqual(await sira('q=AUGMENTIN'), [ID.b]);
  assert.deepEqual(await sira('q=8699546090115'), [ID.a]);
  assert.deepEqual(await sira('q=ALL-7'), [ID.b]);
});

test('fatura ozeti: kartlar suzgece gore, tedarikci listesi ve yapay zeka durumu', async () => {
  const o = (await eczaci.get(`/api/faturalar/ozet?${KASIM}`)).data;
  assert.equal(o.adet, 4);
  assert.equal(o.toplam, 1540);
  assert.equal(o.kdv, 140);
  assert.equal(o.onay_bekleyen, 2);
  assert.equal(o.okunamayan, 1);
  assert.equal(o.stokta, 0);
  assert.equal(typeof o.yapay_zeka, 'boolean');
  const selcuk = o.tedarikciler.find((t) => t.ad === 'Selçuk Ecza');
  assert.equal(selcuk.adet, 3, 'tedarikci listesi butun donemleri sayar, baska subeyi saymaz');
  assert.ok(o.tedarikciler.some((t) => t.ad === '—'));
  const suzulmus = (await eczaci.get(`/api/faturalar/ozet?${KASIM}&tedarikci=${encodeURIComponent('Selçuk Ecza')}`)).data;
  assert.equal(suzulmus.adet, 2);
  assert.equal(suzulmus.toplam, 440);
});

test('Excel ve CSV: ekrandaki suzgec ve siralamayla ayni faturalar, toplam satiri', async () => {
  const indir = async (yol) => {
    const r = await fetch(sunucu.base + yol, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(r.status, 200, yol);
    return r;
  };
  const r = await indir(`/api/faturalar/excel?${KASIM}&tedarikci=${encodeURIComponent('Selçuk Ecza')}&sirala=toplam&yon=azalan`);
  assert.match(r.headers.get('content-disposition'), /faturalar-2026-11-01-2026-11-30\.xlsx/);
  const kitap = xlsxOku(Buffer.from(await r.arrayBuffer()));
  const [faturalar, kalemler] = kitap.length ? [kitap[0], kitap[1]] : [kitap.Faturalar, kitap.Kalemler];
  const satir = (sayfa) => (sayfa.satirlar || sayfa.rows || sayfa);
  const f = satir(faturalar);
  assert.equal(f[0][0], 'Tarih');
  assert.deepEqual(f.slice(1, 3).map((x) => x[1]), ['=HYPERLINK("x")', 'SEL-1'], 'toplama gore azalan, yalnizca suzulen tedarikci');
  assert.equal(f[3][0], 'TOPLAM');
  assert.equal(Number(f[3][8]), 440);
  assert.equal(f.length, 4, 'baska sube ve donem disi fatura yok');
  const k = satir(kalemler);
  assert.equal(k.length, 2);
  assert.equal(k[1][4], 'PAROL 500 MG 20 TABLET');
  assert.equal(Number(k[1][14]), 110, 'KDV dahil tutar');

  const ham = Buffer.from(await (await indir(`/api/faturalar/csv?${KASIM}&tedarikci=${encodeURIComponent('Selçuk Ecza')}`)).arrayBuffer());
  assert.deepEqual([...ham.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'Excel Turkce harfleri dogru acsin diye BOM');
  const csv = ham.toString('utf8');
  assert.match(csv, /Tutar \(KDV Dahil\)/);
  assert.match(csv, /PAROL 500 MG 20 TABLET/);
  assert.doesNotMatch(csv, /AUGMENTIN/);
  // Formul gibi baslayan metin hucre olarak calismasin
  assert.equal((await indir(`/api/faturalar/csv?${KASIM}&q=HYPERLINK`)).status, 200);
  const bos = await (await indir('/api/faturalar/csv?bas=2030-01-01')).text();
  assert.match(bos, /Tarih/);
});

test('mükerrer belgeler iki liste biçiminde kimlik taşır, tutar ve onay sayılarına katılmaz', async () => {
  const alanlar = { tarih: '2031-02-01', tedarikci_ad: 'Sentetik Liste Deposu', kdv_haric: 10.01, kdv: 1.01, toplam: 11.02 };
  const asil = faturaEkle('mukerrerAsil', { ...alanlar, fatura_no: 'SENTETIK-1' });
  const hata = `Bu belge #${asil} numaralı faturayla eşleşiyor.`;
  const tekrar = faturaEkle('mukerrer', { ...alanlar, durum: 'hata', hata, kdv_haric: 999, kdv: 99, toplam: 1098 });
  const bozuk = faturaEkle('bozukMetin', { ...alanlar, durum: 'hata', hata: hata + ' Ek hata' });
  faturaEkle('baskaMukerrer', { ...alanlar, sube_id: 2, durum: 'hata', hata });
  const sorgu = 'bas=2031-02-01&bit=2031-02-01';
  for (const ek of ['', '&sayfali=1']) {
    const r = await eczaci.get(`/api/faturalar?${sorgu}${ek}`);
    assert.equal(r.status, 200);
    const liste = ek ? r.data.kayitlar : r.data;
    assert.equal(liste.length, 3);
    assert.equal(liste.find((f) => f.id === tekrar).mukerrer_fatura_id, asil);
    assert.equal(liste.find((f) => f.id === tekrar).durum, 'hata', 'kayıt durumu korunur');
    assert.equal(liste.find((f) => f.id === asil).mukerrer_fatura_id, null);
    assert.equal(liste.find((f) => f.id === bozuk).mukerrer_fatura_id, null, 'sıradan hata mükerrer sayılmaz');
  }
  const o = (await eczaci.get(`/api/faturalar/ozet?${sorgu}`)).data;
  assert.equal(o.adet, 3);
  assert.equal(o.mukerrer, 1);
  assert.equal(o.toplam, 22.04);
  assert.equal(o.kdv, 2.02);
  assert.equal(o.kdv_haric, 20.02);
  assert.equal(o.onay_bekleyen, 1);
  assert.equal(o.okunamayan, 1);
  assert.deepEqual(idler((await eczaci.get(`/api/faturalar?${sorgu}&durum=onay_bekleyen`)).data), [asil]);
  assert.deepEqual(idler((await eczaci.get(`/api/faturalar?${sorgu}&durum=hata`)).data), [bozuk]);
  assert.deepEqual(idler((await eczaci.get(`/api/faturalar?${sorgu}&durum=mukerrer`)).data), [tekrar]);
  const m = (await eczaci.get(`/api/faturalar/ozet?${sorgu}&durum=mukerrer`)).data;
  assert.equal(m.adet, 1);
  assert.equal(m.mukerrer, 1);
  for (const alan of ['toplam', 'kdv', 'kdv_haric', 'onay_bekleyen', 'okunamayan']) assert.equal(m[alan], 0, alan);
});
