// Borcu ödenmiş veresiye satışın iadesi: yalnız kalan borç düşer, fazlası kasadan nakit geri verilir ve her raporda bir kez sayılır.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { xlsxOku, zipDosyalari, dosyaOkuIkili } = require('../server/xlsxOku');

let s, admin, digerEczaci, ilac, digerSube;
const gun = yerelGun();
const kasa = '/api/kasa-kapanislari';
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
const oku = async (url, istemci = admin) => tamam(await istemci.get(url));
const y2 = (n) => Math.round(n * 100) / 100;

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme şubesi')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(digerSube);
  digerEczaci = await girisliIstemci(s.base, 'eczaci');
  ilac = tamam(await admin.post('/api/ilaclar', { ad: 'Veresiye Deneme', satis_fiyati: 10 }), 201).id;
  tamam(await admin.post(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 500 }));
});
after(() => s.kapat());

let sayac = 0;
const musteriAc = async () => tamam(await admin.post('/api/musteriler', { ad_soyad: `Deneme Müşteri ${++sayac}` }), 201).id;
const sat = async (musteri_id, adet) => tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet }], odeme_tipi: 'veresiye', musteri_id }), 201);
const ode = async (musteri, tutar, ek = {}, istemci = admin) => tamam(await istemci.post(`/api/veresiye/${musteri}/tahsilat`, { tutar, odeme_tipi: 'nakit', ...ek }), 201);
const iade = async (satis, adet) => tamam(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }] }), 201);
const bakiye = async (musteri) => (await oku(`/api/veresiye/${musteri}`)).bakiye;
const ozet = (istemci) => oku(`${kasa}/ozet`, istemci);
const muhasebeGunu = async () => (await oku(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).find((g) => g.tarih === gun);
// Ciro her zaman parçalarının toplamıdır (kasa hareketi, döviz ve çek satışı bu dosyada yok)
function parcalarTutar(o) {
  assert.equal(y2(o.nakit + o.kart + o.sgk + o.veresiye + o.hediye_ceki + o.ozel_sigorta - o.tahsilat_nakit - o.tahsilat_kart), o.toplam);
}

test('borcu tamamen ödenmiş satışın iadesi nakit verilir; kasa, X raporu, muhasebe ve gün sonu bir kez sayar', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 10);
  await ode(m, 100);
  const [o1, x1, m1] = [await ozet(), await oku(`${kasa}/x-raporu`), await muhasebeGunu()];
  assert.equal((await oku(`/api/iadeler/satis/${satis.id}`)).veresiye_borcu, 0);
  const i = await iade(satis, 4);
  assert.equal(i.toplam_tutar, 40);
  assert.equal(i.nakit_iade, 40);
  assert.equal(await bakiye(m), 0, 'müşteri eksi bakiyeye düşmez');
  const [o2, x2, m2] = [await ozet(), await oku(`${kasa}/x-raporu`), await muhasebeGunu()];
  for (const [once, sonra] of [[o1, o2], [x1, x2], [m1, m2]]) {
    assert.equal(sonra.nakit, y2(once.nakit - 40));
    assert.equal(sonra.beklenen_nakit, y2(once.beklenen_nakit - 40));
    assert.equal(sonra.veresiye, once.veresiye);
    assert.equal(sonra.iade, y2(once.iade + 40));
  }
  assert.equal(o2.toplam, y2(o1.toplam - 40));
  assert.equal(m2.ciro, y2(m1.ciro - 40));
  assert.equal(m2.ciro, o2.toplam);
  assert.equal(o2.veresiye_nakit_iade, 40);
  parcalarTutar(o2);
  const gs = (await oku('/api/gun-sonu/onizleme')).ozet;
  assert.equal(gs.kasa.nakit, m2.nakit);
  assert.equal(gs.kasa.beklenen_nakit, o2.beklenen_nakit);
});

test('kısmi ödeme ve parça parça iade: önce borç biter, sonra nakit; toplam satış tutarını aşmaz', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 10);
  await ode(m, 70.05);
  const once = await ozet();
  assert.equal((await oku(`/api/iadeler/satis/${satis.id}`)).veresiye_borcu, 29.95);
  const parcalar = [await iade(satis, 2), await iade(satis, 3), await iade(satis, 5)];
  assert.deepEqual(parcalar.map((p) => p.nakit_iade), [0, 20.05, 50]);
  assert.equal(await bakiye(m), 0);
  assert.equal((await ozet()).nakit, y2(once.nakit - 70.05));
  const fis = await oku(`/api/iadeler/fis/${parcalar[1].id}`);
  assert.deepEqual([fis.toplam_tutar, fis.borctan_dusulen, fis.nakit_iade], [30, 9.95, 20.05]);
});

test('başka satıştan kalan borç önce kapanır; hiç ödenmemiş satışta nakit çıkmaz', async () => {
  const m = await musteriAc();
  const a = await sat(m, 10);
  await ode(m, 100);
  await sat(m, 3);
  const i = await iade(a, 10);
  assert.equal(i.nakit_iade, 70);
  assert.equal(await bakiye(m), 0);

  const m2 = await musteriAc();
  const borclu = await sat(m2, 5);
  assert.equal((await iade(borclu, 5)).nakit_iade, 0);
  assert.equal(await bakiye(m2), 0);
});

test('önceden eksi bakiye olduğu gibi kalır, iadenin tamamı nakittir', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 5);
  await ode(m, 50);
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, 1, 'iade', 20, 'Eski iade')").run(m);
  assert.equal(await bakiye(m), -20);
  assert.equal((await oku(`/api/iadeler/satis/${satis.id}`)).veresiye_borcu, 0);
  assert.equal((await iade(satis, 5)).nakit_iade, 50);
  assert.equal(await bakiye(m), -20);
});

test('borç başka şubede ödenmişse nakit satışın yapıldığı şubenin kasasından çıkar', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 6);
  await ode(m, 60, {}, digerEczaci);
  const [bu, diger] = [await ozet(), await ozet(digerEczaci)];
  assert.equal((await iade(satis, 6)).nakit_iade, 60);
  assert.equal((await ozet()).nakit, y2(bu.nakit - 60));
  assert.equal((await ozet(digerEczaci)).nakit, diger.nakit);
});

test('tahsilat alındıktan sonra iptal: pencere ve sonuç nakdi söyler, kasa tahsilat öncesine döner; tahsilat geri alınırsa borç açılır', async () => {
  const m = await musteriAc();
  const once = await ozet();
  const mOnce = await muhasebeGunu();
  const satis = await sat(m, 10);
  const t = await ode(m, 60);
  const pencere = await oku(`/api/iadeler/iptal/${satis.id}`);
  assert.deepEqual([pencere.geri.veresiye, pencere.geri.nakit], [40, 60]);
  const r = tamam(await admin.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Yanlış satış' }), 201);
  assert.deepEqual(r.geri, pencere.geri);
  assert.equal(await bakiye(m), 0);
  const sonra = await ozet();
  const mSonra = await muhasebeGunu();
  assert.equal(sonra.nakit, once.nakit, 'alınan 60 TL geri verildi');
  assert.equal(sonra.toplam, once.toplam);
  assert.equal(sonra.iade, once.iade);
  assert.equal(mSonra.nakit, mOnce.nakit);
  assert.equal(mSonra.ciro, mOnce.ciro);
  parcalarTutar(sonra);
  // Tahsilat aslında alınmamışsa geri alınır: verilen nakit müşterinin borcu olur
  tamam(await admin.post(`/api/veresiye/tahsilat/${t.id}/geri-al`, { neden: 'Yanlış tahsilat' }), 201);
  assert.equal(await bakiye(m), 60);
  const geri = await ozet();
  assert.equal(geri.nakit, y2(once.nakit - 60));
  assert.equal(geri.toplam, once.toplam);
  parcalarTutar(geri);
});

test('hesap dökümü, ekstre, iade raporu ve muhasebe paketi nakit kısmı gösterir; bakiye değişmez', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 10);
  await ode(m, 80);
  const i = await iade(satis, 10);
  const hesap = await oku(`/api/veresiye/${m}`);
  assert.deepEqual(hesap.hareketler.map((h) => [h.tip, h.tutar, h.bakiye]).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])),
    [['iade', 20, 0], ['nakit_iade', 80, 0], ['tahsilat', 80, 20], ['borc', 100, 100]]);
  const satir = hesap.hareketler.find((h) => h.tip === 'nakit_iade');
  assert.equal(satir.aciklama, `İade #${i.id} (Satış #${satis.id}) nakit geri verildi`);
  assert.ok(!satir.geri_alinabilir);
  const e = await oku(`/api/veresiye/${m}/ekstre?baslangic=${gun}&bitis=${gun}`);
  assert.deepEqual([e.toplam_borc, e.toplam_alacak, e.kapanis_bakiyesi], [100, 100, 0]);
  assert.ok(e.hareketler.some((h) => h.tip === 'nakit_iade' && h.tutar === 80));
  const yazdir = await oku(`/api/veresiye/${m}/ekstre?baslangic=${gun}&bitis=${gun}&bicim=yazdir`);
  assert.match(yazdir, /Nakit iade/);
  const rapor = (await oku(`/api/raporlar/iadeler?baslangic=${gun}&bitis=${gun}`)).find((r) => r.id === i.id);
  assert.equal(rapor.nakit_iade, 80);
  const cevap = await fetch(`${s.base}/api/muhasebe/aylik-paket`, { method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ay: gun.slice(0, 7) }) });
  assert.equal(cevap.status, 200);
  const paket = Buffer.from(await cevap.arrayBuffer());
  const iadeler = xlsxOku(dosyaOkuIkili(paket, zipDosyalari(paket), 'satislar.xlsx')).find((x) => x.ad === 'İadeler').satirlar.slice(1);
  const topla = (tip) => y2(iadeler.filter((r) => !tip || r[1] === tip).reduce((t, r) => t + Number(r[2]), 0));
  const beklenen = db.prepare('SELECT SUM(nakit_iade) AS nakit, SUM(toplam_tutar) AS toplam FROM iadeler WHERE sube_id = 1 AND satis_iptali = 0').get();
  assert.equal(topla('nakit'), y2(beklenen.nakit));
  assert.equal(topla(), y2(beklenen.toplam));
});

test('sütun eklenmeden önceki iade eski anlamını korur: tamamı borçtan düşmüştür', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 4);
  const once = await ozet();
  const id = Number(db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, stoga_alindi) VALUES (?, 1, 40, 'veresiye', 0)").run(satis.id).lastInsertRowid);
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, satis_id) VALUES (?, 1, 'iade', 40, ?)").run(m, satis.id);
  const sonra = await ozet();
  assert.equal(sonra.nakit, once.nakit);
  assert.equal(sonra.veresiye, y2(once.veresiye - 40));
  const fis = await oku(`/api/iadeler/fis/${id}`);
  assert.deepEqual([fis.borctan_dusulen, fis.nakit_iade], [40, 0]);
  assert.ok(!(await oku(`/api/veresiye/${m}`)).hareketler.some((h) => h.tip === 'nakit_iade'));
});

test('kapatılmamış günde yalnız veresiye iadesinin nakdi varsa sonraki kapanışa devredilir; kapanıştan sonraki iade de listede görünür', async () => {
  const m = await musteriAc();
  const satis = await sat(m, 10);
  await ode(m, 100);
  const i = await iade(satis, 3);
  const [ucGun, dun] = [yerelGun(-3), yerelGun(-1)];
  db.prepare('UPDATE iadeler SET tarih = ? WHERE id = ?').run(`${dun} 09:00:00`, i.id);
  tamam(await admin.post(kasa, { tarih: ucGun, nakit_sayilan: 0 }), 201);
  const o = await ozet();
  assert.deepEqual(o.acik_gunler, [{ tarih: dun, nakit: -30 }]);
  assert.equal(o.beklenen_nakit, y2(o.nakit - 30));
  const k = tamam(await admin.post(kasa, { nakit_sayilan: 1000 }), 201);
  assert.equal(k.nakit_sistem, o.nakit);
  await iade(satis, 2);
  const son = await oku(`${kasa}/${k.id}/sonrasi`);
  assert.equal(son.nakit, -20);
  assert.deepEqual(son.islemler.map((r) => [r.tur, r.tutar, r.nakit_iade]), [['iade', -20, 20]]);
});
