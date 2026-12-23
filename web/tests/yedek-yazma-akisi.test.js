// Yedeğin akışla yazılması: üç biçim, yanlış şifre, yarıda kesilme, dolu disk, eksik klasör, eski yedekler ve
// ana sayfadaki "şu tarihten beri yedek yok" bilgisi. Tüm veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-yazma-'));
const yedekDizini = path.join(kok, 'yedekler');
const bulutDizini = path.join(kok, 'bulut');
process.env.ECZANEM_DB_PATH = path.join(kok, 'test.db');
process.env.ECZANEM_YEDEK_DIZINI = yedekDizini;
process.env.ECZAM_BELGE_DIZINI = path.join(kok, 'belgeler');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(kok, 'ozgun');
delete process.env.ECZAM_YEDEK_SIFRESI;
const { baseDb: db, ayarYaz, ayarOku } = require('../server/db');
const Y = require('../server/yedek');
const A = require('../server/yedekAkisi');
const B = require('../server/bulutYedek');
const { YedekYazici, PARCA } = require('../server/yedekYazici');
const agirIs = require('../server/agirIs');
const { yedekSaglik } = require('../server/kurulum');

const YEREL = 'sentetik-yerel-sifresi';
const BULUT = 'sentetik-bulut-sifresi';
const ESKI_SIFRE = 'sentetik-deneme-sifresi';
const SAAT = 3600 * 1000;
const bulutAyari = (ek) => ayarYaz('bulut_yedek', JSON.stringify({ aktif: true, klasor: bulutDizini, sifre: '', sakla: 30, ...ek }));
const listele = (dizin) => (fs.existsSync(dizin) ? fs.readdirSync(dizin).sort() : []);
const icerik = (yol, sifre) => {
  const veri = JSON.parse(B.yedegiAc(fs.readFileSync(yol), sifre));
  delete veri.olusturma_tarihi;
  return veri;
};
const beklenen = () => {
  const veri = JSON.parse(JSON.stringify(Y.yedekVerisi()));
  delete veri.olusturma_tarihi;
  return veri;
};
async function akislaOku(yol, sifre) {
  const dizin = fs.mkdtempSync(path.join(kok, 'hazirla-'));
  try {
    return await A.hazirla({ yol, sifre, dizin, tam: true });
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
}
// Tamponu yazan her çağrıyı sayar; istenen çağrıda hata verir
function yazmaHatasi(t, { kacinci = 1, kod = 'ENOSPC', icinde = '' } = {}) {
  const acik = new Set();
  let sayi = 0;
  const { openSync, writeSync } = fs;
  t.mock.method(fs, 'openSync', (yol, ...x) => {
    const fd = openSync(yol, ...x);
    if (String(yol).includes(icinde) && String(yol).endsWith('.tmp')) acik.add(fd);
    else acik.delete(fd);
    return fd;
  });
  t.mock.method(fs, 'writeSync', (fd, ...x) => {
    if (acik.has(fd) && ++sayi >= kacinci) throw Object.assign(new Error(`${kod}: write`), { code: kod });
    return writeSync(fd, ...x);
  });
}

test.before(() => {
  db.exec('BEGIN');
  const ekle = db.prepare('INSERT INTO musteriler (ad_soyad, adres) VALUES (?, ?)');
  for (let i = 0; i < 1500; i++) ekle.run('Deneme ' + i, `😀 "tırnak" \\ satır\n ğüşİı ${i} `.repeat(120)); // birkaç yazma parçası
  db.exec('COMMIT');
  assert.ok(JSON.stringify(Y.yedekVerisi()).length > 2 * PARCA);
});
test.beforeEach(() => {
  ayarYaz('bulut_yedek', '');
  ayarYaz('son_yedek_hatasi', '');
  delete process.env.ECZAM_YEDEK_SIFRESI;
  for (const d of [yedekDizini, bulutDizini]) fs.rmSync(d, { recursive: true, force: true });
});
test.after(async () => {
  await agirIs.kapat();
  db.close();
  fs.rmSync(kok, { recursive: true, force: true });
});

test('üç biçim de aynı veriyi taşır; eski okuyucu da akış okuyucusu da açar, geri yüklenir', async () => {
  const veri = beklenen();
  bulutAyari();
  const duz = await Y.gunlukYedekAl({ zorla: true });
  process.env.ECZAM_YEDEK_SIFRESI = YEREL;
  bulutAyari({ sifre: BULUT });
  const sifreli = await Y.gunlukYedekAl({ zorla: true });
  const dosyalar = [
    [path.join(yedekDizini, duz.dosya), ''],
    [path.join(bulutDizini, duz.bulut.dosya), ''],
    [path.join(yedekDizini, sifreli.dosya), YEREL],
    [path.join(bulutDizini, sifreli.bulut.dosya), BULUT]
  ];
  assert.deepEqual(dosyalar.map(([y]) => /\.(json\.gz|json|eczam)$/.exec(y)[1]), ['json', 'json.gz', 'eczam', 'eczam']);
  veri.ayarlar = undefined; // son yedek bilgisi ve bulut ayarı her yedekte değişir
  for (const [yol, sifre] of dosyalar) {
    assert.deepEqual({ ...icerik(yol, sifre), ayarlar: undefined }, veri, yol);
    assert.ok((await akislaOku(yol, sifre)).satir_sayisi > 1500, yol);
  }
  // İki şifreli dosyanın tuzu ve iv'si ayrıdır
  const [a, b] = dosyalar.slice(2).map(([y]) => fs.readFileSync(y).subarray(0, 52));
  assert.notDeepEqual(a.subarray(9), b.subarray(9));
  assert.notDeepEqual(a.subarray(36, 52), Buffer.alloc(16), 'doğrulama etiketi yerine yazılmış olmalı');

  db.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Yedekten sonra')").run();
  const geri = JSON.parse(B.yedegiAc(fs.readFileSync(dosyalar[3][0]), BULUT));
  Y.geriYukle(geri.tablolar, geri.ayarlar);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM musteriler WHERE ad_soyad = 'Yedekten sonra'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM musteriler WHERE ad_soyad LIKE 'Deneme %'").get().n, 1500);
});

test('yanlış şifre ve değiştirilmiş dosya açılmaz', async () => {
  process.env.ECZAM_YEDEK_SIFRESI = YEREL;
  const yol = path.join(yedekDizini, (await Y.gunlukYedekAl({ zorla: true })).dosya);
  assert.throws(() => B.yedegiAc(fs.readFileSync(yol), 'yanlis-sifre-2026'), /[Şş]ifre/);
  await assert.rejects(akislaOku(yol, 'yanlis-sifre-2026'), /[Şş]ifre/);
  const bozuk = fs.readFileSync(yol);
  bozuk[bozuk.length - 5] ^= 1;
  fs.writeFileSync(yol, bozuk);
  assert.throws(() => B.yedegiAc(bozuk, YEREL));
  await assert.rejects(akislaOku(yol, YEREL));
});

test('art arda gzip bölümleri okuma parçaları nereye denk gelirse gelsin tam açılır', async () => {
  const gecici = path.join(kok, 'bolumler.tmp');
  const yazici = new YedekYazici({ yerel: { gecici, gzip: true } });
  let metin = '';
  for (let i = 0; metin.length < 3 * PARCA; i++) {
    const p = `${i}ğ😀`.repeat(5000);
    metin += p;
    yazici.yaz(p);
  }
  yazici.bitir();
  assert.equal(zlib.gunzipSync(fs.readFileSync(gecici)).toString(), metin);
  for (const boy of [997, 65537, 16 * 1024 * 1024]) {
    const parcalar = [];
    for await (const p of fs.createReadStream(gecici, { highWaterMark: boy }).pipe(zlib.createGunzip())) parcalar.push(p);
    assert.ok(Buffer.concat(parcalar).equals(Buffer.from(metin)), String(boy));
  }
});

for (const sifre of ['', YEREL]) {
  test(`disk dolunca yarım dosya kalmaz, eski yedek durur ve ekran bilir (${sifre ? 'şifreli' : 'düz'})`, async (t) => {
    process.env.ECZAM_YEDEK_SIFRESI = sifre;
    bulutAyari();
    const ilk = await Y.gunlukYedekAl({ zorla: true });
    const once = [listele(yedekDizini), listele(bulutDizini)];
    const eskiTarih = new Date(Date.now() - 30 * SAAT);
    fs.utimesSync(path.join(yedekDizini, ilk.dosya), eskiTarih, eskiTarih);
    // Bu iş parçacığında yazan yol (veri aktarma öncesi yedek): üçüncü yazmada disk dolar
    yazmaHatasi(t, { kacinci: 3, icinde: 'yedekler' });
    await assert.rejects(Y.aktarimOncesiYedekAl(), { code: 'ENOSPC' });
    assert.throws(() => Y.otomatikYedekAl({ zorla: true }), { code: 'ENOSPC' });
    t.mock.restoreAll();
    assert.deepEqual([listele(yedekDizini), listele(bulutDizini)], once);
    const s = await yedekSaglik();
    assert.equal(s.hata.mesaj, 'Diskte yer kalmadı');
    assert.equal(s.durum, 'kritik');
    assert.equal(s.son_saglam, eskiTarih.toISOString());
    // Sonraki başarılı yedek uyarıyı kaldırır
    await Y.gunlukYedekAl({ zorla: true });
    const sonra = await yedekSaglik();
    assert.equal(sonra.hata, null);
    assert.equal(sonra.alinamiyor, false);
  });
}

test('yalnızca bulut kopyası yazılamazsa yerel yedek tamamlanır, son bulut kopyasının tarihi saklanır', async (t) => {
  bulutAyari({ sifre: BULUT });
  const ilk = await Y.aktarimOncesiYedekAl();
  assert.equal(ilk.bulut.durum, 'tamam');
  const ilkBulut = B.ayarlar().son.tarih;
  const once = listele(bulutDizini);
  yazmaHatasi(t, { kacinci: 2, icinde: 'bulut' });
  const s = await Y.aktarimOncesiYedekAl();
  t.mock.restoreAll();
  assert.equal(s.alindi, true);
  assert.equal(s.bulut.durum, 'hata');
  assert.equal(s.bulut.mesaj, 'Diskte yer kalmadı');
  assert.deepEqual(listele(bulutDizini), once);
  assert.deepEqual(icerik(path.join(yedekDizini, s.dosya)).tablolar.musteriler.length, db.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n);
  const saglik = await yedekSaglik();
  assert.equal(saglik.bulut.son.durum, 'hata');
  assert.equal(saglik.bulut.son.son_basarili, ilkBulut);
  assert.notEqual(saglik.durum, 'iyi');
});

test('yedek klasörü yoksa ve açılamıyorsa hata kaydedilir; bulut klasörü yoksa yalnız kopya düşer', async () => {
  const engel = path.join(kok, 'engel');
  fs.writeFileSync(engel, 'dosya');
  process.env.ECZANEM_YEDEK_DIZINI = path.join(engel, 'yedekler');
  try {
    await assert.rejects(Y.gunlukYedekAl({ zorla: true }));
  } finally {
    process.env.ECZANEM_YEDEK_DIZINI = yedekDizini;
  }
  assert.equal(JSON.parse(ayarOku('son_yedek_hatasi')).mesaj, 'Yedek klasörüne yazılamıyor');
  bulutAyari({ klasor: path.join(engel, 'bulut') });
  const s = await Y.gunlukYedekAl({ zorla: true }); // işçi yolu
  assert.equal(s.alindi, true);
  assert.equal(s.bulut.durum, 'hata');
  assert.deepEqual(listele(yedekDizini), [s.dosya]);
});

test('bulut klasöründeki geçici dosya silinemezse yalnız kopya düşer, asıl neden bildirilir', (t) => {
  t.mock.method(fs, 'rmSync', () => { throw Object.assign(new Error('EPERM: kilitli'), { code: 'EPERM' }); });
  const hedef = { klasor: bulutDizini, dosya: 'x.json.gz', gecici: path.join(bulutDizini, 'x.tmp') };
  assert.deepEqual(B.bulutuTamamla(hedef, { bulutHatasi: new Error('asıl neden') }), { durum: 'hata', mesaj: 'asıl neden' });
});

test('yazma ortasında süreç ölürse kalan dosya yedek sayılmaz, açılmaz ve sonra silinir', async () => {
  process.env.ECZAM_YEDEK_SIFRESI = YEREL;
  const ilk = await Y.gunlukYedekAl({ zorla: true });
  const kod = `
    const fs = require('node:fs');
    const asil = fs.writeSync;
    let n = 0;
    fs.writeSync = (...x) => { const s = asil(...x); if (++n === 3) process.kill(process.pid, 'SIGKILL'); return s; };
    require('./server/yedek').aktarimOncesiYedekAl();`;
  const ortam = { ...process.env };
  delete ortam.NODE_TEST_CONTEXT;
  const s = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', kod], { cwd: path.join(__dirname, '..'), env: ortam, encoding: 'utf8' });
  assert.notEqual(s.status, 0, s.stderr);
  const kalan = listele(yedekDizini).filter((x) => x !== ilk.dosya);
  assert.equal(kalan.length, 1, s.stderr);
  assert.match(kalan[0], /\.tmp$/);
  const yol = path.join(yedekDizini, kalan[0]);
  assert.ok(fs.statSync(yol).size > 1000);
  assert.deepEqual(Y.otomatikYedekleriListele().map((x) => x.dosya), [ilk.dosya]);
  assert.throws(() => B.yedegiAc(fs.readFileSync(yol), YEREL));
  // Yeni kalıntıya dokunulmaz (başka süreç yazıyor olabilir), eskisi sonraki yedekte silinir
  await Y.gunlukYedekAl({ zorla: true });
  assert.ok(fs.existsSync(yol));
  fs.utimesSync(yol, new Date(Date.now() - 2 * SAAT), new Date(Date.now() - 2 * SAAT));
  await Y.gunlukYedekAl({ zorla: true });
  assert.equal(fs.existsSync(yol), false);
  assert.equal(Y.otomatikYedekleriListele().length, 3);
});

test('önceki sürümün yazdığı yedekler okunur ve geri yüklenir', async () => {
  const klasor = path.join(__dirname, 'fixtures');
  const gz = path.join(klasor, 'eski-yedek.json.gz');
  const duz = path.join(kok, 'eski-yedek.json');
  fs.writeFileSync(duz, zlib.gunzipSync(fs.readFileSync(gz)));
  for (const [yol, sifre] of [[duz, ''], [gz, ''], [path.join(klasor, 'eski-yedek.eczam'), ESKI_SIFRE]]) {
    assert.ok((await akislaOku(yol, sifre)).satir_sayisi > 0, yol);
    const veri = JSON.parse(B.yedegiAc(fs.readFileSync(yol), sifre));
    assert.equal(veri.tablolar.duyurular.at(-1).metin, 'Tırnak " ters \\ satır\n Şşğİı 😀');
    assert.equal(veri.belge_dosyalari.length, 1);
    // Yeni yazıcının ürettiği dosyada eski yedekteki her alan aynı sırada durur
    const yeni = JSON.parse([...Y.yedekParcalari()].join(''));
    assert.deepEqual(Object.keys(yeni).filter((x) => x !== 'belge_dosyalari' && x !== 'totp_kasasi'), Object.keys(veri).filter((x) => x !== 'belge_dosyalari' && x !== 'totp_kasasi'));
    const eskiTablolar = Object.keys(veri.tablolar);
    assert.deepEqual(Object.keys(yeni.tablolar).filter((x) => eskiTablolar.includes(x)), eskiTablolar);
  }
});

test('sınama: güncellemeden önceki yedekte olmayan yeni tablo hata sayılmaz, aynı sürümün yedeğinde sayılır', async () => {
  const veri = JSON.parse([...Y.yedekParcalari()].join(''));
  delete veri.tablolar.emanet_adimlari;
  for (const [sema, basarili] of [[veri.sema_surumu - 1, true], [veri.sema_surumu, false]]) {
    const yol = path.join(kok, `sinama-${sema}.json`);
    fs.writeFileSync(yol, JSON.stringify({ ...veri, sema_surumu: sema }));
    for (const sonuc of [await Y.yedekTestiSonucuAkisla('sinama.json', { yol, sifre: '' }), Y.yedekTestiSonucu('sinama.json', { yol, sifre: '' })]) {
      assert.equal(sonuc.basarili, basarili, sonuc.hata || 'geçti');
      if (!basarili) assert.match(sonuc.hata, /Eksik tablolar: emanet_adimlari/);
    }
  }
});

test('büyük yedeğin sağlığı işçide okunur; bozuk son yedek yerine önceki sağlam tarih gösterilir', async () => {
  db.exec("BEGIN; INSERT INTO musteriler (ad_soyad, adres) SELECT 'Büyük', adres || adres || adres FROM musteriler WHERE ad_soyad LIKE 'Deneme %'; COMMIT");
  try {
    const ilk = await Y.gunlukYedekAl({ zorla: true });
    assert.ok(fs.statSync(path.join(yedekDizini, ilk.dosya)).size > 8 * 1024 * 1024);
    const isciOnce = agirIs.durum().isciIsi;
    const [s, s2] = await Promise.all([yedekSaglik(), yedekSaglik()]);
    assert.equal(agirIs.durum().isciIsi, isciOnce + 1, 'iki istek dosyayı bir kez okur');
    assert.equal(s.gecerli, true);
    assert.equal(s.kayit_sayisi, s2.kayit_sayisi);
    assert.ok(s.kayit_sayisi > 3000);
    const ikinci = await Y.gunlukYedekAl({ zorla: true });
    const yol = path.join(yedekDizini, ikinci.dosya);
    fs.truncateSync(yol, fs.statSync(yol).size - 100);
    const onceki = new Date(Date.now() - 50 * SAAT);
    fs.utimesSync(path.join(yedekDizini, ilk.dosya), onceki, onceki);
    const bozuk = await yedekSaglik();
    assert.equal(bozuk.gecerli, false);
    assert.equal(bozuk.durum, 'kritik');
    assert.equal(bozuk.son_saglam, onceki.toISOString());
  } finally {
    db.exec("DELETE FROM musteriler WHERE ad_soyad = 'Büyük'");
  }
});

test('güvenlik yedeği süren yedeği bekler, atlanmaz', async () => {
  const [a, b] = await Promise.all([Y.gunlukYedekAl({ zorla: true }), Y.gunlukYedekAl({ zorla: true, bekle: true })]);
  assert.equal(a.alindi, true);
  assert.equal(b.alindi, true);
  assert.notEqual(a.dosya, b.dosya);
});
