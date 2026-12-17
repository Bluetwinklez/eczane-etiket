const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');

const WEB_KOK = path.join(__dirname, '..');
const YENI_TABLOLAR = ['sayim_bolumleri', 'sayim_barkod_okumalari', 'sayim_duzeltmeleri', 'sayim_okuma_yanitlari'];

function ac(dbYolu) {
  const cikti = execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
  return JSON.parse(cikti.trim().split('\n').pop());
}

const sutunlar = (vt, tablo) => vt.prepare(`PRAGMA table_info(${tablo})`).all().map((r) => r.name);

test('şema sürümü 4 olan veritabanı açılışta raf sayımı tablo ve sütunlarını kurar, eski sayım verisi korunur', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kk-sema-');
  try {
    const ilk = ac(dbYolu);
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 5);

    // Sürüm 4 benzetimi: yeni tablolar yok, sayim_karekodlari ve sayimlar eski biçimde
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`PRAGMA foreign_keys = OFF;
        DROP TABLE IF EXISTS sayim_okuma_yanitlari;
        DROP TABLE sayim_duzeltmeleri; DROP TABLE sayim_barkod_okumalari; DROP TABLE sayim_bolumleri;
        CREATE TABLE sayim_karekodlari_eski (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
          gtin TEXT NOT NULL, seri_no TEXT NOT NULL, parti_no TEXT, skt TEXT,
          ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
          kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
          zaman TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (sayim_id, gtin, seri_no));
        DROP TABLE sayim_karekodlari;
        ALTER TABLE sayim_karekodlari_eski RENAME TO sayim_karekodlari;
        CREATE INDEX idx_sayim_karekodlari_urun ON sayim_karekodlari (sayim_id, ilac_id);
        ALTER TABLE sayimlar DROP COLUMN onay_zamani;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur) VALUES (1, 1, 'karekod');
        INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, skt, ilac_id) VALUES (last_insert_rowid(), '8699504010012', 'ESKI1', '2029-01-31', 1);
        PRAGMA user_version = 4;`);
      assert.ok(!sutunlar(vt, 'sayim_karekodlari').includes('bolum_id'));
      assert.ok(!sutunlar(vt, 'sayimlar').includes('onay_zamani'));
    } finally {
      vt.close();
    }

    const son = ac(dbYolu);
    assert.equal(son.v, son.hedef);
    const yeni = new DatabaseSync(dbYolu);
    try {
      const tablolar = yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
      for (const t of YENI_TABLOLAR) assert.ok(tablolar.includes(t), t);
      assert.ok(['bolum_id', 'okuma_id'].every((s) => sutunlar(yeni, 'sayim_karekodlari').includes(s)));
      assert.ok(['onaylayan_id', 'onay_zamani'].every((s) => sutunlar(yeni, 'sayimlar').includes(s)));
      const dizinler = yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
      assert.ok(dizinler.includes('idx_sayim_karekodlari_bolum') && dizinler.includes('idx_sayim_barkod_okumalari_urun'));
      assert.equal(yeni.prepare("SELECT seri_no FROM sayim_karekodlari WHERE seri_no = 'ESKI1'").get().seri_no, 'ESKI1');
      // (sayım, okuma kimliği) tekilliği göçten sonra da geçerli
      const sayimId = yeni.prepare('SELECT MAX(id) AS id FROM sayimlar').get().id;
      const ekle = yeni.prepare("INSERT INTO sayim_barkod_okumalari (sayim_id, okuma_id, barkod) VALUES (?, 'okuma-1', '8699504010029') ON CONFLICT DO NOTHING");
      assert.equal(ekle.run(sayimId).changes, 1);
      assert.equal(ekle.run(sayimId).changes, 0);
    } finally {
      yeni.close();
    }
  } finally {
    temizle();
  }
});

test('sürüm 11 açılışta paket yanıtları şemasına geçer ve eski rafı korur', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kk-paket-');
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`DROP TABLE IF EXISTS sayim_okuma_yanitlari;
        ALTER TABLE sayim_bolumleri DROP COLUMN paket_surumu;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur) VALUES (1, 1, 'karekod');
        INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad) VALUES (last_insert_rowid(), 'deneme-raf-1', 'Deneme Raf 1');
        PRAGMA user_version = 11;`);
    } finally {
      vt.close();
    }
    assert.ok(ac(dbYolu).v >= 12);
    const yeni = new DatabaseSync(dbYolu);
    try {
      assert.equal(yeni.prepare("SELECT paket_surumu FROM sayim_bolumleri WHERE istemci_id = 'deneme-raf-1'").get().paket_surumu, null);
      assert.ok(sutunlar(yeni, 'sayim_okuma_yanitlari').includes('sira'));
    } finally {
      yeni.close();
    }
  } finally {
    temizle();
  }
});

test('yeni sayım tabloları yedeğe girer', () => {
  const kaynak = require('node:fs').readFileSync(path.join(WEB_KOK, 'server', 'yedek.js'), 'utf8');
  const liste = kaynak.slice(kaynak.indexOf('const TABLO_SIRASI'), kaynak.indexOf('];', kaynak.indexOf('const TABLO_SIRASI')));
  for (const t of YENI_TABLOLAR) assert.ok(liste.includes(`'${t}'`), t);
  assert.ok(liste.indexOf("'sayim_bolumleri'") < liste.indexOf("'sayim_karekodlari'"), 'bölümler okumalardan önce geri yüklenir');
  assert.ok(liste.indexOf("'sayim_bolumleri'") < liste.indexOf("'sayim_okuma_yanitlari'"));
});
