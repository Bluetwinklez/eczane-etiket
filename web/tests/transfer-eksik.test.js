// Transferi eksik teslim alma: gelmeyen kutu kimsenin stoğunda değildir, bir kez çözülür; kutu toplamı hiçbir adımda bozulmaz.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const app = require('../server/app');

const YOL = '/api/transferler';
let sunucu, admin, gonderen, alici, ucuncu, kasiyer;

async function kullanici(ad, rol, sube) {
  const r = await admin.post('/api/kullanicilar', { kullanici_adi: ad, sifre: 'IlkSifre2026', ad_soyad: `Deneme ${ad}`, rol, sube_id: sube });
  assert.equal(r.status, 201);
  const c = istemci(sunucu.base);
  await c.girisYap(ad, 'IlkSifre2026');
  await c.post('/api/auth/sifre-degistir', { mevcut_sifre: 'IlkSifre2026', yeni_sifre: 'YeniSifre2026' });
  return c;
}

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  const s3 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Üçüncü Şube')").run().lastInsertRowid);
  gonderen = await kullanici('gonderen1', 'eczaci', 1);
  alici = await kullanici('alici2', 'eczaci', 2);
  ucuncu = await kullanici('ucuncu3', 'eczaci', s3);
  kasiyer = await kullanici('kasiyer2', 'kasiyer', 2);
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const stok = (id, sube) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(id, sube)?.stok ?? 0;
const partiler = (id, sube) => db.prepare('SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 ORDER BY id').all(id, sube).map((p) => [p.parti_no, p.skt, p.miktar]);
const partiToplami = (id, sube) => partiler(id, sube).reduce((a, p) => a + p[2], 0);
const acikEksik = (id) => db.prepare('SELECT COALESCE(SUM(e.kalan), 0) AS n FROM transfer_eksikleri e JOIN transfer_kalemleri k ON k.id = e.kalem_id WHERE k.ilac_id = ?').get(id).n;
const yolda = (id) => db.prepare("SELECT COALESCE(SUM(k.adet), 0) AS n FROM transfer_kalemleri k JOIN transferler t ON t.id = k.transfer_id WHERE k.ilac_id = ? AND t.durum = 'yolda'").get(id).n;
const kayip = (id) => db.prepare("SELECT COALESCE(SUM(c.adet), 0) AS n FROM transfer_eksik_cozumleri c JOIN transfer_eksikleri e ON e.id = c.eksik_id JOIN transfer_kalemleri k ON k.id = e.kalem_id WHERE k.ilac_id = ? AND c.sekil = 'kayip'").get(id).n;
// İki şubenin stoğu + yoldaki + açık eksik + kayıp yazılan her adımda aynı kalır; parti toplamı da stokla aynıdır
function toplamTut(id, beklenen) {
  for (const s of [1, 2]) assert.equal(partiToplami(id, s), stok(id, s), `şube ${s} parti toplamı`);
  assert.equal(stok(id, 1) + stok(id, 2) + yolda(id) + acikEksik(id) + kayip(id), beklenen);
}

let no = 0;
const SKT = yerelGun(300);
async function urun(adet = 12, partiListesi = [['L1', SKT, adet]]) {
  const barkod = `869000${String(1000000 + ++no)}`;
  const id = iyi(await admin.post('/api/ilaclar', { ad: `Eksik Ürün ${no}`, barkod, alis_fiyati: 10.55, satis_fiyati: 15 })).id;
  for (const [parti_no, skt, n] of partiListesi) iyi(await gonderen.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: n, parti_no, skt }));
  return { id, barkod };
}
const yolla = async (id, adet, ek = {}) => iyi(await gonderen.post(YOL, { hedef_sube_id: 2, kalemler: [{ ilac_id: id, adet }], ...ek }));
const teslim = (t, gelenler, c = alici) => c.post(`${YOL}/${t.id}/teslim-al`, { kalemler: gelenler.map((gelen, i) => ({ id: t.kalemler[i].id, gelen })) });
const coz = (t, e, govde, c) => c.post(`${YOL}/${t.id}/eksik-coz`, { eksik_id: e.id, kalan: e.kalan, ...govde });
const kod = (u, seri, parti = 'L1', skt = SKT) => `(01)0${u.barkod}(21)${seri}(17)${skt.slice(2).replaceAll('-', '')}(10)${parti}`;

test('10 kutu gönderilip 9 gelirse 9 kutu aynı parti ve SKT ile girer, 1 kutu iki şubede de eksik görünür', async () => {
  const { id } = await urun(12);
  toplamTut(id, 12);
  const t = await yolla(id, 10);
  toplamTut(id, 12);
  const r = iyi(await teslim(t, [9]));
  assert.equal(r.durum, 'teslim_alindi');
  assert.deepEqual([stok(id, 1), stok(id, 2)], [2, 9]);
  assert.deepEqual(partiler(id, 2), [['L1', SKT, 9]]);
  toplamTut(id, 12);
  const [e] = r.eksikler;
  assert.deepEqual([e.adet, e.kalan, e.parti_no, e.skt, e.kullanici], [1, 1, 'L1', SKT, 'Deneme alici2']);
  assert.ok(e.tarih);
  for (const c of [gonderen, alici]) {
    assert.ok(iyi(await c.get(`${YOL}/eksikler`)).some((x) => x.id === e.id && x.kalan === 1 && x.transfer_id === t.id));
    assert.equal(iyi(await c.get(`${YOL}/${t.id}`)).eksikler[0].kalan, 1);
    assert.equal(iyi(await c.get(YOL)).find((x) => x.id === t.id).acik_eksik, 1);
  }
  assert.ok(!iyi(await ucuncu.get(`${YOL}/eksikler`)).some((x) => x.id === e.id));
  assert.equal((await ucuncu.get(`${YOL}/${t.id}`)).status, 404);
  // Eksik kutu satılamaz: iki şubenin de stoğunda yok
  assert.equal((await alici.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 10 }], odeme_tipi: 'nakit' })).status, 400);
  assert.equal((await gonderen.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 3 }], odeme_tipi: 'nakit' })).status, 400);
});

test('adet yazılmazsa hepsi teslim alınır; fazlası, eksi, kesirli ve yabancı satır reddedilir', async () => {
  const { id } = await urun(12);
  const t = await yolla(id, 4);
  const fazla = await teslim(t, [5]);
  assert.equal(fazla.status, 400);
  assert.match(fazla.data.error, /4 kutu gönderildi, 5 kutu teslim alınamaz/);
  const satir = t.kalemler[0].id;
  for (const kalemler of [[{ id: satir, gelen: -1 }], [{ id: satir, gelen: 1.5 }], [{ id: satir, gelen: '' }], [{ id: satir, gelen: null }], [{ id: satir, gelen: true }],
    [{ id: 999999, gelen: 1 }], [null], 'x', [{ id: satir, gelen: 1 }, { id: satir, gelen: 1 }]]) {
    assert.equal((await alici.post(`${YOL}/${t.id}/teslim-al`, { kalemler })).status, 400, JSON.stringify(kalemler));
  }
  assert.equal((await alici.post(`${YOL}/${t.id}/teslim-al`, { karekodlar: ['(01)08690000000001(21)A'] })).status, 400);
  assert.equal(stok(id, 2), 0);
  const r = iyi(await alici.post(`${YOL}/${t.id}/teslim-al`, {}));
  assert.deepEqual([stok(id, 2), r.eksikler], [4, []]);
  toplamTut(id, 12);
});

test('üç çözüm: alıcıya girer, gönderenin çıktığı partiye döner, kayıp gönderenin zararı yazılır; kısmi çözüm olur', async () => {
  const { id } = await urun(12, [['A', SKT, 2], ['B', yerelGun(400), 10]]);
  const t = await yolla(id, 8);
  assert.deepEqual(t.kalemler.map((k) => k.adet), [2, 6]);
  let r = iyi(await teslim(t, [0, 3]));
  toplamTut(id, 12);
  assert.deepEqual(partiler(id, 2), [['B', yerelGun(400), 3]]);
  const [a, b] = ['A', 'B'].map((p) => r.eksikler.find((e) => e.parti_no === p));
  assert.deepEqual([a.kalan, b.kalan], [2, 3]);

  const ay = yerelGun().slice(0, 7);
  const rapor = (sube) => require('../server/aylikRapor').raporVerisi(sube, ay).transfer_kayip;
  const [gOnce, aOnce] = [rapor(1), rapor(2)];

  iyi(await coz(t, a, { sekil: 'gonderende', adet: 2 }, gonderen));
  assert.deepEqual(partiler(id, 1), [['A', SKT, 2], ['B', yerelGun(400), 4]]);
  toplamTut(id, 12);
  r = iyi(await coz(t, b, { sekil: 'alicida', adet: 1 }, alici));
  assert.deepEqual(partiler(id, 2), [['B', yerelGun(400), 4]]);
  toplamTut(id, 12);
  const kalanB = r.eksikler.find((e) => e.id === b.id);
  assert.equal(kalanB.kalan, 2);
  for (const neden of [undefined, '', '  a ', 'x'.repeat(301), 5]) {
    assert.equal((await coz(t, kalanB, { sekil: 'kayip', adet: 2, neden }, gonderen)).status, 400);
  }
  r = iyi(await coz(t, kalanB, { sekil: 'kayip', adet: 2, neden: 'Kargoda kayboldu' }, gonderen));
  toplamTut(id, 12);
  assert.equal(stok(id, 1) + stok(id, 2), 10);
  assert.deepEqual(r.eksikler.map((e) => e.kalan), [0, 0]);
  assert.deepEqual(r.eksikler.find((e) => e.id === b.id).cozumler.map((c) => [c.sekil, c.adet, c.neden, c.kullanici]),
    [['alicida', 1, null, 'Deneme alici2'], ['kayip', 2, 'Kargoda kayboldu', 'Deneme gonderen1']]);
  assert.deepEqual([rapor(1).adet - gOnce.adet, Math.round((rapor(1).kayip - gOnce.kayip) * 100)], [2, 2110]);
  assert.deepEqual(rapor(2), aOnce);
  assert.ok(!iyi(await gonderen.get(`${YOL}/eksikler`)).some((e) => e.transfer_id === t.id));
  // Çözülen kutu ikinci kez çözülmez
  assert.equal((await coz(t, { ...b, kalan: 0 }, { sekil: 'alicida', adet: 1 }, alici)).status, 409);
});

test('gönderenin partisi bitmiş ya da silinmiş olsa da kutu aynı parti no ve SKT ile döner', async () => {
  const { id } = await urun(3, [[null, SKT, 3]]);
  const t = await yolla(id, 3);
  const { eksikler: [e] } = iyi(await teslim(t, [1]));
  db.prepare('DELETE FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').run(id);
  iyi(await coz(t, e, { sekil: 'gonderende', adet: 2 }, gonderen));
  assert.deepEqual(partiler(id, 1), [[null, SKT, 2]]);
  toplamTut(id, 3);
});

test('yetki: şube yalnız kendi tarafını çözer, kasiyer ve üçüncü şube çözemez, yönetici çözer', async () => {
  const { id } = await urun(5);
  const t = await yolla(id, 5);
  const { eksikler: [e] } = iyi(await teslim(t, [2]));
  assert.equal((await coz(t, e, { sekil: 'alicida', adet: 1 }, gonderen)).status, 403);
  assert.equal((await coz(t, e, { sekil: 'gonderende', adet: 1 }, alici)).status, 403);
  assert.equal((await coz(t, e, { sekil: 'kayip', adet: 1, neden: 'Kayboldu' }, alici)).status, 403);
  assert.equal((await coz(t, e, { sekil: 'alicida', adet: 1 }, kasiyer)).status, 403);
  assert.equal((await kasiyer.get(`${YOL}/eksikler`)).status, 403);
  assert.equal((await coz(t, e, { sekil: 'alicida', adet: 1 }, ucuncu)).status, 404);
  for (const g of [{ sekil: 'x', adet: 1 }, { sekil: 'alicida', adet: 0 }, { sekil: 'alicida', adet: 4 }, { sekil: 'alicida', adet: 1.5 }, { sekil: 'alicida' }]) {
    assert.equal((await coz(t, e, g, alici)).status, 400, JSON.stringify(g));
  }
  // Başka transferin eksiği bu adresten çözülmez
  const u2 = await urun(2);
  const t2 = await yolla(u2.id, 2);
  assert.equal((await coz(t2, e, { sekil: 'alicida', adet: 1 }, alici)).status, 404);
  assert.deepEqual([acikEksik(id), stok(id, 2)], [3, 2]);
  iyi(await coz(t, e, { sekil: 'kayip', adet: 3, neden: 'Yönetici kaydı' }, admin));
  toplamTut(id, 5);
});

test('iki pencere ve tekrarlanan istek kutuyu iki kez yazmaz', async () => {
  const { id } = await urun(10);
  const t = await yolla(id, 10);
  const cift = await Promise.all([teslim(t, [7]), teslim(t, [6])]);
  assert.deepEqual(cift.map((x) => x.status).sort(), [200, 400]);
  toplamTut(id, 10);
  const { eksikler: [e] } = iyi(await alici.get(`${YOL}/${t.id}`));
  const once = stok(id, 2);
  // Aynı ekranı gören iki pencere: ikincisi güncel sayıyı görmeden yazamaz
  const ikili = await Promise.all([coz(t, e, { sekil: 'alicida', adet: 1 }, alici), coz(t, e, { sekil: 'gonderende', adet: 1 }, gonderen)]);
  assert.deepEqual(ikili.map((x) => x.status).sort(), [200, 409]);
  assert.equal(ikili.find((x) => x.status === 409).data.kod, 'eksik_degisti');
  toplamTut(id, 10);
  // Aynı işlem kimliği: ilk yanıt döner
  const guncel = iyi(await alici.get(`${YOL}/${t.id}`)).eksikler[0];
  const govde = { eksik_id: guncel.id, kalan: guncel.kalan, sekil: 'alicida', adet: 1 };
  const basliklar = { 'Idempotency-Key': 'eksik-tekrar-1' };
  iyi(await alici.post(`${YOL}/${t.id}/eksik-coz`, govde, basliklar));
  const sonra = stok(id, 2);
  const tekrar = await alici.post(`${YOL}/${t.id}/eksik-coz`, govde, basliklar);
  assert.equal(tekrar.headers.get('idempotency-replayed'), 'true');
  assert.equal(stok(id, 2), sonra);
  assert.ok(sonra > once);
  toplamTut(id, 10);
});

test('iptal bütün kutuları gönderene döndürür; teslim alınan transfer iptal edilmez, eksik yolda sayılmaz', async () => {
  const { id } = await urun(6);
  const iptal = await yolla(id, 6);
  iyi(await gonderen.post(`${YOL}/${iptal.id}/iptal`, {}));
  assert.deepEqual([stok(id, 1), acikEksik(id)], [6, 0]);
  toplamTut(id, 6);
  const t = await yolla(id, 6);
  const say = async () => iyi(await alici.get('/api/bildirim-merkezi?taze=1')).ogeler?.find((o) => o.kod === 'transfer_gelen')?.sayi ?? 0;
  const once = await say();
  iyi(await teslim(t, [0]));
  assert.equal(yolda(id), 0);
  assert.ok(once >= 1);
  assert.equal(await say(), once - 1);
  assert.equal((await gonderen.post(`${YOL}/${t.id}/iptal`, {})).status, 400);
  assert.deepEqual([stok(id, 1), stok(id, 2), acikEksik(id)], [0, 0, 6]);
  toplamTut(id, 6);
});

test('dönem kilidi: kayıp bugüne yazılır, kilitli ayın raporu değişmez', async () => {
  const { kilitAyarla } = require('../server/donemKilidi');
  const { raporVerisi, oncekiAy } = require('../server/aylikRapor');
  const { id } = await urun(3);
  const t = await yolla(id, 3);
  db.prepare("UPDATE transferler SET tarih = datetime('now', '-40 days') WHERE id = ?").run(t.id);
  const { eksikler: [e] } = iyi(await teslim(t, [2]));
  const onceki = raporVerisi(1, oncekiAy()).transfer_kayip;
  kilitAyarla(yerelGun(-1));
  try {
    iyi(await coz(t, e, { sekil: 'kayip', adet: 1, neden: 'Bulunamadı' }, gonderen));
  } finally {
    kilitAyarla(null);
  }
  assert.deepEqual(raporVerisi(1, oncekiAy()).transfer_kayip, onceki);
  toplamTut(id, 3);
});

test('karekodlu transfer: yalnız okutulan kutu girer, eksik seri numarasıyla bilinir, satılamaz ve başka yerden giremez', async () => {
  const its = () => db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri').get().n;
  const itsOnce = its();
  const u = await urun(4, [['L1', SKT, 2], ['L2', yerelGun(400), 2]]);
  const kodlar = [kod(u, 'S1'), kod(u, 'S2', 'L2', yerelGun(400)), kod(u, 'S3', 'L2', yerelGun(400))];
  const gonder = (karekodlar, adet = 3) => gonderen.post(YOL, { hedef_sube_id: 2, kalemler: [{ ilac_id: u.id, adet }], karekodlar });
  assert.equal((await gonder(kodlar.slice(0, 2))).status, 400, 'eksik okutma');
  assert.equal((await gonder([...kodlar.slice(0, 2), kodlar[0]])).status, 400, 'aynı kutu iki kez');
  assert.equal((await gonder([...kodlar.slice(0, 2), '(01)08699999999999(21)X'])).status, 400, 'başka ürün');
  assert.equal((await gonder([...kodlar.slice(0, 2), kod(u, 'S9', 'YOK')])).data.kod, 'parti_yok');
  assert.equal(stok(u.id, 1), 4);

  const t = iyi(await gonder(kodlar));
  assert.deepEqual(t.kalemler.map((k) => [k.parti_no, k.adet]), [['L1', 1], ['L2', 2]], 'kutunun üstündeki parti düşer');
  assert.deepEqual(partiler(u.id, 1), [['L1', SKT, 1]]);
  toplamTut(u.id, 4);
  const sat = (c, k) => c.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet: 1 }], odeme_tipi: 'nakit', karekodlar: [k] });
  assert.equal((await sat(gonderen, kodlar[0])).status, 409, 'yoldaki kutu');
  assert.equal((await gonder([kodlar[0]], 1)).status, 409, 'yoldaki kutu yeniden gönderilmez');

  assert.equal((await alici.post(`${YOL}/${t.id}/teslim-al`, {})).data.kod, 'karekod_gerekli');
  assert.equal((await alici.post(`${YOL}/${t.id}/teslim-al`, { karekodlar: [kod(u, 'S7')] })).status, 400);
  assert.equal((await alici.post(`${YOL}/${t.id}/teslim-al`, { karekodlar: [kodlar[1]], kalemler: [{ id: t.kalemler[1].id, gelen: 2 }] })).status, 400);
  const r = iyi(await alici.post(`${YOL}/${t.id}/teslim-al`, { karekodlar: [kodlar[1]] }));
  assert.deepEqual(partiler(u.id, 2), [['L2', yerelGun(400), 1]]);
  toplamTut(u.id, 4);
  assert.deepEqual(r.eksikler.map((e) => e.kutular.map((k) => k.seri_no)), [['S1'], ['S3']]);

  // Eksik kutu iki şubede de satılamaz, mal kabulle, emanetle ya da yeni transferle giremez
  for (const c of [gonderen, alici]) {
    const s = await sat(c, kodlar[2]);
    assert.equal(s.status, 409);
    assert.match(s.data.error, /seri S3, Transfer #\d+ içinde eksik olarak bekliyor/);
  }
  const kabul = (k) => alici.post('/api/mal-kabul', { kalemler: [{ ilac_id: u.id, adet: 1, alis_fiyati: 10, karekodlar: [k] }] });
  assert.match((await kabul(kodlar[2])).data.error, /mal kabulle alınamaz/);
  assert.equal((await alici.post('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu', karsi_gln: '8680000000001', ilac_id: u.id, adet: 1, karekodlar: [kodlar[2]] })).status, 409);
  iyi(await sat(alici, kodlar[1]));

  const [e1, e3] = r.eksikler;
  assert.equal((await coz(t, e1, { sekil: 'gonderende', adet: 1 }, gonderen)).status, 400, 'seri seçilmeli');
  assert.equal((await coz(t, e1, { sekil: 'gonderende', karekod_idler: [e3.kutular[0].id] }, gonderen)).status, 400, 'başka satırın kutusu');
  iyi(await coz(t, e1, { sekil: 'gonderende', karekod_idler: [e1.kutular[0].id] }, gonderen));
  assert.deepEqual(partiler(u.id, 1), [['L1', SKT, 2]]);
  iyi(await sat(gonderen, kodlar[0]));
  iyi(await coz(t, e3, { sekil: 'kayip', karekod_idler: [e3.kutular[0].id], neden: 'Kargoda kayboldu' }, gonderen));
  assert.match((await sat(gonderen, kodlar[2])).data.error, /kayıp yazılmış/);
  // Kayıp kutu sonradan mal kabulle girerse olağan kurallar geçerlidir
  iyi(await kabul(kodlar[2]));
  iyi(await sat(alici, kodlar[2]));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM its_bildirimleri WHERE tip = 'devir'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM karekod_hareketleri WHERE seri_no = 'S2' AND sube_id = 2 AND tip = 'giris'").get().n, 1);
  assert.ok(its() >= itsOnce);
});

test('karekodlu eksik alıcıda bulununca seri alıcının stoğuna girer; iptalde kutu gönderende satılabilir kalır; İTS kuyruğu değişmez', async () => {
  const its = () => db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri').get().n;
  const once = its();
  const u = await urun(4);
  const t = await yolla(u.id, 2, { karekodlar: [kod(u, 'B1'), kod(u, 'B2')] });
  const { eksikler: [e] } = iyi(await alici.post(`${YOL}/${t.id}/teslim-al`, { karekodlar: [] }));
  assert.equal(e.kalan, 2);
  const b1 = e.kutular.find((k) => k.seri_no === 'B1');
  const r = iyi(await coz(t, e, { sekil: 'alicida', karekod_idler: [b1.id] }, alici));
  assert.deepEqual(r.eksikler[0].kutular.map((k) => k.seri_no), ['B2']);
  assert.equal((await coz(t, r.eksikler[0], { sekil: 'alicida', karekod_idler: [b1.id] }, alici)).status, 400, 'aynı kutu ikinci kez');
  toplamTut(u.id, 4);
  const t2 = await yolla(u.id, 1, { karekodlar: [kod(u, 'B3')] });
  iyi(await gonderen.post(`${YOL}/${t2.id}/iptal`, {}));
  toplamTut(u.id, 4);
  assert.equal(its(), once);
  const sat = (c, seri) => c.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet: 1 }], odeme_tipi: 'nakit', karekodlar: [kod(u, seri)] });
  iyi(await sat(alici, 'B1'));
  iyi(await sat(gonderen, 'B3'));
  assert.equal((await sat(gonderen, 'B1')).status, 409, 'satılan kutu gönderende yeniden satılmaz');
});

test('yazma yarıda kalırsa teslim ve çözüm bütünüyle geri alınır', async (tt) => {
  const { id } = await urun(4);
  const t = await yolla(id, 4);
  const bozuk = async (tablo, istek) => {
    db.exec(`CREATE TEMP TRIGGER eksik_hata BEFORE INSERT ON main.${tablo} BEGIN SELECT RAISE(ABORT, 'deneme hatasi'); END`);
    try {
      assert.equal((await istek()).status, 500);
    } finally {
      db.exec('DROP TRIGGER eksik_hata');
    }
    toplamTut(id, 4);
  };
  await bozuk('transfer_eksikleri', () => teslim(t, [3]));
  assert.equal(yolda(id), 4);
  const { eksikler: [e] } = iyi(await teslim(t, [3]));
  const gunluk = tt.mock.method(console, 'error', () => {});
  await bozuk('stok_hareketleri', () => coz(t, e, { sekil: 'alicida', adet: 1 }, alici));
  assert.deepEqual(gunluk.mock.calls.map((c) => c.arguments[0]), ['[transfer] eksik kutu kayıt hatası:']);
  assert.ok(!JSON.stringify(gunluk.mock.calls.map((c) => c.arguments)).includes('deneme hatasi'), 'ileti metni günlüğe yazılmaz');
  assert.equal(acikEksik(id), 1);
});

test('JSON yedek eksikleri, çözümleri ve kutuları aynen geri yükler; bu tabloları olmayan eski yedek de açılır', async () => {
  const { geriYukle, TABLO_SIRASI } = require('../server/yedek');
  const u = await urun(3);
  const t = await yolla(u.id, 3, { karekodlar: ['Y1', 'Y2', 'Y3'].map((s) => kod(u, s)) });
  const { eksikler: [e] } = iyi(await alici.post(`${YOL}/${t.id}/teslim-al`, { karekodlar: [kod(u, 'Y1')] }));
  iyi(await coz(t, e, { sekil: 'kayip', karekod_idler: [e.kutular[0].id], neden: 'Kayboldu' }, gonderen));
  const YENI = ['transfer_eksikleri', 'transfer_eksik_cozumleri', 'transfer_karekodlari'];
  for (const y of YENI) assert.ok(TABLO_SIRASI.includes(y));
  const oku = () => JSON.parse(JSON.stringify(Object.fromEntries(TABLO_SIRASI.map((x) => [x, db.prepare(`SELECT * FROM ${x}`).all()]))));
  const yedek = oku();
  geriYukle(yedek, {});
  const sonra = oku();
  for (const y of [...YENI, 'transfer_kalemleri']) assert.deepEqual(sonra[y], yedek[y]);
  toplamTut(u.id, 3);

  for (const y of YENI) delete yedek[y];
  for (const k of yedek.transfer_kalemleri) delete k.kaynak_parti_id;
  geriYukle(yedek, {});
  const eski = iyi(await alici.get(`${YOL}/${t.id}`));
  assert.deepEqual([eski.durum, eski.eksikler, eski.karekodlar], ['teslim_alindi', [], []]);
});

test("eski veritabanı açılışta tabloları ve sütunu alır; eski transfer değişmez", () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { bosDiskDbOlustur } = require('./hiz-fiksturu');
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-transfer-eksik-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: require('node:path').join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  try {
    ac();
    let vt = new DatabaseSync(dbYolu);
    vt.exec(`DROP TABLE transfer_karekodlari; DROP TABLE transfer_eksik_cozumleri; DROP TABLE transfer_eksikleri;
      ALTER TABLE transfer_kalemleri DROP COLUMN kaynak_parti_id;
      INSERT INTO ilaclar (id, ad) VALUES (9001, 'Eski Ürün');
      INSERT INTO transferler (id, kaynak_sube_id, hedef_sube_id) VALUES (9001, 1, 2);
      INSERT INTO transfer_kalemleri (id, transfer_id, ilac_id, adet, parti_no, skt) VALUES (9001, 9001, 9001, 5, 'E1', '2031-01-01');
      PRAGMA user_version = 35`);
    vt.close();
    ac();
    vt = new DatabaseSync(dbYolu);
    try {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
      assert.deepEqual({ ...vt.prepare('SELECT adet, parti_no, skt, kaynak_parti_id FROM transfer_kalemleri WHERE id = 9001').get() },
        { adet: 5, parti_no: 'E1', skt: '2031-01-01', kaynak_parti_id: null });
      for (const x of ['transfer_eksikleri', 'transfer_eksik_cozumleri', 'transfer_karekodlari']) assert.equal(vt.prepare(`SELECT COUNT(*) AS n FROM ${x}`).get().n, 0);
    } finally {
      vt.close();
    }
  } finally {
    temizle();
  }
});

test('eski kayıtta (çıktığı parti yazılı değil) gönderene dönen kutu aynı parti no ve SKT’ye eklenir', async () => {
  const { id } = await urun(5);
  const t = await yolla(id, 3);
  db.prepare('UPDATE transfer_kalemleri SET kaynak_parti_id = NULL WHERE transfer_id = ?').run(t.id);
  const { eksikler: [e] } = iyi(await teslim(t, [2]));
  iyi(await coz(t, e, { sekil: 'gonderende', adet: 1 }, gonderen));
  assert.deepEqual(partiler(id, 1), [['L1', SKT, 3]]);
  toplamTut(id, 5);
});

const cagir = async (id, parti_no, c) => iyi(await c.post('/api/kalite/geri-cagirmalar', { ilac_id: id, parti_no, kayitsiz_onay: true })).id;
const uyarildi = (r, parti) => {
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'geri_cagirma');
  assert.match(r.data.error, new RegExp(`Eksik Ürün ${no}.*${parti}`));
};

test('geri çağrılan partinin okutulan kutusu gönderilmez; kutunun üstündeki parti de çıkacağı parti de sayılır', async () => {
  const u = await urun(6, [['G1', SKT, 2], ['G2', SKT, 2], [null, SKT, 2]]);
  await cagir(u.id, 'G1', gonderen);
  await cagir(u.id, 'G9', gonderen);
  const gonder = (kutu) => gonderen.post(YOL, { hedef_sube_id: 2, kalemler: [{ ilac_id: u.id, adet: kutu.length }], karekodlar: kutu });
  uyarildi(await gonder([kod(u, 'GC1', 'G1')]), 'G1');
  uyarildi(await gonder([kod(u, 'GC1', 'g1')]), 'g1');
  uyarildi(await gonder([kod(u, 'GC2', 'G2'), kod(u, 'GC1', 'G1')]), 'G1');
  // Stokta parti numarasız duran kutunun üstünde geri çağrılan parti yazıyor
  const r = await gonder([kod(u, 'GC9', 'G9')]);
  uyarildi(r, 'G9');
  assert.equal(r.data.urunler, undefined, 'onayla geçilemez');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transfer_kalemleri WHERE ilac_id = ?').get(u.id).n, 0);
  assert.equal(stok(u.id, 1), 6);
  toplamTut(u.id, 6);
  // Geri çağrılmamış kutu gider; alıcı şubenin kaydı göndermeyi durdurmaz
  await cagir(u.id, 'G2', alici);
  iyi(await gonder([kod(u, 'GC2', 'G2')]));
  assert.deepEqual(partiler(u.id, 1), [['G1', SKT, 2], ['G2', SKT, 1], [null, SKT, 2]]);
  toplamTut(u.id, 6);
});

test('teslimde geri çağırma onayı yalnız gerçekten gelen satır için istenir', async () => {
  const { id } = await urun(6, [['R1', SKT, 3], ['R2', yerelGun(400), 3]]);
  const t = await yolla(id, 6);
  await cagir(id, 'R1', alici);
  uyarildi(await alici.post(`${YOL}/${t.id}/teslim-al`, {}), 'R1');
  uyarildi(await teslim(t, [1, 3]), 'R1');
  assert.equal(yolda(id), 6);
  toplamTut(id, 6);
  // Geri çağrılan partiden hiç kutu gelmedi: soru yok
  iyi(await teslim(t, [0, 3]));
  assert.deepEqual(partiler(id, 2), [['R2', yerelGun(400), 3]]);
  toplamTut(id, 6);

  const u = await urun(2);
  const t2 = await yolla(u.id, 2, { karekodlar: [kod(u, 'R1'), kod(u, 'R2')] });
  await cagir(u.id, 'L1', alici);
  uyarildi(await alici.post(`${YOL}/${t2.id}/teslim-al`, { karekodlar: [kod(u, 'R1')] }), 'L1');
  iyi(await alici.post(`${YOL}/${t2.id}/teslim-al`, { karekodlar: [] }));
  assert.equal(stok(u.id, 2), 0);
  toplamTut(u.id, 2);
});

test('parti numarasız satırda okutulan kutunun üstündeki geri çağrılmış parti de teslimde ve bulununca onay ister', async () => {
  const u = await urun(2, [[null, SKT, 2]]);
  const t = await yolla(u.id, 2, { karekodlar: [kod(u, 'N1', 'N5'), kod(u, 'N2', 'N6')] });
  await cagir(u.id, 'N5', alici);
  await cagir(u.id, 'N6', alici);
  const govde = { karekodlar: [kod(u, 'N1', 'N5')] };
  uyarildi(await alici.post(`${YOL}/${t.id}/teslim-al`, govde), 'N5');
  const { eksikler: [e] } = iyi(await alici.post(`${YOL}/${t.id}/teslim-al`, { ...govde, geri_cagirma_onay: true }));
  toplamTut(u.id, 2);
  const cozum = { sekil: 'alicida', karekod_idler: [e.kutular[0].id] };
  uyarildi(await coz(t, e, cozum, alici), 'N6');
  iyi(await coz(t, e, { ...cozum, geri_cagirma_onay: true }, alici));
  assert.equal(stok(u.id, 2), 2);
  toplamTut(u.id, 2);
});

test('alıcıda bulunan geri çağrılmış kutu onay ister; gönderene dönen ve kayıp yazılan istemez', async () => {
  const { id } = await urun(6);
  const t = await yolla(id, 6);
  let { eksikler: [e] } = iyi(await teslim(t, [2]));
  await cagir(id, 'L1', alici);
  await cagir(id, 'L1', gonderen);
  const r = await coz(t, e, { sekil: 'alicida', adet: 1 }, alici);
  uyarildi(r, 'L1');
  assert.ok(r.data.urunler.length, 'ekran onay sorabilir');
  assert.deepEqual([acikEksik(id), stok(id, 2)], [4, 2], 'onaysız hiçbir şey yazılmaz');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transfer_eksik_cozumleri WHERE eksik_id = ?').get(e.id).n, 0);
  uyarildi(await coz(t, e, { sekil: 'alicida', adet: 1, geri_cagirma_onay: 'true' }, alici), 'L1');
  toplamTut(id, 6);
  [e] = iyi(await coz(t, e, { sekil: 'alicida', adet: 1, geri_cagirma_onay: true }, alici)).eksikler;
  assert.deepEqual([e.kalan, stok(id, 2)], [3, 3]);
  toplamTut(id, 6);
  [e] = iyi(await coz(t, e, { sekil: 'gonderende', adet: 2 }, gonderen)).eksikler;
  toplamTut(id, 6);
  [e] = iyi(await coz(t, e, { sekil: 'kayip', adet: 1, neden: 'Kargoda kayboldu' }, gonderen)).eksikler;
  assert.equal(e.kalan, 0);
  toplamTut(id, 6);
});
