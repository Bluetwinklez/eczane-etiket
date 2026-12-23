// Çek/senet hesaba işlenir: alınan belge müşterinin, verilen ya da ciro edilen belge tedarikçinin borcunu bir kez düşürür;
// karşılıksız/iade ters kayıtla borcu yeniden açar. Kasaya ve karta girmez.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { yerelGun } = require('../server/zaman');
const { kilitAyarla } = require('../server/donemKilidi');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let sube;
let no = 0;
const gun = yerelGun();
const kr = (n) => Math.round(n * 100);
const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const red = (r, kod, status = 409) => { assert.deepEqual([r.status, r.data.kod], [status, kod], JSON.stringify(r.data)); return r.data; };

async function borclu(tutar = 1000) {
  const { id } = iyi(await admin.post('/api/musteriler', { ad_soyad: `Deneme Kişi ${++no}` }));
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, tarih) VALUES (?, ?, 'borc', ?, 'Deneme borcu', datetime('now', '-40 days'))").run(id, sube, tutar);
  return id;
}
async function depo(tutar = 1000) {
  const { id } = iyi(await admin.post('/api/tedarikciler', { firma_adi: `Deneme Depo ${++no}` }));
  if (tutar) iyi(await admin.post(`/api/tedarikciler/${id}/hareketler`, { tip: 'fatura', tutar, belge_no: `F${no}` }));
  return id;
}
const cekYaz = (ek, istemci = eczaci, basliklar) => istemci.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'Deneme', tutar: 100, vade_tarihi: yerelGun(30), ...ek }, basliklar);
const cek = async (ek) => iyi(await cekYaz(ek));
const durum = (id, d, ek = {}, istemci = eczaci) => istemci.put(`/api/cek-senet/${id}/durum`, { durum: d, ...ek });
const isle = (id, govde, istemci = eczaci, basliklar) => istemci.post(`/api/cek-senet/${id}/hesaba-isle`, govde, basliklar);
const hesap = async (id) => iyi(await admin.get(`/api/veresiye/${id}`));
const borc = async (id) => (await hesap(id)).bakiye;
const depoHesabi = async (id) => iyi(await admin.get(`/api/tedarikciler/${id}/cari`));
const depoBorcu = async (id) => (await depoHesabi(id)).bakiye;
const kasaOzeti = async (tarih = gun) => iyi(await admin.get(`/api/kasa-kapanislari/ozet?tarih=${tarih}`));
const kasaRaporu = async (tarih = gun) => iyi(await admin.get(`/api/muhasebe/kasa?baslangic=${tarih}&bitis=${tarih}`)).find((r) => r.tarih === tarih);
const listede = async (id) => iyi(await admin.get('/api/cek-senet')).belgeler.find((b) => b.id === id);
const cekSatirlari = (id) => [
  db.prepare('SELECT COUNT(*) AS n FROM cari_hareketler WHERE cek_senet_id = ?').get(id).n,
  db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE cek_senet_id = ?').get(id).n
];

// Kasa kapanışı, X raporu, muhasebe kasa raporu ve gün sonu özeti aynı tutarları vermeli
async function uyumluKasa() {
  const o = await kasaOzeti();
  const r = await kasaRaporu();
  const g = require('../server/gunSonuOzeti').ozetOlustur(sube, gun);
  const x = iyi(await admin.get('/api/kasa-kapanislari/x-raporu'));
  assert.deepEqual([kr(r.beklenen_nakit), kr(r.kart), kr(r.tahsilat), kr(r.tahsilat_cek), kr(r.ciro)],
    [kr(o.nakit), kr(o.kart), kr(o.tahsilat), kr(o.tahsilat_cek), kr(o.toplam)]);
  assert.deepEqual([kr(g.kasa.kart), kr(g.kasa.tahsilat), kr(g.kasa.tahsilat_cek)], [kr(o.kart), kr(o.tahsilat), kr(o.tahsilat_cek)]);
  assert.deepEqual([x.nakit, x.kart, x.tahsilat_cek], [o.nakit, o.kart, o.tahsilat_cek]);
  assert.equal(kr(o.tahsilat), kr(o.tahsilat_nakit) + kr(o.tahsilat_kart) + kr(o.tahsilat_havale) + kr(o.tahsilat_cek));
  return o;
}

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  db.prepare('UPDATE kullanicilar SET sube_id = ?').run(sube);
  iyi(await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit' }));
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

test('alınan çek müşterinin borcunu düşürür; ekstrede Çek/senet yazar, nakde ve karta girmez, tahsil edilince ikinci kez yazılmaz', async () => {
  const m = await borclu(100.1);
  const once = await uyumluKasa();
  const c = await cek({ musteri_id: m, tutar: 30.3 });
  assert.equal(await borc(m), 69.8);
  const sonra = await uyumluKasa();
  assert.deepEqual(['nakit', 'kart', 'tahsilat_havale', 'tahsilat', 'tahsilat_cek', 'toplam'].map((a) => kr(sonra[a]) - kr(once[a])), [0, 0, 0, 3030, 3030, 0]);
  const e = iyi(await admin.get(`/api/veresiye/${m}/ekstre`));
  assert.deepEqual([e.toplam_alacak, e.kapanis_bakiyesi], [30.3, 69.8]);
  const yazi = await (await fetch(`${sunucu.base}/api/veresiye/${m}/ekstre?bicim=yazdir`, { headers: { Cookie: admin.cerez() } })).text();
  assert.match(yazi, /\(Çek\/senet\)/);
  assert.equal((await listede(c.id)).hesap_musteri.id, m);
  iyi(await durum(c.id, 'tahsil_edildi'));
  assert.equal(await borc(m), 69.8);
  assert.deepEqual(cekSatirlari(c.id), [1, 0]);
  iyi(await durum(c.id, 'portfoyde'));
  assert.deepEqual([await borc(m), cekSatirlari(c.id)], [69.8, [1, 0]]);
  const csv = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}&format=csv`)).data;
  assert.match(csv, /çek\/senet kısmı/);
  assert.match(require('../server/gunSonuOzeti').epostaIcerigi(require('../server/gunSonuOzeti').ozetOlustur(sube, gun)).metin, /çek\/senet [\d.,]+ TL, kasaya girmez/);
});

test('verilen senet tedarikçiye borcu düşürür; ödenince ikinci kez yazılmaz, iade edilince borç açılır', async () => {
  const t = await depo(500.55);
  const c = await cek({ tur: 'senet', yon: 'verilen', tedarikci_id: t, tutar: 200.25, belge_no: 'S-1' });
  assert.equal(await depoBorcu(t), 300.3);
  assert.equal((await depoHesabi(t)).hareketler[0].odeme_sekli, 'senet');
  iyi(await durum(c.id, 'odendi'));
  assert.equal(await depoBorcu(t), 300.3);
  iyi(await durum(c.id, 'portfoyde'));
  iyi(await durum(c.id, 'iade'));
  assert.equal(await depoBorcu(t), 500.55);
  const d = await depoHesabi(t);
  assert.deepEqual([d.acik_faturalar[0].kalan, d.hareketler.filter((h) => h.cek_senet_id === c.id).length], [500.55, 2]);
  assert.deepEqual(cekSatirlari(c.id), [0, 2]);
});

test('hesap seçilmezse yalnız liste kaydı tutulur', async () => {
  const [a, v] = [await cek({}), await cek({ yon: 'verilen' })];
  iyi(await durum(a.id, 'karsiliksiz'));
  iyi(await durum(v.id, 'odendi'));
  assert.deepEqual([cekSatirlari(a.id), cekSatirlari(v.id)], [[0, 0], [0, 0]]);
  assert.equal((await listede(a.id)).hesap_musteri, null);
});

test('karşılıksız: ters kayıt bir kez yazılır, asıl satır kalır; portföye alınıp yeniden karşılıksız çıkarsa yine tam açılır', async () => {
  const m = await borclu(250);
  const once = await uyumluKasa();
  const c = await cek({ musteri_id: m, tutar: 99.99 });
  iyi(await durum(c.id, 'karsiliksiz'));
  iyi(await durum(c.id, 'karsiliksiz'));
  assert.deepEqual([await borc(m), cekSatirlari(c.id)], [250, [2, 0]]);
  let h = (await hesap(m)).hareketler;
  assert.deepEqual(h.map((x) => [x.tip, x.bakiye]), [['borc', 250], ['tahsilat', 150.01], ['borc', 250]]);
  assert.deepEqual([h[1].geri_alindi, h[1].geri_alinabilir, h[0].ters_hareket_id], [true, false, h[1].id]);
  assert.equal(kr((await uyumluKasa()).tahsilat), kr(once.tahsilat));
  const e = iyi(await admin.get(`/api/veresiye/${m}/ekstre`));
  assert.deepEqual([e.toplam_borc, e.toplam_alacak, e.kapanis_bakiyesi], [0, 0, 250]);
  iyi(await durum(c.id, 'portfoyde'));
  assert.equal(await borc(m), 150.01);
  iyi(await durum(c.id, 'iade'));
  h = (await hesap(m)).hareketler;
  assert.deepEqual([h[0].bakiye, cekSatirlari(c.id)], [250, [4, 0]]);
  assert.equal(iyi(await admin.get('/api/veresiye')).musteriler.find((x) => x.id === m).son_tahsilat, null);
});

test('ciro: tedarikçi borcu düşer, karşılıksız çıkınca iki borç da açılır; portföye alınca yalnız ciro geri alınır', async () => {
  const [m, t] = [await borclu(400), await depo(700)];
  const c = await cek({ musteri_id: m, tutar: 150.5 });
  iyi(await durum(c.id, 'ciro_edildi', { tedarikci_id: t }));
  assert.deepEqual([await borc(m), await depoBorcu(t)], [249.5, 549.5]);
  assert.equal((await listede(c.id)).hesap_tedarikci.id, t);
  iyi(await durum(c.id, 'portfoyde'));
  assert.deepEqual([await borc(m), await depoBorcu(t)], [249.5, 700]);
  iyi(await durum(c.id, 'ciro_edildi', { tedarikci_id: t }));
  iyi(await durum(c.id, 'karsiliksiz'));
  iyi(await durum(c.id, 'karsiliksiz'));
  assert.deepEqual([await borc(m), await depoBorcu(t), cekSatirlari(c.id)], [400, 700, [2, 4]]);
  assert.doesNotMatch(JSON.stringify((await depoHesabi(t)).hareketler), /Deneme Kişi/, 'müşteri adı tedarikçi hesabına yazılmaz');
  const v = await cek({ yon: 'verilen' });
  assert.equal((await durum(v.id, 'ciro_edildi', { tedarikci_id: t })).status, 400);
  const p = await cek({});
  assert.equal((await durum(p.id, 'tahsil_edildi', { tedarikci_id: t })).status, 400, 'tedarikçi yalnız ciroda seçilir');
  assert.equal((await durum(p.id, 'ciro_edildi', { tedarikci_id: 999999 })).status, 404);
  assert.equal((await listede(p.id)).durum, 'portfoyde');
});

test('çek satırı başka ekrandan geri alınamaz; hesaba işlenmiş belge silinemez', async () => {
  const [m, t] = [await borclu(), await depo()];
  const a = await cek({ musteri_id: m });
  const v = await cek({ yon: 'verilen', tedarikci_id: t });
  const satir = db.prepare('SELECT id FROM cari_hareketler WHERE cek_senet_id = ?').get(a.id).id;
  red(await admin.post(`/api/veresiye/tahsilat/${satir}/geri-al`, {}), 'cek_senet');
  const odeme = db.prepare('SELECT id FROM tedarikci_hareketleri WHERE cek_senet_id = ?').get(v.id).id;
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${odeme}`)).status, 409);
  red(await admin.post(`/api/muhasebe/hareket/${odeme}/ters-islem`, { gerekce: 'Yanlış kayıt denemesi' }), 'cek_senet');
  red(await admin.del(`/api/cek-senet/${a.id}`), 'hesaba_islenmis');
  red(await admin.del(`/api/cek-senet/${v.id}`), 'hesaba_islenmis');
  assert.deepEqual([await borc(m), await depoBorcu(t)], [900, 900]);
  assert.equal((await admin.post(`/api/veresiye/${m}/tahsilat`, { tutar: 1, odeme_tipi: 'cek_senet' })).status, 400, 'çek tahsilat ekranından girilmez');
  iyi(await durum(v.id, 'iade'));
  assert.equal(await depoBorcu(t), 1000);
  assert.equal((await admin.del(`/api/tedarikciler/${t}`)).status, 409);
});

test('eski kayıt kendiliğinden işlenmez; "Hesaba işle" elle girilmiş aynı ödemeyi sorar, karar kullanıcınındır', async () => {
  const [m, t] = [await borclu(), await depo()];
  const c = await cek({ tutar: 120.4 });
  assert.deepEqual([await borc(m), (await listede(c.id)).islenebilir], [1000, ['musteri']]);
  iyi(await eczaci.post(`/api/veresiye/${m}/tahsilat`, { tutar: 120.4, odeme_tipi: 'nakit' }));
  const uyari = red(await isle(c.id, { musteri_id: m }), 'benzer_odeme');
  assert.deepEqual(uyari.benzer.map((b) => [b.tarih, b.tutar]), [[gun, 120.4]]);
  assert.deepEqual(cekSatirlari(c.id), [0, 0]);
  iyi(await isle(c.id, { musteri_id: m, benzer_onay: true }));
  assert.equal(await borc(m), 759.2);
  assert.equal(db.prepare('SELECT musteri_id AS m FROM cek_senetler WHERE id = ?').get(c.id).m, m);
  red(await isle(c.id, { musteri_id: await borclu() }), 'zaten_islendi');
  // Geri alınmış elle ödeme benzer sayılmaz; farklı tutar da sayılmaz
  const m2 = await borclu();
  const th = iyi(await eczaci.post(`/api/veresiye/${m2}/tahsilat`, { tutar: 100 })).id;
  iyi(await eczaci.post(`/api/veresiye/tahsilat/${th}/geri-al`, {}));
  iyi(await eczaci.post(`/api/veresiye/${m2}/tahsilat`, { tutar: 100.01 }));
  iyi(await isle((await cek({})).id, { musteri_id: m2 }));

  iyi(await admin.post(`/api/tedarikciler/${t}/hareketler`, { tip: 'odeme', tutar: 100, odeme_sekli: 'cek' }));
  const v = await cek({ yon: 'verilen' });
  red(await isle(v.id, { tedarikci_id: t }), 'benzer_odeme');
  iyi(await isle(v.id, { tedarikci_id: t, benzer_onay: true }));
  assert.equal(await depoBorcu(t), 800);
  // Yeni kayıtta da aynı denetim çalışır; ret kayıt bırakmaz
  const say = db.prepare('SELECT COUNT(*) AS n FROM cek_senetler').get().n;
  red(await cekYaz({ yon: 'verilen', tedarikci_id: t }), 'benzer_odeme');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cek_senetler').get().n, say);
  // Uzak tarihli ödeme benzer sayılmaz
  const t2 = await depo();
  iyi(await admin.post(`/api/tedarikciler/${t2}/hareketler`, { tip: 'odeme', tutar: 100, belge_tarihi: yerelGun(-60) }));
  iyi(await isle((await cek({ yon: 'verilen' })).id, { tedarikci_id: t2 }));
});

test('hesaba işleme: yön, durum ve hatalı istek denetlenir; ciro edilmiş eski belgenin iki tarafı ayrı ayrı işlenir', async () => {
  const [m, t] = [await borclu(), await depo()];
  const c = await cek({});
  for (const govde of [[], {}, { musteri_id: 'x' }, { musteri_id: m, tedarikci_id: t }, { tedarikci_id: t }]) {
    assert.equal((await isle(c.id, govde)).status, 400, JSON.stringify(govde));
  }
  assert.equal((await isle(c.id, { musteri_id: 999999 })).status, 404);
  assert.equal((await isle(999999, { musteri_id: m })).status, 404);
  iyi(await durum(c.id, 'ciro_edildi'));
  assert.deepEqual((await listede(c.id)).islenebilir, ['musteri', 'tedarikci']);
  iyi(await isle(c.id, { musteri_id: m }));
  iyi(await isle(c.id, { tedarikci_id: t }));
  assert.deepEqual([await borc(m), await depoBorcu(t), (await listede(c.id)).islenebilir], [900, 900, []]);
  const k = await cek({});
  iyi(await durum(k.id, 'karsiliksiz'));
  red(await isle(k.id, { musteri_id: m }), 'durum');
});

test('belge borçtan büyükse ya da müşteri anonimleştirilmişse hesaba işlenmez, kayıt da açılmaz', async () => {
  const m = await borclu(50);
  const say = () => db.prepare('SELECT COUNT(*) AS n FROM cek_senetler').get().n;
  const once = say();
  red(await cekYaz({ musteri_id: m, tutar: 50.01 }), 'borctan_fazla');
  db.prepare("UPDATE musteriler SET anonimlestirme_tarihi = datetime('now') WHERE id = ?").run(m);
  red(await cekYaz({ musteri_id: m, tutar: 10 }), 'anonim');
  assert.equal(say(), once);
});

test('kilitli dönem: eski çekin karşılıksızı bugüne yazılır, kilitli günün toplamı değişmez; kilitli ciro geri alınamaz', async () => {
  const eskiGun = yerelGun(-10);
  const [m, t] = [await borclu(), await depo()];
  const c = await cek({ musteri_id: m, tutar: 77.7 });
  iyi(await durum(c.id, 'ciro_edildi', { tedarikci_id: t }));
  db.prepare('UPDATE cari_hareketler SET tarih = ? WHERE cek_senet_id = ?').run(`${eskiGun} 09:00:00`, c.id);
  db.prepare('UPDATE tedarikci_hareketleri SET tarih = ?, belge_tarihi = ? WHERE cek_senet_id = ?').run(`${eskiGun} 09:00:00`, eskiGun, c.id);
  db.prepare('UPDATE cek_senetler SET durum_tarihi = ? WHERE id = ?').run(eskiGun, c.id);
  const oku = async () => [await kasaOzeti(eskiGun), await kasaRaporu(eskiGun), iyi(await admin.get(`/api/tedarikciler/${t}/cari?baslangic=${eskiGun}&bitis=${eskiGun}`)).cari_donem.para_birimleri];
  const once = await oku();
  assert.equal(once[0].tahsilat_cek, 77.7);
  const bugunOnce = await uyumluKasa();
  kilitAyarla(yerelGun(-5));
  try {
    assert.equal((await durum(c.id, 'portfoyde')).status, 409);
    iyi(await durum(c.id, 'karsiliksiz'));
    assert.deepEqual([await borc(m), await depoBorcu(t)], [1000, 1000]);
    assert.deepEqual(await oku(), once);
    assert.equal(kr((await uyumluKasa()).tahsilat_cek), kr(bugunOnce.tahsilat_cek) - 7770);
    assert.equal((await cekYaz({ musteri_id: m, duzenleme_tarihi: eskiGun })).status, 409);
  } finally {
    kilitAyarla(null);
  }
});

test('bugünün kasası kapatıldıysa müşteri hesabına çek yazılmaz; neden söylenir, belge ve borç değişmez', async () => {
  const m = await borclu();
  const [c, serbest] = [await cek({ musteri_id: m }), await cek({})];
  iyi(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: 0 }));
  try {
    const once = await kasaOzeti();
    assert.match(red(await durum(c.id, 'karsiliksiz'), 'kasa_kapali').error, /kasası kapatılmış.*yarın/);
    red(await isle(serbest.id, { musteri_id: m }), 'kasa_kapali');
    red(await cekYaz({ musteri_id: m }), 'kasa_kapali');
    assert.deepEqual([(await listede(c.id)).durum, await borc(m)], ['portfoyde', 900]);
    iyi(await durum(serbest.id, 'karsiliksiz'));
    iyi(await durum(c.id, 'tahsil_edildi'));
    assert.deepEqual(await kasaOzeti(), once);
    assert.deepEqual([once.kapanis_farki.tahsilat, once.kapanis_farki.nakit], [0, 0]);
  } finally {
    db.prepare('DELETE FROM kasa_kapanislari').run();
  }
});

test('banka eşleştirmesi hesaba ikinci kez yazmaz; karşılıksız çıkınca eşleşme çözülür', async () => {
  const banka = iyi(await admin.post('/api/banka/hesaplar', { ad: 'Deneme hesabı' }));
  const hareket = (tutar) => Number(db.prepare(
    "INSERT INTO banka_hareketleri (sube_id, hesap_id, tarih, aciklama, tutar, anahtar) VALUES (?, ?, ?, 'Deneme', ?, ?)"
  ).run(sube, banka.id, gun, tutar, `c${++no}`).lastInsertRowid);
  const [m, t] = [await borclu(5000), await depo(5000)];
  const a = await cek({ musteri_id: m, tutar: 1311.13, vade_tarihi: gun });
  const v = await cek({ yon: 'verilen', tedarikci_id: t, tutar: 1422.24, vade_tarihi: gun });
  for (const [c, tutar] of [[a, 1311.13], [v, -1422.24]]) {
    const h = hareket(tutar);
    assert.deepEqual(iyi(await admin.get(`/api/banka/hareketler/${h}/adaylar`)).map((x) => [x.tip, x.ref]), [['cek_senet', String(c.id)]]);
    iyi(await admin.post(`/api/banka/hareketler/${h}/eslestir`, { tip: 'cek_senet', ref: String(c.id) }));
    iyi(await durum(c.id, c === a ? 'tahsil_edildi' : 'odendi'));
    assert.equal(db.prepare('SELECT durum FROM banka_hareketleri WHERE id = ?').get(h).durum, 'eslesti');
    iyi(await durum(c.id, 'portfoyde'));
    iyi(await durum(c.id, 'karsiliksiz'));
    assert.equal(db.prepare('SELECT durum FROM banka_hareketleri WHERE id = ?').get(h).durum, 'bekliyor');
  }
  assert.deepEqual([cekSatirlari(a.id), cekSatirlari(v.id), await borc(m), await depoBorcu(t)], [[2, 0], [0, 2], 5000, 5000]);
});

test('şube ve rol: başka şube belgeyi bulamaz ve raporu etkilenmez, kasiyer giremez', async () => {
  const [m, t] = [await borclu(), await depo()];
  const c = await cek({});
  assert.equal((await isle(c.id, { musteri_id: m }, kasiyer)).status, 403);
  const diger = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Diğer şube')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(diger);
  try {
    assert.equal((await isle(c.id, { musteri_id: m })).status, 404);
    assert.equal((await durum(c.id, 'karsiliksiz')).status, 404);
    const once = await kasaOzeti();
    const b = await cek({ musteri_id: m });
    iyi(await durum(b.id, 'ciro_edildi', { tedarikci_id: t }));
    assert.deepEqual([await kasaOzeti(), await depoBorcu(t)], [once, 1000]);
    assert.equal(iyi(await eczaci.get(`/api/tedarikciler/${t}/cari`)).bakiye, -100);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
  }
});

test('aynı işlem kimliği iki kez gelirse tek kayıt; kimliksiz eşzamanlı iki istekten biri reddedilir', async () => {
  const m = await borclu();
  const anahtar = { 'Idempotency-Key': 'cek-1' };
  const [a, b] = [await cekYaz({ musteri_id: m }, eczaci, anahtar), await cekYaz({ musteri_id: m }, eczaci, anahtar)];
  assert.deepEqual([a.status, a.data, await borc(m)], [201, b.data, 900]);
  const c = await cek({});
  const k = { 'Idempotency-Key': 'cek-2' };
  const r = await Promise.all([isle(c.id, { musteri_id: m }, eczaci, k), isle(c.id, { musteri_id: m }, eczaci, k)]);
  assert.deepEqual([r[0].status, r[0].data, await borc(m)], [201, r[1].data, 800]);
  const d = await cek({});
  const iki = await Promise.all([isle(d.id, { musteri_id: m }), isle(d.id, { musteri_id: m })]);
  assert.deepEqual([iki.map((x) => x.status).sort(), await borc(m), db.isTransaction], [[201, 409], 700, false]);
});

test('ödeme planı ve ortak hesap: çek taksiti kapatır, karşılıksız çıkınca taksit yeniden açılır', async () => {
  const m = await borclu(300);
  const g = iyi(await eczaci.post('/api/musteri-gruplari', { ad: `Aile ${++no}`, tur: 'aile' }));
  iyi(await eczaci.put(`/api/musteri-gruplari/${g.id}/uyeler/${m}`));
  iyi(await eczaci.post(`/api/veresiye/${m}/plan`, { taksit_sayisi: 3, ilk_vade: gun }));
  const c = await cek({ musteri_id: m });
  const oku = async () => [(await hesap(m)).plan.odenen, iyi(await eczaci.get(`/api/musteri-gruplari/${g.id}`)).bakiye];
  assert.deepEqual(await oku(), [100, 200]);
  iyi(await durum(c.id, 'karsiliksiz'));
  assert.deepEqual(await oku(), [0, 300]);
});

test('JSON yedek ve KVKK kopyası çek bağlantısını taşır; geri yüklenen belge yine bir kez geri alınır', async () => {
  const [m, t] = [await borclu(), await depo()];
  const c = await cek({ musteri_id: m });
  iyi(await durum(c.id, 'ciro_edildi', { tedarikci_id: t }));
  const oku = () => ['cek_senetler', 'cari_hareketler', 'tedarikci_hareketleri'].map((x) => db.prepare(`SELECT * FROM ${x} ORDER BY id`).all().map((r) => ({ ...r })));
  const once = oku();
  const { geriYukle, TABLO_SIRASI } = require('../server/yedek');
  const tablolar = Object.fromEntries(TABLO_SIRASI.map((x) => [x, db.prepare(`SELECT * FROM ${x}`).all()]));
  geriYukle(JSON.parse(JSON.stringify(tablolar)), {});
  assert.deepEqual(oku(), once);
  iyi(await durum(c.id, 'karsiliksiz'));
  assert.deepEqual([await borc(m), await depoBorcu(t)], [1000, 1000]);
  const kopya = require('../server/kvkk').musteriVerisi(db.prepare('SELECT * FROM musteriler WHERE id = ?').get(m));
  assert.deepEqual([kopya.cek_senetler.map((x) => x.id), kopya.cari_hareketler.filter((h) => h.cek_senet_id === c.id).length], [[c.id], 2]);
});

test('31 sürümündeki veritabanı açılışta yeni sütunları alır; eski çek ve hesap satırları aynen kalır', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { bosDiskDbOlustur } = require('./hiz-fiksturu');
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-cek-sema-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: require('node:path').join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  try {
    ac();
    let vt = new DatabaseSync(dbYolu);
    vt.exec(`DROP INDEX idx_cari_cek_senet; DROP INDEX idx_tedarikci_cek_senet;
      ALTER TABLE cari_hareketler DROP COLUMN cek_senet_id; ALTER TABLE tedarikci_hareketleri DROP COLUMN cek_senet_id;
      INSERT INTO musteriler (id, ad_soyad) VALUES (9001, 'Eski Kişi');
      INSERT INTO cek_senetler (id, sube_id, tur, yon, taraf, musteri_id, tutar, vade_tarihi) VALUES (9001, 1, 'cek', 'alinan', 'Eski Kişi', 9001, 40.05, '2027-01-01');
      INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar) VALUES (9001, 1, 'borc', 100);
      PRAGMA user_version = 31`);
    vt.close();
    ac();
    vt = new DatabaseSync(dbYolu);
    try {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
      assert.deepEqual(vt.prepare('SELECT tip, tutar, cek_senet_id FROM cari_hareketler WHERE musteri_id = 9001').all().map((r) => ({ ...r })), [{ tip: 'borc', tutar: 100, cek_senet_id: null }]);
      assert.equal(vt.prepare('SELECT tutar FROM cek_senetler WHERE id = 9001').get().tutar, 40.05);
      assert.ok(vt.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_tedarikci_cek_senet'").get());
    } finally {
      vt.close();
    }
  } finally {
    temizle();
  }
});
