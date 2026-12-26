// Dikkat kuralları: tanı, ilaç ve profilaksi notuna göre hekime ya da hastaya sorulacak sorular. Karar vermez, "hatalı" yapmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { yedekVerisi, geriYukle } = require('../server/yedek');
const RK = require('../server/receteKontrol');
const { DIKKAT_KURALLARI } = require('../server/receteYardimVeri');
const { ALERJI_SINIFLARI } = require('../server/hastaGuvenligi');

const YOL = '/api/recete-kontrol/dikkat-kurallari';
let sunucu;
let eczaci;
let kasiyer;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());

const HAZIR = DIKKAT_KURALLARI.map((k, i) => ({ ...k, id: i + 1, aktif: 1, dogrulandi: 0, gun_esigi: null }));
const calis = ({ tanilar = ['J06.9'], kagit, kalemler, kurallar = HAZIR, ayar }) =>
  RK.kontrolEt({ recete: { tanilar, kagit }, kalemler: kalemler || [{ ad: 'DENEME', etken_madde: 'deneme maddesi' }], kurallar: [], dikkatKurallari: kurallar, ayar });
const sorular = (n) => n.filter((x) => /Dikkat kuralı/.test(x.metin));
const ilac = (etken_madde, atc_kodu) => ({ ad: 'DENEME', etken_madde, atc_kodu });
const TAM = { kullanildi: true, profilaksi_notu: true };

test('burun kanaması: ağrı kesici ve ağızdan burun açıcıda soru çıkar, başka tanı ya da ilaçta çıkmaz', () => {
  for (const [k, kalip] of [[ilac('ibuprofen'), /NSAİİ/], [ilac('naproxen sodium'), /NSAİİ/], [ilac('asetilsalisilik asit'), /NSAİİ/], [ilac('bilinmeyen madde', 'M01AB05'), /NSAİİ/], [ilac('psödoefedrin'), /burun açıcı/], [ilac('pseudoephedrine'), /burun açıcı/], [ilac('karışım', 'R01BA52'), /burun açıcı/]]) {
    const s = calis({ tanilar: ['R04.0'], kalemler: [k] });
    assert.equal(sorular(s.kalemler[0].nedenler).length, 1, k.etken_madde);
    const n = sorular(s.kalemler[0].nedenler)[0];
    assert.match(n.metin, kalip);
    assert.match(n.metin, /\? \(Dikkat kuralı, doğrulanmadı\)$/);
    assert.equal(n.kural_id, null, 'ilaç kuralı numarasıyla karışmaz');
    assert.equal(s.kalemler[0].sonuc, 'incele');
    assert.equal(s.sonuc, 'incele');
    assert.ok(!s.kalemler[0].nedenler.some((x) => x.seviye === 'hata_yok'));
    assert.deepEqual(sorular(calis({ tanilar: ['J06.9'], kalemler: [k] }).kalemler[0].nedenler), [], 'tanı uymuyor');
    assert.deepEqual(sorular(calis({ tanilar: [], kalemler: [k] }).kalemler[0].nedenler), [], 'tanı yok');
  }
  assert.deepEqual(sorular(calis({ tanilar: ['R04.0'], kalemler: [ilac('parasetamol', 'N02BE01')] }).kalemler[0].nedenler), []);
});

test('penisilin grubu: alerji sorusu bilgi olarak çıkar, sonucu değiştirmez', () => {
  for (const m of [...ALERJI_SINIFLARI.penisilin, 'amoxicillin']) {
    const s = calis({ kalemler: [ilac(m)] });
    const n = sorular(s.kalemler[0].nedenler);
    assert.equal(n.length, 1, m);
    assert.equal(n[0].seviye, 'bilgi');
    assert.match(n[0].metin, /ilaç alerjisi olup olmadığı soruldu mu\?/);
    assert.equal(s.kalemler[0].sonuc, 'hata_yok');
    assert.equal(s.sonuc, 'hata_yok');
    assert.ok(s.kalemler[0].nedenler.some((x) => x.seviye === 'hata_yok'), 'genel sonuç açıklaması kalır');
  }
  assert.equal(sorular(calis({ kalemler: [ilac('x', 'J01CA04')] }).kalemler[0].nedenler).length, 1);
});

test('profilaksi notu: bir günden uzun kullanımda reçete düzeyinde sorulur; süre yazılmadıysa "bakılmadı" olur', () => {
  const s = (kagit, kurallar) => calis({ kagit, kurallar }).recete_nedenleri;
  const n = sorular(s({ ...TAM, kullanim_gun: 5 }));
  assert.equal(n.length, 1);
  assert.equal(n[0].seviye, 'incele');
  assert.match(n[0].metin, /Kullanım amacı hekime soruldu mu\? Yazılan süre: 5 gün\./);
  assert.equal(sorular(s({ ...TAM, kullanim_gun: 1 })).length, 0);
  assert.equal(sorular(s({ ...TAM, profilaksi_notu: false, kullanim_gun: 5 })).length, 0);
  const suresiz = s({ ...TAM, kullanim_gun: null });
  assert.equal(sorular(suresiz).length, 0);
  assert.ok(suresiz.some((x) => x.seviye === 'bilgi' && /kaç gün kullanılacağı/.test(x.metin)));
  // Eczacının yazdığı sınır geçerlidir
  const sinirli = HAZIR.map((k) => (k.profilaksi ? { ...k, gun_esigi: 5, dogrulandi: 1 } : k));
  assert.equal(sorular(s({ ...TAM, kullanim_gun: 5 }, sinirli)).length, 0);
  assert.match(sorular(s({ ...TAM, kullanim_gun: 6 }, sinirli))[0].metin, /\(Dikkat kuralı\)$/);
  assert.deepEqual(sorular(calis({ kagit: { ...TAM, kullanim_gun: 5 }, ayar: { kagit: false } }).recete_nedenleri), []);
});

test('hiçbir dikkat kuralı "hatalı" yapmaz; daha ağır sonuç korunur; ayar kapatır', () => {
  const bozuk = HAZIR.map((k) => ({ ...k, seviye: 'hatali' }));
  const s = calis({ tanilar: ['R04.0'], kalemler: [ilac('ibuprofen')], kurallar: bozuk });
  assert.equal(s.sonuc, 'hata_yok', 'tanınmayan seviye yalnız bilgi olur');
  const kural = { id: 1, ad: 'Deneme', anahtar: 'ibuprofen', rapor_gerekli: 1, aktif: 1 };
  const h = RK.kontrolEt({ recete: { tanilar: ['R04.0'] }, kalemler: [ilac('ibuprofen')], kurallar: [kural], dikkatKurallari: HAZIR });
  assert.equal(h.sonuc, 'hatali');
  assert.equal(h.kalemler[0].sonuc, 'hatali');
  assert.deepEqual(sorular(calis({ tanilar: ['R04.0'], kalemler: [ilac('ibuprofen')], ayar: { dikkat: false } }).kalemler[0].nedenler), []);
  assert.deepEqual(sorular(calis({ tanilar: ['R04.0'], kalemler: [ilac('ibuprofen')], kurallar: HAZIR.map((k) => ({ ...k, aktif: 0 })) }).kalemler[0].nedenler), []);
  assert.deepEqual(RK.kontrolEt({ recete: { tanilar: ['R04.0'] }, kalemler: [ilac('ibuprofen')], kurallar: [] }).kalemler[0].sonuc, 'hata_yok', 'kural verilmezse eski davranış');
});

test('hazır kurallar doz ya da gün sınırı taşımaz ve hepsi soru cümlesidir', async () => {
  const d = (await eczaci.get(YOL)).data.kayitlar;
  assert.equal(d.length, 4);
  for (const k of d) {
    assert.equal(k.dogrulandi, 0);
    assert.equal(k.kaynak, 'baslangic');
    assert.equal(k.gun_esigi, null);
    assert.match(k.soru, /\?$/);
    assert.doesNotMatch(k.soru, /\d|mg/);
  }
});

test('rota: kayıtta ve yeniden kontrolde soru çıkar; ATC katalogdan bulunur; eski kayıt sonucu değişmez', async () => {
  const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, etken_madde) VALUES ('DENEME ATC', '8690000000017', 'bilinmeyen madde')").run().lastInsertRowid);
  db.prepare("INSERT INTO ilac_bilgi (ilac_id, atc_kodu) VALUES (?, 'M01AE01')").run(id);
  const r = await eczaci.post('/api/recete-kontrol', { recete_tarihi: yerelGun(), tanilar: 'R04.0', kalemler: [{ ilac_id: id }], kagit: { profilaksi_notu: true, kullanim_gun: '3' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(sorular(r.data.kalemler[0].nedenler).length, 1);
  assert.equal(sorular(r.data.recete_nedenleri).length, 1);
  assert.equal(r.data.kagit.kullanim_gun, 3);
  assert.ok(!('atc_kodu' in r.data.kalemler[0]));
  const y = await eczaci.post(`/api/recete-kontrol/${r.data.id}/yeniden`);
  assert.deepEqual(y.data.recete_nedenleri, r.data.recete_nedenleri);
  for (const kullanim_gun of ['abc', 0, 366, 1.5, true]) assert.equal((await eczaci.post('/api/recete-kontrol', { kalemler: [{ ad: 'X' }], kagit: { kullanim_gun } })).status, 400, String(kullanim_gun));
  assert.equal((await eczaci.post('/api/recete-kontrol', { kalemler: [{ ad: 'X' }], kagit: { profilaksi_notu: 'evet' } })).status, 400);
  // Eski kayıtta penisilin varsa yeniden kontrolde yalnız bilgi eklenir
  const eski = Number(db.prepare(`INSERT INTO recete_kontrolleri (sube_id, recete_no, recete_tarihi, kalemler, sonuc) VALUES (1, 'ESKI77', ?, '[{"ad":"DENEME","etken_madde":"amoksisilin"}]', 'hata_yok')`).run(yerelGun()).lastInsertRowid);
  const e = await eczaci.post(`/api/recete-kontrol/${eski}/yeniden`);
  assert.equal(e.data.sonuc, 'hata_yok');
  assert.equal(sorular(e.data.kalemler[0].nedenler)[0].seviye, 'bilgi');
  assert.deepEqual(e.data.recete_nedenleri, []);
  // Başka şubenin kaydı yeniden kontrol edilemez
  const baska = Number(db.prepare(`INSERT INTO recete_kontrolleri (sube_id, recete_no, tanilar, kalemler, sonuc) VALUES (2, 'BASKA77', '["R04.0"]', '[{"ad":"X","etken_madde":"ibuprofen"}]', 'hata_yok')`).run().lastInsertRowid);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${baska}/yeniden`)).status, 404);
});

test('kural tablosu: yetki, doğrulama, düzenleme ve silme', async () => {
  const gecerli = { ad: 'Deneme kuralı', icd: 'r04', anahtar: 'denemol', atc: 'n02b', soru: 'Hastaya soruldu mu?', seviye: 'bilgi' };
  assert.equal((await istemci(sunucu.base).get(YOL)).status, 401);
  assert.equal((await kasiyer.get(YOL)).status, 200);
  assert.equal((await kasiyer.post(YOL, gecerli)).status, 403);
  const r = await eczaci.post(YOL, gecerli);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual([r.data.icd, r.data.atc, r.data.aktif, r.data.dogrulandi, r.data.gun_esigi], ['R04', 'N02B', 1, 0, null]);
  assert.equal((await kasiyer.put(`${YOL}/${r.data.id}`, gecerli)).status, 403);
  assert.equal((await kasiyer.del(`${YOL}/${r.data.id}`)).status, 403);
  const kapat = await eczaci.put(`${YOL}/${r.data.id}`, { ...gecerli, aktif: false });
  assert.equal(kapat.data.aktif, 0);
  for (const ek of [{ ad: '' }, { soru: '' }, { soru: 'Bu ilaç verilmez.' }, { seviye: 'hatali' }, { seviye: undefined }, { icd: 'burun' }, { atc: 'M' }, { atc: 'M01A5' }, { anahtar: 'ab' }, { icd: '', anahtar: '', atc: '' }, { gun_esigi: 3 }, { profilaksi: true, gun_esigi: 0 }, { profilaksi: 'evet' }, { aktif: 'evet' }, { dogrulandi: 1 }, { soru: 'x'.repeat(500) + '?' }]) {
    assert.equal((await eczaci.post(YOL, { ...gecerli, ...ek })).status, 400, JSON.stringify(ek).slice(0, 80));
  }
  assert.equal((await eczaci.post(YOL, { ...gecerli, profilaksi: true, gun_esigi: '3' })).data.gun_esigi, 3);
  const hazir = (await eczaci.get(YOL)).data.kayitlar.find((k) => k.kaynak === 'baslangic');
  assert.equal((await eczaci.del(`${YOL}/${hazir.id}`)).status, 409);
  assert.equal((await eczaci.del(`${YOL}/${r.data.id}`)).status, 204);
  assert.equal((await eczaci.del(`${YOL}/${r.data.id}`)).status, 404);
  assert.equal((await kasiyer.put('/api/recete-kontrol/ayar', { dikkat: false })).status, 403);
});

test('yedekle, geri yükle: düzeltilen kural kalır; tablosu olmayan eski yedekte hazır kurallar gelir', () => {
  db.prepare("UPDATE recete_dikkat_kurallari SET gun_esigi = 7, dogrulandi = 1 WHERE baslangic_kod = 'd-profilaksi-sure'").run();
  const satirlar = () => db.prepare('SELECT * FROM recete_dikkat_kurallari ORDER BY id').all().map((r) => ({ ...r }));
  const once = satirlar();
  const yedek = yedekVerisi();
  db.prepare('DELETE FROM recete_dikkat_kurallari').run();
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.deepEqual(satirlar(), once);
  const eski = structuredClone(yedek);
  delete eski.tablolar.recete_dikkat_kurallari;
  geriYukle(eski.tablolar, eski.ayarlar);
  assert.deepEqual(satirlar().map((k) => k.baslangic_kod), DIKKAT_KURALLARI.map((k) => k.kod));
  assert.ok(satirlar().every((k) => !k.dogrulandi && k.gun_esigi === null));
});
