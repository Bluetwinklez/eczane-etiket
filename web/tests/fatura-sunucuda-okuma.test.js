// Telefondan gönderilen fatura fotoğrafı yapay zekâya gitmese de boş kalmaz: sunucunun yerel OCR'ı arka planda okur.
// Belge bu yolda bilgisayardan çıkmaz. Bütün veriler sentetiktir; bir test gerçek OCR'ı çizilmiş bir faturada çalıştırır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sunucuda-okuma-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const M = require('../server/faturaKisiselMaske');
const Faturalar = require('../server/routes/faturalar');

let s;
let eczaci;
let yzCagrisi = 0;
test.before(async () => {
  // Burada okuma denenir; boş bellek beklemesi aşağıda ayrıca denenir. macOS boş belleği olduğundan az bildirir, okuma hiç başlamaz.
  require('../server/faturaSayfaIsi')._ayar.bosBellek = () => 8e9;
  require('./helpers').bilgisayarOkusun();
  s = await sunucuBaslat();
  eczaci = await girisliIstemci(s.base, 'eczaci');
});
test.beforeEach(() => {
  yzCagrisi = 0;
  app.locals.faturaOkuyucu = async () => {
    yzCagrisi++;
    throw new Error('Bu yolda dış gönderim yasak');
  };
});
test.afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete app.locals.faturaSayfaOcr;
  delete app.locals.faturaOkuyucu;
});
test.after(async () => {
  await s.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});

let sayac = 0;
const foto = () => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`sunucuda-${++sayac}`), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const metin = (no, { toplam = '550,00' } = {}) => [
  'DENEME ECZA DEPOSU A.S.', 'VKN: 1234567890', `Fatura No: ${no}`, 'Fatura Tarihi: 05.12.2026',
  'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
  '1 DENEME 20MG TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
  'Mal Hizmet Toplam Tutarı: 500,00 TL', 'Hesaplanan KDV: 50,00 TL', `Ödenecek Tutar: ${toplam} TL`
];
function sahteSayfa(satirMetinleri) {
  const genislik = 700;
  const yukseklik = 20 + satirMetinleri.length * 16;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  return {
    png: M.griPngYaz({ genislik, yukseklik, gri }),
    satirlar: satirMetinleri.map((m, i) => ({ metin: m, x: 10, y: 10 + i * 16, genislik: Math.min(680, m.length * 7), yukseklik: 12 }))
  };
}
const satir = (id) => db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
async function bekle(kosul, sinirMs = 15000) {
  for (const son = Date.now() + sinirMs; Date.now() < son;) {
    const v = await kosul();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('zaman aşımı');
}
const bitince = (id, sinirMs) => bekle(async () => {
  app.locals.apiSinirlayici.sifirla(); // sık yoklama istek sınırına takılmasın (yavaş bilgisayarda OCR uzun sürer)
  const d = (await eczaci.get(`/api/faturalar/${id}`)).data;
  return d.durum !== 'okunuyor' && d;
}, sinirMs);
const gonder = async (ek = {}) => {
  app.locals.apiSinirlayici.sifirla();
  const r = await eczaci.post('/api/faturalar', { sayfalar: [foto()], ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
// Okuma, çağıran bırakana kadar sürer
function kapiliOcr(satirlar) {
  let ac;
  const kapi = new Promise((r) => { ac = r; });
  let basladi;
  const baslangic = new Promise((r) => { basladi = r; });
  app.locals.faturaSayfaOcr = async () => {
    basladi();
    await kapi;
    return sahteSayfa(satirlar);
  };
  return { ac: () => ac(), baslangic };
}

test('izin ve yerel metin olmadan gönderilen fotoğraf sunucuda yerel OCR ile okunur; yapay zekâ çağrılmaz', async () => {
  for (const [no, yapayZekaBagli] of [['DEN2026000000001', false], ['DEN2026000000002', true]]) {
    if (yapayZekaBagli) process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
    app.locals.faturaSayfaOcr = async () => sahteSayfa(metin(no));
    const r = await gonder();
    assert.deepEqual([r.durum, r.sunucuda_okunuyor], ['okunuyor', true]);
    const f = await bitince(r.id);
    assert.ok(['okundu', 'kontrol'].includes(f.durum), f.durum);
    assert.deepEqual([f.fatura_no, f.tedarikci_vkn, f.tarih, f.toplam, f.okuyan], [no, '1234567890', '2026-12-05', 550, 'yerel-ocr']);
    assert.deepEqual(f.kalemler.map((k) => [k.urun_adi, k.barkod, k.miktar, k.tutar]), [['DENEME 20MG TABLET', '8699546090115', 10, 500]]);
    const kayit = db.prepare('SELECT yol, motor, durum FROM fatura_okuma_kayitlari WHERE fatura_id = ? ORDER BY id DESC').get(r.id);
    assert.deepEqual({ ...kayit }, { yol: 'ocr', motor: 'sunucu-ocr', durum: 'tamam' });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(r.id)).n, 0);
  }
  assert.equal(yzCagrisi, 0);
});

test('gerçek OCR: çizilmiş sentetik faturanın numarası, tarihi, toplamı ve ürünü okunur; boş sayfa nedenle "bekliyor" kalır', { timeout: 240000 }, async () => {
  const g = 1600;
  const h = 900;
  const cizim = { genislik: g, yukseklik: h, gri: new Uint8Array(g * h).fill(255) };
  [
    [60, 'DENEME ECZA DEPOSU A.S.'], [60, 'VKN: 1234567890'], [60, 'Fatura No: DNM2026000000771'], [60, 'Fatura Tarihi: 05.12.2026'], [],
    [60, 'Urun Adi', 560, 'Barkod', 860, 'Miktar', 1020, 'Birim Fiyat', 1260, 'KDV%', 1390, 'Tutar'],
    [60, 'DENEME 20MG TABLET', 560, '8699546090115', 860, '10 KUTU', 1020, '50,00', 1260, '%10', 1390, '500,00'], [],
    [60, 'Mal Hizmet Toplam Tutari: 500,00 TL'], [60, 'Hesaplanan KDV: 50,00 TL'], [60, 'Odenecek Tutar: 550,00 TL']
  ].forEach((parcalar, i) => {
    for (let j = 0; j < parcalar.length; j += 2) {
      const w = parcalar[j + 1].length * 17;
      M.boya(cizim, [{ kutu: { cx: parcalar[j] + w / 2, cy: 70 + i * 70, w, h: 34, aci: 0 }, beyaz: true }], parcalar[j + 1]);
    }
  });
  const url = (resim) => `data:image/png;base64,${M.griPngYaz(resim).toString('base64')}`;
  const r = await gonder({ sayfalar: [url(cizim)] });
  const f = await bitince(r.id, 110000);
  assert.deepEqual([f.fatura_no, f.tedarikci_vkn, f.tarih, f.toplam], ['DNM2026000000771', '1234567890', '2026-12-05', 550]);
  assert.deepEqual(f.kalemler.map((k) => [k.barkod, k.miktar, k.birim_fiyat]), [['8699546090115', 10, 50]]);

  const bos = await gonder({ sayfalar: [url({ genislik: 400, yukseklik: 500, gri: new Uint8Array(400 * 500).fill(255) })] });
  const b = await bitince(bos.id, 110000);
  assert.deepEqual([b.durum, b.kalemler.length, b.fatura_no, b.tedarikci_ad, b.toplam, b.okuyan], ['bekliyor', 0, null, null, null, null]);
  assert.match(b.uyarilar[0], /okunabilir yazı bulunamadı.*yeniden çekip gönderin/);
  assert.equal(yzCagrisi, 0);
});

test('okunamayan fotoğraf: neden ve yapılacak iş listede de görünür, alanlar boş kalır', async () => {
  const sonuclar = [
    [async () => sahteSayfa([]), /okunabilir yazı bulunamadı/, 'bos'],
    [async () => { throw new Error('bozuk'); }, /yerel okuma bu fotoğrafta çalışmadı/, 'hata']
  ];
  for (const [ocr, neden, kayitDurumu] of sonuclar) {
    app.locals.faturaSayfaOcr = ocr;
    const r = await gonder();
    const f = await bitince(r.id);
    assert.deepEqual([f.durum, f.fatura_no, f.toplam, f.kalemler.length], ['bekliyor', null, null, 0]);
    assert.match(f.uyarilar[0], neden);
    assert.match(f.uyarilar[0], /elle girin/);
    const liste = (await eczaci.get('/api/faturalar?limit=10')).data;
    assert.equal(liste.find((x) => x.id === r.id).okuma_notu, f.uyarilar[0]);
    assert.equal(db.prepare('SELECT durum FROM fatura_okuma_kayitlari WHERE fatura_id = ? ORDER BY id DESC').get(r.id).durum, kayitDurumu);
  }
});

test('çok sayfada okunamayan sayfa öbürlerini düşürmez ve uyarı olarak görünür', async () => {
  let n = 0;
  app.locals.faturaSayfaOcr = async () => sahteSayfa(++n === 2 ? [] : metin('DEN2026000000010'));
  const r = await gonder({ sayfalar: [foto(), foto()] });
  const f = await bitince(r.id);
  assert.deepEqual([f.durum, f.fatura_no], ['kontrol', 'DEN2026000000010']);
  assert.match(f.uyarilar[0], /^2\. sayfa okunamadı/);
});

test('yapay zekâ hatası, maske hatası ve eksik onay: yerel sonuç yazılır, neden uyarıda kalır', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  // Ağ / anahtar / kredi hatası: maskeleme için okunan metin kullanılır, OCR yinelenmez
  const hatalar = [
    [Object.assign(new Error('x'), { status: 401 }), /anahtarı geçersiz/],
    [new Error('credit balance too low'), /kredi kalmadı/],
    [new TypeError('fetch failed'), /Fatura okunamadı/]
  ];
  for (const [i, [hata, neden]] of hatalar.entries()) {
    const no = `DEN202600000002${i}`;
    let ocr = 0;
    app.locals.faturaSayfaOcr = async () => { ocr++; return sahteSayfa(metin(no)); };
    app.locals.faturaOkuyucu = async () => { throw hata; };
    const r = await gonder({ dis_aktarim_onayi: true, otomatik_stok: true });
    const f = await bitince(r.id);
    assert.deepEqual([f.durum, f.fatura_no, f.kalemler.length, f.okuyan, f.hata, f.mal_kabul_id, ocr], ['kontrol', no, 1, 'yerel-ocr', null, null, 1]);
    assert.match(f.uyarilar[0], neden);
    assert.match(f.uyarilar[0], /yerel okumadan alındı/);
  }
  // Yerelde de bir şey okunamadıysa hata eskisi gibi görünür
  app.locals.faturaSayfaOcr = async () => sahteSayfa(['bulanik satir bir', 'bulanik satir iki', 'zzz']);
  const bos = await bitince((await gonder({ dis_aktarim_onayi: true })).id);
  assert.deepEqual([bos.durum, bos.kalemler.length], ['hata', 0]);

  // Maske ilk OCR'da yapılamaz (konum yok), yerel okuma yine dener
  let n = 0;
  app.locals.faturaSayfaOcr = async () => sahteSayfa(++n === 1 ? [] : metin('DEN2026000000030'));
  const maske = await bitince((await gonder({ dis_aktarim_onayi: true })).id);
  assert.deepEqual([maske.durum, maske.fatura_no], ['kontrol', 'DEN2026000000030']);
  assert.match(maske.uyarilar[0], /maskelenemedi/);

  // Onay kaydı kullanılmışsa/yoksa belge gönderilmez, yerelde okunur
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000031'));
  let cagri = 0;
  app.locals.faturaOkuyucu = async () => { cagri++; throw new Error('gönderilmemeli'); };
  db.exec('CREATE TEMP TRIGGER onay_kullanilmis AFTER INSERT ON fatura_dis_aktarim_onaylari BEGIN UPDATE fatura_dis_aktarim_onaylari SET kullanildi = 1 WHERE id = NEW.id; END');
  try {
    const onaysiz = await bitince((await gonder({ dis_aktarim_onayi: true })).id);
    assert.deepEqual([onaysiz.durum, onaysiz.fatura_no, onaysiz.okuyan, cagri], ['kontrol', 'DEN2026000000031', 'yerel-ocr', 0]);
    assert.match(onaysiz.uyarilar[0], /onayı verilmedi/);
  } finally {
    db.exec('DROP TRIGGER onay_kullanilmis');
  }
});

test('iyi yapay zekâ sonucu, başarısız yeniden okumada yerel okumayla ezilmez', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000040', { toplam: '999,00' }));
  app.locals.faturaOkuyucu = async () => ({
    okuyan: 'test', veri: { baslik: { fatura_no: 'DEN2026000000040', tarih: '2026-12-05', toplam: 550 }, kalemler: [{ urun_adi: 'YZ ÜRÜNÜ', miktar: 3 }] }
  });
  const r = await gonder({ dis_aktarim_onayi: true });
  assert.equal((await bitince(r.id)).kalemler[0].urun_adi, 'YZ ÜRÜNÜ');
  app.locals.faturaOkuyucu = async () => { throw new Error('ağ yok'); };
  assert.equal((await bekle(async () => { const y = await eczaci.post(`/api/faturalar/${r.id}/yeniden-oku`, { dis_aktarim_onayi: true }); return y.status === 202 && y; })).status, 202);
  const f = await bitince(r.id);
  assert.deepEqual([f.durum, f.okuyan, f.toplam, f.kalemler.map((k) => k.urun_adi)], ['hata', 'test', 550, ['YZ ÜRÜNÜ']]);
});

test('yapay zekâ cevabı yazılırken veritabanı meşgulse cevap atılmaz: yazma yinelenir, yapay zekâ bir kez çağrılır', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000041'));
  let cagri = 0;
  app.locals.faturaOkuyucu = async () => {
    cagri++;
    // Cevap geldiği anda aynı bağlantıda başka bir işlem açık
    db.exec('BEGIN');
    setTimeout(() => db.exec('COMMIT'), 400);
    return { okuyan: 'test', veri: { baslik: { fatura_no: 'DEN2026000000041', tarih: '2026-12-05', toplam: 550 }, kalemler: [{ urun_adi: 'YZ ÜRÜNÜ', miktar: 3 }] } };
  };
  const r = await gonder({ dis_aktarim_onayi: true });
  const f = await bitince(r.id);
  assert.deepEqual([f.okuyan, f.hata, f.kalemler.map((k) => k.urun_adi), cagri], ['test', null, ['YZ ÜRÜNÜ'], 1]);
});

test('yapay zekâ cevabı kalıcı bir hatayla yazılamazsa neden açıkça görünür; günlükte yalnız hata adı ve kodu bulunur', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000042'));
  let cagri = 0;
  app.locals.faturaOkuyucu = async () => {
    cagri++;
    return { okuyan: 'test', veri: { baslik: { fatura_no: 'DEN2026000000042', tarih: '2026-12-05', toplam: 550 }, kalemler: [{ urun_adi: 'YZ ÜRÜNÜ', miktar: 3 }] } };
  };
  db.exec("CREATE TEMP TRIGGER yz_yazilamaz BEFORE INSERT ON fatura_kalemleri WHEN NEW.urun_adi = 'YZ ÜRÜNÜ' BEGIN SELECT RAISE(ABORT, 'GIZLI BELGE METNI'); END");
  const gunluk = [];
  const asil = console.error;
  console.error = (...a) => gunluk.push(a.join(' '));
  let f;
  try {
    f = await bitince((await gonder({ dis_aktarim_onayi: true })).id);
  } finally {
    console.error = asil;
    db.exec('DROP TRIGGER yz_yazilamaz');
  }
  assert.deepEqual([f.durum, f.okuyan, f.fatura_no, cagri], ['kontrol', 'yerel-ocr', 'DEN2026000000042', 1]);
  assert.match(f.uyarilar[0], /okudu ama sonucu kaydedilemedi.*yerel okumadan alındı/);
  assert.equal(db.prepare("SELECT hata_kodu FROM fatura_okuma_kayitlari WHERE fatura_id = ? AND yol = 'yapay_zeka' ORDER BY id DESC").get(f.id).hata_kodu, 'kayit_hatasi');
  assert.match(gunluk.join('\n'), /Fatura okuma hatasi \d+ {2}kayit_hatasi Error\/ERR_SQLITE_ERROR\/\d+/);
  assert.doesNotMatch(gunluk.join('\n'), /GIZLI|YZ ÜRÜNÜ/);
});

test('okuma sürerken silinen, değişen ya da kapatılan faturaya yazılmaz; süren okumada düzenleme ve silme reddedilir', async () => {
  // Silinen
  let k = kapiliOcr(metin('DEN2026000000050'));
  let r = await gonder();
  await k.baslangic;
  assert.equal((await eczaci.del(`/api/faturalar/${r.id}`)).status, 409, 'okunurken silinemez');
  assert.equal((await eczaci.put(`/api/faturalar/${r.id}`, { notlar: 'x' })).status, 409, 'okunurken düzenlenemez');
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(r.id);
  k.ac();
  await new Promise((c) => setTimeout(c, 100));
  assert.equal(satir(r.id), undefined);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM faturalar WHERE fatura_no = 'DEN2026000000050'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(r.id).n, 0);
  // Revizyonu değişen
  k = kapiliOcr(metin('DEN2026000000051'));
  r = await gonder();
  await k.baslangic;
  db.prepare("UPDATE faturalar SET fatura_no = 'ELLE-51', revizyon = revizyon + 1 WHERE id = ?").run(r.id);
  k.ac();
  let f = await bitince(r.id);
  assert.deepEqual([f.durum, f.fatura_no, f.kalemler.length], ['kontrol', 'ELLE-51', 0]);
  assert.match(f.uyarilar[0], /okunurken değiştirildi/);
  // "okunuyor"dan çıkan
  k = kapiliOcr(metin('DEN2026000000052'));
  r = await gonder();
  await k.baslangic;
  db.prepare("UPDATE faturalar SET durum = 'kontrol', fatura_no = 'ELLE-52' WHERE id = ?").run(r.id);
  k.ac();
  await new Promise((c) => setTimeout(c, 100));
  f = satir(r.id);
  assert.deepEqual([f.durum, f.fatura_no], ['kontrol', 'ELLE-52']);
});

test('aynı numaralı ikinci fotoğraf mükerrer sayılır, satırlar yazılmaz', async () => {
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000060'));
  const ilk = await gonder();
  await bitince(ilk.id);
  const iki = await bitince((await gonder()).id);
  assert.deepEqual([iki.durum, iki.kalemler.length], ['hata', 0]);
  assert.equal(iki.hata, `Bu belge #${ilk.id} numaralı faturayla eşleşiyor.`);
});

test('otomatik stok seçimi arka plan okumasına taşınır; kapatıldıysa stok değişmez, seçim bildirmeyen eski sayfa açık sayılır', async () => {
  const ilac = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('DENEME KREM', '8691234567890', 90)").run().lastInsertRowid);
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilac)?.stok || 0;
  const belge = (no, gun) => ['DENEME ECZA DEPOSU', 'VKN: 1234567890', `Fatura No: ${no}`, `Fatura Tarihi: ${gun}.12.2026`,
    '1 DENEME KREM 8691234567890 10+2 KUTU 50,00 %0 %10 50,00 500,00 LOT: TEST-1 SKT: 2029-06-30',
    'Ara Toplam: 500,00 TL', 'Hesaplanan KDV: 50,00 TL', 'Genel Toplam: 550,00 TL'];
  let k = kapiliOcr(belge('DEN2026000000070', '07'));
  const secimsiz = await gonder({ otomatik_stok: false });
  assert.equal(satir(secimsiz.id).okuyan, 'sunucu-ocr');
  k.ac();
  assert.deepEqual([(await bitince(secimsiz.id)).mal_kabul_id, stok()], [null, 0]);

  // Vergi numarası geçersizse kart açılmaz: borç yazılamaz, stok da değişmez, nedeni faturada görünür
  const borclar = () => db.prepare('SELECT tip, tutar FROM tedarikci_hareketleri').all().map((h) => ({ ...h }));
  const oncekiBorc = borclar().length;
  k = kapiliOcr(belge('DEN2026000000072', '06').filter((x) => !x.startsWith('VKN')));
  const kartsiz = await gonder({ otomatik_stok: true });
  k.ac();
  let f = await bitince(kartsiz.id);
  assert.deepEqual([f.durum, f.mal_kabul_id, stok(), borclar().length], ['okundu', null, 0, oncekiBorc]);
  assert.match(f.uyarilar.join(' '), /Stoğa alınmadı\. Tedarikçiyi seçin\./);

  // Kartı önceki testlerin kendiliğinden onaylanan faturası açmış olabilir; ikinci kart "hangisi?" diye bekletir
  db.prepare(`INSERT INTO tedarikciler (firma_adi, vergi_no) SELECT 'DENEME ECZA DEPOSU', '1234567890'
    WHERE NOT EXISTS (SELECT 1 FROM tedarikciler WHERE vergi_no = '1234567890')`).run();
  k = kapiliOcr(belge('DEN2026000000071', '08'));
  const secimli = await gonder();
  assert.equal(satir(secimli.id).okuyan, 'sunucu-ocr+stok');
  k.ac();
  f = await bitince(secimli.id);
  assert.equal(f.durum, 'onaylandi', JSON.stringify(f.uyarilar));
  assert.ok(f.mal_kabul_id);
  assert.equal(stok(), 12);
  assert.deepEqual(borclar().slice(oncekiBorc), [{ tip: 'fatura', tutar: 550 }]);
});

test('karekodlu ama yazısı okunamayan fotoğraf: karekod bilgisi kalır, okundu sayılmaz', async () => {
  app.locals.faturaSayfaOcr = async () => sahteSayfa(['zzz yyy xxx']);
  const { id } = await gonder({ qr: JSON.stringify({ vkntckn: '1234567890', no: 'KRK2026000000001', tarih: '2026-12-05', odenecek: '550,00' }) });
  const f = await bitince(id);
  assert.deepEqual([f.durum, f.fatura_no, f.toplam, f.kalemler.length, f.okuyan], ['bekliyor', 'KRK2026000000001', 550, 0, null]);
  assert.match(f.uyarilar[0], /okunamadı/);
});

test('kuyruktan gelen fotoğraf da sunucuda okunur', async () => {
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000080'));
  const is = await eczaci.post('/api/faturalar/kuyruk', { kip: 'ayri', belge_sayisi: 1 });
  assert.equal(is.status, 201, JSON.stringify(is.data));
  const id = is.data.id ?? is.data.is?.id;
  const veri = foto().split(',')[1];
  assert.equal((await eczaci.post(`/api/faturalar/kuyruk/${id}/belge`, { sira: 1, ad: 'sayfa.jpg', veri })).status, 201);
  const durum = await bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/kuyruk/${id}`)).data;
    return d.gruplar?.length && d;
  });
  let faturaId = durum.gruplar[0].fatura_id;
  if (!faturaId) {
    const o = await eczaci.post(`/api/faturalar/kuyruk/${id}/grupla`, { gruplar: [{ belgeler: durum.belgeler.map((b) => b.id) }] });
    assert.equal(o.status, 200, JSON.stringify(o.data));
    faturaId = await bekle(async () => (await eczaci.get(`/api/faturalar/kuyruk/${id}`)).data.gruplar.find((g) => g.fatura_id)?.fatura_id);
  }
  const f = await bitince(faturaId);
  assert.deepEqual([f.fatura_no, f.okuyan, f.kalemler.length], ['DEN2026000000080', 'yerel-ocr', 1]);
  assert.equal(yzCagrisi, 0);
});

test('yeniden açılış: yarım kalan yerel okuma sürer, ikinci kez yarıda kalan nedenle kapanır, yapay zekâ okuması kendiliğinden başlamaz', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  app.locals.faturaSayfaOcr = async () => sahteSayfa(metin('DEN2026000000090'));
  const ekle = (okuyan) => {
    const id = Number(db.prepare("INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum, okuyan, sayfa_sayisi) VALUES (1, 2, 'foto', 'okunuyor', ?, 1)").run(okuyan).lastInsertRowid);
    const k = path.join(process.env.ECZAM_FATURA_KLASORU, String(id));
    fs.mkdirSync(k, { recursive: true });
    fs.writeFileSync(path.join(k, '1.jpg'), Buffer.from(foto().split(',')[1], 'base64'));
    return id;
  };
  const surecek = ekle('sunucu-ocr');
  const ikinci = ekle('sunucu-ocr+stok+yeniden');
  const yz = ekle(null);
  assert.equal(Faturalar.yaridaKalanlariKapat(), 1, 'yalnız yapay zekâ okuması kapatılır');
  Faturalar.yerelOkumalariSurdur();
  assert.equal(satir(surecek).okuyan, 'sunucu-ocr+yeniden');
  const f = await bitince(surecek);
  assert.deepEqual([f.fatura_no, f.kalemler.length], ['DEN2026000000090', 1]);
  assert.deepEqual([satir(ikinci).durum, satir(ikinci).okuyan], ['bekliyor', null]);
  assert.match(satir(ikinci).uyarilar, /iki kez yarıda kaldı/);
  assert.deepEqual([satir(yz).durum, satir(yz).hata], ['kontrol', 'Okuma yarıda kaldı; yeniden okutun.']);
  assert.equal(yzCagrisi, 0);
});

// OCR ayrı süreçtedir. Sahte süreç dosyası gerçek süreçle aynı iletileri konuşur; böylece çökme anı denetlenir.
const Isi = require('../server/faturaSayfaIsi');
const surecBitir = async () => {
  if (Isi.durum().pid) process.kill(Isi.durum().pid, 'SIGKILL');
  await bekle(async () => !Isi.durum().pid);
};
async function sahteSurec(t, govde) {
  await surecBitir(); // önceki testin açık bıraktığı gerçek süreç
  const dosya = path.join(GECICI, `sahte-surec-${++sayac}.js`);
  const sayacDosyasi = dosya + '.sayac';
  fs.writeFileSync(dosya, `
    const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(sayacDosyasi)}, 'x');
    const kacinci = fs.readFileSync(${JSON.stringify(sayacDosyasi)}, 'utf8').length;
    process.on('disconnect', () => process.exit(0));
    process.on('message', ({ id }) => { (${govde})({ kacinci, yanitla: (sonuc) => process.send({ id, sonuc }) }); });`);
  const eski = { ...Isi._ayar };
  Object.assign(Isi._ayar, { surecDosyasi: dosya, yenidenDenemeMs: 50, yenidenOkumaMs: [], bellekYoklamaMs: 50, bosBellek: () => 8e9 });
  t.after(async () => {
    await surecBitir();
    Object.assign(Isi._ayar, eski);
  });
  return { acilis: () => (fs.existsSync(sayacDosyasi) ? fs.readFileSync(sayacDosyasi, 'utf8').length : 0) };
}

test('OCR süreci okuma sırasında öldürülür: sunucu yanıt verir, satış yapılır, fatura yeniden denenip okunur', async (t) => {
  delete app.locals.faturaSayfaOcr;
  const cevap = { metin: metin('DEN2026000000301').join('\n'), bos: [], hatali: [] };
  // İlk süreç yanıt vermeden bekler (dışarıdan öldürülür), ikincisi okur
  const surec = await sahteSurec(t, `({ kacinci, yanitla }) => { if (kacinci > 1) setTimeout(() => yanitla(${JSON.stringify(cevap)}), 200); }`);
  const ilac = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('DENEME SATIS', '8690000000999', 25)").run().lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 5) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = 5').run(ilac);
  const { id } = await gonder();
  const pid = await bekle(async () => surec.acilis() === 1 && Isi.durum().pid);
  process.kill(pid, 'SIGKILL');
  assert.equal((await eczaci.get('/api/health')).data.ok, true);
  const satis = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'nakit' });
  assert.equal(satis.status, 201, JSON.stringify(satis.data));
  assert.equal(satir(id).durum, 'okunuyor', 'yeniden denenirken okunuyor kalır');
  const f = await bitince(id);
  assert.deepEqual([f.fatura_no, f.okuyan, surec.acilis()], ['DEN2026000000301', 'yerel-ocr', 2]);
  assert.equal((await eczaci.get('/api/health')).data.ok, true);
});

test('OCR süreci iki kez çökerse fatura nedenle kapanır, sıradaki fatura okunur', async (t) => {
  delete app.locals.faturaSayfaOcr;
  const cevap = { metin: metin('DEN2026000000302').join('\n'), bos: [], hatali: [] };
  const surec = await sahteSurec(t, `({ kacinci, yanitla }) => { if (kacinci <= 2) process.abort(); else yanitla(${JSON.stringify(cevap)}); }`);
  const ilk = await gonder();
  const ikinci = await gonder();
  const f = await bitince(ilk.id);
  assert.deepEqual([f.durum, f.fatura_no, f.kalemler.length], ['bekliyor', null, 0]);
  assert.match(f.uyarilar[0], /iki denemede de yarıda kapandı.*yeniden çekip gönderin/);
  assert.equal((await bitince(ikinci.id)).fatura_no, 'DEN2026000000302');
  assert.equal(surec.acilis(), 3);
});

const CALISMADI = JSON.stringify({ metin: '', bos: [], hatali: [1], yenidenDene: true });

test('bellek darlığında okunamayan fotoğraf okunuyor kalır, sıradakini bekletmeden sonra yeniden denenir', async (t) => {
  delete app.locals.faturaSayfaOcr;
  for (const [n, bozuk] of [[4100, `yanitla(${CALISMADI})`], [4200, 'process.abort()']]) {
    await t.test(bozuk.slice(0, 7), async (t2) => {
      await sahteSurec(t2, `({ kacinci, yanitla }) => { globalThis.sira = (globalThis.sira || 0) + 1; if (kacinci <= 2) ${bozuk}; else yanitla(JSON.parse(${JSON.stringify(JSON.stringify({ metin: metin('DEN202600000NUMARA').join('\n'), bos: [], hatali: [] }))}.replaceAll('NUMARA', ${n} + kacinci * 10 + globalThis.sira))); }`);
      Isi._ayar.yenidenOkumaMs = [1500];
      const ilk = await gonder();
      const ikinci = await gonder();
      assert.equal((await bitince(ikinci.id)).fatura_no, `DEN202600000${n + 31}`);
      const ara = (await eczaci.get(`/api/faturalar/${ilk.id}`)).data;
      assert.equal(ara.durum, 'okunuyor');
      assert.match(ara.okuma_notu, /bellek az olabilir.*yeniden denenecek/);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_okuma_kayitlari WHERE fatura_id = ?').get(ilk.id).n, 0);
      const f = await bitince(ilk.id);
      assert.deepEqual([f.fatura_no, f.okuyan, f.okuma_notu], [`DEN202600000${n + 32}`, 'yerel-ocr', null]);
    });
  }
});

test('denemeler bitince neden belleği de anar; yazısız fotoğraf hiç bekletilmez', async (t) => {
  delete app.locals.faturaSayfaOcr;
  const surec = await sahteSurec(t, `({ yanitla }) => yanitla(${CALISMADI})`);
  Isi._ayar.yenidenOkumaMs = [30, 60];
  const f = await bitince((await gonder()).id);
  assert.deepEqual([f.durum, f.okuyan, surec.acilis()], ['bekliyor', null, 6]);
  assert.match(f.uyarilar[0], /belleği yetmemiş olabilir/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_okuma_kayitlari WHERE fatura_id = ?').get(f.id).n, 1);

  const bos = await sahteSurec(t, "({ yanitla }) => yanitla({ metin: '', bos: [1], hatali: [] })");
  Isi._ayar.yenidenOkumaMs = [600000];
  const b = await bitince((await gonder()).id);
  assert.match(b.uyarilar[0], /okunabilir yazı bulunamadı/);
  assert.equal(bos.acilis(), 1);
});

test('yeniden açılış: sırasını bekleyen okuma sürer ve çökme sayılmaz; okunurken yarıda kalan ikinci kezde kapanır', async (t) => {
  delete app.locals.faturaSayfaOcr;
  await sahteSurec(t, `({ kacinci, yanitla }) => yanitla(JSON.parse(${JSON.stringify(JSON.stringify({ metin: metin('DEN2026000004301').join('\n'), bos: [], hatali: [] }))}))`);
  Isi._ayar.yenidenOkumaMs = [30, 300];
  const ekle = (okuyan) => {
    const id = Number(db.prepare("INSERT INTO faturalar (sube_id, kullanici_id, kaynak, durum, okuyan, sayfa_sayisi) VALUES (1, 2, 'foto', 'okunuyor', ?, 1)").run(okuyan).lastInsertRowid);
    const k = path.join(process.env.ECZAM_FATURA_KLASORU, String(id));
    fs.mkdirSync(k, { recursive: true });
    fs.writeFileSync(path.join(k, '1.jpg'), Buffer.from(foto().split(',')[1], 'base64'));
    return id;
  };
  const bekleyen = ekle('sunucu-ocr+yeniden+deneme2+bekler');
  const ikinci = ekle('sunucu-ocr+yeniden+deneme1');
  Faturalar.yerelOkumalariSurdur();
  assert.equal(satir(bekleyen).okuyan, 'sunucu-ocr+yeniden+deneme2+bekler');
  assert.match(satir(ikinci).uyarilar, /iki kez yarıda kaldı/);
  assert.equal((await bitince(bekleyen)).fatura_no, 'DEN2026000004301');
});

test('bilgisayarda bellek azsa süreç açılmaz, fatura sırada bekler; bellek açılınca okunur, hiç açılmazsa neden yazar', async (t) => {
  delete app.locals.faturaSayfaOcr;
  const cevap = { metin: metin('DEN2026000000303').join('\n'), bos: [], hatali: [] };
  const surec = await sahteSurec(t, `({ yanitla }) => yanitla(${JSON.stringify(cevap)})`);
  let bos = 100 * 1024 * 1024;
  Isi._ayar.bosBellek = () => bos;
  const { id } = await gonder();
  await bekle(async () => Isi.durum().bellekBekliyor);
  const d = (await eczaci.get(`/api/faturalar/${id}`)).data;
  assert.deepEqual([d.durum, surec.acilis()], ['okunuyor', 0]);
  assert.match(d.okuma_notu, /bellek az; fatura sırada/);
  assert.equal((await eczaci.get('/api/faturalar?limit=10')).data.find((x) => x.id === id).okuma_notu, d.okuma_notu);
  bos = 8e9;
  const f = await bitince(id);
  assert.deepEqual([f.fatura_no, f.okuma_notu], ['DEN2026000000303', null]);

  bos = 100 * 1024 * 1024;
  Isi._ayar.bellekEnCokMs = 120;
  const az = await bitince((await gonder()).id);
  assert.equal(az.durum, 'bekliyor');
  assert.match(az.uyarilar[0], /boş bellek yetmedi/);
});

test('gerçek OCR ayrı süreçte çalışır: ana süreç beklemez; sunucu durunca ya da zorla kapanınca süreç kalmaz', { timeout: 300000 }, async () => {
  const kod = (son) => `
    const sayfaOcr = require('./server/faturaSayfaOcr');
    sayfaOcr.yukle = sayfaOcr.oku = async () => { throw new Error('ana süreçte OCR'); };
    const fs = require('node:fs');
    (async () => {
      const g = [{ tur: 'image/jpeg', veri: fs.readFileSync('tests/ornekler/fatura-maske-termal-fis.jpg') }];
      const I = require('./server/faturaSayfaIsi');
      let son = performance.now(), enUzun = 0;
      const z = setInterval(() => { const n = performance.now(); enUzun = Math.max(enUzun, n - son); son = n; }, 5);
      const bas = performance.now();
      const [okuma, maske] = await Promise.all([I.metinOku(g), I.maskele(g, { adlar: new Map(), eczaneAdi: 'DENEME' })]);
      clearInterval(z);
      const pid = I.durum().pid;
      console.log(JSON.stringify({ pid, enUzun, sure: performance.now() - bas, harf: okuma.metin.length, hatali: okuma.hatali, png: Buffer.isBuffer(maske.gorseller[0].veri), ayni: maske.metin === okuma.metin }));
      ${son}
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const yasiyor = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const calistir = (son) => new Promise((coz) => {
    const c = require('node:child_process').spawn(process.execPath, ['--no-warnings', '-e', kod(son)], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    let cikti = '';
    c.stdout.on('data', (v) => { cikti += v; });
    c.once('exit', () => {
      const bulunan = cikti.split('\n').find((x) => x.startsWith('{'));
      coz(bulunan && { ...JSON.parse(bulunan), beklendi: cikti.includes('kapanis beklendi') });
    });
  });
  const r = await calistir('await I.kapat(); console.log("kapanis beklendi"); process.exit(0);');
  assert.ok(r, 'okuma sonuç verdi');
  console.log(`ana süreçte en uzun bekleme ${r.enUzun.toFixed(1)} ms / iki okuma ${Math.round(r.sure)} ms`);
  assert.deepEqual([r.hatali, r.png, r.ayni], [[], true, true]);
  assert.ok(r.harf > 100);
  assert.ok(r.enUzun < r.sure / 2, 'okuma sürerken ana süreç çalıştı');
  assert.equal(r.beklendi, true, 'kapanış OCR sürecinin çıkışını bekler');
  assert.equal(yasiyor(r.pid), false, 'düzenli kapanışta süreç kalmaz');
  const zorla = await calistir("process.kill(process.pid, 'SIGKILL'); await new Promise(() => {});");
  if (zorla) await bekle(async () => !yasiyor(zorla.pid));
});
