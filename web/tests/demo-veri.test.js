const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { belgeMaliyeti, kurus } = require('../server/faturaMaliyet');

const kok = path.resolve(__dirname, '../..');
const scratch = path.join(kok, 'scratch');
const betik = path.join(kok, 'web/scripts/demo-veri.js');

function calistir(dosya, ortam = {}) {
  const env = { ...process.env, ECZAM_VT_BAKIMI: '0' };
  delete env.ECZANEM_DB_PATH;
  return spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', betik, '--db', dosya], {
    cwd: path.join(kok, 'web'), env: { ...env, ...ortam }, encoding: 'utf8', timeout: 30000
  });
}

function hedef(t) {
  fs.mkdirSync(scratch, { recursive: true });
  const dizin = path.join(scratch, `eczam-demo-test-${randomUUID()}`);
  t.after(() => {
    assert.equal(path.dirname(dizin), scratch);
    assert.match(path.basename(dizin), /^eczam-demo-test-/);
    fs.rmSync(dizin, { recursive: true, force: true });
  });
  return path.join(dizin, 'demo.db');
}

test('demo: 10 sentetik fatura, tutarlı KDV, stok ve öğrenilmiş depo; yeniden açılışta korunur', (t) => {
  const dosya = hedef(t);
  const sonuc = calistir(dosya);
  assert.equal(sonuc.status, 0, sonuc.stderr);
  // Uygulamanın normal db yardımcısıyla ikinci açılış; örnek kişisel kayıt eklenmemeli.
  const tekrar = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"], {
    cwd: path.join(kok, 'web'), env: { ...process.env, ECZANEM_DB_PATH: dosya, ECZAM_VT_BAKIMI: '0' }, encoding: 'utf8', timeout: 30000
  });
  assert.equal(tekrar.status, 0, tekrar.stderr);
  const db = new DatabaseSync(dosya, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('SELECT ad, adres, telefon FROM subeler').all().map((x) => ({ ...x })), [
      { ad: 'Örnek Eczanesi', adres: null, telefon: null }
    ]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM musteriler').get().n, 0);
    assert.deepEqual(db.prepare('SELECT firma_adi FROM tedarikciler ORDER BY id').all().map((x) => x.firma_adi), [
      'Deneme Ecza Deposu A.Ş.', 'Örnek Sağlık Tedarik A.Ş.'
    ]);
    const urunler = db.prepare('SELECT ad, barkod FROM ilaclar').all();
    assert.equal(urunler.length, 3);
    assert.ok(urunler.every((u) => u.ad.startsWith('Deneme Ürün ') && u.barkod.startsWith('DEMO-URUN-')));
    assert.equal(db.prepare('SELECT SUM(stok) AS n FROM ilac_stok').get().n, 150);
    assert.equal(db.prepare("SELECT SUM(adet) AS n FROM stok_hareketleri WHERE tip = 'giris'").get().n, 150);
    const faturalar = db.prepare('SELECT * FROM faturalar').all();
    assert.equal(faturalar.length, 10);
    assert.equal(new Set(faturalar.map((f) => f.fatura_no)).size, 10);
    assert.deepEqual(new Set(faturalar.map((f) => f.odeme_sekli)), new Set(['vadeli', 'pesin']));
    for (const f of faturalar) {
      const kalemler = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(f.id);
      assert.equal(kalemler.length, 3);
      const toplam = belgeMaliyeti(kalemler, { para_birimi: 'TRY' }).toplamlar[0];
      assert.equal(kurus(f.kdv_haric), kurus(toplam.kdv_haric));
      assert.equal(kurus(f.kdv), kurus(toplam.kdv));
      assert.equal(kurus(f.toplam), 30500n);
      const dilimler = JSON.parse(f.kdv_dilimleri);
      assert.equal(dilimler.reduce((s, d) => s + kurus(d.kdv), 0n), kurus(f.kdv));
      assert.equal(dilimler.reduce((s, d) => s + kurus(d.matrah), 0n), kurus(f.kdv_haric));
      assert.match(f.notlar, /SENTETİK DEMO/);
      assert.equal(f.kaynak, 'elle');
      assert.equal(f.mal_kabul_id, null, 'açılış stoğu fatura kabulü gibi sunulmaz');
    }
    const depo = db.prepare('SELECT * FROM fatura_ogrenme_depolari').get();
    assert.equal(depo.durum, 'ogrenildi');
    assert.equal(depo.yz_cagrisi, 0);
    assert.match(depo.odeme_dayanak, /sentetik demo/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari').get().n, 0);
    const html = fs.readFileSync(path.join(path.dirname(dosya), 'fatura-demo.html'), 'utf8');
    assert.match(html, /DMO2026000000011/);
    assert.match(html, /305,00 TRY/);
    assert.match(html, /Resmi belge değildir/);
  } finally { db.close(); }
  const once = fs.readFileSync(dosya);
  const ikinci = calistir(dosya);
  assert.equal(ikinci.status, 1);
  assert.match(ikinci.stderr, /zaten var/);
  assert.deepEqual(fs.readFileSync(dosya), once);
});

test('demo: gerçek/varsayılan yol ve dizin dışına kaçış dosyaya dokunmadan reddedilir', () => {
  for (const dosya of [
    path.join(kok, 'web/data/eczane.db'), ':memory:',
    path.join(kok, 'eczane.db'), path.join(scratch, 'eczam-demo-kacis/../../eczane.db'),
    path.join(scratch, 'eczam-demo-kayit/eczane.db')
  ]) {
    const sonuc = calistir(dosya);
    assert.equal(sonuc.status, 1);
    assert.match(sonuc.stderr, /Yalnız çalışma ağacındaki/);
  }
});

test('demo: ortamda veritabanı yolu varsa hedef oluşturulmaz', (t) => {
  const dosya = hedef(t);
  const sonuc = calistir(dosya, { ECZANEM_DB_PATH: 'kullanilmamali.db' });
  assert.equal(sonuc.status, 1);
  assert.match(sonuc.stderr, /ECZANEM_DB_PATH tanımlıyken/);
  assert.equal(fs.existsSync(path.dirname(dosya)), false);
});

test('demo: boş dosya, dolu dosya, boş SQLite ve yan dosyalı hedef değişmez', (t) => {
  for (const tur of ['bos', 'dolu', 'sqlite', 'wal']) {
    const dosya = hedef(t);
    fs.mkdirSync(path.dirname(dosya));
    if (tur === 'sqlite') {
      const db = new DatabaseSync(dosya);
      db.exec('CREATE TABLE sentetik_test (id INTEGER)');
      db.close();
    } else fs.writeFileSync(dosya, tur === 'dolu' ? 'sentetik test işareti' : '');
    if (tur === 'wal') fs.writeFileSync(dosya + '-wal', 'sentetik yan dosya');
    const once = fs.readFileSync(dosya);
    assert.equal(calistir(dosya).status, 1);
    assert.deepEqual(fs.readFileSync(dosya), once);
    if (tur === 'wal') assert.equal(fs.readFileSync(dosya + '-wal', 'utf8'), 'sentetik yan dosya');
  }
});

test('demo: hedef junction üzerinden yönlendirilemez', (t) => {
  const dosya = hedef(t);
  const diger = hedef(t);
  fs.mkdirSync(path.dirname(diger));
  fs.symlinkSync(path.dirname(diger), path.dirname(dosya), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(calistir(dosya).status, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(diger)), []);
});
