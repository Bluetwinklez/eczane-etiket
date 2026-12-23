// Sayım sırasında satış (D1), kasada satılmış SGK reçetesi (D2), kampanyalı satışın satır tutarı (D3)
// ve siparişten teslim alınan malın faturası (D4).
process.env.NODE_ENV = 'test'; // yazarkasa deneme adaptörü yalnız test ortamında açılır
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu, admin, kasiyer, sira = 0;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());

async function urun(ek = {}) {
  sira++;
  const r = await admin.post('/api/ilaclar', { ad: `Deneme Ürün ${sira}`, barkod: String(8690000100000 + sira), satis_fiyati: 100, alis_fiyati: 50, stok: 10, ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok ?? 0;
async function sat(kalemler, ek = {}) {
  const r = await admin.post('/api/satislar', { kalemler, odeme_tipi: 'nakit', ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const kare = (u, seri) => `01${u.barkod.padStart(14, '0')}21${seri}\u001d17291231\u001d10P1`;
const seriler = (u, on, bas, son) => Array.from({ length: son - bas }, (_, i) => kare(u, on + (bas + i)));
async function sayimAc(ek = {}) {
  for (const s of (await admin.get('/api/sayimlar')).data.filter((x) => x.durum === 'acik')) await admin.post(`/api/sayimlar/${s.id}/iptal`, {});
  return (await admin.post('/api/sayimlar', ek)).data;
}
const tamamla = (s) => admin.post(`/api/sayimlar/${s.id}/tamamla`, { skt_incelendi: true });

test('D1 adet: iki okuma arasındaki satışta ürün yeniden sayıma düşer, toplam yazılınca stok doğru olur', async () => {
  const u = await urun();
  const s = await sayimAc();
  const yaz = (sayilan, arti) => admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: u.id, sayilan, arti });
  await yaz(6);
  await sat([{ ilac_id: u.id, adet: 2 }]);
  const r = (await yaz(4, true)).data;
  assert.equal(r.yeniden_sayim, true);
  assert.match(r.yeniden_sayim_mesaji, new RegExp(`${u.ad}: .*2 kutu çıktı`));
  assert.equal((await yaz(1, true)).data.yeniden_sayim, true, 'yeni okuma uyarıyı silmez');
  const engel = await tamamla(s);
  assert.equal(engel.status, 409);
  assert.equal(engel.data.kod, 'YENIDEN_SAYIM_GEREKLI');
  assert.ok(engel.data.error.includes(u.ad) && engel.data.error.includes('2 kutu çıktı'));
  assert.equal((await yaz(8)).data.yeniden_sayim, undefined);
  assert.equal((await tamamla(s)).status, 200);
  assert.equal(stok(u.id), 8);
});

test('D1: hareketi olmayan ürün ve tek okumadan sonraki satış uyarı vermez', async () => {
  const a = await urun(), b = await urun();
  const s = await sayimAc();
  const yaz = (u, sayilan) => admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: u.id, sayilan, arti: true });
  await yaz(a, 6);
  await yaz(b, 10);
  await sat([{ ilac_id: b.id, adet: 3 }]);
  assert.equal((await yaz(a, 4)).data.yeniden_sayim, undefined);
  assert.equal((await tamamla(s)).status, 200);
  assert.deepEqual([stok(a.id), stok(b.id)], [10, 7]);
});

test('D1 karekod: satılan seri okutulmuşsa kesin düşülür, bilinmeyen satışta yeniden sayım istenir', async () => {
  const u = await urun();
  let s = await sayimAc({ tur: 'karekod' });
  const oku = (k) => admin.put(`/api/sayimlar/${s.id}/karekod`, { karekodlar: k });
  const kod = seriler(u, 'KA', 0, 10);
  await oku(kod.slice(0, 6));
  await sat([{ ilac_id: u.id, adet: 2 }], { karekodlar: kod.slice(0, 2) });
  assert.equal((await oku(kod.slice(6))).data.sonuclar.at(-1).yeniden_sayim, undefined);
  assert.equal((await tamamla(s)).status, 200);
  assert.equal(stok(u.id), 8);

  s = await sayimAc({ tur: 'karekod' });
  await oku(kod.slice(2, 6));
  await sat([{ ilac_id: u.id, adet: 1 }]);
  assert.equal((await oku(kod.slice(6, 9))).data.sonuclar.at(-1).yeniden_sayim, true);
  assert.equal((await tamamla(s)).data.kod, 'YENIDEN_SAYIM_GEREKLI');
  assert.equal((await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: u.id, sayilan: 7 })).status, 200);
  assert.equal((await tamamla(s)).status, 200);
  assert.equal(stok(u.id), 7);
});

test('D1 raf sayımı: karekodsuz satışta yeniden sayım istenir, okutulmuş seri kesin düşülür, çalışana adet yazılmaz', async () => {
  const u = await urun();
  const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
  let no = 0;
  let s = await sayimAc({ tur: 'karekod' });
  const oku = (k, kim = admin) => kim.post(`/api/raf-sayim/${s.id}/okumalar`, { okumalar: k.map((ham) => ({ id: `okuma-d1-${++no}`, ham })) });
  const kod = seriler(u, 'RF', 0, 10);
  assert.equal((await oku(kod.slice(0, 6))).status, 200);
  await bekle(5);
  await sat([{ ilac_id: u.id, adet: 2 }], { karekodlar: kod.slice(0, 2) });
  await oku(kod.slice(6));
  assert.equal((await tamamla(s)).status, 200);
  assert.equal(stok(u.id), 8);

  s = await sayimAc({ tur: 'karekod' });
  await oku(kod.slice(2, 6));
  await sat([{ ilac_id: u.id, adet: 1 }]);
  const r = (await oku(kod.slice(6, 9), kasiyer)).data.sonuclar.at(-1);
  assert.equal(r.yeniden_sayim, true);
  assert.ok(r.yeniden_sayim_mesaji.includes(u.ad) && !/\d kutu/.test(r.yeniden_sayim_mesaji));
  const engel = await tamamla(s);
  assert.equal(engel.status, 409);
  assert.ok(engel.data.error.includes('1 kutu çıktı'));
  assert.equal((await admin.post(`/api/raf-sayim/${s.id}/duzeltme`, { ilac_id: u.id, sayilan: 7, gerekce: 'Yeniden sayıldı' })).status, 200);
  assert.equal((await tamamla(s)).status, 200);
  assert.equal(stok(u.id), 7);
});

test('D1 raf sayımı: satıştan sonra geri alınan okuma satışı hesaptan düşürmez', async () => {
  const u = await urun();
  const s = await sayimAc({ tur: 'karekod' });
  const kod = seriler(u, 'GA', 0, 10);
  await admin.post(`/api/raf-sayim/${s.id}/okumalar`, { okumalar: kod.map((ham, i) => ({ id: `okuma-ga-${i}0`, ham })) });
  await sat([{ ilac_id: u.id, adet: 2 }]);
  assert.equal((await admin.post(`/api/raf-sayim/${s.id}/geri-al`, { ilac_id: u.id, okuma_id: 'okuma-ga-90', gerekce: 'Yanlış okuma' })).status, 200);
  assert.equal((await tamamla(s)).data.kod, 'YENIDEN_SAYIM_GEREKLI');
});

const medula = require('../server/kamu/medula');
const recete = (no, ilaclar, ek = {}) => ({
  recete_no: no, alim_tarihi: yerelGun(), recete_tarihi: yerelGun(), recete_turu: 'beyaz', kapsam_turu: null,
  toplam: ilaclar.reduce((t, [, adet]) => t + adet * 100, 0), odenecek: 0, katilim_payi: 0, eczane_indirimi: 0, majistral: 0, karekodlar: [],
  ilaclar: ilaclar.map(([u, adet]) => ({ barkod: u.barkod, ad: u.ad, adet, tutar: adet * 100 })), ...ek
});
const esitle = (...receteler) => medula.aktar(1, null, { receteler, silinen: [] });
const receteSatislari = (no) => db.prepare('SELECT id FROM satislar WHERE recete_no = ? ORDER BY id').all(no).map((s) => s.id);
const bagliSatis = (no) => db.prepare('SELECT satis_id FROM medula_receteler WHERE sube_id = 1 AND recete_no = ?').get(no)?.satis_id;
const sgkSat = (no, kalemler) => sat(kalemler, { odeme_tipi: 'sgk', sgk_recete: true, recete_no: no });
const bekleyenler = async () => (await admin.get('/api/kamu/durum')).data.medula.karar_bekleyen;

test('D2: kasada satılmış reçete ikinci satış açmadan o satışa bağlanır, okutulmamış karekod deftere eklenir', async () => {
  const u = await urun();
  const s = await sgkSat('D2A', [{ ilac_id: u.id, adet: 2 }]);
  const hareket = db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri').get().n;
  const r = esitle(recete('D2A', [[u, 2]], { karekodlar: [{ gtin: u.barkod, seri_no: 'D2S1', parti_no: 'P', skt: '2029-12-31' }] }));
  assert.equal(stok(u.id), 8);
  assert.deepEqual(receteSatislari('D2A'), [s.id]);
  assert.equal(bagliSatis('D2A'), s.id);
  assert.deepEqual(r.baglanan, [{ recete_no: 'D2A', satis_id: s.id }]);
  assert.equal(r.aktarilan, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stok_hareketleri').get().n, hareket);
  assert.equal(db.prepare("SELECT satis_id FROM karekod_hareketleri WHERE seri_no = 'D2S1'").get().satis_id, s.id);
  assert.equal(esitle(recete('D2A', [[u, 2]])).atlanan, 1);
});

test('D2: adedi farklı ya da birden çok satışta olan reçete yazılmaz; elle bağlanır ya da onayla yeni yazılır', async () => {
  const u = await urun(), v = await urun();
  const s = await sgkSat('D2B', [{ ilac_id: u.id, adet: 1 }, { ilac_id: v.id, adet: 1 }]);
  const iki = [await sgkSat('D2C', [{ ilac_id: v.id, adet: 1 }]), await sgkSat('D2C', [{ ilac_id: v.id, adet: 1 }])];
  const r = esitle(recete('D2B', [[u, 2]]), recete('D2C', [[v, 1]]));
  assert.deepEqual([r.aktarilan, r.baglanan.length, r.karar_bekleyen.length], [0, 0, 2]);
  assert.deepEqual([stok(u.id), stok(v.id)], [9, 7]);
  assert.equal(bagliSatis('D2B'), undefined);

  const liste = await bekleyenler();
  const b = liste.find((x) => x.recete_no === 'D2B');
  assert.deepEqual(b.satislar[0].farklar, [`${u.ad}: Medula 2, satış 1`, `${v.ad}: Medula 0, satış 1`]);
  assert.equal(liste.find((x) => x.recete_no === 'D2C').satislar.length, 2);

  const karar = (govde, kim = admin) => kim.post('/api/kamu/medula/karar', govde);
  assert.equal((await karar({ recete_no: 'D2C', karar: 'yeni' })).status, 400, 'onaysız yeni satış yazılmaz');
  assert.equal((await karar({ recete_no: 'D2C', karar: 'bagla', satis_id: s.id })).status, 400, 'başka numaranın satışına bağlanmaz');
  assert.equal((await karar({ recete_no: 'D2C', karar: 'bagla', satis_id: iki[1].id }, kasiyer)).status, 403);
  assert.equal((await karar({ recete_no: 'D2C', karar: 'bagla', satis_id: iki[1].id })).status, 200);
  assert.equal(bagliSatis('D2C'), iki[1].id);
  assert.equal(stok(v.id), 7);
  assert.equal((await karar({ recete_no: 'D2B', karar: 'yeni', onay: true })).status, 200);
  assert.equal(stok(u.id), 7);
  assert.equal(receteSatislari('D2B').length, 2);
  assert.deepEqual(await bekleyenler(), []);
});

test('D2: iptal edilmiş, tamamı iade edilmiş ya da başka şubenin satışı engel olmaz; reçete yeni satış yazılır', async () => {
  const u = await urun();
  const iptal = await sat([{ ilac_id: u.id, adet: 1 }], { recete_no: 'D2D' });
  assert.equal((await admin.post(`/api/iadeler/iptal/${iptal.id}`, { neden: 'yanlış' })).status, 201);
  const iade = await sgkSat('D2E', [{ ilac_id: u.id, adet: 1 }]);
  assert.equal((await admin.post('/api/iadeler', { satis_id: iade.id, kalemler: [{ satis_kalem_id: iade.kalemler[0].id, adet: 1 }] })).status, 201);
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('D2 Şube')").run().lastInsertRowid);
  db.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, recete_no) VALUES (?, 1, 1, 'sgk', 'D2F')").run(sube);
  const r = esitle(recete('D2D', [[u, 1]]), recete('D2E', [[u, 1]]), recete('D2F', [[u, 1]]));
  assert.equal(r.aktarilan, 3, JSON.stringify(r));
  assert.equal(stok(u.id), 7);
});

test('D2: deneme modunun önizlemesi bağlanacak satışı ve elle kararı gösterir', async () => {
  const g = yerelGun();
  const ilk = db.prepare("SELECT id, ad, barkod FROM ilaclar WHERE barkod IS NOT NULL AND barkod <> '' ORDER BY id LIMIT 2").all();
  for (const i of ilk) await admin.post(`/api/ilaclar/${i.id}/stok`, { tip: 'giris', adet: 5 });
  await admin.put('/api/kamu/medula/ayar', { mod: 'deneme' });
  const no = 'DENEME' + g.replace(/-/g, '');
  const s = await sgkSat(no, ilk.map((i) => ({ ilac_id: i.id, adet: 1 })));
  const onizle = async () => (await admin.post('/api/kamu/medula/esitle', { tarih: g })).data.receteler[0];
  assert.equal((await onizle()).baglanacak_satis, s.id);
  await sgkSat(no, [{ ilac_id: ilk[0].id, adet: 1 }]);
  assert.equal((await onizle()).karar.satislar.length, 2);
  await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
});

const { xlsxOku, zipDosyalari, dosyaOkuIkili } = require('../server/xlsxOku');
const { satirlariHesapla } = require('../server/eArsiv');
async function paketSatislari(gun) {
  const y = await fetch(`${sunucu.base}/api/muhasebe/aylik-paket`, { method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ay: gun.slice(0, 7), esleme: { satislar: [['tarih', 'Gün'], ['oran', 'Oran'], ['kdv', 'KDV'], ['toplam', 'Toplam']] } }) });
  assert.equal(y.status, 200);
  const paket = Buffer.from(await y.arrayBuffer());
  return xlsxOku(dosyaOkuIkili(paket, zipDosyalari(paket), 'satislar.xlsx'))[0].satirlar.slice(1).filter((r) => r[0] === gun).map((r) => r.slice(1).map(Number));
}

test('D3: kampanya indirimi kendi ürününün satırında kalır; e-Arşiv, yazarkasa ve muhasebe paketi aynı KDV’yi bulur', async () => {
  const app = require('../server/app');
  assert.equal((await admin.put('/api/e-arsiv/ayarlar', { unvan: 'Deneme', vkn: '1234567890', vergi_dairesi: 'K', il: 'İ', seri: 'ECZ' })).status, 200);
  const ilac = await urun({ satis_fiyati: 110 }), krem = await urun({ satis_fiyati: 120, urun_tipi: 'dermokozmetik' });
  assert.equal((await admin.post('/api/kampanyalar', { ad: 'Krem', tip: 'yuzde', hedef_tip: 'urun', hedef_deger: krem.id, indirim_yuzdesi: 50 })).status, 201);
  const s = await sat([{ ilac_id: ilac.id, adet: 1 }, { ilac_id: krem.id, adet: 1 }]);
  assert.equal(s.toplam_tutar, 170);
  // Muhasebe paketi: satış geçmiş ayda tek başına dursun
  db.prepare("UPDATE satislar SET tarih = '2025-03-10 10:00:00' WHERE id = ?").run(s.id);
  assert.deepEqual((await paketSatislari('2025-03-10')).sort((a, b) => a[0] - b[0]), [[10, 10, 110], [20, 10, 60]]);

  let giden;
  app.locals.okcTestAdaptorlari = { ornek: { satisGonder: async (i) => { giden = i; return { durum: 'belirsiz' }; }, durumSorgula: async () => ({ durum: 'belirsiz' }) } };
  try {
    assert.equal((await admin.put('/api/okc/ayar', { mod: 'canli', terminal: 't1', servis: 'ornek' })).status, 200);
    assert.equal((await admin.post(`/api/okc/satis/${s.id}/gonder`)).status, 201);
  } finally {
    await admin.put('/api/okc/ayar', { mod: 'kapali' });
    delete app.locals.okcTestAdaptorlari;
  }
  assert.deepEqual(giden.kalemler.map((k) => [k.tutarKurus, k.kdvBazPuan]), [[11000, 1000], [6000, 2000]]);

  const f = (await admin.post(`/api/e-arsiv/satis/${s.id}`, {})).data;
  assert.deepEqual([f.kdv_haric, f.kdv, f.toplam], [150, 20, 170]);
});

test('D3: kampanya, sepet indirimi ve kısmi iadeden sonra fatura her satırın kendi kalan tutarını yazar', async () => {
  const ilac = await urun({ satis_fiyati: 33.33 }), krem = await urun({ satis_fiyati: 120, urun_tipi: 'dermokozmetik' });
  await admin.post('/api/kampanyalar', { ad: 'Krem 2', tip: 'yuzde', hedef_tip: 'urun', hedef_deger: krem.id, indirim_yuzdesi: 50 });
  const s = await sat([{ ilac_id: ilac.id, adet: 3 }, { ilac_id: krem.id, adet: 2 }], { indirim_yuzdesi: 7 });
  const iade = await admin.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[1].id, adet: 1 }] });
  assert.equal(iade.status, 201, JSON.stringify(iade.data));
  const f = (await admin.post(`/api/e-arsiv/satis/${s.id}`, {})).data;
  assert.equal(f.toplam, Math.round((s.toplam_tutar - iade.data.toplam_tutar) * 100) / 100);
  const ilacPayi = Math.round(99.99 * 0.93 * 100) / 100;
  const kremPayi = Math.round((f.toplam - ilacPayi) * 100) / 100;
  assert.ok(Math.abs(kremPayi - 55.8) <= 0.011);
  assert.ok(Math.abs(f.kdv - (ilacPayi * 10 / 110 + kremPayi * 20 / 120)) <= 0.011, `KDV ${f.kdv}`);
});

test('D3: satır indirimi saklanmamış satışta oranla bölünür, kuruş farkı kalmaz', () => {
  const oranlar = { ilac: 10, dermokozmetik: 20, diger: 20 };
  const topla = (kalemler, toplam) => Math.round(satirlariHesapla(kalemler, toplam, oranlar).reduce((t, s) => t + s.toplam, 0) * 100) / 100;
  const eski = [{ ilac_adi: 'A', adet: 1, birim_fiyat: 110, urun_tipi: 'ilac' }, { ilac_adi: 'B', adet: 1, birim_fiyat: 120, urun_tipi: 'dermokozmetik' }];
  assert.deepEqual(satirlariHesapla(eski, 170, oranlar).map((s) => s.toplam), [81.3, 88.7]);
  for (const toplam of [0.01, 0.02, 99.99, 170, 229.97]) {
    assert.equal(topla(eski, toplam), toplam);
    assert.equal(topla([1, 2, 3].map((n) => ({ ilac_adi: 'C', adet: n, birim_fiyat: 0.33, ara_toplam: 0.33 * n, urun_tipi: 'ilac' })), toplam), toplam);
  }
  assert.equal(topla([{ ilac_adi: 'Sıfır', adet: 1, birim_fiyat: 0, ara_toplam: 0 }], 50), 50);
});

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
function depoFaturasi(depo, kalemler) {
  const net = kalemler.reduce((t, [, adet, fiyat]) => t + adet * fiyat, 0);
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, kdv_haric, kdv, toplam, para_birimi)
    VALUES (1, 'elle', 'onaylandi', ?, ?, ?, ?, ?, 0, ?, 'TRY')`, `SF-${++sira}`, yerelGun(), depo.firma_adi, depo.vergi_no, net, net);
  const satir = kalemler.map(([u, adet, fiyat, mf = 0], i) => ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, tutar, ilac_id)
    VALUES (?, ?, 'Satır', ?, ?, ?, 0, ?, ?)`, id, i + 1, adet, mf, fiyat, adet * fiyat, u.id));
  return { id, no: `SF-${sira}`, satir, kalemler };
}
const depoAc = async () => { const n = ++sira; return (await admin.post('/api/tedarikciler', { firma_adi: `Deneme Depo ${n}`, vergi_no: String(7200000000 + n) })).data; };
const borc = (d) => db.prepare("SELECT COALESCE(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 0) AS t FROM tedarikci_hareketleri WHERE tedarikci_id = ?").get(d.id).t;
const siparisAc = async (d, kalemler) => (await admin.post('/api/siparisler', { tedarikci_id: d.id, kalemler: kalemler.map(([u, adet]) => ({ ilac_id: u.id, istenen_adet: adet, tahmini_birim_fiyat: 40 })) })).data;
const stogaAl = (f, d, ek = {}) => admin.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: d.id, ...ek,
  kalemler: f.kalemler.map(([u, adet, fiyat, mf = 0], i) => ({ ilac_id: u.id, adet, mf, alis_fiyati: fiyat, fatura_kalem_id: f.satir[i] })) });

test('D4: siparişten teslim alınan mal, sonradan gelen faturaya bağlanır; stok bir kez artar, borç faturadan yazılır', async () => {
  const u = await urun({ stok: 0 }), d = await depoAc();
  const s = await siparisAc(d, [[u, 10]]);
  const t = await admin.put(`/api/siparisler/${s.id}/durum`, { durum: 'teslim_alindi', partiler: { [s.kalemler[0].id]: { parti_no: 'P9', skt: '2031-05-31' } } });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal(t.data.durum, 'teslim_alindi');
  const mk = db.prepare('SELECT * FROM mal_kabulleri WHERE siparis_id = ?').get(s.id);
  assert.equal(t.data.mal_kabul_id, mk?.id);
  assert.deepEqual([mk.tedarikci_id, mk.fatura_id, mk.sube_id], [d.id, null, 1]);
  assert.deepEqual({ ...db.prepare('SELECT adet, parti_no, skt FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(mk.id) }, { adet: 10, parti_no: 'P9', skt: '2031-05-31' });
  assert.deepEqual([stok(u.id), borc(d)], [10, 0]);
  assert.equal((await admin.get(`/api/ilaclar/${u.id}`)).data.alis_fiyati, 50, 'tahmini fiyat katalog fiyatını değiştirmez');

  const f = depoFaturasi(d, [[u, 10, 45]]);
  assert.match((await admin.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data.uyarilar.join(' '), new RegExp(`mal kabul #${mk.id}`));
  assert.equal((await stogaAl(f, d)).data.kod, 'faturasiz_kabul_var');
  const aday = (await admin.get(`/api/mal-kabul/faturasiz-adaylar?fatura_id=${f.id}`)).data.adaylar.find((a) => a.id === mk.id);
  assert.equal(aday.tam, true);
  const b = await admin.onay(`/api/mal-kabul/${mk.id}/faturaya-bagla`, { fatura_id: f.id });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.deepEqual([stok(u.id), borc(d)], [10, 450]);
  assert.equal((await admin.get(`/api/ilaclar/${u.id}`)).data.alis_fiyati, 45);
});

test('D4: miadı geçmiş parti onay ister; onaysız sipariş ve stok değişmez', async () => {
  const u = await urun({ stok: 0 }), d = await depoAc();
  const s = await siparisAc(d, [[u, 3]]);
  const govde = { durum: 'teslim_alindi', partiler: { [s.kalemler[0].id]: { skt: yerelGun(-5) } } };
  const r = await admin.put(`/api/siparisler/${s.id}/durum`, govde);
  assert.deepEqual([r.status, r.data.kod, stok(u.id)], [409, 'skt_gecmis', 0]);
  assert.equal((await admin.get(`/api/siparisler/${s.id}`)).data.durum, 'beklemede');
  assert.equal((await admin.put(`/api/siparisler/${s.id}/durum`, { ...govde, skt_gecmis_onay: true })).status, 200);
  assert.equal(stok(u.id), 3);
});

test('D4: eski yolla teslim alınmış sipariş için fatura önizlemesi uyarır, aynı adet onaysız stoğa girmez', async () => {
  const u = await urun(), v = await urun(), d = await depoAc();
  // Eski sürüm: stok artmış, mal kabul kaydı yok
  const s = await siparisAc(d, [[u, 10]]);
  db.prepare("UPDATE siparisler SET durum = 'teslim_alindi', teslim_tarihi = datetime('now') WHERE id = ?").run(s.id);
  db.prepare('UPDATE siparis_kalemleri SET teslim_alinan = istenen_adet WHERE siparis_id = ?').run(s.id);
  const uyari = async (f) => (await admin.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data.uyarilar.join(' ');
  const ayni = depoFaturasi(d, [[u, 10, 50]]), farkli = depoFaturasi(d, [[u, 10, 50, 2], [v, 1, 5]]), ilgisiz = depoFaturasi(d, [[v, 4, 5]]);
  assert.match(await uyari(ayni), new RegExp(`sipariş #${s.id}`));
  assert.match(await uyari(farkli), new RegExp(`sipariş #${s.id}`));
  assert.doesNotMatch(await uyari(ilgisiz), /sipariş #/);
  assert.equal((await stogaAl(ayni, d)).data.kod, 'faturasiz_kabul_var');
  assert.equal(stok(u.id), 10);
  assert.equal((await stogaAl(ayni, d, { faturasiz_kabul_onay: true })).status, 201);
  assert.equal((await stogaAl(farkli, d, { alis_dususu_onay: true })).status, 201, 'adedi farklı faturada yalnız önizleme uyarır');
});
