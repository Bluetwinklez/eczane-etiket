// Fatura paketi 16 (şartname 5, 6, 13, 19, 30, 36 TEST 1 ve 10, 40): özgün belge ve PDF metin katmanı.
// Özgün dosya baytı değişmeden saklanır; metinli ve taranmış PDF farklı okuma yoluna gider; parolalı ve bozuk
// belge açık hatayla reddedilir; muhasebe ZIP'i özgün belgeyi yalnız izin ve açık seçimle, yalnız aynı şubeden alır.
// Yalnız sentetik veri kullanılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const PDFDocument = require('pdfkit');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f16-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
const app = require('../server/app');
app.locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');
const FB = require('../server/faturaBelge');
const AR = require('../server/alisRaporu');
const { TABLO_SIRASI, gunlukYedekIsi } = require('../server/yedek');
const { zipDosyalari, dosyaOku, dosyaOkuIkili } = require('../server/xlsxOku');

const WEB_KOK = path.join(__dirname, '..');
const FONT = path.join(WEB_KOK, 'server', 'fonts', 'DejaVuSans.ttf');
const sha = (b) => createHash('sha256').update(b).digest('hex');
// Her yüklemede farklı sayfa görseli: sayfa özeti tekrar denetimini (Paket 05) tetiklemesin
let sayfaNo = 0;
const sayfa = () => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(String(++sayfaNo)), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]).toString('base64')}`;

let sunucu;
let admin;
let eczaci;
let kasiyer;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.beforeEach(() => app.locals.apiSinirlayici.sifirla());
test.after(async () => {
  await sunucu.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});

function pdfYap(ciz, secenek = {}) {
  return new Promise((coz, reddet) => {
    const d = new PDFDocument({ size: 'A4', ...secenek });
    const parca = [];
    d.on('data', (p) => parca.push(p));
    d.on('end', () => coz(Buffer.concat(parca)));
    d.on('error', reddet);
    d.registerFont('govde', FONT);
    d.font('govde').fontSize(10);
    ciz(d);
    d.end();
  });
}

const FATURA_SATIRLARI = (no) => [
  'DENEME ECZA DEPOSU TİC. A.Ş.',
  'VKN: 1234567801',
  `Fatura No: ${no}`,
  'Fatura Tarihi: 05.12.2026',
  'Sıra  Ürün Adı  Barkod  Miktar  Birim  Birim Fiyat  İsk%  KDV%  KDV Tutarı  Tutar',
  '1 DENEME URUN BİR 20 TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
  'Mal Hizmet Toplam Tutarı: 500,00 TL',
  'Hesaplanan KDV: 50,00 TL',
  'Ödenecek Tutar: 550,00 TL'
];
const metinliPdf = (no = 'DNM2026000000016') => pdfYap((d) => {
  FATURA_SATIRLARI(no).forEach((s, i) => d.text(s, 40, 60 + i * 18, { lineBreak: false }));
});

// Tek renkli PNG (taranmış sayfa benzetimi: yalnız görüntü, metin katmanı yok)
function png(gen = 40, yuk = 40) {
  const crc = (b) => { const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(b)); return c; };
  const parca = (tur, veri) => {
    const u = Buffer.alloc(4);
    u.writeUInt32BE(veri.length);
    const tv = Buffer.concat([Buffer.from(tur), veri]);
    return Buffer.concat([u, tv, crc(tv)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(gen, 0);
  ihdr.writeUInt32BE(yuk, 4);
  ihdr[8] = 8; ihdr[9] = 0;
  const satir = Buffer.concat([Buffer.from([0]), Buffer.alloc(gen, 200)]);
  const ham = Buffer.concat(Array.from({ length: yuk }, () => satir));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), parca('IHDR', ihdr), parca('IDAT', zlib.deflateSync(ham)), parca('IEND', Buffer.alloc(0))]);
}
const taranmisPdf = (sayfa = 2) => pdfYap((d) => {
  for (let n = 1; n <= sayfa; n++) {
    if (n > 1) d.addPage();
    d.image(png(), 40, 40, { width: 500 });
  }
});

const gonder = (istemci, ozgunler, ek = {}) => istemci.post('/api/faturalar', {
  sayfalar: [sayfa()], ozgun_belgeler: ozgunler.map(([ad, veri]) => ({ ad, veri: veri.toString('base64') })), ...ek
});
const faturaSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
const ozgunDosyalari = () => {
  const kok = process.env.ECZAM_FATURA_OZGUN_DIZINI;
  if (!fs.existsSync(kok)) return [];
  return fs.readdirSync(kok, { recursive: true }).filter((d) => /\.(pdf|jpg|png|webp|xml|zip)$/.test(d));
};

test('taranmış PDF: eksik sayfalarla yükleme reddedilir; eksik eski kayıt onaylanamaz', async () => {
  const pdf = await taranmisPdf(7);
  const once = faturaSayisi();
  const sonuc = await gonder(eczaci, [['yedi-sayfa.pdf', pdf]], { sayfalar: Array.from({ length: 6 }, sayfa) });
  assert.equal(sonuc.status, 422, JSON.stringify(sonuc.data));
  assert.equal(sonuc.data.kod, 'pdf_sayfa_eksik');
  assert.equal(faturaSayisi(), once);
  const kisa = await gonder(eczaci, [['iki-sayfa.pdf', await taranmisPdf(2)]], { sayfalar: [sayfa(), sayfa()] });
  assert.equal(kisa.status, 201, JSON.stringify(kisa.data));
  await okumaBitince(eczaci, kisa.data.id);
  // Önceki sürümün saklamış olabileceği eksik sayfalı belgeyi benzet.
  db.prepare('UPDATE faturalar SET sayfa_sayisi = 1 WHERE id = ?').run(kisa.data.id);
  const onay = await eczaci.put(`/api/faturalar/${kisa.data.id}`, { onayla: true, kontrol_onay: ['katalog', 'toplam', 'bos_kalem'] });
  assert.equal(onay.status, 409, JSON.stringify(onay.data));
  assert.equal(onay.data.kod, 'pdf_sayfa_eksik');
  assert.notEqual(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(kisa.data.id).durum, 'onaylandi');
  for (const [yol, govde] of [
    ['yeniden-oku', { otomatik_stok: true }],
    ['yerel-oku', { metin: 'SENTETİK FATURA METNİ', otomatik_stok: true }]
  ]) {
    const yeniden = await eczaci.post(`/api/faturalar/${kisa.data.id}/${yol}`, govde);
    assert.equal(yeniden.status, 409, JSON.stringify(yeniden.data));
    assert.equal(yeniden.data.kod, 'pdf_sayfa_eksik');
  }
});
async function indir(istemci, yol) {
  const res = await fetch(sunucu.base + yol, { headers: { Cookie: istemci.cerez() } });
  return { res, govde: Buffer.from(await res.arrayBuffer()) };
}
async function hamGonder(istemci, yol, govde) {
  const res = await fetch(sunucu.base + yol, { method: 'POST', headers: { Cookie: istemci.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde });
  return { status: res.status, data: await res.json() };
}

test('kabul 1: özgün PDF baytı ve özeti değişmez; indirme özeti denetler, kasiyer ve başka şube erişemez', async () => {
  const pdf = await metinliPdf('DNM2026000000101');
  const r = await gonder(eczaci, [['../../gizli/fatura.pdf', pdf]]);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
  assert.equal(f.ozgun_belgeler.length, 1);
  const b = f.ozgun_belgeler[0];
  assert.equal(b.sha256, sha(pdf));
  assert.equal(b.boyut, pdf.length);
  // Görünen ad yol parçası taşımaz; dosya sistemi adı yalnız özetten kurulur
  assert.equal(b.ad, 'fatura.pdf');
  const sube = db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(r.data.id).sube_id;
  const yol = FB.dosyaYolu(sube, b.sha256, 'pdf');
  assert.ok(yol.startsWith(path.resolve(process.env.ECZAM_FATURA_OZGUN_DIZINI)));
  assert.deepEqual(fs.readFileSync(yol), pdf);
  // İşlenmiş sayfa görseli ayrı klasörde durur
  assert.ok(fs.existsSync(path.join(process.env.ECZAM_FATURA_KLASORU, String(r.data.id), '1.jpg')));

  const d = await indir(eczaci, `/api/faturalar/${r.data.id}/ozgun/${b.id}`);
  assert.equal(d.res.status, 200);
  assert.deepEqual(d.govde, pdf);
  assert.equal(sha(d.govde), b.sha256);
  assert.equal(d.res.headers.get('x-eczam-ozet'), b.sha256);
  assert.equal(d.res.headers.get('content-type'), 'application/pdf');
  assert.match(d.res.headers.get('content-disposition'), /attachment/);
  assert.equal(d.res.headers.get('x-content-type-options'), 'nosniff');

  // Kasiyer fatura ve maliyet göremez; başka şube 404 alır
  assert.equal((await indir(kasiyer, `/api/faturalar/${r.data.id}/ozgun/${b.id}`)).res.status, 403);
  assert.equal((await kasiyer.get(`/api/faturalar/${r.data.id}/ozgun/${b.id}/metin`)).status, 403);
  assert.equal((await hamGonder(kasiyer, `/api/faturalar/${r.data.id}/ozgun`, pdf)).status, 403);
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube F16')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube2);
  try {
    assert.equal((await indir(admin, `/api/faturalar/${r.data.id}/ozgun/${b.id}`)).res.status, 404);
    assert.equal((await admin.get(`/api/faturalar/${r.data.id}/ozgun/${b.id}/metin`)).status, 404);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube);
  }
  // Yol dışına çıkmaya çalışan kimlik
  assert.equal((await indir(eczaci, `/api/faturalar/${r.data.id}/ozgun/..%2F..%2Feczane.db`)).res.status, 404);
  assert.throws(() => FB.dosyaYolu(sube, '../../x', 'pdf'), /Geçersiz/);
  assert.throws(() => FB.dosyaYolu(sube, b.sha256, 'exe'), /Geçersiz/);

  // Aynı dosya ikinci kez: ikinci fatura açılmaz
  const sayi = faturaSayisi();
  const tekrar = await gonder(eczaci, [['kopya.pdf', pdf]]);
  assert.equal(tekrar.status, 409);
  assert.equal(tekrar.data.fatura_id, r.data.id);
  assert.equal(faturaSayisi(), sayi);

  // Diskteki dosya değişirse sessizce verilmez
  const bozuk = Buffer.from(pdf);
  bozuk[bozuk.length - 20] ^= 0xff;
  fs.writeFileSync(yol, bozuk);
  const kontrol = await indir(eczaci, `/api/faturalar/${r.data.id}/ozgun/${b.id}`);
  assert.equal(kontrol.res.status, 409);
  assert.equal(JSON.parse(kontrol.govde).kod, 'ozgun_bozuk');
  fs.writeFileSync(yol, pdf);

  // Var olan faturaya ek belge: ad yalnız görünen addır, içerik türü içerikten bulunur
  const elle = await eczaci.post('/api/faturalar/elle', {});
  const xml = Buffer.from('<?xml version="1.0"?><Invoice><ID>DENEME</ID></Invoice>');
  const ek = await hamGonder(eczaci, `/api/faturalar/${elle.data.id}/ozgun?ad=${encodeURIComponent('..\\..\\x.xml')}`, xml);
  assert.equal(ek.status, 201);
  assert.equal(ek.data.ad, 'x.xml');
  assert.equal(ek.data.okuma_yolu, 'xml');
  assert.equal(ek.data.sha256, sha(xml));
  assert.equal((await hamGonder(eczaci, `/api/faturalar/${elle.data.id}/ozgun`, xml)).status, 200, 'aynı dosya aynı faturaya ikinci kayıt açmaz');
  assert.equal((await hamGonder(eczaci, `/api/faturalar/${elle.data.id}/ozgun`, Buffer.from('MZ deneme çalıştırılabilir'))).status, 415);
  assert.equal((await hamGonder(eczaci, `/api/faturalar/${elle.data.id}/ozgun`, pdf)).status, 409, 'başka faturaya bağlı dosya');
});

test('kabul 2: metinli PDF metin katmanından, taranmış PDF OCR yolundan okunur; konumlu metin saklanır', async () => {
  const metinli = await FB.pdfMetniCikar(await metinliPdf('DNM2026000000102'));
  assert.equal(metinli.durum, 'tamam');
  assert.equal(metinli.metin_durumu, 'metinli');
  assert.equal(metinli.okuma_yolu, 'pdf_metin');
  const oge = metinli.sayfalar[0].ogeler.find((o) => o.m.includes('Fatura No'));
  assert.ok(oge && oge.x >= 39 && oge.x <= 41 && oge.y > 0 && oge.h > 0, JSON.stringify(oge));
  assert.match(FB.metinOlustur(metinli.sayfalar), /^--- SAYFA 1 ---\nDENEME ECZA DEPOSU TİC\. A\.Ş\./);

  const taranmis = await FB.pdfMetniCikar(await taranmisPdf(2));
  assert.equal(taranmis.durum, 'tamam');
  assert.equal(taranmis.metin_durumu, 'metinsiz');
  assert.equal(taranmis.okuma_yolu, 'ocr');
  assert.deepEqual(taranmis.metinsiz_sayfalar, [1, 2]);

  // Sunucu yolu: metinli PDF yapay zekâya ve OCR'a gitmeden metin katmanından okunur
  const a = await gonder(eczaci, [['metinli.pdf', await metinliPdf('DNM2026000000102')]]);
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.equal(a.data.okuma_yolu, 'pdf_metin');
  assert.equal(a.data.okuyan, 'pdf-metin');
  const fa = (await eczaci.get(`/api/faturalar/${a.data.id}`)).data;
  assert.equal(fa.okuyan, 'pdf-metin');
  assert.equal(fa.fatura_no, 'DNM2026000000102');
  assert.equal(fa.toplam, 550);
  assert.equal(fa.kalemler.length, 1);
  assert.equal(fa.ozgun_belgeler[0].okuma_yolu, 'pdf_metin');
  assert.equal(fa.ozgun_belgeler[0].metin_durumu, 'metinli');
  const katman = (await eczaci.get(`/api/faturalar/${a.data.id}/ozgun/${fa.ozgun_belgeler[0].id}/metin`)).data;
  assert.equal(katman.sayfalar[0].n, 1);
  assert.ok(katman.sayfalar[0].ogeler.some((o) => o.m.includes('Ödenecek Tutar') && Number.isFinite(o.x) && Number.isFinite(o.y)));

  // Taranmış PDF: metin uydurulmaz, OCR yoluna yönlendirilir; özgün dosya yine saklanır
  const tpdf = await taranmisPdf(1);
  const b = await gonder(eczaci, [['taranmis.pdf', tpdf]]);
  assert.equal(b.status, 201, JSON.stringify(b.data));
  assert.equal(b.data.okuma_yolu, 'ocr');
  assert.notEqual(b.data.okuyan, 'pdf-metin');
  assert.equal(b.data.durum, 'okunuyor');
  const fb = await okumaBitince(eczaci, b.data.id);
  assert.equal(fb.durum, 'bekliyor');
  assert.equal(fb.kalemler.length, 0);
  assert.equal(fb.toplam, null);
  assert.equal(fb.ozgun_belgeler[0].okuma_yolu, 'ocr');
  assert.equal(fb.ozgun_belgeler[0].metin_durumu, 'metinsiz');
  assert.equal(fb.ozgun_belgeler[0].sha256, sha(tpdf));

  // Metin katmanı var ama fatura bilgisi (kalem ya da numara ve toplam) yoksa okuma sayılmaz, OCR yoluna gider
  const zayif = await gonder(eczaci, [['baslik.pdf', await pdfYap((d) => d.text('DENEME DEPOSU PDF SAYFA BİR', 40, 40))]]);
  assert.equal(zayif.status, 201, JSON.stringify(zayif.data));
  assert.equal(zayif.data.okuma_yolu, 'ocr');
  assert.equal(zayif.data.okuyan, undefined);
  const fz = (await eczaci.get(`/api/faturalar/${zayif.data.id}`)).data;
  assert.equal(fz.ozgun_belgeler[0].metin_durumu, 'metinli');
  assert.equal(fz.ozgun_belgeler[0].okuma_yolu, 'ocr');

  // Taranmış PDF'te yerel OCR metni gönderildiyse o okunur
  const c = await gonder(eczaci, [['taranmis-ocr.pdf', await taranmisPdf(1)]], {
    okuma: 'yerel', ocr_metin: FATURA_SATIRLARI('DNM2026000000103').join('\n')
  });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.equal(c.data.okuyan, 'yerel-ocr');
  assert.equal(c.data.okuma_yolu, 'ocr');
});

test('kabul 3: parolalı, bozuk, büyük ve türü yanlış belge sessiz kayıp yaratmaz', async () => {
  const sayi = faturaSayisi();
  const dosyaSayisi = ozgunDosyalari().length;
  const parolali = await pdfYap((d) => d.text('DENEME GİZLİ FATURA', 40, 40), { userPassword: 'deneme', ownerPassword: 'deneme-sahip', pdfVersion: '1.7' });
  const p = await gonder(eczaci, [['parolali.pdf', parolali]]);
  assert.equal(p.status, 422);
  assert.equal(p.data.kod, 'pdf_parolali');
  assert.match(p.data.error, /parola/i);
  assert.equal(p.data.dosya, 'parolali.pdf');

  const bozuk = await gonder(eczaci, [['bozuk.pdf', Buffer.from('%PDF-1.4 bozuk dosya')]]);
  assert.equal(bozuk.status, 422);
  assert.equal(bozuk.data.kod, 'pdf_bozuk');
  assert.match(bozuk.data.error, /kaydedilmedi/);

  const buyuk = await gonder(eczaci, [['buyuk.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024 + 10, 32)])]]);
  assert.equal(buyuk.status, 413);
  const tur = await gonder(eczaci, [['metin.pdf', Buffer.from('bu bir pdf değil')]]);
  assert.equal(tur.status, 415);
  const fazla = await gonder(eczaci, Array.from({ length: 4 }, (_, i) => [`d${i}.pdf`, Buffer.from('%PDF-1.4')]));
  assert.equal(fazla.status, 400);

  // Var olan faturaya parolalı/bozuk ek: kayıt ve dosya oluşmaz
  const elle = await eczaci.post('/api/faturalar/elle', {});
  const ek = await hamGonder(eczaci, `/api/faturalar/${elle.data.id}/ozgun`, parolali);
  assert.equal(ek.status, 422);
  assert.equal(ek.data.kod, 'pdf_parolali');
  assert.equal((await hamGonder(eczaci, `/api/faturalar/${elle.data.id}/ozgun`, Buffer.from('%PDF-1.7 yarım'))).data.kod, 'pdf_bozuk');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(elle.data.id).n, 0);

  assert.equal(faturaSayisi(), sayi + 1, 'yalnız elle açılan fatura eklendi');
  assert.equal(ozgunDosyalari().length, dosyaSayisi, 'reddedilen belgeden dosya kalmadı');
});

// ---- ZIP ----
const AY = '2021-05';
function onayliFatura(sube, no, toplam) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, fatura_no, tarih, tedarikci_vkn, tedarikci_ad, durum, belge_tipi, para_birimi, kdv_haric, kdv, toplam, olusturma)
    VALUES (?, 'elle', ?, ?, '1000001601', 'Deneme Depo F16', 'onaylandi', 'alis', 'TRY', ?, ?, ?, ?)`)
    .run(sube, no, `${AY}-10`, toplam / 1.1, toplam - toplam / 1.1, toplam, `${AY}-10 09:00:00`).lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, kdv_orani, tutar, kdv_tutari)
    VALUES (?, 1, ?, 1, 10, ?, ?)`).run(id, `Deneme Urun ${no}`, toplam / 1.1, toplam - toplam / 1.1);
  return id;
}

test('kabul 4: ZIP özgün belgeyi yalnız izinli ve açık seçimde içerir, başka şubenin belgesini içermez', async () => {
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const diger = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube Diğer F16')").run().lastInsertRowid);
  const bizim = onayliFatura(sube, 'F16-A1', 1100);
  const onlarin = onayliFatura(diger, 'F16-D1', 2200);
  const bizimPdf = await metinliPdf('F16A1');
  const onlarinPdf = await metinliPdf('F16D1');
  const yaz = (faturaId, subeId, veri) => FB.ozgunKaydet({ faturaId, subeId, kullaniciId: null, belge: { veri, uzanti: 'pdf', ad: 'deneme.pdf' }, yazilanlar: [] });
  const bizimKayit = yaz(bizim, sube, bizimPdf);
  yaz(onlarin, diger, onlarinPdf);
  await AR.kapanisKuyrugunuIsle({ simdiAy: '2021-06', subeId: sube });

  const paketAl = async (istemci, govde) => {
    const res = await fetch(sunucu.base + '/api/aylik-rapor/alis/paket', {
      method: 'POST', headers: { Cookie: istemci.cerez(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ay: AY, ...govde })
    });
    return { res, govde: Buffer.from(await res.arrayBuffer()) };
  };
  // Açık onay yoksa reddedilir; eczacı paketi hiç alamaz
  assert.equal((await paketAl(admin, { icerik: ['ozgun_belgeler'] })).res.status, 400);
  assert.equal((await paketAl(admin, { icerik: ['ozgun_belgeler'], ozgun_belgeler_onay: 'evet' })).res.status, 400);
  assert.equal((await paketAl(eczaci, { icerik: ['ozgun_belgeler'], ozgun_belgeler_onay: true })).res.status, 403);
  assert.equal((await paketAl(kasiyer, { icerik: ['ozgun_belgeler'], ozgun_belgeler_onay: true })).res.status, 403);

  // Varsayılan paket özgün belge içermez
  const varsayilan = await paketAl(admin, {});
  assert.equal(varsayilan.res.status, 200);
  const vd = zipDosyalari(varsayilan.govde);
  assert.ok(![...vd.keys()].some((k) => k.startsWith('08-')));
  assert.ok(JSON.parse(dosyaOku(varsayilan.govde, vd, 'paket-bilgisi.json')).dahil_edilmeyen.some((d) => d.icerik === 'Özgün belgeler'));
  // Onaysız seçim (onay yalnız gövdede true) yine eklenmez
  const onaysiz = await paketAl(admin, { icerik: ['kdv_dokumu'], ozgun_belgeler_onay: true });
  assert.ok(![...zipDosyalari(onaysiz.govde).keys()].some((k) => k.startsWith('08-')));

  // İzinli ve açık seçim: yalnız bu şubenin belgesi, baytı ve özeti aynı
  const p = await paketAl(admin, { icerik: ['kdv_dokumu', 'ozgun_belgeler'], ozgun_belgeler_onay: true });
  assert.equal(p.res.status, 200);
  const dosyalar = zipDosyalari(p.govde);
  const ozgunler = [...dosyalar.keys()].filter((k) => k.startsWith('08-Ozgun-Belgeler/'));
  assert.deepEqual(ozgunler, [`08-Ozgun-Belgeler/${AY}-10_F16-A1_F${bizim}-B${bizimKayit.id}.pdf`]);
  assert.deepEqual(dosyaOkuIkili(p.govde, dosyalar, ozgunler[0]), bizimPdf);
  const bilgi = JSON.parse(dosyaOku(p.govde, dosyalar, 'paket-bilgisi.json'));
  assert.equal(bilgi.dosyalar.find((d) => d.yol === ozgunler[0]).sha256, sha(bizimPdf));
  assert.ok(!bilgi.dosyalar.some((d) => d.fatura_id === onlarin));
  for (const ad of dosyalar.keys()) assert.ok(!dosyaOkuIkili(p.govde, dosyalar, ad).includes(Buffer.from('F16D1')), ad);

  // Diskte değişen dosya pakete girmez, nedeniyle listelenir
  const yol = FB.dosyaYolu(sube, bizimKayit.sha256, 'pdf');
  fs.writeFileSync(yol, Buffer.concat([bizimPdf, Buffer.from('x')]));
  try {
    const p2 = await paketAl(admin, { icerik: ['ozgun_belgeler'], ozgun_belgeler_onay: true });
    const d2 = zipDosyalari(p2.govde);
    assert.ok(![...d2.keys()].some((k) => k.startsWith('08-')));
    const b2 = JSON.parse(dosyaOku(p2.govde, d2, 'paket-bilgisi.json'));
    assert.ok(b2.dahil_edilmeyen.some((d) => d.icerik === 'Özgün belgeler' && d.fatura_id === bizim && /boyut|özet/.test(d.neden)));
  } finally {
    fs.writeFileSync(yol, bizimPdf);
  }
});

test('yedek: özgün belge kayıtları ve dosyaları yedeğe girer, geri yüklemede doğrulanıp yazılır', async () => {
  assert.ok(TABLO_SIRASI.indexOf('fatura_ozgun_belgeleri') > TABLO_SIRASI.indexOf('faturalar'));
  const pdf = await metinliPdf('DNM2026000000150');
  const r = await gonder(eczaci, [['yedek.pdf', pdf]]);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const yedekYolu = path.join(os.tmpdir(), `eczam-ozgun-yedek-${process.pid}.json`);
  gunlukYedekIsi(db, { hedefler: { yerel: { gecici: yedekYolu } } });
  const yedek = JSON.parse(fs.readFileSync(yedekYolu, 'utf8'));
  fs.rmSync(yedekYolu);
  const kayit = yedek.tablolar.fatura_ozgun_belgeleri.find((k) => k.fatura_id === r.data.id);
  assert.ok(kayit);
  const dosya = yedek.fatura_ozgun_dosyalari.dosyalar.find((d) => d.sha256 === sha(pdf));
  assert.deepEqual(Buffer.from(dosya.veri, 'base64'), pdf);

  // Dosya kaybolmuşken geri yükleme hazırlığı dosyayı aynı özetle yazar
  const yol = FB.dosyaYolu(kayit.sube_id, kayit.sha256, 'pdf');
  fs.rmSync(yol);
  const yerlestir = FB.yuklemeyeHazirla(yedek.tablolar, yedek.fatura_ozgun_dosyalari);
  const islem = yerlestir();
  assert.deepEqual(fs.readFileSync(yol), pdf);
  islem.tamamla();
  // Bozulmuş yedek reddedilir, hiçbir dosya yazılmaz
  const bozuk = structuredClone(yedek.fatura_ozgun_dosyalari);
  bozuk.dosyalar.find((d) => d.sha256 === sha(pdf)).veri = Buffer.from('%PDF-1.4 başka').toString('base64');
  assert.throws(() => FB.yuklemeyeHazirla(yedek.tablolar, bozuk), /özgün fatura belgesi/);
});

const ublXml = (no) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:ID>${no}</cbc:ID><cbc:UUID>16161616-1616-4616-8616-161616161616</cbc:UUID>
  <cbc:IssueDate>2026-12-05</cbc:IssueDate><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">1234567816</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>Deneme Depo XML</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="TRY">110</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity>2</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount>100</cbc:LineExtensionAmount><cac:Item><cbc:Name>Deneme Urun 1</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount>50</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine></Invoice>`);

test('XML yüklemesinde özgün XML değiştirilmeden saklanır; tekrar yüklemede ikinci kayıt açılmaz', async () => {
  const veri = ublXml('DNMXML2026000016');
  const r = await hamGonder(eczaci, '/api/faturalar/xml', veri);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
  assert.equal(f.ozgun_belgeler.length, 1);
  assert.equal(f.ozgun_belgeler[0].okuma_yolu, 'xml');
  assert.equal(f.ozgun_belgeler[0].uzanti, 'xml');
  assert.equal(f.ozgun_belgeler[0].sha256, sha(veri));
  const d = await indir(eczaci, `/api/faturalar/${r.data.id}/ozgun/${f.ozgun_belgeler[0].id}`);
  assert.deepEqual(d.govde, veri);
  const tekrar = await hamGonder(eczaci, '/api/faturalar/xml', veri);
  assert.equal(tekrar.status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(r.data.id).n, 1);
});

// ---- Depo ekstresi PDF ----
const EKSTRE_X = [40, 110, 200, 320, 400, 480];
function ekstrePdf(satirlar, { bakiyeli = true } = {}) {
  const baslik = ['Tarih', 'Belge No', 'Açıklama', 'Borç', 'Alacak', ...(bakiyeli ? ['Bakiye'] : [])];
  return pdfYap((d) => {
    let sayfa = 0;
    for (const grup of satirlar) {
      if (sayfa++) d.addPage();
      d.text('DENEME DEPO CARİ HESAP EKSTRESİ', 40, 40, { lineBreak: false });
      baslik.forEach((m, i) => d.text(m, EKSTRE_X[i], 80, { lineBreak: false }));
      grup.forEach((s, j) => s.slice(0, baslik.length).forEach((m, i) => m && d.text(m, EKSTRE_X[i], 100 + j * 18, { lineBreak: false })));
    }
  });
}
const EKSTRE = [
  [['01.03.2026', 'F16-E1', 'Alış faturası', '1.000,00', '', '1.000,00'],
    ['05.03.2026', 'F16-E2', 'Alış faturası', '500,00', '', '1.500,00'],
    ['10.03.2026', '', 'Ödeme', '', '400,00', '1.100,00']],
  [['15.03.2026', 'F16-E3', 'Alış faturası', '200,00', '', '1.300,00']]
];

test('ekstre PDF: yalnız başlığa hizalı ve bakiyesi tutan tablo önizlenir; taranmış ya da tutarsız PDF reddedilir', async () => {
  const gonderEkstre = async (veri) => eczaci.post('/api/faturalar/ekstre-karsilastir', {
    tedarikci: 'Deneme Depo Ekstre F16', dosya_adi: 'ekstre.pdf', dosya_base64: veri.toString('base64')
  });
  const iyi = await gonderEkstre(await ekstrePdf(EKSTRE));
  assert.equal(iyi.status, 200, JSON.stringify(iyi.data));
  assert.equal(iyi.data.satir, 4);
  assert.equal(iyi.data.pdf.sayfa_sayisi, 2);
  assert.equal(iyi.data.pdf.tekrar_baslik, 1);
  assert.equal(iyi.data.pdf.bakiye_dogrulama, 'tutarli');
  assert.equal(iyi.data.pdf.bakiye_kontrol, 3);
  const nolar = iyi.data.sadece_ekstrede.map((x) => x.belge_no);
  assert.deepEqual(nolar.filter(Boolean).sort(), ['F16-E1', 'F16-E2', 'F16-E3']);
  assert.equal(iyi.data.sadece_ekstrede.find((x) => x.belge_no === 'F16-E2').borc, 500);

  const tutarsiz = structuredClone(EKSTRE);
  tutarsiz[0][2][5] = '1.200,00';
  const t = await gonderEkstre(await ekstrePdf(tutarsiz));
  assert.equal(t.status, 422);
  assert.match(t.data.error, /bakiye/i);

  const bakiyesiz = await gonderEkstre(await ekstrePdf(EKSTRE, { bakiyeli: false }));
  assert.equal(bakiyesiz.status, 200);
  assert.equal(bakiyesiz.data.pdf.bakiye_dogrulama, 'yok');

  const taranmis = await gonderEkstre(await taranmisPdf(1));
  assert.equal(taranmis.status, 422);
  assert.match(taranmis.data.error, /metin katmanı yok/);
  const tablosuz = await gonderEkstre(await metinliPdf('DNM2026000000199'));
  assert.equal(tablosuz.status, 422);
  assert.match(tablosuz.data.error, /tablo/);
  const bozuk = await gonderEkstre(Buffer.from('%PDF-1.4 bozuk'));
  assert.equal(bozuk.status, 422);
});

test('şema sürümü 5 olan veritabanı açılışta özgün belge tablosunu kurar; eski fatura korunur', () => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f16-sema-'));
  const dbYolu = path.join(dizin, 'eczane.db');
  const ac = () => JSON.parse(execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' }).trim().split('\n').pop());
  try {
    const ilk = ac();
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 6);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`DROP TABLE fatura_ozgun_belgeleri;
        INSERT INTO faturalar (sube_id, kaynak, fatura_no, durum) VALUES (1, 'elle', 'ESKI-F16', 'bekliyor');
        PRAGMA user_version = 5;`);
    } finally {
      vt.close();
    }
    const son = ac();
    assert.equal(son.v, son.hedef);
    const yeni = new DatabaseSync(dbYolu);
    try {
      const sutunlar = yeni.prepare('PRAGMA table_info(fatura_ozgun_belgeleri)').all().map((r) => r.name);
      for (const s of ['fatura_id', 'sube_id', 'sha256', 'boyut', 'okuma_yolu', 'metin_katmani']) assert.ok(sutunlar.includes(s), s);
      assert.ok(yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_fatura_ozgun_sube_ozet'").get());
      assert.equal(yeni.prepare("SELECT fatura_no FROM faturalar WHERE fatura_no = 'ESKI-F16'").get().fatura_no, 'ESKI-F16');
    } finally {
      yeni.close();
    }
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});

test('fatura silinince sahipsiz özgün dosya kaldırılır, kaydı olan dosyaya dokunulmaz', async () => {
  const pdf = await metinliPdf('DNM2026000000177');
  const r = await gonder(eczaci, [['sil.pdf', pdf]]);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const sube = db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(r.data.id).sube_id;
  const yol = FB.dosyaYolu(sube, sha(pdf), 'pdf');
  assert.ok(fs.existsSync(yol));
  assert.equal((await eczaci.del(`/api/faturalar/${r.data.id}`)).status, 204);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(r.data.id).n, 0);
  assert.ok(!fs.existsSync(yol));
});
