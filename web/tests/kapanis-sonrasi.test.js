// Gün kasası kapatıldıktan sonra yapılan işlemler: kapanış kaydı değişmez, işlemler uyarılır, ayrıca sayılır ve
// sonraki kapanışta beklenen nakde ayrı satır olarak eklenir. Kör kapanışta kasiyer tutar görmez.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const KAPANIS = '/api/kasa-kapanislari';
const k2 = (n) => Math.round(n * 100) / 100;

// Listede yalnız adet vardır; tutarlar satır açılınca ayrı istenir
async function gecmisSonrasi(c, k) {
  const satir = k || (await c.get(KAPANIS)).data[0];
  const sonrasi = (await c.get(`${KAPANIS}/${satir.id}/sonrasi`)).data;
  assert.deepEqual(satir.sonrasi, { adet: sonrasi.adet });
  return sonrasi;
}

async function satisYap(c, ek = {}) {
  const r = await c.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

function temizle() {
  db.exec('DELETE FROM kasa_kapanislari');
  for (const t of ['satislar', 'cari_hareketler']) db.exec(`UPDATE ${t} SET tarih = datetime(tarih, '-40 days')`);
  db.exec("UPDATE iadeler SET tarih = datetime(tarih, '-40 days')");
}

// Bütün kayıtları bir gün geriye alır: bir sonraki güne geçilmiş gibi olur
function gunGec() {
  db.exec("UPDATE kasa_kapanislari SET tarih = date(tarih, '-1 day'), olusturma_tarihi = datetime(olusturma_tarihi, '-1 day')");
  for (const t of ['satislar', 'cari_hareketler', 'iadeler', 'kasa_hareketleri']) db.exec(`UPDATE ${t} SET tarih = datetime(tarih, '-1 day')`);
}

test('kapanıştan sonraki satış, iade ve tahsilat ayrıca sayılır; kapanış kaydı değişmez; iptal, geri alma ve şube sayılmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const m = (await eczaci.post('/api/musteriler', { ad_soyad: 'Deneme Kişi' })).data;
    assert.equal((await eczaci.get(KAPANIS + '/durum')).data.kapali, false);
    // Satış ekranı bu bilgiyi ayarlar yanıtından alır
    assert.equal((await eczaci.get('/api/ayarlar')).data.kasa_kapali, undefined);

    const once = await satisYap(eczaci);
    assert.equal(once.kasa_kapali, undefined);
    await satisYap(eczaci, { musteri_id: m.id, odeme_tipi: 'veresiye' });
    // Kapanıştan önce iptal edilen satış ve geri alınan tahsilat hiçbir yerde sayılmaz
    const iptal = await satisYap(eczaci);
    assert.equal((await eczaci.post(`/api/iadeler/iptal/${iptal.id}`, { neden: 'yanlış' })).status, 201);
    const geri = (await eczaci.post(`/api/veresiye/${m.id}/tahsilat`, { tutar: 2, odeme_tipi: 'nakit' })).data;
    assert.equal((await eczaci.post(`/api/veresiye/tahsilat/${geri.id}/geri-al`, {})).status, 201);

    assert.equal((await eczaci.post(KAPANIS, { nakit_sayilan: once.toplam_tutar })).status, 201);
    const saklanan = db.prepare('SELECT * FROM kasa_kapanislari').get();
    assert.equal(saklanan.fark, 0);
    assert.equal((await eczaci.get(KAPANIS + '/durum')).data.kapali, true);
    assert.equal((await eczaci.get('/api/ayarlar')).data.kasa_kapali, true);
    assert.equal((await eczaci.get(KAPANIS + '/ozet')).data.sonrasi, null);
    assert.equal((await eczaci.get(KAPANIS)).data[0].sonrasi, null);

    // Satış engellenmez, yanıt uyarı bayrağını taşır
    const nakit = await satisYap(eczaci);
    assert.equal(nakit.kasa_kapali, true);
    const kart = await satisYap(eczaci, { odeme_tipi: 'kredi_karti' });
    const tahsilat = await eczaci.post(`/api/veresiye/${m.id}/tahsilat`, { tutar: 3, odeme_tipi: 'nakit' });
    assert.equal(tahsilat.status, 201);
    assert.equal(tahsilat.data.kasa_kapali, true);
    const kalem = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ?').get(once.id);
    const iade = await eczaci.post('/api/iadeler', { satis_id: once.id, kalemler: [{ satis_kalem_id: kalem.id, adet: 1 }] });
    assert.equal(iade.status, 201, JSON.stringify(iade.data));
    assert.equal(iade.data.kasa_kapali, true);
    // Başka şubenin satışı sayılmaz
    db.prepare("INSERT INTO subeler (id, ad) VALUES (77, 'Deneme Şube')").run();
    db.prepare("INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi) VALUES (77, 999, 'nakit')").run();
    // Mevcut kurallar durur: kapanıştan sonra iptal, kasa hareketi reddedilir
    assert.equal((await eczaci.post(`/api/iadeler/iptal/${nakit.id}`, { neden: 'yanlış' })).status, 409);
    assert.equal((await eczaci.post(KAPANIS + '/hareketler', { tip: 'giris', tutar: 5, aciklama: 'bozuk' })).status, 409);

    const beklenenNakit = k2(nakit.toplam_tutar + 3 - once.toplam_tutar);
    for (const sonrasi of [(await eczaci.get(KAPANIS + '/ozet')).data.sonrasi, await gecmisSonrasi(eczaci)]) {
      assert.equal(sonrasi.adet, 4);
      assert.equal(sonrasi.nakit, beklenenNakit);
      assert.equal(sonrasi.kart, kart.toplam_tutar);
      assert.deepEqual(sonrasi.islemler.map((i) => i.tur).sort(), ['iade', 'satis', 'satis', 'tahsilat']);
      assert.equal(sonrasi.islemler.find((i) => i.tur === 'iade').tutar, -once.toplam_tutar);
    }
    assert.deepEqual(db.prepare('SELECT * FROM kasa_kapanislari').get(), saklanan);

    // Ertesi gün: kapanıştan sonra giren nakit ayrı satırdır ve beklenen nakde eklenir
    gunGec();
    const bugunku = await satisYap(eczaci);
    assert.equal(bugunku.kasa_kapali, undefined);
    const ozet = (await eczaci.get(KAPANIS + '/ozet')).data;
    assert.equal(ozet.nakit, bugunku.toplam_tutar);
    assert.equal(ozet.devir_nakit, beklenenNakit);
    assert.ok(ozet.devir_tarih < ozet.tarih);
    assert.equal((await eczaci.get(KAPANIS + '/x-raporu')).data.devir_nakit, beklenenNakit);
    const ikinci = await eczaci.post(KAPANIS, { nakit_sayilan: k2(bugunku.toplam_tutar + beklenenNakit) });
    assert.equal(ikinci.status, 201);
    assert.equal(ikinci.data.fark, 0);
    assert.equal(ikinci.data.nakit_sistem, bugunku.toplam_tutar);
    assert.equal(ikinci.data.devir_nakit_sistem, beklenenNakit);
    // Devir bir kez taşınır
    gunGec();
    assert.equal((await eczaci.get(KAPANIS + '/ozet')).data.devir_nakit, 0);

    // Yedek al, geri yükle: kapanışın yeni sütunları aynen döner
    const kapanislar = () => db.prepare('SELECT * FROM kasa_kapanislari ORDER BY id').all();
    const oncekiler = kapanislar();
    const admin = await girisliIstemci(s.base, 'admin');
    const yedek = (await admin.get('/api/yedekleme/export')).data;
    db.exec('UPDATE kasa_kapanislari SET devir_nakit_sistem = 0, son_satis_id = NULL, son_iade_id = NULL, son_cari_id = NULL');
    const yukleme = await admin.post('/api/yedekleme/import', yedek);
    assert.equal(yukleme.status, 200, JSON.stringify(yukleme.data));
    assert.deepEqual(kapanislar(), oncekiler);
  } finally {
    temizle();
    await s.kapat();
  }
});

test('gün sınırı yerel saattir; kimlik sınırı olmayan eski kapanışta saat kullanılır', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    // Eski sürümün kapanışı: 10 Mart 2026 yerel 18:00 (UTC 15:00)
    db.prepare("INSERT INTO kasa_kapanislari (sube_id, tarih, olusturma_tarihi) VALUES (1, '2026-03-10', '2026-03-10 15:00:00')").run();
    const ekle = db.prepare("INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi, tarih) VALUES (1, ?, 'nakit', ?)");
    ekle.run(1, '2026-03-10 14:59:59'); // kapanıştan önce
    ekle.run(10, '2026-03-10 20:59:59'); // yerel 23:59: aynı gün
    ekle.run(100, '2026-03-10 21:00:00'); // yerel 11 Mart
    const k = (await eczaci.get(KAPANIS)).data.find((x) => x.tarih === '2026-03-10');
    const sonrasi = await gecmisSonrasi(eczaci, k);
    assert.equal(sonrasi.adet, 1);
    assert.equal(sonrasi.nakit, 10);
  } finally {
    temizle();
    await s.kapat();
  }
});

test('kör kapanışta kasiyer kapanış sonrası tutarı, listeyi ve devri görmez', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: true })).status, 200);
    assert.equal((await kasiyer.post(KAPANIS, { nakit_sayilan: 0 })).status, 201);
    const satis = await satisYap(kasiyer);
    assert.equal(satis.kasa_kapali, true);
    assert.deepEqual((await kasiyer.get(KAPANIS + '/durum')).data, { kapali: true });
    const izSiz = (v) => assert.doesNotMatch(JSON.stringify(v), /sonrasi|devir|_sistem|"fark"|son_satis_id/);
    izSiz((await kasiyer.get(KAPANIS + '/ozet')).data);
    izSiz((await kasiyer.get(KAPANIS)).data);
    assert.equal((await gecmisSonrasi(admin)).nakit, satis.toplam_tutar);
    const [satir] = (await admin.get(KAPANIS)).data;
    const ret = await kasiyer.get(`${KAPANIS}/${satir.id}/sonrasi`);
    assert.equal(ret.status, 403);
    izSiz(ret.data);
    // Başka şubenin kapanışı yönetici olmayana açılmaz
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    db.prepare("INSERT OR IGNORE INTO subeler (id, ad) VALUES (78, 'Uzak Şube')").run();
    const uzak = db.prepare("INSERT INTO kasa_kapanislari (sube_id, tarih) VALUES (78, '2026-01-05')").run().lastInsertRowid;
    assert.equal((await eczaci.get(`${KAPANIS}/${uzak}/sonrasi`)).status, 404);
    db.prepare('DELETE FROM kasa_kapanislari WHERE id = ?').run(uzak);
    gunGec();
    izSiz((await kasiyer.get(KAPANIS + '/ozet')).data);
    const kapat = await kasiyer.post(KAPANIS, { nakit_sayilan: 0 });
    assert.equal(kapat.status, 201);
    izSiz(kapat.data);
    assert.equal((await admin.get(KAPANIS)).data[0].fark, -satis.toplam_tutar);
  } finally {
    temizle();
    await s.kapat();
  }
});
