// Eski programdan taşınan açılış bakiyesi alınmış ya da ödenmiş para değildir: müşteri alacağı kasaya ve tahsilat
// toplamlarına, tedarikçi alacağı ödeme sayılarına girmez; bakiyeler doğru kalır. Ödeme türü boş eski tahsilat nakittir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const KAPANIS = '/api/kasa-kapanislari';

async function aktar(s, admin, ad, metin, tur) {
  const r = await fetch(`${s.base}/api/veri-tasima/analiz?ad=${ad}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: Buffer.from(metin)
  });
  assert.equal(r.status, 200);
  const { token, tablolar: [t] } = await r.json();
  assert.equal(t.tur, tur);
  const y = await admin.post('/api/veri-tasima/aktar', { token, islemler: [{ id: t.id, tur, eslestirme: t.eslestirme }] });
  assert.equal(y.status, 200, JSON.stringify(y.data));
  return y.data.sonuclar[0];
}

test('taşınan müşteri alacağı hiçbir kasa ve tahsilat toplamına girmez, bakiye doğru kalır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const sonuc = await aktar(s, admin, 'musteriler.csv',
      'Ad Soyad;Telefon;Borç;Alacak\nDeneme Alacaklı;05550000001;0;640\nDeneme Borçlu;05550000002;75;0\n', 'musteri');
    assert.equal(sonuc.eklendi, 2);
    const musteri = db.prepare("SELECT id FROM musteriler WHERE ad_soyad = 'Deneme Alacaklı'").get().id;
    const satir = db.prepare('SELECT * FROM cari_hareketler WHERE musteri_id = ?').get(musteri);
    assert.deepEqual([satir.tip, satir.tutar, satir.odeme_tipi], ['tahsilat', 640, null]);
    // Eski sürümün ödeme türü boş gerçek tahsilatı nakit kalır
    db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ?, 'tahsilat', 20, 'elden aldım')").run(musteri, satir.sube_id);

    const gun = yerelGun();
    const o = (await admin.get(KAPANIS + '/ozet')).data;
    assert.deepEqual([o.nakit, o.tahsilat, o.tahsilat_nakit, o.beklenen_nakit], [20, 20, 20, 20]);
    const x = (await admin.get(KAPANIS + '/x-raporu')).data;
    assert.deepEqual([x.nakit, x.tahsilat, x.beklenen_nakit], [20, 20, 20]);
    const m = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).data[0];
    assert.deepEqual([m.nakit, m.tahsilat, m.beklenen_nakit], [20, 20, 20]);
    const v = (await admin.get('/api/veresiye?tumu=1')).data;
    assert.equal(v.ozet.bu_ay_tahsilat, 20);
    assert.equal(v.musteriler.find((r) => r.id === musteri).bakiye, -660);
    assert.equal(v.musteriler.find((r) => r.ad_soyad === 'Deneme Borçlu').bakiye, 75);

    // Kapatılmamış güne düşen aktarım devre de girmez
    db.prepare("UPDATE cari_hareketler SET tarih = datetime(tarih, '-1 day') WHERE musteri_id = ?").run(musteri);
    assert.equal((await admin.post(KAPANIS, { tarih: yerelGun(-2), nakit_sayilan: 0 })).status, 201);
    assert.deepEqual((await admin.get(KAPANIS + '/ozet')).data.acik_gunler, [{ tarih: yerelGun(-1), nakit: 20 }]);
    db.prepare("DELETE FROM cari_hareketler WHERE musteri_id = ? AND aciklama = 'elden aldım'").run(musteri);
    assert.deepEqual((await admin.get(KAPANIS + '/ozet')).data.acik_gunler, []);
    const k = (await admin.post(KAPANIS, { nakit_sayilan: 0 })).data;
    assert.deepEqual([k.nakit_sistem, k.tahsilat_sistem, k.devir_nakit_sistem, k.fark], [0, 0, 0, 0]);
    // Kapanıştan sonraki aktarım "sonrası" listesine düşmez
    await aktar(s, admin, 'ek.csv', 'Ad Soyad;Telefon;Borç;Alacak\nDeneme Sonraki;05550000003;0;90\n', 'musteri');
    assert.equal((await admin.get(KAPANIS + '/ozet')).data.sonrasi, null);
    assert.equal((await admin.get(KAPANIS)).data[0].sonrasi, null);
  } finally {
    await s.kapat();
  }
});

test('taşınan müşteri alacağı son tahsilat sayılmaz: gecikme günü ilk borçtan işler', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    await aktar(s, admin, 'gecikme.csv', 'Ad Soyad;Telefon;Borç;Alacak\nDeneme Geciken;05550000004;0;10\n', 'musteri');
    const { id } = db.prepare("SELECT id FROM musteriler WHERE ad_soyad = 'Deneme Geciken'").get();
    db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, tarih) VALUES (?, 1, 'borc', 100, datetime('now', '-45 days'))").run(id);
    const r = (await admin.get('/api/veresiye')).data.musteriler.find((m) => m.id === id);
    assert.equal(r.bakiye, 90);
    assert.equal(r.son_tahsilat, null);
    assert.equal(r.bekleyen_gun, 45);
    const b = (await admin.get('/api/bildirim-merkezi?taze=1')).data;
    assert.match(JSON.stringify(b), /veresiye_gecikmis/);
  } finally {
    await s.kapat();
  }
});

test('taşınan tedarikçi alacağı yapılmış ödeme sayılmaz ve banka hareketine aday olmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    await aktar(s, admin, 'tedarikciler.csv', 'Firma Adı;Vergi No;Bakiye\nDeneme Deposu Taşınan;1234567890;-345,67\n', 'tedarikci');
    const h = db.prepare("SELECT h.* FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE t.firma_adi = 'Deneme Deposu Taşınan'").get();
    assert.deepEqual([h.tip, h.tutar, h.odeme_sekli], ['odeme', 345.67, null]);
    const { adaylar } = require('../server/bankaMutabakat');
    const banka = { id: 0, tarih: yerelGun(), tutar: -345.67 };
    assert.deepEqual(adaylar(h.sube_id, banka).filter((a) => a.tip === 'tedarikci_odeme'), []);
    const odemeSayisi = () => {
      const { alisRaporu } = require('../server/alisRaporu');
      return JSON.stringify(alisRaporu(h.sube_id, { bas: yerelGun(), bit: yerelGun() })).match(/"cari_iade_kaydi":\d+,"odeme":(\d+)/)[1];
    };
    assert.equal(odemeSayisi(), '0');
    // Şekli yazılmamış gerçek ödeme aday kalır
    db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, aciklama) VALUES (?, ?, 'odeme', 345.67, 'havale ettim')").run(h.tedarikci_id, h.sube_id);
    assert.equal(adaylar(h.sube_id, banka).filter((a) => a.tip === 'tedarikci_odeme').length, 1);
    assert.equal(odemeSayisi(), '1');
  } finally {
    await s.kapat();
  }
});
