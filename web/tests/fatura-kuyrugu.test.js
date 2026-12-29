// Fatura paketi 17 (şartname 5, 10, 34, 36 TEST 2, 4, 11): çok belge kuyruğu ve gruplama.
// Üç tek sayfalık ve bir iki sayfalık fatura dört taslak olur; yedi sayfalık fatura bütünüyle korunur; yalnız
// başarısız belge yeniden işlenir; yeniden başlatma ve aynı dosyanın yeniden gönderimi ikinci kayıt açmaz.
// Yalnız sentetik veri kullanılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const PDFDocument = require('pdfkit');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f17-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
process.env.ECZAM_FATURA_KUYRUK_ESZAMANLI = '2';
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const K = require('../server/faturaKuyrugu');
const FB = require('../server/faturaBelge');
const { TABLO_SIRASI } = require('../server/yedek');

const WEB_KOK = path.join(__dirname, '..');
const FONT = path.join(WEB_KOK, 'server', 'fonts', 'DejaVuSans.ttf');

let sunucu;
let eczaci;
let kasiyer;
let admin;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.beforeEach(() => {
  app.locals.apiSinirlayici.sifirla();
  K.kancalar.analizdenOnce = null;
  K.kancalar.taslakYazarken = null;
});
test.after(async () => {
  await K.bosalinca();
  await sunucu.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});

// Her çağrıda farklı içerikli sentetik JPEG
let gorselNo = 0;
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`f17-${++gorselNo}`), Buffer.alloc(200, 9), Buffer.from([0xff, 0xd9])]);

const baslik = (no) => ['DENEME ECZA DEPOSU TİC. A.Ş.', 'VKN: 1234567801', `Fatura No: ${no}`, 'Fatura Tarihi: 05.12.2026'];
const kalem = (n) => `${n} DENEME URUN ${n} 20 TABLET 869954609${String(1000 + n).padStart(4, '0')} 10 KUTU 50,00 %0 %10 50,00 500,00`;
const tekSayfa = (no) => [...baslik(no), kalem(1), 'Mal Hizmet Toplam Tutarı: 500,00 TL', 'Hesaplanan KDV: 50,00 TL', 'Ödenecek Tutar: 550,00 TL'].join('\n');

function pdfYap(sayfalar) {
  return new Promise((coz, reddet) => {
    const d = new PDFDocument({ size: 'A4' });
    const parca = [];
    d.on('data', (p) => parca.push(p));
    d.on('end', () => coz(Buffer.concat(parca)));
    d.on('error', reddet);
    d.registerFont('govde', FONT);
    d.font('govde').fontSize(10);
    sayfalar.forEach((satirlar, i) => {
      if (i) d.addPage();
      satirlar.forEach((s, j) => d.text(s, 40, 60 + j * 18, { lineBreak: false }));
    });
    d.end();
  });
}

const kuyrukAc = (c, kip, belgeSayisi, basliklar) => c.post('/api/faturalar/kuyruk', { kip, belge_sayisi: belgeSayisi }, basliklar);
const belgeGonder = (c, isId, sira, veri, ek = {}) => c.post(`/api/faturalar/kuyruk/${isId}/belge`, { sira, ad: `belge-${sira}`, veri: veri.toString('base64'), ...ek });
const durum = async (c, isId) => (await c.get(`/api/faturalar/kuyruk/${isId}`)).data;
const faturaSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
const kuyrukDosyalari = () => {
  const kok = process.env.ECZAM_FATURA_KUYRUK_DIZINI;
  if (!fs.existsSync(kok)) return [];
  return fs.readdirSync(kok, { recursive: true }).filter((d) => fs.statSync(path.join(kok, d)).isFile());
};

async function isAcVeGonder(c, kip, belgeler) {
  const r = await kuyrukAc(c, kip, belgeler.length);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const isId = r.data.is.id;
  for (const [i, b] of belgeler.entries()) {
    const g = await belgeGonder(c, isId, i + 1, b.veri, b.ek);
    assert.ok([200, 201].includes(g.status), JSON.stringify(g.data));
  }
  await K.bosalinca();
  return isId;
}

test('TEST 2: üç tek sayfalık fatura ve iki sayfalık başka bir fatura otomatik gruplanıp onayla dört taslak olur', async () => {
  const once = faturaSayisi();
  const sayfa1 = [...baslik('DNM2026170000004'), kalem(1), 'Sayfa 1/2', 'Nakli Yekün: 500,00'].join('\n');
  const sayfa2 = ['Devreden: 500,00', kalem(2), 'Mal Hizmet Toplam Tutarı: 1.000,00 TL', 'Hesaplanan KDV: 100,00 TL', 'Ödenecek Tutar: 1.100,00 TL', 'Sayfa 2/2'].join('\n');
  const belgeler = [
    { veri: jpeg(), ek: { ocr_metin: tekSayfa('DNM2026170000001') } },
    { veri: jpeg(), ek: { ocr_metin: sayfa1 } },
    { veri: jpeg(), ek: { ocr_metin: tekSayfa('DNM2026170000002') } },
    { veri: jpeg(), ek: { ocr_metin: tekSayfa('DNM2026170000003') } },
    { veri: jpeg(), ek: { ocr_metin: sayfa2 } }
  ];
  const isId = await isAcVeGonder(eczaci, 'otomatik', belgeler);
  const d = await durum(eczaci, isId);
  assert.equal(d.ozet.secilen, 5);
  assert.equal(d.ozet.okundu, 5);
  assert.equal(d.gruplar.length, 4, JSON.stringify(d.gruplar));
  assert.ok(d.gruplar.every((g) => g.durum === 'oneri'), 'kesin sinyallerde kontrol gerekmez');
  const ikiSayfali = d.gruplar.find((g) => g.belgeler.length === 2);
  assert.deepEqual(ikiSayfali.belgeler, [d.belgeler[1].id, d.belgeler[4].id], 'sayfa 2, sayfa 1in arkasına bağlanır');
  assert.ok(ikiSayfali.gerekceler.some((m) => /Devreden/.test(m)));
  assert.equal(faturaSayisi(), once, 'kullanıcı onayı olmadan taslak açılmaz');
  assert.equal(d.kumeler.length, 1);
  assert.equal(d.kumeler[0].donem, '2026-12');

  const onay = await eczaci.post(`/api/faturalar/kuyruk/${isId}/grupla`, { oneriyi_onayla: true });
  assert.equal(onay.status, 200, JSON.stringify(onay.data));
  await K.bosalinca();
  const son = await durum(eczaci, isId);
  assert.equal(son.is.durum, 'tamamlandi');
  assert.equal(son.ozet.taslak, 4);
  assert.equal(faturaSayisi(), once + 4);
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(son.gruplar.find((g) => g.belgeler.length === 2).fatura_id);
  assert.equal(f.sayfa_sayisi, 2);
  assert.equal(f.fatura_no, 'DNM2026170000004');
  // Sayfa görselleri yükleme sırasıyla değil sayfa sırasıyla yazılır
  const klasor = path.join(process.env.ECZAM_FATURA_KLASORU, String(f.id));
  assert.deepEqual(fs.readFileSync(path.join(klasor, '1.jpg')), belgeler[1].veri);
  assert.deepEqual(fs.readFileSync(path.join(klasor, '2.jpg')), belgeler[4].veri);
  const kalemler = db.prepare('SELECT urun_adi FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(f.id).map((k) => k.urun_adi);
  assert.ok(!kalemler.some((a) => /Nakli|Devreden/i.test(a)), 'devreden satırı kalem sayılmaz: ' + kalemler.join(' | '));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(f.id).n, 2);
  assert.deepEqual(kuyrukDosyalari(), [], 'taslağa dönen belgelerin geçici dosyası silinir');
});

test('TEST 2: "her dosya ayrı" kipinde üç tek sayfalık PDF ve iki sayfalık PDF dört taslak; PDF metni okunur', async () => {
  const once = faturaSayisi();
  const pdfler = [
    await pdfYap([tekSayfa('DNM2026170000011').split('\n')]),
    await pdfYap([tekSayfa('DNM2026170000012').split('\n')]),
    await pdfYap([tekSayfa('DNM2026170000013').split('\n')]),
    await pdfYap([[...baslik('DNM2026170000014'), kalem(1), 'Sayfa 1/2'], [kalem(2), 'Ödenecek Tutar: 1.100,00 TL', 'Sayfa 2/2']])
  ];
  const isId = await isAcVeGonder(eczaci, 'ayri', pdfler.map((veri) => ({ veri })));
  const d = await durum(eczaci, isId);
  assert.equal(d.ozet.taslak, 4, JSON.stringify(d.gruplar));
  assert.equal(faturaSayisi(), once + 4);
  assert.equal(d.belgeler[3].sayfa_sayisi, 2);
  assert.ok(d.belgeler.every((b) => b.okuma_yolu === 'pdf_metin'));
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(d.gruplar[3].fatura_id);
  assert.equal(f.fatura_no, 'DNM2026170000014');
  assert.equal(f.okuyan, 'pdf-metin');
  const ozgun = db.prepare('SELECT sayfa_sayisi, okuma_yolu FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(f.id);
  assert.deepEqual({ ...ozgun }, { sayfa_sayisi: 2, okuma_yolu: 'pdf_metin' });
});

test('TEST 2: yedi sayfalık tek faturada hiçbir sayfa kaybolmaz (karışık sırayla yüklense bile)', async () => {
  const once = faturaSayisi();
  const sayfalar = Array.from({ length: 7 }, (_, i) => ({
    n: i + 1, veri: jpeg(),
    metin: [...(i === 0 ? baslik('DNM2026170000007') : []), kalem(i + 1), `Sayfa ${i + 1}/7`].join('\n')
  }));
  const yukleme = [3, 1, 7, 2, 5, 4, 6].map((n) => sayfalar[n - 1]);
  const isId = await isAcVeGonder(eczaci, 'sayfalar', yukleme.map((s) => ({ veri: s.veri, ek: { ocr_metin: s.metin } })));
  const d = await durum(eczaci, isId);
  assert.equal(d.gruplar.length, 1);
  assert.equal(d.gruplar[0].durum, 'taslak', JSON.stringify(d.gruplar[0]));
  assert.equal(d.gruplar[0].sayfa_sayisi, 7);
  assert.equal(faturaSayisi(), once + 1);
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(d.gruplar[0].fatura_id);
  assert.equal(f.sayfa_sayisi, 7);
  const klasor = path.join(process.env.ECZAM_FATURA_KLASORU, String(f.id));
  for (const s of sayfalar) assert.deepEqual(fs.readFileSync(path.join(klasor, `${s.n}.jpg`)), s.veri, `sayfa ${s.n}`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(f.id).n, 7);
  // Eski tek istek yolu 6 sayfa sınırını korur; uzun belge kuyruk yolundan gelir
  const uzun = await eczaci.post('/api/faturalar', { sayfalar: sayfalar.map((s) => `data:image/jpeg;base64,${s.veri.toString('base64')}`) });
  assert.equal(uzun.status, 400);
});

test('yedi sayfalık PDF tek belge olarak bütün sayfalarıyla saklanır', async () => {
  const pdf = await pdfYap(Array.from({ length: 7 }, (_, i) => [...(i === 0 ? baslik('DNM2026170000077') : []), kalem(i + 1), `Sayfa ${i + 1}/7`]));
  const isId = await isAcVeGonder(eczaci, 'otomatik', [{ veri: pdf }]);
  const d = await durum(eczaci, isId);
  assert.equal(d.belgeler[0].sayfa_sayisi, 7);
  assert.equal(d.gruplar[0].durum, 'oneri', JSON.stringify(d.gruplar[0]));
  assert.equal((await eczaci.post(`/api/faturalar/kuyruk/${isId}/grupla`, { oneriyi_onayla: true })).status, 200);
  await K.bosalinca();
  const son = await durum(eczaci, isId);
  const o = db.prepare('SELECT sayfa_sayisi, metin_katmani FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(son.gruplar[0].fatura_id);
  assert.equal(o.sayfa_sayisi, 7);
  assert.equal(JSON.parse(o.metin_katmani).sayfalar.length, 7);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(son.gruplar[0].fatura_id).n, 7);
});

test('eksik sayfa ve belirsiz gruplama önizlemede "kontrol gerekli" kalır; sayfa sessizce atlanamaz', async () => {
  const once = faturaSayisi();
  const isId = await isAcVeGonder(eczaci, 'sayfalar', [
    { veri: jpeg(), ek: { ocr_metin: [...baslik('DNM2026170000031'), kalem(1), 'Sayfa 1/3'].join('\n') } },
    { veri: jpeg(), ek: { ocr_metin: [kalem(3), 'Sayfa 3/3'].join('\n') } }
  ]);
  const d = await durum(eczaci, isId);
  assert.equal(d.gruplar[0].durum, 'kontrol');
  assert.ok(d.gruplar[0].gerekceler.some((m) => /Eksik sayfa: 2/.test(m)), JSON.stringify(d.gruplar[0].gerekceler));
  assert.equal(faturaSayisi(), once);
  const onay = await eczaci.post(`/api/faturalar/kuyruk/${isId}/grupla`, { oneriyi_onayla: true });
  assert.equal(onay.status, 409);
  assert.equal(onay.data.kod, 'kontrol_gerekli');
  const eksik = await eczaci.post(`/api/faturalar/kuyruk/${isId}/grupla`, { gruplar: [[d.belgeler[0].id]] });
  assert.equal(eksik.status, 400);
  assert.equal(eksik.data.kod, 'eksik_belge');
  assert.deepEqual(eksik.data.belgeler, [d.belgeler[1].id]);
  // Kullanıcı açıkça ayırır: iki ayrı taslak
  const ayir = await eczaci.post(`/api/faturalar/kuyruk/${isId}/grupla`, { gruplar: [[d.belgeler[0].id], { belgeler: [d.belgeler[1].id], ayri_belge: true }] });
  assert.equal(ayir.status, 200, JSON.stringify(ayir.data));
  await K.bosalinca();
  assert.equal(faturaSayisi(), once + 2);

  // Kimliği okunamayan fotoğraflar birleştirilmez, kontrol bekler
  const belirsiz = await isAcVeGonder(eczaci, 'otomatik', [{ veri: jpeg() }, { veri: jpeg() }]);
  const b = await durum(eczaci, belirsiz);
  assert.equal(b.gruplar.length, 2);
  assert.ok(b.gruplar.every((g) => g.durum === 'kontrol'));
  assert.equal(b.ozet.kontrol_bekliyor, 2);
  // Kullanıcı birleştirir ve sırayı değiştirir
  const birlestir = await eczaci.post(`/api/faturalar/kuyruk/${belirsiz}/grupla`, { gruplar: [[b.belgeler[1].id, b.belgeler[0].id]] });
  assert.equal(birlestir.status, 200, JSON.stringify(birlestir.data));
  await K.bosalinca();
  const bs = await durum(eczaci, belirsiz);
  assert.equal(bs.gruplar.find((g) => g.durum === 'taslak').sayfa_sayisi, 2);
});

test('gruplama puanı: eşit tutar tek başına birleştirmez, çelişen ETTN ayırır, zayıf sinyal kontrol ister', () => {
  const b = (id, sinyal) => ({ id, sira: id, sinyal });
  const ayniTutar = K.kumele([b(1, { toplam: 55000 }), b(2, { toplam: 55000 })]);
  assert.equal(ayniTutar.length, 2);
  assert.ok(ayniTutar.every((g) => g.kontrol));
  const ettn = K.kumele([b(1, { ettn: 'a', no: 'x1' }), b(2, { ettn: 'b', no: 'x1' })]);
  assert.equal(ettn.length, 2);
  const ayniEttn = K.kumele([b(1, { ettn: 'a' }), b(2, { ettn: 'a' })]);
  assert.equal(ayniEttn.length, 1);
  assert.equal(ayniEttn[0].kontrol, false);
  const zayif = K.kumele([b(1, { no: 'x1', sayfa: { ilk: 1, son: 1, toplam: 2 } }), b(2, { sayfa: { ilk: 2, son: 2, toplam: 2 } })]);
  assert.equal(zayif.length, 1);
  assert.equal(zayif[0].kontrol, true, 'yalnız sayfa sırası: kontrol gerekli');
  const sinyal = K.sinyalCikar('Sayfa: 2 / 5\nDevreden Tutar 1.234,56\nNakli Yekün 2.000,00', null);
  assert.deepEqual(sinyal.sayfa, { ilk: 2, son: 2, toplam: 5 });
  assert.equal(sinyal.devreden, 123456);
  assert.equal(sinyal.nakli, 200000);
});

test('TEST 11: biri bozuksa diğerleri sürer; yalnız başarısız belge yeniden işlenir', async () => {
  const once = faturaSayisi();
  const cagrilar = new Map();
  const gecici = jpeg();
  let ilkHata = true;
  K.kancalar.analizdenOnce = (belge) => {
    cagrilar.set(belge.sira, (cagrilar.get(belge.sira) || 0) + 1);
    if (belge.boyut === gecici.length && ilkHata && belge.sira === 2) {
      ilkHata = false;
      throw new Error('geçici işçi hatası');
    }
  };
  const bozukPdf = Buffer.from('%PDF-1.4\nbozuk belge');
  const isId = await isAcVeGonder(eczaci, 'ayri', [
    { veri: jpeg(), ek: { ocr_metin: tekSayfa('DNM2026170000041') } },
    { veri: gecici, ek: { ocr_metin: tekSayfa('DNM2026170000042') } },
    { veri: bozukPdf },
    { veri: jpeg(), ek: { ocr_metin: tekSayfa('DNM2026170000044') } }
  ]);
  let d = await durum(eczaci, isId);
  assert.deepEqual(d.belgeler.map((b) => b.durum), ['taslak', 'hata', 'yeniden_tara', 'taslak']);
  assert.match(d.belgeler[2].hata, /bozuk/);
  assert.equal(d.ozet.yeniden_taranmali, 1);
  assert.equal(d.ozet.hata, 1);
  assert.equal(d.is.durum, 'acik');
  assert.equal(faturaSayisi(), once + 2);

  const yeniden = await eczaci.post(`/api/faturalar/kuyruk/${isId}/yeniden`, { belgeler: [d.belgeler[1].id] });
  assert.equal(yeniden.status, 200);
  assert.deepEqual(yeniden.data.belgeler, [d.belgeler[1].id]);
  await K.bosalinca();
  d = await durum(eczaci, isId);
  assert.deepEqual(d.belgeler.map((b) => b.durum), ['taslak', 'taslak', 'yeniden_tara', 'taslak']);
  assert.equal(cagrilar.get(1), 1);
  assert.equal(cagrilar.get(2), 2);
  assert.equal(cagrilar.get(3), 1, 'başarısız ama seçilmeyen belge yeniden işlenmez');
  assert.equal(cagrilar.get(4), 1);
  assert.equal(faturaSayisi(), once + 3);

  // Yeniden taranması gereken sıraya yeni tarama gönderilir; başarılı sıraya başka belge konamaz
  const dolu = await belgeGonder(eczaci, isId, 1, jpeg());
  assert.equal(dolu.status, 409);
  const yeni = await belgeGonder(eczaci, isId, 3, await pdfYap([tekSayfa('DNM2026170000043').split('\n')]));
  assert.equal(yeni.status, 201, JSON.stringify(yeni.data));
  await K.bosalinca();
  d = await durum(eczaci, isId);
  assert.equal(d.is.durum, 'tamamlandi');
  assert.equal(faturaSayisi(), once + 4);
});

test('eşzamanlı işlem sınırlı: aynı anda en çok iki belge işlenir', async () => {
  let aktif = 0;
  let enCok = 0;
  K.kancalar.analizdenOnce = async () => {
    aktif++;
    enCok = Math.max(enCok, aktif);
    await new Promise((coz) => setTimeout(coz, 30));
    aktif--;
  };
  const isId = await isAcVeGonder(eczaci, 'otomatik', Array.from({ length: 6 }, () => ({ veri: jpeg() })));
  assert.equal(enCok, 2);
  assert.equal((await durum(eczaci, isId)).ozet.okundu, 6);
});

test('TEST 4 ve 11: yeniden başlatma ve yeniden gönderim ikinci fatura açmaz; yarıda kalan yazım iz bırakmaz', async () => {
  const once = faturaSayisi();
  const belgeler = [jpeg(), jpeg()];
  // Belgeler işlenirken program "kapanır": işlenmekte olan kayıtlar yeniden sıraya alınır
  let birak;
  const kapi = new Promise((coz) => { birak = coz; });
  K.kancalar.analizdenOnce = () => kapi;
  const tekrarBasligi = { 'Idempotency-Key': ['f17', 'yeniden', 'baslat'].join('-') };
  const r = await kuyrukAc(eczaci, 'ayri', 2, tekrarBasligi);
  const isId = r.data.is.id;
  const ayni = await kuyrukAc(eczaci, 'ayri', 2, tekrarBasligi);
  assert.equal(ayni.status, 200);
  assert.equal(ayni.data.is.id, isId, 'aynı işlem kimliği ikinci iş açmaz');
  for (const [i, v] of belgeler.entries()) {
    assert.equal((await belgeGonder(eczaci, isId, i + 1, v, { ocr_metin: tekSayfa(`DNM20261700000${51 + i}`) })).status, 201);
  }
  // Bağlantı kesildi, aynı belge aynı sıraya yeniden gönderildi
  const tekrarGonderim = await belgeGonder(eczaci, isId, 1, belgeler[0]);
  assert.equal(tekrarGonderim.status, 200);
  assert.equal(tekrarGonderim.headers.get('idempotency-replayed'), 'true');
  await new Promise((coz) => setTimeout(coz, 20));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fatura_kuyruk_belgeleri WHERE is_id = ? AND durum = 'isleniyor'").get(isId).n, 2);
  // Yeniden başlatma benzetimi: bellekteki iş bilgisi yok sayılarak yarıda kalanlar sıraya döner
  K.kurtar({ yenidenBaslatma: true });
  birak();
  await K.bosalinca();
  K.kurtar();
  await K.bosalinca();
  let d = await durum(eczaci, isId);
  assert.equal(d.ozet.taslak, 2);
  assert.equal(faturaSayisi(), once + 2, 'aynı belge iki kez işlense de tek taslak');

  // Aynı dosyalar yeni bir yüklemede: kuyruğa girmez, mevcut faturayı gösterir
  const ikinci = await kuyrukAc(eczaci, 'ayri', 2);
  for (const [i, v] of belgeler.entries()) {
    const g = await belgeGonder(eczaci, ikinci.data.is.id, i + 1, v);
    assert.equal(g.status, 201);
    assert.equal(g.data.tekrar, true);
    assert.equal(g.data.belge.durum, 'tekrar');
    assert.equal(g.data.belge.tekrar_fatura_id, d.gruplar[i].fatura_id);
  }
  // Aynı belge aynı yüklemede iki kez
  const ucuncu = await kuyrukAc(eczaci, 'otomatik', 2);
  const tek = jpeg();
  await belgeGonder(eczaci, ucuncu.data.is.id, 1, tek);
  const cift = await belgeGonder(eczaci, ucuncu.data.is.id, 2, tek);
  assert.equal(cift.data.belge.durum, 'tekrar');
  await K.bosalinca();
  assert.equal(faturaSayisi(), once + 2);

  // Taslak yazımı yarıda kalır (yazma işlemi içinde hata): fatura, sayfa ve özgün belge kalmaz
  const sonId = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM faturalar').get().n;
  const ozgunOnce = db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n;
  let kesinti = true;
  K.kancalar.taslakYazarken = () => {
    if (kesinti) {
      kesinti = false;
      throw new Error('elektrik kesildi');
    }
  };
  const yarim = await isAcVeGonder(eczaci, 'ayri', [{ veri: jpeg(), ek: { ocr_metin: tekSayfa('DNM2026170000061') } }]);
  d = await durum(eczaci, yarim);
  assert.equal(d.gruplar[0].durum, 'hata');
  assert.equal(faturaSayisi(), once + 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n, ozgunOnce);
  assert.ok(!fs.existsSync(path.join(process.env.ECZAM_FATURA_KLASORU, String(sonId + 1))), 'yarım sayfa klasörü kalmaz');
  assert.equal(kuyrukDosyalari().filter((d) => d.startsWith(`i${yarim}`)).length, 1, 'belge yeniden denenebilsin diye kuyrukta durur');
  assert.equal((await eczaci.post(`/api/faturalar/kuyruk/${yarim}/yeniden`, {})).status, 200);
  await K.bosalinca();
  K.kurtar();
  await K.bosalinca();
  assert.equal(faturaSayisi(), once + 3);
  assert.equal((await durum(eczaci, yarim)).is.durum, 'tamamlandi');
  assert.equal(kuyrukDosyalari().filter((d) => d.startsWith(`i${yarim}`)).length, 0);
});

test('taslak hazırlanırken iptal edilen yükleme fatura açmaz, belgeleri geri gelmez', async () => {
  // Birinde dosyalar iptalden önce okunmuştur (PDF işlenirken), birinde iptal dosyayı da silmiştir
  const pdf = await pdfYap([tekSayfa('DNM2026170000071').split('\n')]);
  const pdfOku = FB.pdfOku;
  for (const [veri, ek, okurken] of [[pdf, {}, true], [jpeg(), { ocr_metin: tekSayfa('DNM2026170000072') }, false]]) {
    const once = faturaSayisi();
    let isId;
    let iptal = null;
    K.kancalar.taslaktanOnce = async (grup) => {
      isId = grup.is_id;
      const iptalEt = async () => { iptal ??= await eczaci.del(`/api/faturalar/kuyruk/${isId}`); };
      if (!okurken) return iptalEt();
      FB.pdfOku = async (v) => { const r = await pdfOku(v); await iptalEt(); return r; };
    };
    try {
      await isAcVeGonder(eczaci, 'ayri', [{ veri, ek }]);
    } finally {
      K.kancalar.taslaktanOnce = null;
      FB.pdfOku = pdfOku;
    }
    assert.equal(iptal?.status, 200, JSON.stringify(iptal?.data));
    assert.equal(faturaSayisi(), once);
    const d = await durum(eczaci, isId);
    assert.equal(d.is.durum, 'iptal');
    assert.deepEqual(d.belgeler.map((b) => b.durum), ['cikarildi']);
    assert.ok(d.gruplar.every((g) => !['taslak', 'hata'].includes(g.durum)), JSON.stringify(d.gruplar));
  }
});

test('yetki ve şube sınırı: kasiyer kuyruğa erişemez, başka şube işi göremez', async () => {
  assert.equal((await kuyrukAc(kasiyer, 'ayri', 1)).status, 403);
  assert.equal((await kasiyer.get('/api/faturalar/kuyruk')).status, 403);
  const r = await kuyrukAc(admin, 'ayri', 1);
  assert.equal(r.status, 201);
  const isId = r.data.is.id;
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube F17')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube2);
  try {
    assert.equal((await admin.get(`/api/faturalar/kuyruk/${isId}`)).status, 404);
    assert.equal((await belgeGonder(admin, isId, 1, jpeg())).status, 404);
    assert.equal((await admin.post(`/api/faturalar/kuyruk/${isId}/yeniden`, {})).status, 404);
    assert.deepEqual((await admin.get('/api/faturalar/kuyruk')).data.isler, []);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube);
  }
  // Geçersiz girdi
  assert.equal((await kuyrukAc(eczaci, 'hepsi', 1)).status, 400);
  assert.equal((await kuyrukAc(eczaci, 'ayri', 61)).status, 400);
  assert.equal((await belgeGonder(admin, isId, 2, jpeg())).status, 400);
  assert.equal((await belgeGonder(admin, isId, 1, Buffer.from('MZ yürütülebilir'))).status, 415);
  // Ham gövdeyle yükleme ve iptal: geçici dosya silinir
  const ham = await fetch(`${sunucu.base}/api/faturalar/kuyruk/${isId}/belge?sira=1&ad=ham.jpg`, {
    method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'image/jpeg' }, body: jpeg()
  });
  assert.equal(ham.status, 201);
  assert.equal((await ham.json()).belge.ad, 'ham.jpg');
  await K.bosalinca();
  assert.equal((await admin.del(`/api/faturalar/kuyruk/${isId}`)).status, 200);
});

test('şema sürümü 6 olan veritabanı açılışta kuyruk tablolarını kurar; tablolar yedekte', () => {
  assert.ok(TABLO_SIRASI.indexOf('fatura_kuyruk_belgeleri') > TABLO_SIRASI.indexOf('fatura_kuyruk_gruplari'));
  assert.ok(TABLO_SIRASI.indexOf('fatura_kuyruk_gruplari') > TABLO_SIRASI.indexOf('fatura_kuyruk_isleri'));
  assert.ok(TABLO_SIRASI.indexOf('fatura_kuyruk_isleri') > TABLO_SIRASI.indexOf('faturalar'));
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f17-sema-'));
  const dbYolu = path.join(dizin, 'eczane.db');
  const ac = () => JSON.parse(execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' }).trim().split('\n').pop());
  try {
    const ilk = ac();
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 7);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`DROP TABLE fatura_kuyruk_belgeleri; DROP TABLE fatura_kuyruk_gruplari; DROP TABLE fatura_kuyruk_isleri;
        INSERT INTO faturalar (sube_id, kaynak, fatura_no, durum) VALUES (1, 'elle', 'ESKI-F17', 'bekliyor');
        PRAGMA user_version = 6;`);
    } finally {
      vt.close();
    }
    const son = ac();
    assert.equal(son.v, son.hedef);
    const yeni = new DatabaseSync(dbYolu);
    try {
      for (const [tablo, sutunlar] of [
        ['fatura_kuyruk_isleri', ['sube_id', 'kip', 'belge_sayisi', 'durum', 'istek_anahtari']],
        ['fatura_kuyruk_gruplari', ['is_id', 'durum', 'puan', 'gerekceler', 'fatura_id']],
        ['fatura_kuyruk_belgeleri', ['is_id', 'sira', 'sha256', 'durum', 'deneme', 'sinyaller', 'grup_id', 'grup_sira']]
      ]) {
        const var_ = yeni.prepare(`PRAGMA table_info(${tablo})`).all().map((r) => r.name);
        for (const s of sutunlar) assert.ok(var_.includes(s), `${tablo}.${s}`);
      }
      assert.ok(yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_fatura_kuyruk_belgeleri_durum'").get());
      assert.equal(yeni.prepare("SELECT fatura_no FROM faturalar WHERE fatura_no = 'ESKI-F17'").get().fatura_no, 'ESKI-F17');
    } finally {
      yeni.close();
    }
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
