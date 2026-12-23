// Geri çağrılan parti: hiçbir satış yolundan satılmaz, onaysız stoğa girmez; kapanınca yeniden satılır. Veriler sentetiktir.
const { test, before, after } = require('node:test');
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
  const ilk = await cagir(u, 'K1', { aciklama: 'Üretici yazısı\u001f{"durum":"iptal"}' });
  assert.equal(ilk.durum, 'acik');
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
  assert.ok(!JSON.stringify(liste).includes('\\u001f'));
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
  // Kutu E2'den; stok kaydı miadı yakın E1'den düşer. Liste kutuyu esas alır.
  const ikinci = iyi(await sat(u, 1, { musteri_id: b.id, karekodlar: [kod(u, 'E2')] }));
  const e1 = await cagir(u, 'E1');
  assert.deepEqual(e1.satislar.map((s) => [s.satis_id, s.musteri_adi, s.okutuldu]), [[ilk.id, 'Sentetik Kişi Bir', false]]);
  const e2 = await cagir(u, 'E2');
  assert.deepEqual(e2.satislar.map((s) => [s.satis_id, s.okutuldu]), [[ikinci.id, true]]);
  assert.equal(e2.partiler[0].miktar, 5);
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
  // Stok kaydı kutuyu I1'den düşmüştü; dönen kutu geri çağrılan I2'dir ve satılabilir stoğa karışmaz
  assert.deepEqual([partide(u, 'I1'), partide(u, 'I2'), stok(u), partiToplami(u)], [2, 5, 7, 7]);

  const adaylar = (await eczaci.get('/api/kalite/imha-adaylari')).data;
  const aday = adaylar.find((a) => a.ilac_adi === u.ad || a.ad === u.ad);
  assert.ok(aday?.geri_cagirma, JSON.stringify(aday));
  const parti = db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND parti_no = ? AND miktar > 1').get(u.id, 'I2').id;
  iyi(await eczaci.post('/api/kalite/imhalar', { yontem: 'lisansli_firma', kalemler: [{ parti_id: parti, adet: 1 }] }));
  const depo = (await eczaci.get('/api/depo-iade/adaylar?gun=30')).data;
  const satir = depo.gruplar.flatMap((g) => g.kalemler).find((k) => k.parti_id === parti);
  assert.ok(satir?.geri_cagirma);
  iyi(await eczaci.post('/api/depo-iade', { kalemler: [{ parti_id: parti, adet: 1 }] }));
  assert.equal(partide(u, 'I2'), 3);
});

test('açık kayıt dizinden okunur: satışta geri çağırma tablosu taranmaz', () => {
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT g.parti_no FROM ayarlar a CROSS JOIN geri_cagirmalar g ON g.id = CAST(a.deger AS INTEGER)
    WHERE a.anahtar >= 'geri_cagirma:1:1:' AND a.anahtar < 'geri_cagirma:1:1;'`).all().map((p) => p.detail).join('\n');
  assert.match(plan, /SEARCH a USING/);
  assert.match(plan, /SEARCH g USING INTEGER PRIMARY KEY/);
  assert.doesNotMatch(plan, /SCAN/);
});

test('dizin silinse de açılışta ve yedekten dönüşte açık kayıtlardan yeniden kurulur', async () => {
  const u = await urun({ X1: 2 });
  await cagir(u, 'X1');
  db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'geri_cagirma:%'").run();
  require('../server/partiler').partileriEsitle();
  engellendi(await sat(u, 1), u, 'X1');
});
