const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { test, before, after, beforeEach } = require('node:test');
const PDFDocument = require('pdfkit');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sertifikaUret, sahteImapBaslat, eposta, ek, cokParcali, zipYap } = require('./sahteImap');
const { db } = require('../server/db');
const imap = require('../server/imapIstemci');
const E = require('../server/faturaEposta');
const mime = require('../server/epostaMime');
const kuyruk = require('../server/faturaKuyrugu');

const SIFRE = 'p"a\\ş-' + randomBytes(12).toString('hex');
const XML = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
const UC = '/api/faturalar/eposta';
const IZINLI = 'fatura@depo-ornek.test';
let xmlNo = 0;
const yeniXml = () => XML.replace('DEP2026000012345', `DEP20260001${String(++xmlNo).padStart(5, '0')}`)
  .replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', randomUUID()).replace('>521.40<', `>${600 + xmlNo}.40<`);
const pdfYap = (satirlar) => new Promise((resolve) => {
  const doc = new PDFDocument();
  const p = [];
  doc.on('data', (x) => p.push(x)).on('end', () => resolve(Buffer.concat(p)));
  for (const s of satirlar) doc.text(s);
  doc.end();
});
const faturaPdf = (no) => pdfYap(['DENEME ECZA DEPOSU A.S.', 'VKN: 1111111111', `FATURA NO: ${no}`, 'FATURA TARIHI: 05.12.2026', 'GENEL TOPLAM: 1.234,50 TL']);

let s, admin, eczaci, kasiyer, posta;
const ayar = (ek2 = {}) => ({
  aktif: true, sunucu: '127.0.0.1', port: posta.port, kullanici: 'eczane@ornek.test', klasor: 'INBOX', izinliler: [IZINLI], gun: 7, aralik_dk: 15, ...ek2
});
const tara = async () => (await admin.post(UC + '/tara')).data;
const faturaSay = () => db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;

before(async () => {
  for (const ad of ['ECZAM_DEMO', 'ECZAM_BULUT', 'RENDER']) delete process.env[ad];
  process.env.ECZAM_EPOSTA_SIFRE = SIFRE;
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});
after(async () => {
  imap.testSertifikasiAyarla(null);
  await posta?.kapat();
  await s.kapat();
});
beforeEach(async () => {
  await posta?.kapat();
  posta = await sahteImapBaslat({ sifre: SIFRE });
  imap.testSertifikasiAyarla(posta.ca);
  await kuyruk.bosalinca();
  db.exec('DELETE FROM fatura_eposta_iletileri; DELETE FROM fatura_kuyruk_isleri; DELETE FROM faturalar');
});

test('ayarlar: yetki, varsayılan kapalı, doğrulama ve şifrenin hiçbir yere yazılmaması', async () => {
  assert.equal((await kasiyer.get(UC)).status, 403);
  for (const yol of ['', '/dene', '/tara']) assert.equal((await eczaci[yol ? 'post' : 'put'](UC + yol, ayar())).status, 403);
  const ilk = (await admin.get(UC)).data;
  assert.equal(ilk.aktif, false);
  assert.deepEqual([ilk.ayar.port, ilk.ayar.gun, ilk.ayar.aralik_dk, ilk.ayar.aktif], [993, 7, 15, false]);
  assert.equal((await admin.post(UC + '/tara')).status, 404);
  for (const bozuk of [{ izinliler: [] }, { izinliler: ['a@b'] }, { izinliler: ['*'] }, { sunucu: 'https://x.test/a' }, { sunucu: '' }, { port: 0 },
    { port: '993' }, { klasor: 'INBOX\r\nA1 DELETE x' }, { kullanici: 'a\nb' }, { gun: 61 }, { aralik_dk: 1 }, { aktif: 'evet' }]) {
    assert.equal((await admin.put(UC, ayar(bozuk))).status, 400, JSON.stringify(bozuk));
  }
  const kayit = await admin.put(UC, { ...ayar(), sifre: 'gonderilmemeli' });
  assert.equal(kayit.status, 200, JSON.stringify(kayit.data));
  assert.deepEqual(kayit.data.sifre, { tanimli: true, degisken: 'ECZAM_EPOSTA_SIFRE_1' });
  const eczaciGorur = (await eczaci.get(UC)).data;
  assert.equal(eczaciGorur.ayar, undefined);
  assert.equal(eczaciGorur.iletiler, undefined);
  posta.iletiler.set(1, eposta(IZINLI, [ek('a.xml', yeniXml())]));
  await tara();
  await admin.post(UC + '/dene', ayar());
  const dokum = JSON.stringify([(await admin.get(UC)).data, db.prepare('SELECT * FROM ayarlar').all(), db.prepare('SELECT * FROM islem_kayitlari').all(),
    db.prepare('SELECT * FROM fatura_eposta_iletileri').all()]);
  for (const gizli of [SIFRE, JSON.stringify(SIFRE).slice(1, -1), 'gonderilmemeli', 'GIZLI-KONU', Buffer.from(SIFRE).toString('base64')]) assert.ok(!dokum.includes(gizli));

  delete process.env.ECZAM_EPOSTA_SIFRE;
  try {
    const r = await admin.put(UC, ayar());
    assert.equal(r.status, 400);
    assert.match(r.data.error, /\.env/);
    process.env.ECZAM_EPOSTA_SIFRE_1 = SIFRE;
    assert.equal((await admin.post(UC + '/dene', ayar())).data.tamam, true);
  } finally {
    delete process.env.ECZAM_EPOSTA_SIFRE_1;
    process.env.ECZAM_EPOSTA_SIFRE = SIFRE;
  }
});

test('deneme ve bulut kipinde kapalıdır', async () => {
  await admin.put(UC, ayar());
  posta.acilan = 0;
  for (const ad of ['ECZAM_DEMO', 'ECZAM_BULUT']) {
    process.env[ad] = '1';
    try {
      assert.throws(() => E.ayarla(ayar(), { id: 1, sube_id: 1, rol: 'admin' }), E.EpostaHatasi);
      assert.deepEqual(await E.tara(1), { aktif: false });
      assert.equal(E.izlemeyiBaslat(), null);
      assert.equal(E.gorunum({ sube_id: 1, rol: 'admin' }).aktif, false);
    } finally {
      delete process.env[ad];
    }
  }
  assert.equal(posta.acilan, 0);
});

test('bağlantı denemesi: giriş, klasör, sertifika ve ağ hataları açık Türkçe döner', async () => {
  const dene = async (x) => (await admin.post(UC + '/dene', ayar(x))).data;
  posta.iletiler.set(1, eposta(IZINLI, []));
  assert.deepEqual(await dene(), { tamam: true, ileti: 1 });
  const giris = await dene({ kullanici: 'baska@ornek.test' });
  assert.equal(giris.hata, imap.MESAJLAR.giris);
  assert.ok(!JSON.stringify(giris).includes(SIFRE.slice(-10)), 'sunucunun yankıladığı metin gösterilmez');
  assert.equal((await dene({ klasor: 'Yok' })).hata, imap.MESAJLAR.klasor);
  posta.klasorler.push('Depo Faturalar&ATE-');
  assert.equal((await dene({ klasor: 'Depo Faturaları' })).tamam, true);
  posta.yetenek = 'IMAP4rev1 LOGINDISABLED';
  assert.equal((await dene()).hata, imap.MESAJLAR.yontem);

  // Güvenilmeyen ve adı tutmayan sertifika: komut hiç gönderilmez
  posta.yetenek = 'IMAP4rev1 AUTH=PLAIN';
  posta.komutlar.length = 0;
  imap.testSertifikasiAyarla(null);
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    assert.equal((await dene()).hata, imap.MESAJLAR.sertifika);
  } finally {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  }
  const baskaAd = await sahteImapBaslat({ sifre: SIFRE, sertifika: sertifikaUret([{ type: 2, value: 'baska.test' }]) });
  try {
    imap.testSertifikasiAyarla(baskaAd.ca);
    assert.equal((await dene({ port: baskaAd.port })).hata, imap.MESAJLAR.sertifika);
    assert.equal(baskaAd.komutlar.length, 0);
  } finally {
    await baskaAd.kapat();
  }
  assert.equal(posta.komutlar.length, 0);
  assert.equal((await dene({ port: baskaAd.port })).hata, imap.MESAJLAR.baglanti);
  assert.equal((await dene({ port: Number(new URL(s.base).port) })).hata, imap.MESAJLAR.tls);
});

test('LOGIN yolu tırnak ve ters bölüyü doğru kaçırır', async () => {
  const p = await sahteImapBaslat({ sifre: 'a"b\\c', yetenek: 'IMAP4rev1' });
  try {
    imap.testSertifikasiAyarla(p.ca);
    const i = new imap.ImapIstemci({ sunucu: '127.0.0.1', port: p.port, kullanici: 'eczane@ornek.test', sifre: 'a"b\\c' });
    await i.baglan();
    await i.giris();
    assert.equal(await i.kutuAc('INBOX'), 100);
    await i.cik();
    assert.equal(p.komutlar.at(-1), 'LOGOUT');
  } finally {
    await p.kapat();
  }
});

test('ekler alınır: XML, iç içe ve Türkçe adlı PDF, ZIP; izinsiz gönderen yalnız sayılır; kutu değişmez', async () => {
  await admin.put(UC, ayar());
  const pdf = await faturaPdf('EPD2026000000001');
  const turkce = "attachment; filename*0*=iso-8859-9'tr'Aral%FDk%20; filename*1*=%DE%FCkr%FC.pdf";
  const ilgili = cokParcali(['Content-Type: text/html\r\n\r\n<img src="cid:logo">', ek('logo.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40000)]), { yerlesim: 'inline; filename="logo.png"' })], 'related');
  posta.iletiler.set(1, eposta(`"Depo" <${IZINLI.toUpperCase()}>`, [ek('e.xml', yeniXml(), { tip: 'application/xml' })]));
  posta.iletiler.set(2, eposta(IZINLI, [ilgili, 'Content-Type: message/rfc822\r\n\r\n' + eposta('x@y.test', [ek('x', pdf, { tip: 'application/pdf', yerlesim: turkce })]).toString('utf8')]));
  posta.iletiler.set(3, eposta(IZINLI, [ek('hepsi.zip', zipYap([['a/bir.xml', yeniXml()], ['iki.xml', yeniXml()], ['bir.pdf', pdf], ['oku.exe', 'MZ']]), { tip: 'application/zip' })]));
  posta.iletiler.set(4, eposta('"fatura@depo-ornek.test" <kotu@baska.test>', [ek('k.xml', yeniXml())]));
  posta.iletiler.set(5, eposta(`${IZINLI}\r\nFrom: kotu@baska.test`, [ek('k.xml', yeniXml())]));
  posta.iletiler.set(6, eposta(IZINLI, []));
  const r = await tara();
  assert.equal(r.hata, null);
  assert.deepEqual([r.ileti, r.alinan, r.kuyruga, r.hatali, r.izinsiz, r.bekleyen], [4, 3, 1, 0, 2, 0]);
  await kuyruk.bosalinca();
  const faturalar = db.prepare('SELECT * FROM faturalar ORDER BY id').all();
  assert.equal(faturalar.length, 4);
  assert.ok(faturalar.every((f) => f.epostadan === 1 && f.klasorden === 0 && f.durum !== 'onaylandi' && f.mal_kabul_id === null));
  const pdfFaturasi = faturalar.find((f) => f.kaynak === 'foto');
  assert.equal(pdfFaturasi.fatura_no, 'EPD2026000000001');
  assert.equal(db.prepare('SELECT ad FROM fatura_ozgun_belgeleri WHERE fatura_id = ?').get(pdfFaturasi.id).ad, 'Aralık Şükrü.pdf');
  assert.equal((await eczaci.get('/api/faturalar')).data[0].epostadan, 1);

  const g = (await admin.get(UC)).data;
  assert.equal(g.iletiler.length, 4);
  assert.equal(g.iletiler.find((i) => i.sonuc === 'belge_yok').belgeler.length, 0);
  assert.ok(g.iletiler.some((i) => i.belgeler.some((b) => b.tur === 'pdf' && b.sonuc === 'alindi' && b.fatura_id === pdfFaturasi.id)));
  assert.ok(!JSON.stringify(g).includes('kotu@baska.test'));

  // İkinci denetim hiçbir iletiyi yeniden indirmez
  posta.komutlar.length = 0;
  const iki = await tara();
  assert.deepEqual([iki.ileti, iki.alinan, iki.izinsiz], [0, 0, 0]);
  assert.ok(!posta.komutlar.some((k) => k.startsWith('UID FETCH')));
  assert.equal(faturaSay(), 4);

  // Sonradan izin verilen gönderenin bekleyen iletisi de alınır
  await admin.put(UC, ayar({ izinliler: [IZINLI, 'baska.test'] }));
  const uc = await tara();
  assert.deepEqual([uc.ileti, uc.alinan, uc.izinsiz], [1, 1, 1]);
});

test('yalnız okuma komutları gönderilir', async () => {
  await admin.put(UC, ayar());
  posta.iletiler.set(7, eposta(IZINLI, [ek('e.xml', yeniXml())]));
  await tara();
  assert.ok(posta.komutlar.length >= 6);
  for (const k of posta.komutlar) {
    assert.match(k, /^(?:CAPABILITY|AUTHENTICATE PLAIN|LOGIN|EXAMINE "INBOX"|UID SEARCH SINCE \d+-[A-Z][a-z]{2}-\d{4}|UID FETCH [\d,]+ \(UID (?:RFC822\.SIZE )?BODY\.PEEK\[[^\]]*\]<0\.\d+>\)|LOGOUT)$/);
    assert.doesNotMatch(k, /STORE|DELETE|EXPUNGE|SELECT|COPY|MOVE|APPEND|BODY\[/);
  }
});

test('mükerrer: aynı fatura, UIDVALIDITY değişimi ve iptal edilen fatura yeniden kayıt açmaz', async () => {
  await admin.put(UC, ayar());
  const xml = yeniXml();
  const pdf = await faturaPdf('EPD2026000000002');
  posta.iletiler.set(1, eposta(IZINLI, [ek('a.xml', xml), ek('A.pdf', pdf)]));
  posta.iletiler.set(2, eposta(IZINLI, [ek('b.xml', xml), ek('c.pdf', pdf)]));
  const r = await tara();
  assert.deepEqual([r.alinan, r.tekrar, r.kuyruga], [1, 1, 1]);
  await kuyruk.bosalinca();
  assert.equal(faturaSay(), 2);
  assert.ok((await admin.get(UC)).data.iletiler.some((i) => i.belgeler.some((b) => b.tur === 'pdf' && b.sonuc === 'atlandi')));

  // Program kayıt biterken kapandıysa ileti yeniden alınır ama ikinci fatura ya da yükleme işi açılmaz
  db.prepare("UPDATE fatura_eposta_iletileri SET sonuc = 'isleniyor', belgeler = NULL, kuyruk_is_id = NULL").run();
  const isSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM fatura_kuyruk_isleri').get().n;
  const isler = isSayisi();
  assert.deepEqual([(await tara()).alinan, faturaSay(), isSayisi()], [0, 2, isler]);

  posta.gecerlik = 101;
  const y = await tara();
  assert.equal(y.ileti, 2);
  assert.equal(y.alinan, 0);
  await kuyruk.bosalinca();
  assert.equal(faturaSay(), 2);

  db.prepare("UPDATE faturalar SET iptal_tarihi = datetime('now')").run();
  posta.gecerlik = 102;
  const i = await tara();
  assert.deepEqual([i.alinan, i.kuyruga], [0, 0]);
  await kuyruk.bosalinca();
  assert.equal(faturaSay(), 2);
});

test('stok ve borç oluşmaz; otomatik stok ve kalıcı yapay zekâ izni açık olsa da onay beklenir', async () => {
  await admin.put(UC, ayar());
  await admin.put('/api/faturalar/yz-izni', { acik: true });
  const app = require('../server/app');
  const eskiAnahtar = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = randomBytes(16).toString('hex');
  let yzCagrisi = 0;
  app.locals.faturaOkuyucu = async () => { yzCagrisi++; throw new Error('çağrılmamalı'); };
  const say = () => ['mal_kabulleri', 'tedarikci_hareketleri', 'ilac_partileri'].map((x) => db.prepare(`SELECT COUNT(*) AS n FROM ${x}`).get().n)
    .concat(db.prepare('SELECT COALESCE(SUM(stok), 0) AS n FROM ilac_stok').get().n);
  const once = say();
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(30000)]);
  try {
    posta.iletiler.set(1, eposta(IZINLI, [ek('a.xml', yeniXml()), ek('foto.jpg', jpg, { tip: 'image/jpeg' })]));
    const r = await tara();
    assert.deepEqual([r.alinan, r.kuyruga], [1, 1]);
    await kuyruk.bosalinca();
    assert.equal(faturaSay(), 2);
    assert.equal(yzCagrisi, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari').get().n, 0);
    assert.deepEqual(say(), once);
    const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
    const id = db.prepare("SELECT id FROM faturalar WHERE kaynak = 'xml'").get().id;
    const u = db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().id;
    db.exec('BEGIN');
    assert.match(otomatikStogaAl(id, 1, u).stok_bekleme_nedeni, /onaylamadan/);
    db.exec('COMMIT');
    assert.deepEqual(say(), once);
  } finally {
    delete app.locals.faturaOkuyucu;
    if (eskiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = eskiAnahtar;
    await admin.put('/api/faturalar/yz-izni', { acik: false });
  }
});

test('düşmanca sunucu: büyük veri, bozuk yanıt ve yarıda kesilen bağlantı kayıt açmaz', async () => {
  await admin.put(UC, ayar());
  posta.iletiler.set(1, eposta(IZINLI, [ek('a.xml', yeniXml())]));
  const govdede = (fn) => (k, soket, etiket) => (k.includes('BODY.PEEK[]') ? (fn(soket, etiket), true) : false);
  for (const [kanca, beklenen] of [
    [govdede((x) => x.write('* 1 FETCH (UID 1 BODY[]<0> {4294967295}\r\n')), 'sinir'],
    [govdede((x) => x.write('* 1 FETCH (UID 1 BODY[]<0> {99999999999999999999}\r\n')), 'sinir'],
    [govdede((x) => x.end('* 1 FETCH (UID 1 BODY[]<0> {5000}\r\nFrom: yarim')), 'koptu'],
    [govdede((x, e) => x.write(`* 1 FETCH ((((UID 1\r\n${e} OK\r\n`)), 'yanit'],
    [(k, x) => k.startsWith('UID SEARCH') && (x.write('* SEARCH ' + '1 '.repeat(600000)), true), 'sinir'],
    [(k, x) => k.startsWith('EXAMINE') && (x.write('BAŞKA ETIKET\r\n'), true), 'yanit'],
    [(k, x, e) => k.startsWith('EXAMINE') && (x.write(`${e} OK\r\n`), true), 'yanit']
  ]) {
    posta.kanca = kanca;
    assert.equal((await tara()).hata, imap.MESAJLAR[beklenen]);
    assert.equal(faturaSay(), 0);
  }
  // Aynı ileti hep yarıda kesiliyorsa sonunda hatalı sayılıp geçilir
  posta.kanca = govdede((x) => x.destroy());
  await tara();
  const son = await tara();
  assert.equal(son.hata, null);
  assert.equal(son.hatali, 1);

  // Yanıt vermeyen sunucu
  posta.kanca = (k) => k.startsWith('CAPABILITY');
  const i = new imap.ImapIstemci({ sunucu: '127.0.0.1', port: posta.port, kullanici: 'a', sifre: 'b', bostaMs: 200 });
  await i.baglan();
  await assert.rejects(i.giris(), { kod: 'zaman' });
});

test('sınırı aşan ileti indirilmez, bozuk ek hatalı görünür, diğer iletiler sürer', async () => {
  await admin.put(UC, ayar());
  posta.iletiler.set(1, eposta(IZINLI, [ek('b.xml', '<baska/>'), ek('p.pdf', Buffer.from('%PDF-1.4 bozuk')), ek('z.zip', Buffer.from('PK\x03\x04bozuk'), { tip: 'application/zip' })]));
  posta.iletiler.set(2, eposta(IZINLI, [ek('a.xml', yeniXml())]));
  posta.iletiler.set(3, eposta(IZINLI, [ek('ettnsiz.xml', yeniXml().replace(/<cbc:UUID>.*?<\/cbc:UUID>/, ''))]));
  posta.iletiler.set(4, eposta(IZINLI, []));
  posta.kanca = (k, x, e) => {
    if (!k.startsWith('UID FETCH') || !k.includes('HEADER.FIELDS')) return false;
    for (const uid of [1, 2, 3, 4]) x.write(`* ${uid} FETCH (UID ${uid} RFC822.SIZE ${uid === 4 ? 40000000 : 9} BODY[HEADER.FIELDS (FROM)]<0> "From: ${IZINLI}")\r\n`);
    x.write(`${e} OK\r\n`);
    return true;
  };
  const r = await tara();
  assert.deepEqual([r.hata, r.ileti, r.alinan, r.hatali], [null, 4, 1, 4]);
  assert.ok(!posta.komutlar.some((k) => k.startsWith('UID FETCH 4 ')));
  await kuyruk.bosalinca();
  assert.equal(faturaSay(), 1);
  const bozuk = (await admin.get(UC)).data.iletiler.find((i) => i.belgeler.length === 3);
  assert.ok(bozuk.belgeler.every((b) => b.sonuc === 'hatali' && b.neden));
});

test('art arda hata: aralık açılır, bildirim çıkar, başarıda çözülür; aynı anda tek denetim', async () => {
  const FB = require('../server/faturaBildirimleri');
  await admin.put(UC, ayar());
  posta.kanca = (k, x, e) => k === 'CAPABILITY' && (x.write(`${e} BAD\r\n`), true);
  let simdi = Date.now();
  const beklemeler = [];
  for (let i = 0; i < 7; i++) {
    await E.zamaniGelenleriTara(simdi);
    const d = E.durumOku(1);
    beklemeler.push((d.sonraki - simdi) / 60000);
    const acilan = posta.acilan;
    await E.zamaniGelenleriTara(d.sonraki - 1);
    assert.equal(posta.acilan, acilan, 'süresi gelmeden yeniden denenmez');
    simdi = d.sonraki;
  }
  assert.deepEqual(beklemeler, [15, 30, 60, 120, 240, 360, 360]);
  assert.equal((await admin.get(UC)).data.ardisik_hata, 7);
  await FB.esitle(1);
  const bildirim = () => db.prepare("SELECT durum FROM fatura_bildirimleri WHERE sube_id = 1 AND anahtar = 'eposta_alim'").get()?.durum;
  assert.equal(bildirim(), 'acik');
  posta.kanca = null;
  posta.iletiler.set(1, eposta(IZINLI, [ek('a.xml', yeniXml())]));
  posta.acilan = 0;
  await Promise.all([E.tara(1), E.tara(1), admin.post(UC + '/tara')]);
  assert.equal(posta.acilan, 1);
  assert.equal(faturaSay(), 1);
  await FB.esitle(1);
  assert.equal(bildirim(), 'cozuldu');
});

test('ayar kapatılınca süren alım belge kaydetmez; aynı kutu ikinci şubede açılamaz', async () => {
  await admin.put(UC, ayar());
  posta.iletiler.set(1, eposta(IZINLI, [ek('a.xml', yeniXml())]));
  posta.kanca = (k) => {
    if (k.includes('BODY.PEEK[]')) E.ayarla(ayar({ aktif: false }), { id: 1, sube_id: 1, rol: 'admin' });
    return false;
  };
  await tara();
  assert.equal(faturaSay(), 0);
  posta.kanca = null;
  await admin.put(UC, ayar());
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('E-posta ikinci')").run().lastInsertRowid);
  assert.throws(() => E.ayarla(ayar(), { id: 1, sube_id: sube, rol: 'admin' }), /başka bir şubede/);
  // Ayarı kaydeden yönetici artık yetkili değilse alım durur
  const ayarlar = JSON.parse(db.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'gelen_fatura_eposta:1'").get().deger);
  db.prepare("UPDATE ayarlar SET deger = ? WHERE anahtar = 'gelen_fatura_eposta:1'").run(JSON.stringify({ ...ayarlar, kullaniciId: 999999 }));
  assert.match((await tara()).hata, /yöneticisi yeniden kaydetmeli/);
});

test('gönderen adresi ve MIME ayrıntıları', () => {
  const g = (x) => mime.gonderenBul(Buffer.from(x + '\r\n\r\n'));
  assert.equal(g('From: =?utf-8?B?RGVwbw==?=\r\n <A@Depo.test>'), 'a@depo.test');
  assert.equal(g('From: a@depo.test (açıklama <x@y.test>)'), 'a@depo.test');
  for (const kotu of ['From: a@depo.test, b@x.test', 'From: "x <a@depo.test>', 'From: <a@depo.test> <b@x.test>', 'From: a@depo.test <>', 'To: a@depo.test',
    'From: a@depo.test\r\nFrom: a@depo.test', 'From: a@depo.test\0@x.test', 'From: <a@depo.test@x.test>']) assert.equal(g(kotu), null, kotu);
  const qp = mime.ekleriCikar(Buffer.from('Content-Type: application/xml; name="=?iso-8859-9?Q?Fatura=DE?=\r\n =?iso-8859-9?Q?_=FDn.xml?="\nContent-Transfer-Encoding: quoted-printable\n\n<a b=3D"1">=\n=C5=9E</a>'));
  assert.equal(qp.ekler[0].ad, 'FaturaŞ ın.xml');
  assert.equal(Buffer.from(qp.ekler[0].veri).toString(), '<a b="1">Ş</a>');
  let derin = ek('a.xml', '<a/>');
  for (let i = 0; i < 12; i++) derin = cokParcali([derin]);
  const d = mime.ekleriCikar(Buffer.from(derin));
  assert.equal(d.ekler.length, 0);
  assert.equal(d.sorunlar.length, 1);
  const cok = mime.ekleriCikar(Buffer.from(cokParcali(Array.from({ length: 40 }, () => ek('a.xml', '<a/>')))));
  assert.equal(cok.ekler.length, mime.EN_COK_EK);
  assert.equal(cok.sorunlar.length, 1);
  // Sıkıştırma bombası: bildirilen boyut sınırı aşınca açılmaz
  const bomba = zipYap([['a.xml', '<a/>']]);
  bomba.writeUInt32LE(0x7fffffff, bomba.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
  assert.match(mime.ekleriCikar(Buffer.from(ek('b.zip', bomba, { tip: 'application/zip' }))).sorunlar[0].neden, /çok büyük/);
});

test('işlenen iletiler yedek listesindedir', () => {
  const { TABLO_SIRASI } = require('../server/yedek');
  assert.ok(TABLO_SIRASI.indexOf('fatura_eposta_iletileri') > TABLO_SIRASI.indexOf('fatura_kuyruk_isleri'));
});

test('sürüm 24 veritabanı açılışta tabloyu ve sütunu kurar; eski fatura değişmez', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { dbYolu, temizle } = require('./hiz-fiksturu').bosDiskDbOlustur('eczam-eposta-sema-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  try {
    ac();
    let vt = new DatabaseSync(dbYolu);
    vt.exec(`DROP TABLE fatura_eposta_iletileri; ALTER TABLE faturalar DROP COLUMN epostadan;
      INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, klasorden) VALUES (1, 'xml', 'okundu', 'ESKI-1', 1); PRAGMA user_version = 24`);
    vt.close();
    ac();
    vt = new DatabaseSync(dbYolu);
    try {
      assert.deepEqual({ ...vt.prepare("SELECT klasorden, epostadan FROM faturalar WHERE fatura_no = 'ESKI-1'").get() }, { klasorden: 1, epostadan: 0 });
      assert.equal(vt.prepare('SELECT COUNT(*) AS n FROM fatura_eposta_iletileri').get().n, 0);
    } finally {
      vt.close();
    }
  } finally {
    temizle();
  }
});
