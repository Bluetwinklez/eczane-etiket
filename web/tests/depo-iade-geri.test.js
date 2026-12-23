// Yanlış girilen depoya iade ve imha geri alınır: kayıt silinmez, kutular çıktıkları partiye bir kez döner,
// depo hesabına bugünün tarihiyle ters kayıt yazılır.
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
let digerSube;
let no = 0;
const NEDEN = 'Yanlış ürün seçildi';
const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const red = (r, kod, status = 409) => { assert.deepEqual([r.status, r.data.kod], [status, kod], JSON.stringify(r.data)); return r.data; };

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  digerSube = db.prepare('SELECT id FROM subeler WHERE id <> ? LIMIT 1').get(sube).id;
  db.prepare('UPDATE kullanicilar SET sube_id = ?').run(sube);
});
beforeEach(() => {
  app.locals.apiSinirlayici.sifirla();
  kilitAyarla(null);
});
after(() => sunucu.kapat());

async function urun(adet = 10, skt = yerelGun(20)) {
  const barkod = `869${String(1000000000 + ++no)}`;
  const { id } = iyi(await admin.post('/api/ilaclar', { ad: `Deneme Ürün ${no}`, barkod, alis_fiyati: 10, satis_fiyati: 15 }));
  iyi(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no: `L${no}`, skt }));
  return { id, barkod, lot: `L${no}`, skt, parti: db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ?').get(id).id };
}
const depo = async () => iyi(await admin.post('/api/tedarikciler', { firma_adi: `Deneme Depo ${++no}` })).id;
const stok = (u) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(u.id, sube).stok;
const partiler = (u) => db.prepare('SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 ORDER BY id').all(u.id, sube).map((p) => ({ ...p }));
const bakiye = async (id) => iyi(await admin.get(`/api/tedarikciler/${id}/cari`)).bakiye;
const iadeEt = async (u, adet, ek = {}) => iyi(await eczaci.post('/api/depo-iade', { kalemler: [{ parti_id: u.parti, adet, birim_maliyet: 10 }], ...ek })).id;
const imhaEt = async (u, adet, ek = {}) => iyi(await eczaci.post('/api/kalite/imhalar', { yontem: 'diger', kalemler: [{ parti_id: u.parti, adet }], ...ek })).id;
const YOL = { iade: (id) => `/api/depo-iade/${id}/geri-al`, imha: (id) => `/api/kalite/imhalar/${id}/geri-al` };
const geriAl = (tur, id, govde = { neden: NEDEN }, istemci = eczaci, basliklar) => istemci.post(YOL[tur](id), govde, basliklar);

test('depoya iade geri alınır: stok aynı partiye döner, depo hesabı bugünkü ters kayıtla eski hâline gelir', async () => {
  const [u, d] = [await urun(), await depo()];
  const id = await iadeEt(u, 4, { tedarikci_id: d, belge_no: 'GA-1' });
  assert.deepEqual([stok(u), await bakiye(d)], [6, -40]);
  iyi(await geriAl('iade', id));
  assert.deepEqual([stok(u), await bakiye(d)], [10, 0]);
  assert.deepEqual(partiler(u), [{ parti_no: u.lot, skt: u.skt, miktar: 10 }]);
});

test('imha geri alınır: stok aynı partiye döner', async () => {
  const u = await urun();
  const id = await imhaEt(u, 3);
  assert.equal(stok(u), 7);
  iyi(await geriAl('imha', id));
  assert.equal(stok(u), 10);
  assert.deepEqual(partiler(u), [{ parti_no: u.lot, skt: u.skt, miktar: 10 }]);
});

const hesapSatirlari = (id) => db.prepare('SELECT id, tip, tutar, odeme_sekli, belge_tarihi, ters_hareket_id FROM tedarikci_hareketleri WHERE tedarikci_id = ? ORDER BY id').all(id).map((h) => ({ ...h }));
const kayit = (tablo, id) => ({ ...db.prepare(`SELECT * FROM ${tablo} WHERE id = ?`).get(id) });
const itsYaz = (u, tip, seri, ek = {}) => Number(db.prepare(`INSERT INTO its_bildirimleri (sube_id, tip, gtin, seri_no, parti_no, durum, deneme_kaydi, olusturma)
  VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`).run(sube, tip, '0' + u.barkod, seri, ek.parti ?? u.lot, ek.durum || 'gonderildi', ek.deneme || 0, ek.zaman || null).lastInsertRowid);
const iadeFaturasi = (t, faturaNo, ek = {}) => Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, fatura_no, toplam, tarih)
  VALUES (?, 'elle', ?, ?, ?, (SELECT firma_adi FROM tedarikciler WHERE id = ?), ?, 10, ?)`)
  .run(sube, ek.durum || 'onaylandi', ek.tur || 'iade', ek.tur || 'iade', t, faturaNo, yerelGun()).lastInsertRowid);
const onizle = async (tur, id) => iyi(await eczaci.get(YOL[tur](id)));

test('kayıt silinmez: tarih, kişi ve neden yazılır; eski hesap satırı değişmez; liste ve form geri alındığını gösterir', async () => {
  const [u, d] = [await urun(), await depo()];
  const id = await iadeEt(u, 4, { tedarikci_id: d, belge_no: 'GA-2' });
  const once = hesapSatirlari(d);
  const r = iyi(await geriAl('iade', id));
  assert.deepEqual([r.geri_alinan_adet, r.cari], [4, 'yazildi']);
  const sonra = hesapSatirlari(d);
  assert.deepEqual(sonra.slice(0, 1), once);
  assert.deepEqual(sonra.slice(1), [{ id: r.ters_hareket_id, tip: 'fatura', tutar: 40, odeme_sekli: null, belge_tarihi: yerelGun(), ters_hareket_id: once[0].id }]);
  const satir = iyi(await admin.get('/api/depo-iade')).find((x) => x.id === id);
  const eczaciAdi = db.prepare("SELECT id, ad_soyad FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get();
  assert.deepEqual([satir.geri_alma_nedeni, satir.geri_alan_kullanici_id, satir.geri_alan_adi, satir.adet], [NEDEN, eczaciAdi.id, eczaciAdi.ad_soyad, 4]);
  assert.match(satir.geri_alma_tarihi, /^\d{4}-\d{2}-\d{2} /);
  assert.equal(iyi(await admin.get(`/api/depo-iade/${id}`)).geri_alan_adi, eczaciAdi.ad_soyad);
  assert.deepEqual(db.prepare('SELECT tip, adet, aciklama FROM stok_hareketleri WHERE ilac_id = ? ORDER BY id DESC LIMIT 1').get(u.id).aciklama, `Depoya iade #${id} geri alındı · parti ${u.lot}`);
  const im = await imhaEt(u, 2);
  iyi(await geriAl('imha', im));
  const imha = iyi(await admin.get('/api/kalite/imhalar')).find((x) => x.id === im);
  assert.deepEqual([imha.geri_alma_nedeni, imha.geri_alan_adi, imha.toplam_adet], [NEDEN, eczaciAdi.ad_soyad, 2]);
});

test('ikinci geri alma, aynı isteğin tekrarı ve iki sekme stoğu ikinci kez artırmaz', async () => {
  for (const tur of ['iade', 'imha']) {
    const [u, d] = [await urun(), await depo()];
    const yeni = () => (tur === 'iade' ? iadeEt(u, 2, { tedarikci_id: d }) : imhaEt(u, 2));
    let id = await yeni();
    const ilk = await geriAl(tur, id, { neden: NEDEN }, eczaci, { 'Idempotency-Key': `ga-${tur}` });
    const tekrar = await geriAl(tur, id, { neden: NEDEN }, eczaci, { 'Idempotency-Key': `ga-${tur}` });
    assert.equal(tekrar.headers.get('idempotency-replayed'), 'true');
    assert.deepEqual(iyi(tekrar), iyi(ilk));
    red(await geriAl(tur, id), 'zaten_geri_alindi');
    assert.equal((await onizle(tur, id)).engel.kod, 'zaten_geri_alindi');
    id = await yeni();
    const iki = await Promise.all([geriAl(tur, id, { neden: NEDEN }, eczaci, { 'Idempotency-Key': `${tur}-a` }), geriAl(tur, id, { neden: NEDEN }, admin, { 'Idempotency-Key': `${tur}-b` })]);
    assert.deepEqual(iki.map((r) => r.status).sort(), [200, 409]);
    assert.equal(stok(u), 10);
    assert.equal(partiler(u)[0].miktar, 10);
    assert.equal(await bakiye(d), 0);
  }
});

test('parti satırı kalmadıysa aynı parti no ve SKT ile yeniden açılır; başka SKT ile karışmaz', async () => {
  const u = await urun(5);
  const id = await iadeEt(u, 5);
  const im = await (async () => {
    const v = await urun(3);
    return { v, id: await imhaEt(v, 3) };
  })();
  db.prepare('DELETE FROM ilac_partileri WHERE id IN (?, ?)').run(u.parti, im.v.parti);
  // Aynı numara, farklı SKT: ayrı parti
  iyi(await admin.post(`/api/ilaclar/${u.id}/stok`, { tip: 'giris', adet: 1, parti_no: u.lot, skt: yerelGun(400) }));
  iyi(await geriAl('iade', id));
  iyi(await geriAl('imha', im.id));
  assert.deepEqual(partiler(u), [{ parti_no: u.lot, skt: yerelGun(400), miktar: 1 }, { parti_no: u.lot, skt: u.skt, miktar: 5 }]);
  assert.deepEqual(partiler(im.v), [{ parti_no: im.v.lot, skt: im.v.skt, miktar: 3 }]);
  assert.deepEqual([stok(u), stok(im.v)], [6, 3]);
});

test('neden zorunlu; kasiyer ve başka şube geri alamaz', async () => {
  const u = await urun();
  const [id, im] = [await iadeEt(u, 1), await imhaEt(u, 1)];
  for (const [tur, no2] of [['iade', id], ['imha', im]]) {
    for (const govde of [{}, { neden: '  ' }, { neden: 'ab' }, { neden: 5 }, { neden: 'x'.repeat(301) }]) red(await geriAl(tur, no2, govde), 'neden_gerekli', 400);
    assert.equal((await geriAl(tur, no2, { neden: NEDEN }, kasiyer)).status, 403);
    assert.equal((await kasiyer.get(YOL[tur](no2))).status, 403);
    red(await geriAl(tur, 999999), 'bulunamadi', 404);
    assert.equal((await geriAl(tur, 'abc')).status, 404);
  }
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(digerSube);
  try {
    red(await geriAl('iade', id), 'bulunamadi', 404);
    red(await geriAl('imha', im), 'bulunamadi', 404);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(sube);
  }
  assert.equal(stok(u), 8);
});

test('kilitli dönem: iade bugüne ters kayıtla geri alınır ve kilitli dönemin bakiyesi değişmez; imha kilit kalkmadan geri alınmaz', async () => {
  const [u, d] = [await urun(), await depo()];
  const [id, im] = [await iadeEt(u, 2, { tedarikci_id: d }), await imhaEt(u, 1)];
  const eski = yerelGun(-40);
  db.prepare("UPDATE depo_iadeleri SET tarih = ? || ' 09:00:00' WHERE id = ?").run(eski, id);
  db.prepare("UPDATE imhalar SET tarih = ? || ' 09:00:00' WHERE id = ?").run(eski, im);
  db.prepare("UPDATE tedarikci_hareketleri SET tarih = ? || ' 09:00:00', belge_tarihi = ? WHERE tedarikci_id = ?").run(eski, eski, d);
  kilitAyarla(yerelGun(-30));
  const { cariDonemi } = require('../server/cariDonem');
  const kapanis = () => cariDonemi(sube, { bas: '2000-01-01', bit: yerelGun(-30) }).tedarikciler.find((t) => t.tedarikci_id === d).kapanis_bakiyesi;
  const once = kapanis();
  iyi(await geriAl('iade', id));
  assert.deepEqual([once, kapanis(), await bakiye(d)], [-20, -20, 0]);
  const r = red(await geriAl('imha', im), 'donem_kilitli');
  assert.match(r.error, /dönem kilidini geri alsın/);
  assert.equal(stok(u), 9);
  kilitAyarla(null);
  iyi(await geriAl('imha', im));
  assert.equal(stok(u), 10);
});

test('iade faturası kayıtlıysa ya da iade ayrı kayıtla düşülmüşse önce ne geri alınacağı söylenir', async () => {
  const [u, d] = [await urun(), await depo()];
  const id = await iadeEt(u, 1, { tedarikci_id: d, belge_no: `IF ${u.lot}` });
  const alis = iadeFaturasi(d, `IF${u.lot}`, { tur: 'alis' });
  assert.equal((await onizle('iade', id)).engel, null, 'aynı numaralı alış faturası engel değildir');
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(alis);
  const f = iadeFaturasi(d, `if${u.lot.toLowerCase()}`);
  const r = red(await geriAl('iade', id), 'iade_faturasi_var');
  assert.equal(r.fatura_id, f);
  assert.match(r.error, /Önce Alış Faturaları'nda o faturayı iptal edin/);
  assert.equal(stok(u), 9);
  iyi(await admin.post(`/api/faturalar/${f}/iptal`, { gerekce: 'İade yapılmadı' }));
  iyi(await geriAl('iade', id));

  // İadenin hesap satırı elle terslenmiş, yerine ayrı bir alış iadesi girilmiş
  const id2 = await iadeEt(u, 1, { tedarikci_id: d, belge_no: `IG-${u.lot}` });
  const satir = kayit('depo_iadeleri', id2).cari_hareket_id;
  iyi(await admin.post(`/api/muhasebe/hareket/${satir}/ters-islem`, { gerekce: 'Faturası geldi' }));
  const ayri = iyi(await admin.post('/api/muhasebe/alis-iadesi', { tedarikci_id: d, tutar: 10, belge_no: `IG-${u.lot}` })).id;
  assert.equal(red(await geriAl('iade', id2), 'iade_kaydi_var').hareket_id, ayri);
  iyi(await admin.post(`/api/muhasebe/hareket/${ayri}/ters-islem`, { gerekce: 'Yanlış kayıt' }));
  const once = await bakiye(d);
  assert.equal((await onizle('iade', id2)).cari, 'zaten_ters');
  const s = iyi(await geriAl('iade', id2));
  assert.deepEqual([s.cari, s.ters_hareket_id, await bakiye(d), stok(u)], ['zaten_ters', null, once, 10]);
});

test('ödemeye dağıtılmış iade geri alınmaz; hesap satırı silinmişse yalnız stok döner; deposuz iadede hesaba yazılmaz', async () => {
  const [u, d] = [await urun(), await depo()];
  const id = await iadeEt(u, 1, { tedarikci_id: d });
  const h = kayit('depo_iadeleri', id).cari_hareket_id;
  const odeme = Number(db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, odeme_sekli, belge_tarihi, tahsis_verisi)
    VALUES (?, ?, 'odeme', 5, 'havale', ?, ?)`).run(d, sube, yerelGun(), JSON.stringify([{ fatura_hareket_id: h, tutar_kurus: 500 }])).lastInsertRowid);
  assert.equal(red(await geriAl('iade', id), 'odeme_tahsisi_var').odeme_id, odeme);
  db.prepare("UPDATE tedarikci_hareketleri SET tahsis_verisi = '[]' WHERE id = ?").run(odeme);
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${h}`)).status, 204);
  assert.equal(kayit('depo_iadeleri', id).cari_hareket_id, null);
  const r = iyi(await geriAl('iade', id));
  assert.deepEqual([r.cari, stok(u), hesapSatirlari(d).length], ['kayit_yok', 10, 1]);
  const deposuz = await iadeEt(u, 1);
  assert.equal(iyi(await geriAl('iade', deposuz)).cari, 'yok');
  assert.equal(stok(u), 10);
});

test('geri alınan iadenin belge numarasıyla doğru iade yeniden girilebilir', async () => {
  const [u, d] = [await urun(), await depo()];
  const istek = (adet) => eczaci.post('/api/depo-iade', { tedarikci_id: d, belge_no: 'AYNI-1', kalemler: [{ parti_id: u.parti, adet, birim_maliyet: 10 }] });
  const ilk = iyi(await istek(5)).id;
  assert.equal((await istek(2)).status, 409);
  iyi(await geriAl('iade', ilk));
  const ikinci = iyi(await istek(2)).id;
  assert.deepEqual([stok(u), await bakiye(d)], [8, -20]);
  iyi(await geriAl('iade', ikinci));
  assert.deepEqual([stok(u), await bakiye(d)], [10, 0]);
});

test('İTS: bildirilen kutular yazılır, hiçbir şey gönderilmez; karekod defteri değişmez', async () => {
  const [u, v] = [await urun(), await urun()];
  const say = () => ['its_bildirimleri', 'karekod_hareketleri'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
  itsYaz(u, 'iade', 'ONCEKI', { zaman: '2020-01-01 10:00:00' });
  const once0 = say();
  const id = await iadeEt(u, 3);
  assert.deepEqual(say(), once0, 'depoya iade kutu karekodu kaydetmez');
  itsYaz(u, 'iade', 'GIDEN');
  itsYaz(u, 'iade', 'BEKLEYEN', { durum: 'bekliyor' });
  itsYaz(u, 'iade', 'RED', { durum: 'reddedildi' });
  itsYaz(u, 'iade', 'DENEME', { deneme: 1 });
  itsYaz(u, 'iade', 'BASKA-PARTI', { parti: 'X9' });
  itsYaz(u, 'deaktivasyon', 'IMHA');
  itsYaz(v, 'iade', 'BASKA-URUN');
  const once = say();
  const beklenen = [{ seri_no: 'GIDEN', durum: 'gonderildi' }, { seri_no: 'BEKLEYEN', durum: 'kuyrukta' }];
  const sade = (l) => l.map(({ seri_no, durum }) => ({ seri_no, durum }));
  assert.deepEqual(sade((await onizle('iade', id)).its_kutulari), beklenen);
  assert.deepEqual(sade(iyi(await geriAl('iade', id)).its_kutulari), beklenen);
  assert.deepEqual(say(), once);
  const im = await imhaEt(v, 1);
  itsYaz(v, 'deaktivasyon', 'IMHA-V');
  assert.deepEqual(sade(iyi(await geriAl('imha', im)).its_kutulari), [{ seri_no: 'IMHA-V', durum: 'gonderildi' }]);
});

test('İTS bildirimi aynı partinin son çıkışına sayılır; bildirimden sonra işlem gören kutu adıyla reddedilir', async () => {
  const u = await urun();
  const [eski, yeni] = [await iadeEt(u, 1), await iadeEt(u, 1)];
  db.prepare("UPDATE depo_iadeleri SET tarih = '2026-01-01 10:00:00' WHERE id = ?").run(eski);
  db.prepare("UPDATE depo_iadeleri SET tarih = '2026-01-05 10:00:00' WHERE id = ?").run(yeni);
  itsYaz(u, 'iade', 'KUTU-1', { zaman: '2026-01-06 10:00:00' });
  assert.deepEqual((await onizle('iade', eski)).its_kutulari, []);
  assert.equal((await onizle('iade', yeni)).its_kutulari.length, 1);
  const hareket = (tarih) => db.prepare("INSERT INTO karekod_hareketleri (sube_id, tip, ilac_id, gtin, seri_no, parti_no, tarih) VALUES (?, 'giris', ?, ?, 'KUTU-1', ?, ?)").run(sube, u.id, u.barkod, u.lot, tarih);
  hareket('2026-01-02 10:00:00');
  assert.equal((await onizle('iade', yeni)).engel, null, 'bildirimden önceki alım engel değildir');
  hareket('2026-01-08 10:00:00');
  const r = red(await geriAl('iade', yeni), 'kutu_sonradan_islem_gordu');
  assert.match(r.error, new RegExp(`Deneme Ürün ${u.lot.slice(1)}, seri no KUTU-1`));
  assert.equal(stok(u), 8);
  iyi(await geriAl('iade', eski));
  assert.equal(stok(u), 9);
});

test('raporlar: geri alınan imha aylık rapora, geri alınan iade alış-stok analizine girmez', async () => {
  const [u, d] = [await urun(5, yerelGun(-3)), await depo()];
  const { raporVerisi } = require('../server/aylikRapor');
  const ay = yerelGun().slice(0, 7);
  const kayip = () => ({ ...raporVerisi(sube, ay).skt });
  const once = kayip();
  const im = await imhaEt(u, 2);
  assert.deepEqual(kayip(), { adet: once.adet + 2, kayip: once.kayip + 20 });
  iyi(await geriAl('imha', im));
  assert.deepEqual(kayip(), once);
  const tutanak = iyi(await admin.get(`/api/kalite/imhalar/${im}/tutanak`));
  assert.equal(tutanak.geri_alma_nedeni, NEDEN);

  const v = await urun();
  const id = await iadeEt(v, 4, { tedarikci_id: d });
  const kaynak = async () => iyi(await admin.get(`/api/raporlar/alis-stok-analizi/urun/${v.id}`));
  assert.equal((await kaynak()).kaynaklar.tedarikci_iadeleri.length, 1);
  iyi(await geriAl('iade', id));
  assert.equal((await kaynak()).kaynaklar.tedarikci_iadeleri.length, 0);
});

test('yedek: geri alınan kayıt aynen döner; sütunları olmayan eski yedekte hesap bağı kurulur ve geri alma çalışır', async () => {
  const { geriYukle, TABLO_SIRASI } = require('../server/yedek');
  const [u, d] = [await urun(), await depo()];
  const [geri, acik] = [await iadeEt(u, 1, { tedarikci_id: d }), await iadeEt(u, 2, { tedarikci_id: d })];
  const im = await imhaEt(u, 1);
  iyi(await geriAl('iade', geri));
  const oku = () => Object.fromEntries(TABLO_SIRASI.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }))]));
  const [iadeOnce, acikOnce] = [kayit('depo_iadeleri', geri), kayit('depo_iadeleri', acik)];
  const tablolar = JSON.parse(JSON.stringify(oku()));
  geriYukle(tablolar, {});
  assert.deepEqual([kayit('depo_iadeleri', geri), kayit('depo_iadeleri', acik)], [iadeOnce, acikOnce]);

  for (const t of ['depo_iadeleri', 'imhalar']) {
    for (const r of tablolar[t]) for (const s of ['geri_alma_tarihi', 'geri_alma_nedeni', 'geri_alan_kullanici_id', 'cari_hareket_id']) delete r[s];
  }
  geriYukle(tablolar, {});
  assert.equal(kayit('depo_iadeleri', acik).cari_hareket_id, acikOnce.cari_hareket_id);
  const once = await bakiye(d);
  iyi(await geriAl('iade', acik));
  iyi(await geriAl('imha', im));
  assert.deepEqual([await bakiye(d), stok(u)], [once + 20, 10]);
});

test('eski veritabanı açılışta sütunları ve hesap bağını alır; kayıtların kendisi değişmez', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { bosDiskDbOlustur } = require('./hiz-fiksturu');
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-iade-geri-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: require('node:path').join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  try {
    ac();
    let vt = new DatabaseSync(dbYolu);
    vt.exec(`${['geri_alma_tarihi', 'geri_alma_nedeni', 'geri_alan_kullanici_id', 'cari_hareket_id'].map((s) => `ALTER TABLE depo_iadeleri DROP COLUMN ${s};`).join('')}
      ${['geri_alma_tarihi', 'geri_alma_nedeni', 'geri_alan_kullanici_id'].map((s) => `ALTER TABLE imhalar DROP COLUMN ${s};`).join('')}
      INSERT INTO tedarikciler (id, firma_adi) VALUES (9001, 'Eski Depo');
      INSERT INTO depo_iadeleri (id, sube_id, tedarikci_id, toplam) VALUES (9001, 1, 9001, 40.05), (9002, 1, 9001, 7);
      INSERT INTO tedarikci_hareketleri (id, tedarikci_id, sube_id, tip, tutar, odeme_sekli, aciklama) VALUES
        (9001, 9001, 1, 'odeme', 40.05, 'iade', 'Miadı yaklaşan ürün iadesi #9001'), (9002, 9001, 1, 'odeme', 7, 'iade', 'Alış iadesi');
      INSERT INTO imhalar (id, sube_id, yontem) VALUES (9001, 1, 'diger');
      PRAGMA user_version = 32`);
    vt.close();
    ac();
    vt = new DatabaseSync(dbYolu);
    try {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
      assert.deepEqual(vt.prepare('SELECT id, toplam, cari_hareket_id, geri_alma_tarihi FROM depo_iadeleri ORDER BY id').all().map((r) => ({ ...r })),
        [{ id: 9001, toplam: 40.05, cari_hareket_id: 9001, geri_alma_tarihi: null }, { id: 9002, toplam: 7, cari_hareket_id: null, geri_alma_tarihi: null }]);
      assert.equal(vt.prepare('SELECT geri_alma_tarihi AS t FROM imhalar WHERE id = 9001').get().t, null);
    } finally {
      vt.close();
    }
  } finally {
    temizle();
  }
});
