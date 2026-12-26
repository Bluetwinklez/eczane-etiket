// İkinci sayımda iki okutma arasındaki stok hareketi: ürün yeniden sayıma düşer, "ikinci sayımı kullan" kararı verilemez.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu, admin, kasiyer, sira = 0, okumaNo = 0;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());

const GS = '\x1d';
const stok = (id, sube = 1) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(id, sube)?.stok ?? 0;

async function urun() {
  sira++;
  const r = await admin.post('/api/ilaclar', { ad: `Deneme Ürün ${sira}`, barkod: String(8690000200000 + sira), satis_fiyati: 100, alis_fiyati: 50, stok: 10 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ...r.data, kod: Array.from({ length: 12 }, (_, i) => `01${r.data.barkod.padStart(14, '0')}21IS${i}${GS}17291231${GS}10P1`) };
}
async function sat(u, adet = 1, ek = {}) {
  const r = await admin.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet }], odeme_tipi: 'nakit', ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

// Birinci sayımı farkla bitirip ikinci sayımı başlatır.
async function ikinciBaslat(u, ilkOkutulan = 4) {
  for (const x of (await admin.get('/api/sayimlar')).data.filter((y) => y.durum === 'acik')) await admin.post(`/api/sayimlar/${x.id}/iptal`, {});
  const { data: s } = await admin.post('/api/sayimlar', { tur: 'karekod' });
  const url = `/api/raf-sayim/${s.id}`;
  const paket = (kodlar) => ({ okumalar: kodlar.map((ham) => ({ id: `ikinci-okuma-${++okumaNo}`, ham })) });
  const y = {
    oku: async (kodlar, kim = admin) => {
      const r = await kim.post(`${url}/ikinci-sayim/okumalar`, paket(kodlar));
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.ok(r.data.sonuclar.every((x) => x.durum === 'eklendi'), JSON.stringify(r.data));
      return r.data.sonuclar.at(-1);
    },
    elle: (sayilan, ek = {}) => admin.post(`${url}/ikinci-sayim/okumalar`, { ilac_id: u.id, sayilan, ...ek }),
    baslat: (govde = { ilac_idler: [u.id] }) => admin.post(`${url}/ikinci-sayim/baslat`, govde),
    bitir: () => admin.post(`${url}/ikinci-sayim/${u.id}/tamamla`, {}),
    karar: (karar = 'ikinci') => admin.post(`${url}/ikinci-sayim/${u.id}/karar`, { karar, gerekce: 'Deneme kararı' }),
    satir: async (kim = admin) => (await kim.get(`${url}/ikinci-sayim`)).data.satirlar.find((x) => x.ilac_id === u.id),
    sonuc: async (durum = 'tumu') => (await admin.get(`${url}/sonuc?durum=${durum}`)).data.satirlar.find((x) => x.id === u.id),
    tamamla: () => admin.post(`/api/sayimlar/${s.id}/tamamla`, { skt_incelendi: true })
  };
  assert.equal((await admin.post(`${url}/okumalar`, paket(u.kod.slice(0, ilkOkutulan)))).status, 200);
  const b = await y.baslat();
  assert.equal(b.status, 201, JSON.stringify(b.data));
  return y;
}
async function kullanVeBitir(y, u, beklenen) {
  const karar = await y.karar();
  assert.equal(karar.status, 200, JSON.stringify(karar.data));
  const bitti = await y.tamamla();
  assert.equal(bitti.status, 200, JSON.stringify(bitti.data));
  assert.equal(stok(u.id), beklenen);
}
async function reddedildi(y, u) {
  const r = await y.karar();
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'YENIDEN_SAYIM_GEREKLI');
  assert.ok(r.data.error.includes(u.ad));
}

test('iki okutma arasındaki satış ikinci kararını durdurur; yeniden başlatınca stok doğru çıkar', async () => {
  const u = await urun();
  const y = await ikinciBaslat(u);
  await y.oku(u.kod.slice(0, 5));
  await sat(u); // henüz okutulmamış kutu
  const son = await y.oku(u.kod.slice(5, 9));
  await reddedildi(y, u);
  assert.equal(stok(u.id), 9);
  assert.equal(son.yeniden_sayim, true);
  assert.ok(son.yeniden_sayim_mesaji.includes(u.ad));

  assert.equal((await y.satir()).yeniden_sayim, true);
  const sonuc = await y.sonuc('yeniden_sayim');
  assert.equal(sonuc.yeniden_sayim, 1);
  assert.equal(sonuc.kontrol_durumu, 'yeniden_sayim');
  const engel = await y.tamamla();
  assert.equal(engel.status, 409);
  assert.ok(engel.data.engeller.some((e) => e.kod === 'YENIDEN_SAYIM_GEREKLI' && e.mesaj.includes(u.ad)));

  // Aynı satış, sonraki okutmada uyarıyı kaldırmaz; ikinci sayım bitirilse de karar verilemez
  assert.equal((await y.oku(u.kod.slice(9, 10))).yeniden_sayim, true);
  assert.equal((await y.bitir()).status, 200);
  await reddedildi(y, u);

  assert.equal((await y.baslat()).status, 201);
  const temiz = await y.satir();
  assert.deepEqual([temiz.durum, temiz.ikinci_sayim, temiz.yeniden_sayim], ['acik', 0, false]);
  assert.equal((await y.oku(u.kod.slice(0, 9))).yeniden_sayim, undefined);
  await kullanVeBitir(y, u, 9);
});

test('aradaki iade ve mal kabul da yeniden sayım ister', async () => {
  const iadeli = await urun();
  const satis = await sat(iadeli, 2);
  let y = await ikinciBaslat(iadeli);
  await y.oku(iadeli.kod.slice(0, 5));
  const kalem = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ?').get(satis.id).id;
  assert.equal((await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: kalem, adet: 1 }], neden: 'deneme' })).status, 201);
  assert.equal((await y.oku(iadeli.kod.slice(5, 9))).yeniden_sayim, true);
  await reddedildi(y, iadeli);

  const kabullu = await urun();
  y = await ikinciBaslat(kabullu);
  await y.oku(kabullu.kod.slice(0, 5));
  assert.equal((await admin.post('/api/mal-kabul', { tedarikci_id: 1, faturasiz_kabul_onay: true, kalemler: [{ ilac_id: kabullu.id, adet: 2, alis_fiyati: 50 }] })).status, 201);
  assert.equal((await y.oku(kabullu.kod.slice(5, 12))).yeniden_sayim, true);
  await reddedildi(y, kabullu);
});

test('ilk okutmadan önceki ve son okutmadan sonraki hareket ikinci sayımı bozmaz', async () => {
  const once = await urun();
  let y = await ikinciBaslat(once);
  await sat(once);
  await y.oku(once.kod.slice(0, 5));
  assert.equal((await y.oku(once.kod.slice(5, 9))).yeniden_sayim, undefined);
  await kullanVeBitir(y, once, 9);

  const sonra = await urun();
  y = await ikinciBaslat(sonra);
  await y.oku(sonra.kod.slice(0, 5));
  await y.oku(sonra.kod.slice(5, 10));
  await sat(sonra, 2);
  assert.equal((await y.satir()).yeniden_sayim, false);
  await kullanVeBitir(y, sonra, 8);
});

test('başka ürünün ve başka şubenin hareketi uyarı vermez', async () => {
  const u = await urun(), baska = await urun();
  const y = await ikinciBaslat(u);
  await y.oku(u.kod.slice(0, 5));
  await sat(baska);
  db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, 2, 'cikis', 1, 'Deneme çıkışı')").run(u.id);
  assert.equal((await y.oku(u.kod.slice(5, 10))).yeniden_sayim, undefined);
  await kullanVeBitir(y, u, 10);
});

test('satılan kutu ikinci sayımda okutulmuşsa kesin düşülür; yalnız birinci sayımda okutulmuş olması yetmez', async () => {
  const okutulmus = await urun();
  let y = await ikinciBaslat(okutulmus);
  await y.oku(okutulmus.kod.slice(0, 5));
  await sat(okutulmus, 1, { karekodlar: [okutulmus.kod[0]] });
  assert.equal((await y.oku(okutulmus.kod.slice(5, 10))).yeniden_sayim, undefined);
  await kullanVeBitir(y, okutulmus, 9);

  const okutulmamis = await urun();
  y = await ikinciBaslat(okutulmamis, 9);
  await y.oku(okutulmamis.kod.slice(0, 5));
  await sat(okutulmamis, 1, { karekodlar: [okutulmamis.kod[8]] });
  assert.equal((await y.oku([...okutulmamis.kod.slice(5, 8), okutulmamis.kod[9]])).yeniden_sayim, true);
  await reddedildi(y, okutulmamis);
});

test('elle girilen ikinci sayım tek okumadır: uyarıyı kaldırır, üstüne okutunca yeniden denetlenir', async () => {
  const u = await urun();
  let y = await ikinciBaslat(u);
  await y.oku(u.kod.slice(0, 5));
  await sat(u);
  assert.equal((await y.oku(u.kod.slice(5, 6))).yeniden_sayim, true);
  assert.equal((await y.elle(9)).status, 200);
  assert.equal((await y.satir()).yeniden_sayim, false);
  await sat(u);
  await kullanVeBitir(y, u, 8);

  const v = await urun();
  y = await ikinciBaslat(v);
  assert.equal((await y.elle(5)).status, 200);
  await sat(v);
  assert.equal((await y.oku(v.kod.slice(5, 9))).yeniden_sayim, true);
  await reddedildi(y, v);
  // Birinci sayımın adedi ayrı düzeltilse de bozuk ikinci sayım kullanılamaz; birinci sayım korunabilir
  assert.equal((await y.karar('birinci')).status, 200);
});

test('birinci sayımda farkı kalmayan ürünün bozuk ikinci sayımı da yeniden başlatılabilir', async () => {
  const u = await urun();
  const y = await ikinciBaslat(u, 9);
  await y.oku(u.kod.slice(0, 5));
  db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, 1, 'cikis', 1, 'Deneme çıkışı')").run(u.id);
  db.prepare('UPDATE ilac_stok SET stok = 8 WHERE ilac_id = ? AND sube_id = 1').run(u.id);
  assert.equal((await y.oku(u.kod.slice(5, 8))).yeniden_sayim, true);
  assert.equal((await y.sonuc()).fark, 0);
  assert.equal((await y.baslat({})).status, 201);
  await y.oku(u.kod.slice(0, 8));
  await kullanVeBitir(y, u, 8);
});

test('sayan çalışan uyarıyı görür ama hareket adedini görmez', async () => {
  const u = await urun();
  const y = await ikinciBaslat(u);
  await y.oku(u.kod.slice(0, 5), kasiyer);
  await sat(u);
  const r = await y.oku(u.kod.slice(5, 9), kasiyer);
  assert.equal(r.yeniden_sayim, true);
  assert.ok(!/\d kutu/.test(r.yeniden_sayim_mesaji));
  const satir = await y.satir(kasiyer);
  assert.equal(satir.yeniden_sayim, true);
  assert.equal(satir.sistem_stok, undefined);
  assert.ok(!/\d kutu/.test(JSON.stringify(satir)));
});
