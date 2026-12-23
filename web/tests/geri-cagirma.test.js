// Geri çağrılan parti: hiçbir satış yolundan satılmaz, onaysız stoğa girmez; kapanınca yeniden satılır. Veriler sentetiktir.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-geri-cagirma-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const medula = require('../server/kamu/medula');

const GS = '\x1d';
let sunucu, admin, eczaci, kasiyer, sube2;
let no = 0;
let seri = 0;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const k = await admin.post('/api/kullanicilar', { kullanici_adi: 'eczaci2', sifre: 'IlkSifre2026', ad_soyad: 'Şube İki', rol: 'eczaci', sube_id: 2 });
  assert.equal(k.status, 201);
  sube2 = istemci(sunucu.base);
  await sube2.girisYap('eczaci2', 'IlkSifre2026');
  await sube2.post('/api/auth/sifre-degistir', { mevcut_sifre: 'IlkSifre2026', yeni_sifre: 'YeniSifre2026' });
});
// Dosyanın tamamı tek adresten bir dakikadan kısa sürer: istek sınırı testler arasında birikmesin
beforeEach(() => require('../server/app').locals.apiSinirlayici.sifirla());
after(async () => {
  await sunucu.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});

const iyi = (r, kod = 201) => {
  assert.equal(r.status, kod, JSON.stringify(r.data));
  return r.data;
};
// partiler: { 'PARTİ': adet }; ilk yazılanın miadı en yakındır
async function urun(partiler, c = eczaci) {
  const govde = `86990000${String(++no).padStart(4, '0')}`;
  const barkod = govde + (10 - [...govde].reduce((t, r, i) => t + r * (i % 2 ? 3 : 1), 0) % 10) % 10;
  const { id } = iyi(await admin.post('/api/ilaclar', { ad: `Sentetik Ürün ${no}`, barkod, alis_fiyati: 10, satis_fiyati: 20 }));
  let yil = 2030;
  for (const [parti_no, adet] of Object.entries(partiler)) iyi(await c.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no, skt: `${yil++}-01-01` }), 200);
  return { id, barkod, ad: `Sentetik Ürün ${no}` };
}
const kod = (u, parti) => `010${u.barkod}21SN${++seri}${GS}17300101${GS}10${parti}`;
const cagir = async (u, parti_no, ek = {}, c = eczaci) => iyi(await c.post('/api/kalite/geri-cagirmalar', { ilac_id: u.id, parti_no, ...ek }));
const sat = (u, adet, ek = {}, c = kasiyer) => c.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet }], odeme_tipi: 'nakit', ...ek });
const partide = (u, parti, sube = 1) => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND parti_no = ?').get(u.id, sube, parti).n;
const stok = (u, sube = 1) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(u.id, sube)?.stok ?? 0;
const partiToplami = (u, sube = 1) => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ?').get(u.id, sube).n;
const gorevler = (u) => db.prepare("SELECT * FROM gorevler WHERE baslik = ? AND durum = 'bekliyor'").all('Geri çağrılan kutu satılmış: ' + u.ad);
const satisSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
function engellendi(r, u, parti) {
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'geri_cagirma');
  assert.ok(r.data.error.includes(u.ad) && r.data.error.includes(parti), r.data.error);
}

test('kasa: okutulan kutu geri çağrılan partidense satılmaz; harf ve boşluk farkı yok sayılır, başka fark sayılmaz', async () => {
  const u = await urun({ 'Lot-1a': 3, 'LOT1A': 3 });
  await cagir(u, '  lot-1A ');
  const once = satisSayisi();
  engellendi(await sat(u, 1, { karekodlar: [kod(u, 'LOT-1A')] }), u, 'LOT-1A');
  assert.deepEqual([satisSayisi(), stok(u)], [once, 6]);
  const s = iyi(await sat(u, 1, { karekodlar: [kod(u, 'LOT1A')] }));
  assert.deepEqual(s.uyarilar, []);
  assert.deepEqual([partide(u, 'Lot-1a'), partide(u, 'LOT1A')], [3, 2]);
});

test('karekod sorgusu kutunun geri çağrıldığını aynı yanıtta söyler', async () => {
  const u = await urun({ A1: 2, B1: 2 });
  await cagir(u, 'A1');
  const sor = async (parti, c = kasiyer) => (await c.get('/api/ilaclar/karekod?kod=' + encodeURIComponent(kod(u, parti)))).data.geri_cagirma;
  assert.equal(await sor('a1'), true);
  assert.equal(await sor('B1'), false);
  assert.equal(await sor('A1', sube2), false, 'başka şubenin kaydı geçmez');
});

test('parti okutulmadan satışta geri çağrılan parti atlanır; yalnız o kaldıysa söylenir', async () => {
  const u = await urun({ ESKI: 3, YENI: 2 });
  await cagir(u, 'ESKI');
  const s = iyi(await sat(u, 1));
  assert.deepEqual([partide(u, 'ESKI'), partide(u, 'YENI')], [3, 1]);
  assert.equal(s.uyarilar[0].tur, 'parti_bilinmiyor');
  assert.match(s.uyarilar[0].mesaj, /ESKI/);
  const fazla = await sat(u, 2);
  engellendi(fazla, u, 'ESKI');
  assert.match(fazla.data.error, /Satılabilir: 1/);
  iyi(await sat(u, 1));
  const son = await sat(u, 1);
  engellendi(son, u, 'ESKI');
  assert.match(son.data.error, /yalnız geri çağrılan/);
  assert.deepEqual([stok(u), partide(u, 'ESKI')], [3, 3]);
  assert.equal(gorevler(u).length, 0);
});

test('geri çağrılmamış partisi okutulan kutu, stok kaydında yalnız geri çağrılan parti kalsa da satılır ve uyarılır', async () => {
  const u = await urun({ KAYITLI: 2 });
  await cagir(u, 'KAYITLI');
  const s = iyi(await sat(u, 1, { karekodlar: [kod(u, 'RAFTAKI')] }));
  assert.equal(s.uyarilar[0].tur, 'stok_kaydi');
  assert.equal(gorevler(u).length, 0);
});

test('hızlı satış ve telefon: karekod ya da yalnız parti numarası gönderilse de reddedilir', async () => {
  const u = await urun({ T1: 2, T2: 2 });
  await cagir(u, 'T1');
  engellendi(await sat(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: ' t1' }] }), u, 't1');
  const s = iyi(await sat(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: 'T2' }] }));
  assert.deepEqual(s.uyarilar, []);
  assert.equal(partide(u, 'T1'), 2);
  for (const bozuk of ['T1', [null], [{ ilac_id: u.id }], [{ ilac_id: u.id, parti_no: 'x'.repeat(101) }]]) {
    assert.equal((await sat(u, 1, { okutulan_partiler: bozuk })).status, 400);
  }
});

test('bekletilen sepet geri çağırmadan sonra açılıp satılırsa okutulan kutu yine reddedilir', async () => {
  const u = await urun({ P1: 2, P2: 2 });
  const k = kod(u, 'P1');
  const b = iyi(await kasiyer.post('/api/satislar/bekleyen', { veri: { sepet: [{ ilac_id: u.id, adet: 1 }], karekodlar: [{ kod: k, ilac_id: u.id }] } }));
  await cagir(u, 'P1');
  const veri = iyi(await kasiyer.post(`/api/satislar/bekleyen/${b.id}/geri-al`), 200);
  engellendi(await sat(u, 1, { karekodlar: veri.karekodlar.map((x) => x.kod) }), u, 'P1');
});

test('reçeteli kasa satışı ve bilgisayardaki tek seferlik aktarım kimliği de denetimden geçer', async () => {
  const u = await urun({ R1: 2 });
  await cagir(u, 'R1');
  engellendi(await sat(u, 1, { odeme_tipi: 'sgk', sgk_recete: true, recete_no: 'SENT01', recete_turu: 'beyaz' }), u, 'R1');
  engellendi(await sat(u, 1, { yerel_aktarim_id: randomUUID() }), u, 'R1');
});

const cevrimdisi = (u, adet, ek = {}) => ({ kalemler: [{ ilac_id: u.id, adet }], odeme_tipi: 'nakit', yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: adet * 2000, ...ek });

test('sonradan gelen çevrimdışı satış kaybolmaz: yazılır, geri çağrılan partiden düşer, görev ve bildirim açılır', async () => {
  const u = await urun({ C1: 2, C2: 2 });
  await cagir(u, 'C2');
  const once = (await eczaci.get('/api/bildirim-merkezi?taze=1')).data;
  const govde = cevrimdisi(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: 'c2' }] });
  const s = iyi(await kasiyer.post('/api/satislar', govde));
  assert.deepEqual([partide(u, 'C1'), partide(u, 'C2'), stok(u)], [2, 1, 3]);
  assert.equal(s.uyarilar[0].tur, 'satildi');
  assert.match(s.uyarilar[0].mesaj, /c2 partisinden/);
  assert.equal(gorevler(u).length, 1);
  assert.match(gorevler(u)[0].aciklama, new RegExp(`Satış #${s.id}`));
  const say = (v) => JSON.stringify(v).split('geri_cagirma_satis').length - 1;
  assert.equal(say(once), 0);
  assert.ok(say((await eczaci.get('/api/bildirim-merkezi?taze=1')).data) > 0);
  // Aynı satış yeniden gelirse ikinci kayıt ve ikinci görev açılmaz
  assert.equal(iyi(await kasiyer.post('/api/satislar', govde), 200).tekrar, true);
  assert.equal(gorevler(u).length, 1);
});

test('çevrimdışı satış: partisi stoktan çekilmiş kutu da yazılır, satış partiye bağlı kalır, stok eksiye düşmez', async () => {
  const u = await urun({ D1: 2 });
  await cagir(u, 'D1', { stoktan_cek: true });
  assert.equal(stok(u), 0);
  const s = iyi(await kasiyer.post('/api/satislar', cevrimdisi(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: 'D1' }] })));
  assert.deepEqual([stok(u), partiToplami(u)], [0, 0]);
  assert.deepEqual(s.uyarilar.map((x) => x.tur).sort(), ['satildi', 'stok_kaydi']);
  const r = iyi(await eczaci.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${u.id}&parti_no=D1`), 200);
  assert.deepEqual(r.satislar.map((x) => [x.satis_id, x.adet]), [[s.id, 1]]);
  // Müşteri kutuyu geri getirince geri çağrılan partiye döner, satılabilir olmaz
  iyi(await eczaci.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet: 1 }] }));
  assert.equal(partide(u, 'D1'), 1);
  engellendi(await sat(u, 1), u, 'D1');
  // Geri çağırma yoksa eski kural sürer
  const baska = await urun({});
  assert.equal((await kasiyer.post('/api/satislar', cevrimdisi(baska, 1))).status, 400);
});

const recete = (u, recete_no, karekodlar, adet = 1) => ({ receteler: [{ recete_no, recete_tarihi: yerelGun(), alim_tarihi: yerelGun(), recete_turu: 'beyaz', kapsam_turu: 1,
  toplam: 20 * adet, odenecek: 20 * adet, katilim_payi: 0, eczane_indirimi: 0, majistral: 0, sorunlar: [], karekodlar,
  ilaclar: [{ barkod: u.barkod, ad: u.ad, adet, tutar: 20 * adet, raporlu: false }] }], silinen: [] });
const mKod = (u, parti_no) => ({ gtin: '0' + u.barkod, seri_no: `MS${++seri}`, parti_no, skt: '2030-01-01' });

test("Medula'da verilmiş reçete kaybolmaz: yazılır, uyarılır; görevde reçete bilgisi olmaz", async () => {
  const u = await urun({ M1: 2, M2: 2 });
  await cagir(u, 'M2');
  const sonuc = medula.aktar(1, null, recete(u, 'SENTM01', [mKod(u, 'm2')]));
  assert.equal(sonuc.aktarilan, 1, JSON.stringify(sonuc));
  assert.deepEqual(sonuc.geri_cagirma.map((x) => [x.tur, x.satis_id]), [['satildi', sonuc.satislar[0]]]);
  assert.deepEqual([partide(u, 'M1'), partide(u, 'M2'), stok(u)], [2, 1, 3]);
  assert.equal(gorevler(u).length, 1);
  assert.ok(!JSON.stringify(gorevler(u)).includes('SENTM01'));
  // Karekodsuz reçete geri çağrılmamış partiden düşer
  medula.aktar(1, null, recete(u, 'SENTM02', []));
  assert.deepEqual([partide(u, 'M1'), partide(u, 'M2')], [1, 1]);
  assert.equal(gorevler(u).length, 1);
});

test('kasada satılmış reçete Medula ile eşleşince karekodu geri çağrılmış kutu uyarılır', async () => {
  const u = await urun({ N1: 2, N2: 2 });
  await cagir(u, 'N2');
  iyi(await sat(u, 1, { odeme_tipi: 'sgk', sgk_recete: true, recete_no: 'SENTN01', recete_turu: 'beyaz' }));
  const sonuc = medula.aktar(1, null, recete(u, 'SENTN01', [mKod(u, 'N2')]));
  assert.equal(sonuc.baglanan.length, 1, JSON.stringify(sonuc));
  assert.equal(sonuc.geri_cagirma[0].parti_no, 'N2');
  assert.equal(gorevler(u).length, 1);
});

test('kapatma ve iptal partiyi yeniden satılabilir yapar; ikinci açık kayıt varsa engel sürer', async () => {
  const u = await urun({ K1: 5 });
  const ilk = await cagir(u, 'K1', { aciklama: ' Üretici yazısı ' });
  assert.deepEqual([ilk.durum, ilk.aciklama], ['acik', 'Üretici yazısı']);
  const ikinci = await cagir(u, 'k1');
  engellendi(await sat(u, 1), u, 'K1');
  const kapat = (id, durum, c = eczaci, neden = 'İş bitti') => c.post(`/api/kalite/geri-cagirmalar/${id}/kapat`, { durum, neden });
  assert.equal((await kapat(ilk.id, 'bitti')).status, 400);
  assert.equal((await kapat(ilk.id, 'iptal', eczaci, '')).status, 400);
  assert.equal((await kapat(ilk.id, 'iptal', kasiyer)).status, 403);
  assert.equal((await kapat(ilk.id, 'iptal', sube2)).status, 404);
  const r = iyi(await kapat(ilk.id, 'iptal'), 200);
  assert.deepEqual([r.durum, r.kapanis_nedeni, r.hala_acik], ['iptal', 'İş bitti', true]);
  engellendi(await sat(u, 1), u, 'K1');
  assert.equal((await kapat(ilk.id, 'kapandi')).status, 409);
  assert.equal(iyi(await kapat(ikinci.id, 'kapandi'), 200).hala_acik, false);
  assert.deepEqual(iyi(await sat(u, 1, { karekodlar: [kod(u, 'K1')] })).uyarilar, []);
  const liste = (await eczaci.get('/api/kalite/geri-cagirmalar')).data.filter((g) => g.ilac_id === u.id);
  assert.deepEqual(liste.map((g) => g.durum).sort(), ['iptal', 'kapandi']);
  assert.ok(liste.every((g) => g.kapatan && g.kapanis_tarihi && g.aciklama !== undefined));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ayarlar WHERE anahtar LIKE 'geri_cagirma%'").get().n, 0);
});

test('kapatma isteği yinelenirse ilk yanıt döner', async () => {
  const u = await urun({ Y1: 1 });
  const g = await cagir(u, 'Y1');
  const gonder = () => eczaci.post(`/api/kalite/geri-cagirmalar/${g.id}/kapat`, { durum: 'kapandi', neden: 'İş bitti' }, { 'Idempotency-Key': 'geri-cagirma-kapat-1' });
  const ilk = iyi(await gonder(), 200);
  assert.deepEqual(iyi(await gonder(), 200), ilk);
});

test('şube ayrımı: kayıt yalnız açan şubeyi bağlar; eczacı başka şubenin stoğunu ve müşterisini görmez', async () => {
  const u = await urun({ S1: 3 });
  iyi(await sube2.post(`/api/ilaclar/${u.id}/stok`, { tip: 'giris', adet: 4, parti_no: 's1', skt: '2030-01-01' }), 200);
  const m = iyi(await sube2.post('/api/musteriler', { ad_soyad: 'Sentetik Şubeiki Kişi', telefon: '05000000001' }));
  iyi(await sat(u, 1, { musteri_id: m.id }, sube2));
  const g = await cagir(u, 'S1');
  assert.deepEqual(g.partiler.map((p) => [p.sube_id, p.miktar]), [[1, 3]]);
  assert.deepEqual(g.satislar, []);
  iyi(await sat(u, 1, { karekodlar: [kod(u, 'S1')] }, sube2));
  engellendi(await sat(u, 1), u, 'S1');
  const tum = iyi(await admin.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${u.id}&parti_no=S1`), 200);
  assert.deepEqual(tum.partiler.map((p) => [p.sube_id, p.miktar]), [[1, 3], [2, 2]]);
  assert.ok(!JSON.stringify(tum).includes('Sentetik Şubeiki'));
  assert.ok(!(await sube2.get('/api/kalite/geri-cagirmalar')).data.some((x) => x.id === g.id));
});

test('kayıt şube stoğunu ve partiden alan müşteriyi döner; kasiyer göremez', async () => {
  const u = await urun({ E1: 2, E2: 5 });
  const [a, b] = await Promise.all(['Bir', 'İki'].map(async (x) => iyi(await eczaci.post('/api/musteriler', { ad_soyad: `Sentetik Kişi ${x}` }))));
  const ilk = iyi(await sat(u, 1, { musteri_id: a.id }));
  // Kutu E2'den okutuldu: stok kaydı da E2'den düşer
  const ikinci = iyi(await sat(u, 1, { musteri_id: b.id, karekodlar: [kod(u, 'E2')] }));
  const e1 = await cagir(u, 'E1');
  assert.deepEqual(e1.satislar.map((s) => [s.satis_id, s.musteri_adi, s.okutuldu]), [[ilk.id, 'Sentetik Kişi Bir', false]]);
  const e2 = await cagir(u, 'E2');
  assert.deepEqual(e2.satislar.map((s) => [s.satis_id, s.okutuldu]), [[ikinci.id, true]]);
  assert.equal(e2.partiler[0].miktar, 4);
  for (const yol of [`/api/kalite/geri-cagirma/sorgu?ilac_id=${u.id}&parti_no=E1`, '/api/kalite/geri-cagirmalar']) assert.equal((await kasiyer.get(yol)).status, 403);
  assert.equal((await kasiyer.post('/api/kalite/geri-cagirmalar', { ilac_id: u.id, parti_no: 'E1' })).status, 403);
});

test('mal kabul: geri çağrılan parti ayrı onay ister; onaylansa da satılamaz', async () => {
  const u = await urun({});
  assert.equal((await eczaci.post('/api/kalite/geri-cagirmalar', { ilac_id: u.id, parti_no: 'G1' })).status, 404);
  await cagir(u, 'G1', { kayitsiz_onay: true });
  const govde = (k) => ({ faturasiz_kabul_onay: true, kalemler: [{ ilac_id: u.id, adet: 2, alis_fiyati: 10, ...k }] });
  engellendi(await eczaci.post('/api/mal-kabul', govde({ parti_no: 'g1 ' })), u, 'g1');
  engellendi(await eczaci.post('/api/mal-kabul', { ...govde({ karekodlar: [kod(u, 'G1')] }), geri_cagirma_onay: 'evet' }), u, 'G1');
  assert.equal(stok(u), 0);
  iyi(await eczaci.post('/api/mal-kabul', { ...govde({ parti_no: 'G1' }), geri_cagirma_onay: true }));
  assert.equal(stok(u), 2);
  engellendi(await sat(u, 1), u, 'G1');
  iyi(await eczaci.post('/api/mal-kabul', govde({ parti_no: 'G2' })));
  assert.equal(iyi(await sat(u, 1)).uyarilar[0].tur, 'parti_bilinmiyor');
});

test('fatura: geri çağrılan parti otomatik stoğa alınmaz, nedeni söylenir; eczacı onaylayınca girer', async () => {
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Ecza Deposu', '1234567890')").run();
  const u = await urun({});
  await cagir(u, 'FT-1', { kayitsiz_onay: true });
  db.prepare('UPDATE ilaclar SET alis_fiyati = 0 WHERE id = ?').run(u.id); // Fiyat değişimi denetimi araya girmesin
  const jpg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(300, 9), Buffer.from([255, 217])]);
  const f = iyi(await eczaci.post('/api/faturalar', { otomatik_stok: true, okuma: 'yerel', sayfalar: ['data:image/jpeg;base64,' + jpg.toString('base64')], ocr_metin: `DENEME ECZA DEPOSU
VKN: 1234567890
Fatura No: TST2026000000009
Fatura Tarihi: 09.12.2026
1 ${u.ad} ${u.barkod} 10+2 KUTU 50,00 %0 %10 50,00 500,00 LOT: FT-1 SKT: 2029-06-30
Ara Toplam: 500,00 TL
Hesaplanan KDV: 50,00 TL
Genel Toplam: 550,00 TL` }));
  assert.match(f.stok_bekleme_nedeni, /Geri çağrılan parti var.*FT-1/, JSON.stringify(f));
  assert.equal(stok(u), 0);
  const kalem = db.prepare('SELECT id FROM fatura_kalemleri WHERE fatura_id = ?').get(f.id).id;
  iyi(await eczaci.put(`/api/faturalar/${f.id}`, { onayla: true, revizyon: f.revizyon }), 200);
  const kabul = (ek) => eczaci.post('/api/mal-kabul', { fatura_id: f.id, kalemler: [{ fatura_kalem_id: kalem, ilac_id: u.id, adet: 10, mf: 2, alis_fiyati: 55, parti_no: 'FT-1', skt: '2029-06-30' }], ...ek });
  engellendi(await kabul({}), u, 'FT-1');
  iyi(await kabul({ geri_cagirma_onay: true }));
  assert.equal(stok(u), 12);
  engellendi(await sat(u, 1), u, 'FT-1');
});

test('elle stok girişi onay ister, çıkış istemez', async () => {
  const u = await urun({ H1: 2 });
  await cagir(u, 'H1');
  const giris = { tip: 'giris', adet: 1, parti_no: 'h1' };
  engellendi(await eczaci.post(`/api/ilaclar/${u.id}/stok`, giris), u, 'h1');
  iyi(await eczaci.post(`/api/ilaclar/${u.id}/stok`, { ...giris, geri_cagirma_onay: true }), 200);
  iyi(await eczaci.post(`/api/ilaclar/${u.id}/stok`, { tip: 'cikis', adet: 3 }), 200);
  assert.equal(stok(u), 0);
});

test('transfer: geri çağrılan parti gönderilmez; alan şubede geri çağrılmışsa teslimde onay ister', async () => {
  const u = await urun({ V1: 2, V2: 2 });
  await cagir(u, 'V1');
  const gonder = (adet) => eczaci.post('/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: u.id, adet }] });
  engellendi(await gonder(3), u, 'V1');
  const t = iyi(await gonder(1));
  assert.deepEqual(t.kalemler.map((k) => k.parti_no), ['V2']);
  await cagir(u, 'v2', { kayitsiz_onay: true }, sube2);
  const yol = `/api/transferler/${t.id}/teslim-al`;
  engellendi(await sube2.post(yol), u, 'V2');
  assert.equal(stok(u, 2), 0);
  iyi(await sube2.post(yol, { geri_cagirma_onay: true }), 200);
  assert.equal(stok(u, 2), 1);
  engellendi(await sat(u, 1, {}, sube2), u, 'V2');
  const iptal = iyi(await gonder(1));
  await cagir(u, 'V2');
  iyi(await eczaci.post(`/api/transferler/${iptal.id}/iptal`), 200);
  assert.equal(partide(u, 'V2'), 1);
});

test('sipariş teslimi: gelen parti geri çağrılmışsa sipariş ve stok onaysız değişmez', async () => {
  const u = await urun({});
  await cagir(u, 'Z1', { kayitsiz_onay: true });
  const t = iyi(await eczaci.post('/api/tedarikciler', { firma_adi: 'Sentetik Depo' }));
  const s = iyi(await eczaci.post('/api/siparisler', { tedarikci_id: t.id, kalemler: [{ ilac_id: u.id, istenen_adet: 2, tahmini_birim_fiyat: 10 }] }));
  const kalem = db.prepare('SELECT id FROM siparis_kalemleri WHERE siparis_id = ?').get(s.id).id;
  const teslim = (ek) => eczaci.put(`/api/siparisler/${s.id}/durum`, { durum: 'teslim_alindi', partiler: { [kalem]: { parti_no: 'Z1' } }, ...ek });
  const r = await teslim({});
  engellendi(r, u, 'Z1');
  assert.deepEqual([stok(u), db.prepare('SELECT durum FROM siparisler WHERE id = ?').get(s.id).durum], [0, 'beklemede']);
  iyi(await teslim({ geri_cagirma_onay: true }), 200);
});

test('iade, imha ve depoya iade geri çağrılan kutuda sürer', async () => {
  const u = await urun({ I1: 4, I2: 4 });
  const s = iyi(await sat(u, 2, { karekodlar: [kod(u, 'I2'), kod(u, 'I1')] }));
  await cagir(u, 'I2');
  const okunan = db.prepare("SELECT gtin, seri_no, parti_no FROM karekod_hareketleri WHERE satis_id = ? AND parti_no = 'I2'").get(s.id);
  iyi(await eczaci.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet: 1 }], karekodlar: [`01${okunan.gtin}21${okunan.seri_no}${GS}17310101${GS}10I2`] }));
  // Okutulan kutular kendi partilerinden düştü; dönen kutu geri çağrılan I2'dir ve satılabilir stoğa karışmaz
  assert.deepEqual([partide(u, 'I1'), partide(u, 'I2'), stok(u), partiToplami(u)], [3, 4, 7, 7]);

  const adaylar = (await eczaci.get('/api/kalite/imha-adaylari')).data;
  const aday = adaylar.find((a) => a.ilac_adi === u.ad || a.ad === u.ad);
  assert.ok(aday?.geri_cagirma, JSON.stringify(aday));
  const parti = db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND parti_no = ? AND miktar > 1').get(u.id, 'I2').id;
  iyi(await eczaci.post('/api/kalite/imhalar', { yontem: 'lisansli_firma', kalemler: [{ parti_id: parti, adet: 1 }] }));
  const depo = (await eczaci.get('/api/depo-iade/adaylar?gun=30')).data;
  const satir = depo.gruplar.flatMap((g) => g.kalemler).find((k) => k.parti_id === parti);
  assert.ok(satir?.geri_cagirma);
  iyi(await eczaci.post('/api/depo-iade', { kalemler: [{ parti_id: parti, adet: 1 }] }));
  assert.equal(partide(u, 'I2'), 2);
});

test('açık kayıt dizinden okunur: satışta çalışan sorgunun kendisi tabloyu taramaz', (t) => {
  const { baseDb } = require('../server/db');
  const GC = require('../server/geriCagirma');
  const casus = t.mock.method(baseDb, 'prepare');
  GC.acikLotlar(1, 1);
  GC.cagrilanPartiKimlikleri(1);
  const sorgular = [...new Set(casus.mock.calls.map((c) => c.arguments[0]).filter((sql) => /FROM geri_cagirmalar/.test(sql)))];
  casus.mock.restore();
  assert.equal(sorgular.length, 2);
  const [satis, liste] = sorgular.map((sql) => baseDb.prepare('EXPLAIN QUERY PLAN ' + sql).all(...Array((sql.match(/\?/g)).length).fill(1)).map((p) => p.detail).join('\n'));
  assert.match(satis, /SEARCH geri_cagirmalar USING COVERING INDEX idx_geri_cagirma_acik \(sube_id=\? AND ilac_id=\?\)/);
  assert.match(liste, /SEARCH geri_cagirmalar USING COVERING INDEX idx_geri_cagirma_acik \(sube_id=\?\)/);
  assert.doesNotMatch(satis + liste, /SCAN/);
});

test('32 sürümündeki veritabanı yükselince eski geri çağırma açık sayılır ve boş kurulumla aynı şema çıkar', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { bosDiskDbOlustur } = require('./hiz-fiksturu');
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-geri-sema-');
  const EMANET = ['emanet_adimlari', 'emanet_cikis_partileri'];
  const calistir = (kod) => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', kod],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu }, encoding: 'utf8' });
  const ac = () => calistir("require('./server/db').baseDb.close()");
  const kullan = (is) => { const vt = new DatabaseSync(dbYolu); try { return is(vt); } finally { vt.close(); } };
  const sema = () => kullan((vt) => ({
    sutunlar: vt.prepare('SELECT name, type, "notnull", dflt_value FROM pragma_table_info(\'geri_cagirmalar\')').all().map((r) => ({ ...r })),
    dizin: vt.prepare("SELECT sql FROM sqlite_master WHERE name = 'idx_geri_cagirma_acik'").get()?.sql,
    emanet: EMANET.map((t) => vt.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(t)?.sql)
  }));
  try {
    ac();
    const bos = sema();
    assert.ok(bos.dizin && bos.emanet.every(Boolean));
    const sutunlariSil = 'DROP INDEX idx_geri_cagirma_acik;' +
      ['durum', 'kapanis_tarihi', 'kapatan_id', 'kapanis_nedeni', 'gozden_gecirildi'].map((k) => `ALTER TABLE geri_cagirmalar DROP COLUMN ${k};`).join('');
    kullan((vt) => vt.exec(`${sutunlariSil} ${EMANET.map((t) => `DROP TABLE ${t};`).join('')}
      INSERT INTO ilaclar (id, ad, satis_fiyati) VALUES (9001, 'Eski Ürün', 10);
      INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (9001, 1, 2);
      INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, giris_miktari, miktar) VALUES (9001, 1, 'ESKI', 2, 2);
      INSERT INTO geri_cagirmalar (id, sube_id, ilac_id, parti_no, aciklama) VALUES (9001, 1, 9001, 'eski', 'Eski kayıt');
      PRAGMA user_version = 32`));
    ac();
    assert.deepEqual(sema(), bos);
    kullan((vt) => {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
      const g = vt.prepare('SELECT durum, kapanis_tarihi, kapatan_id, kapanis_nedeni, gozden_gecirildi, aciklama FROM geri_cagirmalar WHERE id = 9001').get();
      assert.deepEqual({ ...g }, { durum: 'acik', kapanis_tarihi: null, kapatan_id: null, kapanis_nedeni: null, gozden_gecirildi: 0, aciklama: 'Eski kayıt' });
      assert.throws(() => vt.exec("UPDATE geri_cagirmalar SET durum = 'bitti'"), /CHECK/);
    });
    const bekleyen = JSON.parse(calistir("const GC = require('./server/geriCagirma'); console.log(JSON.stringify(GC.gozdenGecirilecekler(1))); require('./server/db').baseDb.close()").trim().split('\n').pop());
    assert.deepEqual(bekleyen.map((g) => [g.ad, g.parti_no, g.stok]), [['Eski Ürün', 'eski', 2]]);

    // Emanet dalının 34 sürümlü kopyasında yalnız geri çağırma sütunları eksiktir; sürüm aynı olsa da tamamlanır
    kullan((vt) => vt.exec(`${sutunlariSil}
      INSERT INTO emanetler (id, sube_id, yon, karsi_eczane, ilac_id, adet) VALUES (9001, 1, 'verilen', 'Deneme Komşu', 9001, 3);
      INSERT INTO emanet_adimlari (emanet_id, sekil, adet, karekodsuz_adet) VALUES (9001, 'urun_iade', 1, 1);`));
    ac();
    assert.deepEqual(sema(), bos);
    kullan((vt) => {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
      assert.equal(vt.prepare('SELECT durum FROM geri_cagirmalar WHERE id = 9001').get().durum, 'acik');
      assert.equal(vt.prepare('SELECT COUNT(*) AS n FROM emanet_adimlari').get().n, 1);
    });
  } finally {
    temizle();
  }
});

test('JSON yedeği durum bilgisini taşır; sütunları olmayan eski yedekte kayıtlar açık döner', () => {
  // Geri yükleme bütün veritabanını değiştirir: ayrı süreçte, ayrı bellekte yapılır
  const { execFileSync } = require('node:child_process');
  const cikti = execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', `
    const { db } = require('./server/db');
    const Y = require('./server/yedek');
    db.exec("INSERT INTO ilaclar (id, ad, satis_fiyati) VALUES (9001, 'Yedek Ürün', 10)");
    const k = db.prepare('SELECT id FROM kullanicilar ORDER BY id LIMIT 1').get().id;
    const ekle = db.prepare('INSERT INTO geri_cagirmalar (id, sube_id, ilac_id, parti_no, durum, kapanis_tarihi, kapatan_id, kapanis_nedeni, gozden_gecirildi) VALUES (?, 1, 9001, ?, ?, ?, ?, ?, 1)');
    ekle.run(1, 'A', 'acik', null, null, null);
    ekle.run(2, 'B', 'kapandi', '2026-01-02 10:00:00', k, 'Bitti');
    const oku = () => db.prepare('SELECT id, durum, kapanis_tarihi, kapanis_nedeni, kapatan_id IS NOT NULL AS kapatan, gozden_gecirildi AS g FROM geri_cagirmalar ORDER BY id').all();
    const y = JSON.parse([...Y.yedekParcalari()].join('')); // dosyaya parça parça yazılan metin
    db.exec('DELETE FROM geri_cagirmalar');
    Y.geriYukle(y.tablolar, y.ayarlar);
    const yeni = oku();
    y.tablolar.geri_cagirmalar = y.tablolar.geri_cagirmalar.map(({ durum, kapanis_tarihi, kapatan_id, kapanis_nedeni, gozden_gecirildi, ...g }) => g);
    Y.geriYukle(y.tablolar, y.ayarlar);
    console.log(JSON.stringify({ yeni, eski: oku() }));
    require('./server/db').baseDb.close();`],
  { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: ':memory:' }, encoding: 'utf8' });
  const { yeni, eski } = JSON.parse(cikti.trim().split('\n').pop());
  assert.deepEqual(yeni, [
    { id: 1, durum: 'acik', kapanis_tarihi: null, kapanis_nedeni: null, kapatan: 0, g: 1 },
    { id: 2, durum: 'kapandi', kapanis_tarihi: '2026-01-02 10:00:00', kapanis_nedeni: 'Bitti', kapatan: 1, g: 1 }
  ]);
  assert.deepEqual(eski.map((g) => [g.id, g.durum, g.g]), [[1, 'acik', 0], [2, 'acik', 0]]);
});

test('güncellemeden önceki açık kayıt bir kez bildirilir; görülünce ya da kapanınca bildirim kalkar, engel sürer', async () => {
  const u = await urun({ N1: 4 });
  const bos = await urun({ N2: 1 });
  const g = await cagir(u, 'N1');
  const b = await cagir(bos, 'YOK1', { kayitsiz_onay: true });
  const bildirim = async (c) => (await c.get('/api/bildirim-merkezi?taze=1')).data.ogeler.find((o) => o.kod === 'geri_cagirma_eski');
  assert.equal(await bildirim(eczaci), undefined, 'yeni kayıt bildirim açmaz');
  const eskit = () => db.prepare('UPDATE geri_cagirmalar SET gozden_gecirildi = 0 WHERE id IN (?, ?)').run(g.id, b.id);
  eskit();
  for (const c of [eczaci, admin]) {
    const o = await bildirim(c);
    assert.deepEqual([o.sayi, o.link], [1, '#kalite?sekme=geri']);
    assert.ok(o.aciklama.includes(`${u.ad} (parti N1, 4 kutu)`) && !o.aciklama.includes(bos.ad), o.aciklama);
  }
  assert.equal(await bildirim(kasiyer), undefined);
  assert.equal(await bildirim(sube2), undefined);
  assert.deepEqual((await eczaci.get('/api/kalite/geri-cagirmalar')).data.filter((x) => x.gozden_gecirilecek).map((x) => x.id), [g.id]);
  assert.equal((await kasiyer.post('/api/kalite/geri-cagirmalar/gozden-gecir', {})).status, 403);
  assert.equal(iyi(await sube2.post('/api/kalite/geri-cagirmalar/gozden-gecir', {}), 200).isaretlenen, 0);
  assert.ok(await bildirim(eczaci));
  assert.equal(iyi(await eczaci.post('/api/kalite/geri-cagirmalar/gozden-gecir', {}), 200).isaretlenen, 2);
  assert.equal(await bildirim(eczaci), undefined);
  engellendi(await sat(u, 1), u, 'N1');
  eskit();
  iyi(await eczaci.post(`/api/kalite/geri-cagirmalar/${g.id}/kapat`, { durum: 'kapandi', neden: 'İş bitti' }), 200);
  assert.equal(await bildirim(eczaci), undefined);
});

const GLN = '8680000000001';
const emanet = (u, yon, adet, ek = {}, c = eczaci) => c.post('/api/emanetler', { yon, karsi_eczane: 'Komşu Eczane', ilac_id: u.id, adet, ...ek });
const karekodlu = (...karekodlar) => ({ karsi_gln: GLN, karekodlar });

test('emanet verme: okutulan geri çağrılan kutu reddedilir; okutulmadan verilirse o parti atlanır', async () => {
  const u = await urun({ E1: 3, E2: 2 });
  await cagir(u, 'E1');
  engellendi(await emanet(u, 'verilen', 1, karekodlu(kod(u, ' e1'))), u, 'e1');
  engellendi(await emanet(u, 'verilen', 3), u, 'E1');
  assert.deepEqual([stok(u), partide(u, 'E1'), partide(u, 'E2')], [5, 3, 2]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM emanetler WHERE ilac_id = ?').get(u.id).n, 0);
  const e = iyi(await emanet(u, 'verilen', 1));
  assert.match(e.uyarilar[0], /E1 partisi geri çağrıldı/);
  assert.deepEqual(iyi(await emanet(u, 'verilen', 1, karekodlu(kod(u, 'E2')))).uyarilar, []);
  assert.deepEqual([partide(u, 'E1'), partide(u, 'E2')], [3, 0]);
  engellendi(await emanet(u, 'verilen', 1), u, 'E1');
  assert.deepEqual([stok(u), partiToplami(u)], [3, 3]);
  // Başka şubenin kaydı bu şubeyi bağlamaz
  const v = await urun({ F1: 1 });
  await cagir(v, 'F1', { kayitsiz_onay: true }, sube2);
  assert.deepEqual(iyi(await emanet(v, 'verilen', 1, karekodlu(kod(v, 'F1')))).uyarilar, []);
});

test('emanetten geri gelen ve ödünç alınan geri çağrılmış kutu onaysız stoğa girmez', async () => {
  const u = await urun({ G1: 2 });
  const kutular = [kod(u, 'G1'), kod(u, 'G1')];
  const e = iyi(await emanet(u, 'verilen', 2, karekodlu(...kutular)));
  await cagir(u, 'G1');
  const don = (ek) => eczaci.post(`/api/emanetler/${e.id}/kismi-kapat`, { karekodlar: [kutular[0]], ...ek });
  engellendi(await don({}), u, 'G1');
  assert.equal(stok(u), 0);
  assert.equal(iyi(await don({ geri_cagirma_onay: true }), 200).kalan, 1);
  assert.deepEqual([stok(u), partide(u, 'G1')], [1, 1]);
  engellendi(await sat(u, 1), u, 'G1');

  const al = (ek) => emanet(u, 'alinan', 1, { ...karekodlu(kod(u, 'G1')), ...ek });
  engellendi(await al({}), u, 'G1');
  iyi(await al({ geri_cagirma_onay: true }));
  assert.deepEqual([stok(u), partide(u, 'G1')], [2, 2]);
});

test('karekodsuz emanet: geri gelende uyarılır, ödünç alınan sahibine yalnız geri çağrılan parti kalsa da verilir', async () => {
  const u = await urun({ H1: 2, H2: 1 });
  const verilen = iyi(await emanet(u, 'verilen', 1));
  assert.deepEqual(verilen.uyarilar, []);
  const alinan = iyi(await emanet(u, 'alinan', 2));
  await cagir(u, 'H1');
  // Kutu kayda göre H1 partisinden çıkmıştı: oraya onaysız dönmez
  const kapat = (ek) => eczaci.post(`/api/emanetler/${verilen.id}/kapat`, { sekil: 'urun_iade', ...ek });
  engellendi(await kapat({}), u, 'H1');
  assert.equal(db.prepare('SELECT durum FROM emanetler WHERE id = ?').get(verilen.id).durum, 'acik');
  assert.match(iyi(await kapat({ geri_cagirma_onay: true }), 200).uyarilar[0], /H1/);
  db.prepare('UPDATE ilac_partileri SET miktar = 0 WHERE ilac_id = ? AND parti_no IS NOT ?').run(u.id, 'H1');
  db.prepare("UPDATE ilac_partileri SET miktar = 2 WHERE ilac_id = ? AND parti_no = 'H1'").run(u.id);
  db.prepare('UPDATE ilac_stok SET stok = 2 WHERE ilac_id = ? AND sube_id = 1').run(u.id);
  iyi(await eczaci.post(`/api/emanetler/${alinan.id}/kapat`, { sekil: 'urun_iade' }), 200);
  assert.deepEqual([stok(u), partide(u, 'H1')], [0, 0]);
});

test('adetle kısmi iade: geri çağrılan partiye dönen kutu onay ister; onay, tekrar gelen istek ve kısmi iade birlikte kutuyu iki kez döndürmez', async () => {
  const u = await urun({ J1: 2, J2: 2 });
  const e = iyi(await emanet(u, 'verilen', 3));
  assert.deepEqual([partide(u, 'J1'), partide(u, 'J2')], [0, 1]);
  await cagir(u, 'J1');
  const don = (anahtar, ek) => eczaci.post(`/api/emanetler/${e.id}/kismi-kapat`, { adet: 1, ...ek }, { 'Idempotency-Key': anahtar });
  const adimSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM emanet_adimlari WHERE emanet_id = ?').get(e.id).n;
  engellendi(await don('gc-j1', {}), u, 'J1');
  engellendi(await don('gc-j1', {}), u, 'J1');
  assert.deepEqual([stok(u), adimSayisi()], [1, 0]);
  const ilk = await don('gc-j2', { geri_cagirma_onay: true });
  assert.equal(iyi(ilk, 200).kalan, 2);
  assert.match(ilk.data.uyarilar[0], /J1/);
  const tekrar = await don('gc-j2', { geri_cagirma_onay: true });
  assert.equal(tekrar.headers.get('idempotency-replayed'), 'true');
  assert.deepEqual(tekrar.data, ilk.data);
  assert.deepEqual([stok(u), partide(u, 'J1'), partide(u, 'J2'), adimSayisi()], [2, 1, 1, 1]);
  engellendi(await sat(u, 2), u, 'J1');
  // Mahsupta stoğa kutu girmez: onay sorulmaz
  assert.deepEqual(iyi(await don('gc-j3', { sekil: 'mahsup' }), 200).uyarilar, []);
  // Kalan kutu hâlâ J1 kaydına bağlı; onaylı tam kapanış yalnız onu geri alır, tekrarı da yeniden yazmaz
  const kapat = (anahtar, ek) => eczaci.post(`/api/emanetler/${e.id}/kapat`, { sekil: 'urun_iade', ...ek }, { 'Idempotency-Key': anahtar });
  engellendi(await kapat('gc-j4', {}), u, 'J1');
  for (let i = 0; i < 2; i++) assert.equal(iyi(await kapat('gc-j5', { geri_cagirma_onay: true }), 200).durum, 'kapandi');
  assert.equal((await kapat('gc-j6', { geri_cagirma_onay: true })).status, 400);
  assert.equal((await don('gc-j7', { geri_cagirma_onay: true })).status, 409);
  assert.deepEqual([stok(u), partiToplami(u), adimSayisi()], [3, 3, 3]);
});

test('karışık emanet: okutulmayan kutu geri çağrılan partiden verilmez; aynı kutu iki kez okutulup dönmez', async () => {
  const u = await urun({ K1: 2, K2: 2 });
  await cagir(u, 'K1');
  const kutu = kod(u, 'K2');
  const karisik = (adet) => emanet(u, 'verilen', adet, { ...karekodlu(kutu), karekodsuz_kalan: true });
  engellendi(await karisik(3), u, 'K1');
  // Satışta da okutulan kutu stoktaki payını kullanır
  engellendi(await sat(u, 3, { karekodlar: [kod(u, 'K2')] }), u, 'K1');
  assert.equal(stok(u), 4);
  const e = iyi(await karisik(2));
  assert.match(e.uyarilar[0], /K1/);
  assert.deepEqual([partide(u, 'K1'), partide(u, 'K2')], [2, 0]);
  await cagir(u, 'K2');
  const don = (ek) => eczaci.post(`/api/emanetler/${e.id}/kismi-kapat`, { karekodlar: [kutu], ...ek });
  engellendi(await don({ adet: 1 }), u, 'K2');
  assert.equal(stok(u), 2);
  assert.equal(iyi(await don({ geri_cagirma_onay: true }), 200).kalan, 1);
  // Aynı kutu yeni işlem kimliğiyle yeniden gelirse stok değişmez
  assert.equal(iyi(await don({ geri_cagirma_onay: true }), 200).kalan, 1);
  assert.deepEqual([stok(u), partide(u, 'K2')], [3, 1]);
  assert.equal(iyi(await don({ adet: 1, geri_cagirma_onay: true }), 200).durum, 'kapandi');
  assert.deepEqual([stok(u), partide(u, 'K1'), partide(u, 'K2')], [4, 2, 2]);
});

test('ödünç alınan karekodsuz kutular sahibine adetle verilirken onay sorulmaz; geri çağrılmayan parti önce çıkar', async () => {
  const u = await urun({ L1: 2, L2: 1 });
  const e = iyi(await emanet(u, 'alinan', 1));
  await cagir(u, 'L1');
  db.prepare('UPDATE emanetler SET adet = 3 WHERE id = ?').run(e.id);
  const ver = (adet) => eczaci.post(`/api/emanetler/${e.id}/kismi-kapat`, { adet });
  assert.match(iyi(await ver(2), 200).uyarilar[0], /L1/);
  assert.deepEqual([stok(u), partide(u, 'L1'), partide(u, 'L2')], [2, 2, 0]);
  assert.equal(iyi(await ver(1), 200).durum, 'kapandi');
  assert.deepEqual([stok(u), partide(u, 'L1')], [1, 1]);
});

test('emanet çıkışı iki adımda düşülen partilerin tamamını döner', async () => {
  const u = await urun({ M1: 2, M2: 1 });
  await cagir(u, 'M1');
  const GC = require('../server/geriCagirma');
  db.exec('SAVEPOINT emanet_cikisi');
  try {
    const d = GC.emanetCikisi(1, u.id, 2);
    assert.deepEqual(d.map((x) => [db.prepare('SELECT parti_no FROM ilac_partileri WHERE id = ?').get(x.parti_id).parti_no, x.adet]), [['M2', 1], ['M1', 1]]);
  } finally {
    db.exec('ROLLBACK TO emanet_cikisi; RELEASE emanet_cikisi');
  }
});

test('toplu stok aktarımı: geri çağrılan parti önceden gösterilir ve onaysız hiçbir satır yazılmaz', async () => {
  const u = await urun({ T1: 1 });
  const temiz = await urun({ T9: 1 });
  await cagir(u, 'T1');
  const yukle = async (satirlar) => {
    const r = await fetch(`${sunucu.base}/api/veri-tasima/analiz?ad=stok.csv`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: 'Barkod;Ürün Adı;Stok;Parti No;SKT\n' + satirlar.map((x) => x.join(';')).join('\n') });
    return (await r.json()).token;
  };
  const eslestirme = { 0: 'barkod', 1: 'ad', 2: 'stok', 3: 'parti_no', 4: 'skt' };
  const istek = (token, ek = {}) => ({ token, stok_uzerine_yaz: false, islemler: [{ id: 0, tur: 'urun', eslestirme }], ...ek });
  const token = await yukle([[u.barkod, u.ad, 5, ' t1 ', '2030-01-01'], [temiz.barkod, temiz.ad, 2, 'T9', '2030-01-01']]);
  const on = iyi(await admin.post('/api/veri-tasima/onizle', { token, id: 0, tur: 'urun', eslestirme }), 200);
  assert.ok(on.dikkat.some((d) => d.includes(u.ad) && d.includes('t1')), JSON.stringify(on.dikkat));
  const kayitSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM veri_aktarimlari').get().n;
  const once = kayitSayisi();
  engellendi(await admin.post('/api/veri-tasima/aktar', istek(token)), u, 't1');
  engellendi(await admin.post('/api/veri-tasima/aktarim', istek(token, { is_id: 'a'.repeat(36) })), u, 't1');
  assert.deepEqual([stok(u), stok(temiz), kayitSayisi()], [1, 1, once]);
  // Hedef şubede geri çağrılmamışsa ve stoğa dokunulmayacaksa onay istenmez
  assert.equal(iyi(await admin.post('/api/veri-tasima/kuru-calistir', istek(token, { sube_id: 2 })), 200).tablolar[0].geri_cagirma, undefined);
  iyi(await admin.post('/api/veri-tasima/aktar', istek(token, { stoga_dokunma: true })), 200);
  assert.deepEqual([stok(u), stok(temiz)], [1, 1]);
  const r = iyi(await admin.post('/api/veri-tasima/aktar', istek(token, { yine_de_aktar: true, geri_cagirma_onay: true })), 200);
  assert.equal(r.sonuclar[0].hata, undefined);
  assert.deepEqual([stok(u), stok(temiz)], [6, 3]);
  engellendi(await sat(u, 1), u, 'T1');
  // Onaydan sonra açılan kayıt da aktarımı sessizce geçirmez
  const V = require('../server/veriTasimaIsi');
  const tablo = { kaynak: 'stok', basliklar: ['Barkod', 'Stok', 'Parti No'], satirlar: [[u.barkod, '3', 'T1']] };
  const [s] = V.tablolariAktar([{ t: tablo, tur: 'urun', eslestirme: { 0: 'barkod', 1: 'stok', 2: 'parti_no' } }], { subeId: 1, kullaniciId: 1, stokUzerineYaz: false, fiyatGuncelle: false, kuru: false });
  assert.match(s.hata, /T1.*Onay alınmadığı/);
  assert.equal(stok(u), 6);
});

test('sayım farkı onayı geri çağrılan partide durmaz, yalnız uyarır', async () => {
  const u = await urun({ S1: 2 });
  await cagir(u, 'S1');
  const { id } = iyi(await admin.post('/api/sayimlar', {}));
  iyi(await admin.put(`/api/sayimlar/${id}/karekod`, { karekodlar: [kod(u, 's1')] }), 200);
  const d = iyi(await admin.get(`/api/sayimlar/${id}?limit=1`), 200);
  assert.deepEqual(d.geri_cagirma, [`${u.ad}: geri çağrılan S1 partisinden 1 kutu sayıldı. Bu kutuları ayırın.`]);
  const r = iyi(await admin.post(`/api/sayimlar/${id}/tamamla`, { surum: d.surum, skt_incelendi: true }), 200);
  assert.deepEqual([r.durum, r.geri_cagirma.length, stok(u)], ['tamamlandi', 1, 1]);
});
