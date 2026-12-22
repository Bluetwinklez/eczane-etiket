const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const sabah = require('../server/itsSabah');
const agir = require('../server/agirIs');
const zaman = require('../server/zaman');

let sunucu;
let admin;
let kasiyer;
let subeId;
const GS = '\x1d';
const kod = (gtin, seri) => `${GS}01${gtin}21${seri}${GS}17270301${GS}10LOT1`;

async function urun(ad, fiyat, barkod, stok = 20) {
  const r = await admin.post('/api/ilaclar', { ad, satis_fiyati: fiyat, barkod });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await admin.post(`/api/ilaclar/${r.data.id}/stok`, { tip: 'giris', adet: stok, parti_no: 'A', skt: '2030-01-01' });
  return r.data.id;
}
const puanBakiye = async (m) => (await admin.get('/api/musteriler/' + m)).data.puan;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  subeId = (await admin.get('/api/auth/me')).data.user.sube_id;
});
after(async () => {
  sabah.zamanlayiciDurdur();
  await agir.kapat();
  await sunucu.kapat();
});

test('C1: sepetteki adetten fazla karekod satışa bağlanmaz; bölünmüş sepet toplanır', async () => {
  const id = await urun('Karekodlu A', 50, '8699999000011');
  const kodlar = [kod('08699999000011', 'SERI0001'), kod('08699999000011', 'SERI0002')];
  const stokOnce = (await admin.get('/api/ilaclar/' + id)).data.stok;

  const fazla = await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }], karekodlar: kodlar });
  assert.equal(fazla.status, 400, 'adet 1, 2 karekod reddedilmeli');
  assert.match(fazla.data.error, /1 kutu satılıyor ama 2 karekod/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM karekod_hareketleri WHERE seri_no IN ('SERI0001','SERI0002')").get().n, 0);
  assert.equal((await admin.get('/api/ilaclar/' + id)).data.stok, stokOnce);

  // Aynı ürün iki satırda gelirse adetler toplanır: 1 + 1 = 2 kutu, 2 karekod geçerli
  const bolunmus = await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }, { ilac_id: id, adet: 1 }], karekodlar: kodlar });
  assert.equal(bolunmus.status, 201, JSON.stringify(bolunmus.data));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM karekod_hareketleri WHERE satis_id = ?').get(bolunmus.data.id).n, 2);

  // Tek tek okutulan aynı seri ya da adet kadar karekod sorunsuz
  const tek = await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }], karekodlar: [kod('08699999000011', 'SERI0003')] });
  assert.equal(tek.status, 201);
});

test('C2: tamamı puanla ödenen satışın iadesinde puan geri verilir; kısmi iadeler toplamı aşmaz', async () => {
  const buyuk = await urun('Puan kaynağı', 1000, null);
  const kucuk = await urun('Puanla alınan', 10, null);
  const m = (await admin.post('/api/musteriler', { ad_soyad: 'Puan Test' })).data.id;
  await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: buyuk, adet: 1 }] });
  assert.equal(await puanBakiye(m), 1000);

  const satis = await admin.post('/api/satislar', { musteri_id: m, puan_kullan: 1000, kalemler: [{ ilac_id: kucuk, adet: 1 }] });
  assert.equal(satis.data.toplam_tutar, 0);
  assert.equal(satis.data.kullanilan_puan, 1000);
  assert.equal(await puanBakiye(m), 0);
  const iade = await admin.post('/api/iadeler', { satis_id: satis.data.id, kalemler: [{ satis_kalem_id: satis.data.kalemler[0].id, adet: 1 }] });
  assert.equal(iade.status, 201);
  assert.equal(await puanBakiye(m), 1000, 'tamamı puanla ödenen satışın iadesi puanı geri verir');
});

test('C2: puanla tamamı ödenen çok kutulu satışın üç kısmi iadesi tam puanı verir', async () => {
  const buyuk = await urun('Puan kaynağı 3', 1000, null);
  const uc = await urun('Üç kutu tam puan', 10, null);
  const m = (await admin.post('/api/musteriler', { ad_soyad: 'Puan Tam' })).data.id;
  await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: buyuk, adet: 1 }] });
  const satis = await admin.post('/api/satislar', { musteri_id: m, puan_kullan: 3000, kalemler: [{ ilac_id: uc, adet: 3 }] });
  // 1000 puan = 10 TL; 30 TL için 3000 puan gerekir ama bakiye 1000: puan kullanımı bakiyeyi aşamaz
  assert.equal(satis.status, 400);
  // Bakiyeyi yükselt: ikinci büyük satış
  await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: buyuk, adet: 2 }] });
  const tamPuan = await admin.post('/api/satislar', { musteri_id: m, puan_kullan: 3000, kalemler: [{ ilac_id: uc, adet: 3 }] });
  assert.equal(tamPuan.status, 201, JSON.stringify(tamPuan.data));
  assert.equal(tamPuan.data.toplam_tutar, 0);
  assert.equal(tamPuan.data.kullanilan_puan, 3000);
  const kalemId = tamPuan.data.kalemler[0].id;
  const once = await puanBakiye(m);
  for (let i = 0; i < 3; i++) {
    const r = await admin.post('/api/iadeler', { satis_id: tamPuan.data.id, kalemler: [{ satis_kalem_id: kalemId, adet: 1 }] });
    assert.equal(r.status, 201);
  }
  assert.equal((await puanBakiye(m)) - once, 3000, 'üç iade toplamda tam 3000 puanı geri verir');
});

test('C2: kısmen puanla ödenen satışın kısmi iadeleri tam puanı verir, fazlasını vermez', async () => {
  const buyuk = await urun('Puan kaynağı 4', 1000, null);
  const uc = await urun('Üç kutu kısmi', 10, null);
  const m = (await admin.post('/api/musteriler', { ad_soyad: 'Puan Kısmi 2' })).data.id;
  await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: buyuk, adet: 1 }] });
  const satis = await admin.post('/api/satislar', { musteri_id: m, puan_kullan: 1000, kalemler: [{ ilac_id: uc, adet: 3 }] });
  assert.equal(satis.status, 201);
  assert.equal(satis.data.toplam_tutar, 20);
  const kalemId = satis.data.kalemler[0].id;
  const kazanilan = satis.data.kazanilan_puan;
  const bakiyeSatistan = await puanBakiye(m);
  for (let i = 0; i < 3; i++) await admin.post('/api/iadeler', { satis_id: satis.data.id, kalemler: [{ satis_kalem_id: kalemId, adet: 1 }] });
  const sonuc = await puanBakiye(m);
  // Tam iade: kullanılan 1000 geri gelir, kazanılan geri alınır
  assert.equal(sonuc - bakiyeSatistan, 1000 - kazanilan);
});

test('C4: gönderim hata verirse dönem işaretlenmez, ekran hatayı görür ve yeniden denenebilir', async () => {
  const ilac = await urun('Kronik C4', 10, null, 10);
  await admin.put(`/api/ilaclar/${ilac}`, { ad: 'Kronik C4', satis_fiyati: 10, kutu_gun: 30 });
  const m = (await admin.post('/api/musteriler', { ad_soyad: 'Hatırlatma Test', telefon: '05550001122' })).data.id;
  db.prepare('UPDATE musteriler SET ileti_izni = 1 WHERE id = ?').run(m);
  const s = await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: ilac, adet: 1 }] });
  db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run(new Date(Date.now() - 27 * 86400000).toISOString().slice(0, 19).replace('T', ' '), s.data.id);

  const eski = { s: process.env.SMS_SAGLAYICI, u: process.env.SMS_WEBHOOK_URL };
  process.env.SMS_SAGLAYICI = 'webhook';
  process.env.SMS_WEBHOOK_URL = 'https://127.0.0.1:1/sms';
  try {
    const hata = await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { musteri_id: m, ilac_id: ilac, kanal: 'sms' });
    assert.equal(hata.status, 502, JSON.stringify(hata.data));
    assert.match(hata.data.error, /gönderilemedi/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilac_hatirlatmalari WHERE musteri_id = ? AND ilac_id = ?').get(m, ilac).n, 0);
  } finally {
    if (eski.s === undefined) delete process.env.SMS_SAGLAYICI; else process.env.SMS_SAGLAYICI = eski.s;
    if (eski.u === undefined) delete process.env.SMS_WEBHOOK_URL; else process.env.SMS_WEBHOOK_URL = eski.u;
  }
  const tekrar = await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { musteri_id: m, ilac_id: ilac, kanal: 'sms' });
  assert.equal(tekrar.status, 201, 'hata sonrası aynı dönem yeniden denenebilir');
  assert.equal(tekrar.data.bildirim.durum, 'simule');
});

test('C7: hatayla biten sabah kontrolü aynı gün sınırlı sayıda yeniden denenir; elle düğme rol ve ayar denetler', async () => {
  const tarih = (saat, dk = 0) => new Date(2027, 2, 5, saat, dk);
  db.exec('DELETE FROM its_sabah_farklar; DELETE FROM its_sabah_kosular; DELETE FROM its_sabah_ayar;');
  assert.equal((await kasiyer.post('/api/its/sabah/yeniden-dene', {})).status, 403);
  assert.equal((await admin.post('/api/its/sabah/yeniden-dene', {})).status, 409, 'kapalıyken çalışmaz');

  sabah.ayarKaydet(subeId, { acik: true, saat: '07:30' }, tarih(1));
  const basarisiz = async () => { throw Object.assign(new Error('x'), { code: 'AGIR_IS_SIRA_DOLU' }); };
  const tamam = async () => ({ satirlar: [], toplam: 1, liste_tarihi: '2027-03-01T00:00:00.000Z' });
  const ilk = await sabah.subeKontrol(subeId, tarih(8), basarisiz);
  const durum = () => db.prepare('SELECT * FROM its_sabah_kosular WHERE id = ?').get(ilk);
  assert.equal(durum().durum, 'hata');
  assert.equal(await sabah.subeKontrol(subeId, tarih(8, 10), tamam), null, '30 dakika dolmadan denenmez');
  assert.equal(await sabah.subeKontrol(subeId, tarih(8, 40), basarisiz), ilk, 'aynı koşu satırı yeniden denenir');
  assert.equal(durum().durum, 'hata');
  assert.equal(await sabah.subeKontrol(subeId, tarih(9, 20), basarisiz), ilk);
  assert.equal(await sabah.subeKontrol(subeId, tarih(10, 0), basarisiz), ilk);
  assert.equal(await sabah.subeKontrol(subeId, tarih(10, 40), tamam), null, 'üç yeniden denemeden sonra durur');

  // Elle düğme: bekleme ve sayı sınırı aranmaz, yalnızca hatalı koşuyu yeniden çalıştırır
  const elle = await sabah.subeKontrol(subeId, tarih(11, 0), tamam, { elle: true });
  assert.equal(elle, ilk);
  assert.equal(durum().durum, 'tamam');
  assert.equal(await sabah.subeKontrol(subeId, tarih(11, 5), tamam, { elle: true }), null, 'başarılı koşu yeniden çalışmaz');
  db.exec('DELETE FROM its_sabah_farklar; DELETE FROM its_sabah_kosular; DELETE FROM its_sabah_ayar;');
});

test('C8: kasa özeti gün süzgeci dizin kullanır ve yerel gün sınırlarını değiştirmez', async () => {
  const gun = '2027-04-10';
  const bas = zaman.yerelGunUtcBaslangic(gun);
  const bit = zaman.yerelGunUtcBitis(gun);
  const ms = (utc, sn) => new Date(Date.parse(utc.replace(' ', 'T') + 'Z') + sn * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const ekle = db.prepare("INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi, tarih) VALUES (?, 1, ?, ?, 'nakit', ?)");
  // gün başlangıcından 1 sn önce (önceki gün), tam başlangıç, bitişten 1 sn önce (içeride), tam bitiş (sonraki gün)
  ekle.run(subeId, 1, 1, ms(bas, -1));
  ekle.run(subeId, 2, 2, bas);
  ekle.run(subeId, 4, 4, ms(bit, -1));
  ekle.run(subeId, 8, 8, bit);
  // T ayraçlı ve milisaniyeli eski biçim de aynı güne düşer
  ekle.run(subeId, 16, 16, ms(bas, 3600).replace(' ', 'T') + '.000Z');
  const ozet = await admin.get('/api/kasa-kapanislari/ozet?tarih=' + gun);
  assert.equal(ozet.status, 200);
  assert.equal(ozet.data.satis_adedi, 3);
  assert.equal(ozet.data.nakit, 2 + 4 + 16);
  const onceki = await admin.get('/api/kasa-kapanislari/ozet?tarih=2027-04-09');
  assert.equal(onceki.data.nakit, 1);
  const sonraki = await admin.get('/api/kasa-kapanislari/ozet?tarih=2027-04-11');
  assert.equal(sonraki.data.nakit, 8);

  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) FROM satislar WHERE sube_id = ? AND ${zaman.sqlDizinliYerelGunAraligi('tarih')}`)
    .all(subeId, gun, gun, gun, gun).map((r) => r.detail).join(' ');
  assert.match(plan, /idx_satislar_sube_tarih/);
  const kaynak = readFileSync(join(__dirname, '../server/routes/kasaKapanislari.js'), 'utf8');
  const ozetKaynak = kaynak.slice(kaynak.indexOf('function gununOzeti'), kaynak.indexOf('// ---- Gun ici kasa giris'));
  assert.doesNotMatch(ozetKaynak, /sqlYerelGun\('[\w.]+'\)\} = \?/, 'gün özeti sütuna fonksiyon uygulayan süzgeç kullanmaz');
  db.exec(`DELETE FROM satislar WHERE tarih IN ('${ms(bas, -1)}', '${bas}', '${ms(bit, -1)}', '${bit}') OR tarih = '${ms(bas, 3600).replace(' ', 'T')}.000Z'`);
});
