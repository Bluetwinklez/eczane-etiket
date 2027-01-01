// Alis faturasi: elle giris yardimcilari (barkod/ad ile urun ve son alis, tedarikci listesi),
// silme korumalari ve "bu aralikta yuklenen ama baska doneme dusen fatura" sayisi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-yardim-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const XML = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));

async function xmlYukle(base, e) {
  const res = await fetch(base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: XML });
  return { status: res.status, data: await res.json() };
}

test('elle giris yardimcilari: barkod, ad aramasi, son alis ve tedarikci listesi', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    assert.equal((await xmlYukle(s.base, e)).status, 201);

    // Katalogdaki urun: son alis bu subenin en son faturasindan gelir
    const u = (await e.get('/api/faturalar/yardim/urun?barkod=8699504010012')).data.urun;
    assert.equal(u.barkod, '8699504010012');
    assert.deepEqual(
      { fiyat: u.son_alim.birim_fiyat, kdv: u.son_alim.kdv_orani, isk: u.son_alim.iskonto_orani, tarih: u.son_alim.tarih },
      { fiyat: 15.5, kdv: 10, isk: 3.2258, tarih: '2026-10-03' }
    );
    assert.equal((await e.get(`/api/faturalar/yardim/urun?ilac_id=${u.id}`)).data.urun.id, u.id);

    // Katalogda olmayan barkod: urun yok; daha once gelen faturada fiyati olmayan satir oneri sayilmaz
    assert.deepEqual((await e.get('/api/faturalar/yardim/urun?barkod=8690000009999')).data, { urun: null, son_alim: null });
    // Fiyatli bir satirla gelmisse o bilgi onerilir
    db.prepare("UPDATE fatura_kalemleri SET birim_fiyat = 12, kdv_orani = 20 WHERE barkod = '8690000009999'").run();
    const yeni = (await e.get('/api/faturalar/yardim/urun?barkod=8690000009999')).data;
    assert.equal(yeni.urun, null);
    assert.deepEqual([yeni.son_alim.birim_fiyat, yeni.son_alim.kdv_orani], [12, 20]);
    assert.deepEqual((await e.get('/api/faturalar/yardim/urun?barkod=1')).data, { urun: null, son_alim: null });
    assert.deepEqual((await e.get('/api/faturalar/yardim/urun')).data, { urun: null, son_alim: null });

    // Ada gore: Turkce buyuk/kucuk harf farki gozetilmez, en fazla 10
    const ara = (await e.get(`/api/faturalar/yardim/urun-ara?q=${encodeURIComponent('PAROL')}`)).data;
    assert.ok(ara.some((x) => x.barkod === '8699504010012'));
    assert.ok(ara.length <= 10);
    assert.deepEqual((await e.get('/api/faturalar/yardim/urun-ara?q=p')).data, []);

    // Tedarikci listesi: faturadaki VKN ile, ayni ad tek satir
    const ted = (await e.get('/api/faturalar/yardim/tedarikciler')).data;
    const selcuk = ted.filter((t) => t.ad === 'Selçuk Ecza Deposu Tic. A.Ş.');
    assert.equal(selcuk.length, 1);
    assert.equal(selcuk[0].vkn, '4560012345');

    // Kasiyer fatura ekranina giremez
    const k = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await k.get('/api/faturalar/yardim/urun?barkod=8699504010012')).status, 403);
  } finally {
    await s.kapat();
  }
});

test('stoga alinmis ya da okunmakta olan fatura silinemez', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const { id } = (await e.post('/api/faturalar/elle')).data;
    db.prepare("UPDATE faturalar SET durum = 'okunuyor' WHERE id = ?").run(id);
    const okunurken = await e.del(`/api/faturalar/${id}`);
    assert.equal(okunurken.status, 409);
    db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(id);

    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('UPDATE faturalar SET mal_kabul_id = 77 WHERE id = ?').run(id);
    db.exec('PRAGMA foreign_keys = ON');
    const stoklu = await e.del(`/api/faturalar/${id}`);
    assert.equal(stoklu.status, 409);
    assert.match(stoklu.data.error, /mal kabul #77/);
    assert.ok(db.prepare('SELECT 1 FROM faturalar WHERE id = ?').get(id), 'fatura duruyor');

    // Mal kabul faturaya bagli (faturada isaret yok): yine silinmez
    const ikinci = (await e.post('/api/faturalar/elle')).data.id;
    const sube = db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(ikinci).sube_id;
    const mk = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_id) VALUES (?, ?)").run(sube, ikinci).lastInsertRowid);
    const bagli = await e.del(`/api/faturalar/${ikinci}`);
    assert.equal(bagli.status, 409);
    assert.match(bagli.data.error, new RegExp(`mal kabul #${mk}`));

    // Serbest fatura silinir
    const ucuncu = (await e.post('/api/faturalar/elle')).data.id;
    assert.equal((await e.del(`/api/faturalar/${ucuncu}`)).status, 204);
  } finally {
    await s.kapat();
  }
});

test('ozet: bu aralikta yuklenen ama fatura tarihi baska doneme dusen faturalar sayilir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    // Ayni dosyadaki ilk test ayni e-Faturayi yukledi (bellek ici veritabani paylasilir)
    const yuklenen = await xmlYukle(s.base, e);
    const id = yuklenen.status === 201 ? yuklenen.data.id : db.prepare("SELECT id FROM faturalar WHERE ettn = '3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b'").get().id;
    const yukleme = db.prepare("SELECT date(olusturma, '+3 hours') AS g, tarih FROM faturalar WHERE id = ?").get(id);
    assert.equal(yukleme.tarih, '2026-10-03');
    const o = (await e.get(`/api/faturalar/ozet?q=4560012345&bas=${yukleme.g}&bit=${yukleme.g}`)).data;
    assert.equal(o.adet, yukleme.g === '2026-10-03' ? 1 : 0);
    assert.equal(o.aralik_disi, yukleme.g === '2026-10-03' ? 0 : 1);
    // Fatura tarihini kapsayan aralikta listede gorunur, uyari yok
    const ekim = (await e.get('/api/faturalar/ozet?q=4560012345&bas=2026-10-01&bit=2026-10-31')).data;
    assert.equal(ekim.adet, 1);
    assert.equal(ekim.aralik_disi, 0);
    // Tarih suzgeci yoksa sayilmaz
    assert.equal((await e.get('/api/faturalar/ozet')).data.aralik_disi, 0);
  } finally {
    await s.kapat();
  }
});

test('ayın ilk günü gece yarısından sonra yüklenen tarihsiz fatura yeni aya yazılır', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    // UTC 30 Nisan 22:30 = Türkiye 1 Mayıs 01:30
    const id = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, toplam, olusturma) VALUES (1, 'elle', 'okundu', 'Gece Yarısı Deposu', 110, '2026-04-30 22:30:00')").run().lastInsertRowid);
    const idler = async (bas, bit) => (await e.get(`/api/faturalar?q=${encodeURIComponent('Gece Yarısı')}&bas=${bas}&bit=${bit}`)).data.map((f) => f.id);
    assert.deepEqual(await idler('2026-05-01', '2026-05-31'), [id]);
    assert.deepEqual(await idler('2026-04-01', '2026-04-30'), []);
    const { damgaYerelGun } = require('../server/zaman');
    assert.equal(damgaYerelGun('2026-04-30 22:30:00'), '2026-05-01');
    assert.equal(damgaYerelGun('2026-04-30T22:30:00.000Z'), '2026-05-01');
    assert.equal(damgaYerelGun('2026-04-30 20:30:00'), '2026-04-30');
    assert.equal(damgaYerelGun(null), '');
  } finally {
    await s.kapat();
  }
});

test('elle fatura çok ileri tarihle açılmaz; 31 gün, vade ve SKT serbesttir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ac = (no, tarih) => e.post('/api/faturalar/elle', { tedarikci_ad: 'Sentetik İleri Depo', fatura_no: no, tarih, toplam: 10 });
    const once = db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
    for (const gun of [32, 5 * 365]) {
      const r = await ac('ILERI-1', yerelGun(gun));
      assert.equal(r.status, 400);
      assert.match(r.data.error, /Fatura tarihi bugünden en çok 31 gün ileride olabilir/);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once);
    assert.equal((await ac('ILERI-2', yerelGun(31))).status, 201);
    const bugun = await ac('ILERI-3', yerelGun());
    assert.equal(bugun.status, 201);
    const r = await e.put(`/api/faturalar/${bugun.data.id}`, { vade_tarihi: yerelGun(400), kalemler: [{ urun_adi: 'Sentetik Ürün', miktar: 1, birim_fiyat: 10, tutar: 10, skt: yerelGun(5 * 365) }] });
    assert.equal(r.status, 200);
  } finally {
    await s.kapat();
  }
});

test('çok ileri tarihli fatura taslak kalır, onayda ayrıca sorulur', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const id = (await e.post('/api/faturalar/elle', { tedarikci_ad: 'Sentetik İleri Onay Depo', fatura_no: 'ILERI-ONAY-1' })).data.id;
    const govde = (tarih) => ({ tarih, kdv_haric: 10, kdv: 1, toplam: 11, kalemler: [{ urun_adi: 'Sentetik İleri Ürün', miktar: 1, birim_fiyat: 10, tutar: 10, kdv_orani: 10 }] });
    assert.equal((await e.put(`/api/faturalar/${id}`, govde(yerelGun(400)))).status, 200);
    const onayla = (tarih, kontrol_onay) => e.put(`/api/faturalar/${id}`, { ...govde(tarih), onayla: true, kontrol_onay });
    const r = await onayla(yerelGun(400), []);
    assert.equal(r.status, 409);
    assert.ok(r.data.eksik.includes('tarih'), JSON.stringify(r.data));
    const makul = await onayla(yerelGun(), []);
    assert.ok(!(makul.data.eksik || []).includes('tarih'));
    assert.equal((await onayla(yerelGun(400), r.data.eksik)).status, 200);
  } finally {
    await s.kapat();
  }
});
