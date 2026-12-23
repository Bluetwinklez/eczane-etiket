// Toplu onay: her fatura sırayla tek fatura yolundan geçer; elle kontrol gereken, değişen ya da hatalı fatura onaylanmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-toplu-onay-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const T = require('../public/js/views/faturaTopluOnay.js');

let sunucu;
let eczaci;
let kasiyer;
let sayac = 0;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('TOPLU ONAY ÜRÜNÜ', '8690000000777', 100, 150)").run();
});
test.after(() => sunucu.kapat());

// Tarayıcıdaki Api ile aynı hata biçimi (err.status, err.data); istek sırası ve eşzamanlılık kaydedilir.
function apiYap(istemci, gunluk = []) {
  let acik = 0;
  const cagir = async (yontem, url, govde) => {
    assert.equal(acik, 0, 'paralel istek yapılmamalı');
    acik++;
    gunluk.push(`${yontem} ${url}`);
    const r = yontem === 'GET' ? await istemci.get(url) : await istemci.put(url, govde);
    acik--;
    if (r.status >= 400) throw Object.assign(new Error(r.data.error), { status: r.status, data: r.data });
    return r.data;
  };
  return { get: (u) => cagir('GET', u), put: (u, b) => cagir('PUT', u, b) };
}

async function fatura(ek = {}, kalemEki = {}) {
  const no = `TO-${++sayac}`;
  const id = (await eczaci.post('/api/faturalar/elle', {})).data.id;
  const r = await eczaci.put(`/api/faturalar/${id}`, {
    tedarikci_ad: `Toplu Depo ${sayac}`, fatura_no: no, tarih: '2026-12-10', kdv_haric: 100, kdv: 0, toplam: 100, ...ek,
    kalemler: [{ urun_adi: 'TOPLU ONAY ÜRÜNÜ', barkod: '8690000000777', birim: 'KUTU', miktar: 1, birim_fiyat: 100, kdv_orani: 0, kdv_tutari: 0, tutar: 100, ...kalemEki }]
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return id;
}
const liste = async () => (await eczaci.get('/api/faturalar')).data;
const secimler = async (...idler) => {
  const hepsi = await liste();
  return idler.map((id) => T.ozetBilgi(hepsi.find((x) => x.id === id)));
};
const satir = (id) => db.prepare('SELECT durum, mal_kabul_id, onay_kontrol FROM faturalar WHERE id = ?').get(id);

test('karışık seçim: temiz onaylanır, elle kontrol ve değişen onaylanmaz, hata diğerlerini durdurmaz', async () => {
  const temiz = await fatura();
  const tutarsiz = await fatura({ toplam: 999 });
  const degisen = await fatura();
  const silinen = await fatura();
  const sonuncu = await fatura();
  const secim = await secimler(temiz, tutarsiz, degisen, silinen, sonuncu);
  assert.equal((await eczaci.put(`/api/faturalar/${degisen}`, { notlar: 'başkası yazdı' })).status, 200);
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(silinen);

  const gunluk = [];
  const s = await T.calistir(apiYap(eczaci, gunluk), secim);
  assert.deepEqual(s.map((x) => x.tur), ['onay', 'elle', 'degisti', 'hata', 'onay']);
  assert.ok(s[1].neden.length > 0);
  assert.equal(satir(temiz).durum, 'onaylandi');
  assert.equal(satir(temiz).mal_kabul_id, null);
  assert.deepEqual(JSON.parse(satir(temiz).onay_kontrol).isaretlenen, []);
  assert.notEqual(satir(tutarsiz).durum, 'onaylandi');
  assert.notEqual(satir(degisen).durum, 'onaylandi');
  assert.equal(db.prepare('SELECT notlar FROM faturalar WHERE id = ?').get(degisen).notlar, 'başkası yazdı');
  assert.deepEqual(gunluk.filter((x) => x.startsWith('PUT')), [`PUT /api/faturalar/${temiz}`, `PUT /api/faturalar/${sonuncu}`]);
});

test('kontrol listesi maddesi (kataloğa bağlı olmayan satır) kendiliğinden işaretlenmez', async () => {
  const id = await fatura({}, { urun_adi: 'Katalogda olmayan', barkod: '8699999999998' });
  // Okuma uyarısı olmasa da sunucunun kontrol listesi bu satırı sorunlu sayar
  db.prepare("UPDATE faturalar SET durum = 'okundu', uyarilar = NULL WHERE id = ?").run(id);
  const [s] = await T.calistir(apiYap(eczaci), await secimler(id));
  assert.equal(s.tur, 'elle');
  assert.match(s.neden, /Katalogdaki/);
  assert.equal(satir(id).durum, 'okundu');
});

test('stoğa alma: TL fatura stoğa girer, dövizli fatura onaylanmaz ya da stokta bekler', async () => {
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Toplu Depo', '7800000001')").run();
  const tl = await fatura({ tedarikci_vkn: '7800000001' });
  const doviz = await fatura({ para_birimi: 'USD' });
  const s = await T.calistir(apiYap(eczaci), await secimler(tl, doviz), { stok: true });
  assert.equal(s[0].tur, 'stok', s[0].neden);
  assert.ok(satir(tl).mal_kabul_id);
  assert.ok(['bekliyor', 'elle'].includes(s[1].tur), s[1].tur);
  assert.ok(s[1].neden);
  assert.equal(satir(doviz).mal_kabul_id, null);
});

test('yetkisiz kullanıcı onaylayamaz; durdurulunca süren fatura biter, kalanlar işlenmez', async () => {
  const a = await fatura();
  const b = await fatura();
  const secim = await secimler(a, b);
  const yetkisiz = await T.calistir(apiYap(kasiyer), secim);
  assert.deepEqual(yetkisiz.map((x) => x.tur), ['hata', 'hata']);
  assert.notEqual(satir(a).durum, 'onaylandi');

  let dur = false;
  const s = await T.calistir(apiYap(eczaci), secim, { iptalMi: () => dur, ilerleme: () => { dur = true; } });
  assert.deepEqual(s.map((x) => x.tur), ['onay', 'calismadi']);
  assert.equal(satir(a).durum, 'onaylandi');
  assert.notEqual(satir(b).durum, 'onaylandi');
});

test('yalnız onaylanabilir faturalar seçilir; toplam para birimine göre kuruşla toplanır', () => {
  const temel = { durum: 'okundu', kalem_sayisi: 1 };
  assert.equal(T.secilebilirMi(temel), true);
  for (const ek of [{ durum: 'onaylandi' }, { durum: 'okunuyor' }, { durum: 'hata' }, { kalem_sayisi: 0 }, { mal_kabul_id: 4 },
    { iptal_tarihi: '2026-12-01' }, { mukerrer_fatura_id: 2 }, { tedarikci_hareket_id: 3 }]) {
    assert.equal(T.secilebilirMi({ ...temel, ...ek }), false, JSON.stringify(ek));
  }
  const x = (toplam, para_birimi, belge_turu = 'alis') => T.ozetBilgi({ id: 1, toplam, para_birimi, belge_turu });
  assert.deepEqual(T.toplamlar([x(0.1, 'TRY'), x(0.2, null), x(0.05, 'TRY', 'iade'), x(5, 'USD')]),
    [{ para: 'TRY', kurus: 25 }, { para: 'USD', kurus: 500 }]);
});

test('dakikalık istek sınırına takılan fatura hata sayılmaz; beklenip yeniden denenir', async () => {
  const secim = await secimler(await fatura(), await fatura());
  const api = apiYap(eczaci);
  let ret = 2;
  const sinirli = { get: api.get, put: (u, g) => (ret-- > 0 ? Promise.reject(Object.assign(new Error('İstek sınırına ulaşıldı.'), { status: 429 })) : api.put(u, g)) };
  const beklemeler = [];
  const s = await T.calistir(sinirli, secim, { bekle: async (ms) => { beklemeler.push(ms); } });
  assert.deepEqual(s.map((x) => x.tur), ['onay', 'onay']);
  assert.equal(beklemeler.length, 2);
  assert.ok(secim.every((x) => satir(x.id).durum === 'onaylandi'));
});
