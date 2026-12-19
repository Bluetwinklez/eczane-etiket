const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');

const WEB_KOK = path.join(__dirname, '..');
const YENI_TABLOLAR = [
  'raf_etiketleri', 'sayim_bolumleri', 'sayim_barkod_okumalari', 'sayim_duzeltmeleri', 'sayim_okuma_yanitlari',
  'sayim_cihazlari', 'sayim_kontrol_kayitlari', 'sayim_islem_gecmisi', 'sayim_baslangic_stoklari',
  'sayim_ikinci_sayimlar', 'sayim_ikinci_sayim_okumalari'
];

function ac(dbYolu) {
  const cikti = execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
  return JSON.parse(cikti.trim().split('\n').pop());
}

const sutunlar = (vt, tablo) => vt.prepare(`PRAGMA table_info(${tablo})`).all().map((r) => r.name);

test('sürüm 17 açılışta stok anlık görüntüsü tablosunu kurar ve eski sayımı korur', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kk-stok-');
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`DROP TABLE sayim_baslangic_stoklari;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur, aciklama) VALUES (1, 1, 'karekod', 'Deneme Sayım 1');
        PRAGMA user_version = 17;`);
    } finally { vt.close(); }
    assert.ok(ac(dbYolu).v >= 18);
    const yeni = new DatabaseSync(dbYolu);
    try {
      assert.equal(yeni.prepare("SELECT COUNT(*) AS n FROM sayimlar WHERE aciklama = 'Deneme Sayım 1'").get().n, 1);
      assert.deepEqual(sutunlar(yeni, 'sayim_baslangic_stoklari'), ['sayim_id', 'ilac_id', 'stok']);
    } finally { yeni.close(); }
  } finally { temizle(); }
});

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
        DROP TABLE IF EXISTS sayim_islem_gecmisi;
        DROP TABLE IF EXISTS sayim_kontrol_kayitlari;
        DROP TABLE IF EXISTS sayim_cihazlari;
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

test('sürüm 12 açılışta P0-6/7 şemasına (sürüm 13) geçer, eski rafı korur ve onaylı silme korumasını kurar', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kk-p067-');
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`PRAGMA foreign_keys = OFF;
        DROP TRIGGER IF EXISTS trg_sayim_onayli_silinmez;
        DROP TRIGGER IF EXISTS trg_sayim_islem_gecmisi_degismez;
        DROP TABLE IF EXISTS sayim_islem_gecmisi;
        DROP TABLE IF EXISTS sayim_kontrol_kayitlari;
        DROP TABLE IF EXISTS sayim_cihazlari;
        CREATE TABLE sayim_bolumleri_v12 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
          istemci_id TEXT NOT NULL,
          ad TEXT NOT NULL,
          durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'duraklatildi', 'bitti')),
          kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
          baslangic TEXT NOT NULL DEFAULT (datetime('now')),
          guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
          paket_surumu INTEGER,
          UNIQUE (sayim_id, istemci_id)
        );
        DROP TABLE sayim_bolumleri;
        ALTER TABLE sayim_bolumleri_v12 RENAME TO sayim_bolumleri;
        ALTER TABLE sayimlar DROP COLUMN surum;
        ALTER TABLE sayim_kalemleri DROP COLUMN yeniden_sayim;
        ALTER TABLE sayim_kalemleri DROP COLUMN yeniden_sayim_nedeni;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur) VALUES (1, 1, 'karekod');
        INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum) VALUES (last_insert_rowid(), 'eski-raf-12', 'Eski Raf 12', 'acik');
        PRAGMA user_version = 12;`);
    } finally {
      vt.close();
    }
    assert.ok(ac(dbYolu).v >= 13);
    const yeni = new DatabaseSync(dbYolu);
    try {
      assert.equal(yeni.prepare("SELECT ad FROM sayim_bolumleri WHERE istemci_id = 'eski-raf-12'").get().ad, 'Eski Raf 12');
      assert.ok(sutunlar(yeni, 'sayimlar').includes('surum'));
      assert.ok(sutunlar(yeni, 'sayim_kalemleri').includes('yeniden_sayim'));
      assert.ok(sutunlar(yeni, 'sayim_bolumleri').includes('atanmis'));
      assert.ok(sutunlar(yeni, 'sayim_bolumleri').includes('cevrimdisi_taslak'));
      const sayimId = yeni.prepare('SELECT MAX(id) AS id FROM sayimlar').get().id;
      yeni.prepare("INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum, atanmis) VALUES (?, 'atanmis-raf-1', 'Atanan Raf', 'atanmis', 1)").run(sayimId);
      yeni.prepare("UPDATE sayimlar SET durum = 'tamamlandi' WHERE id = ?").run(sayimId);
      assert.throws(() => yeni.prepare('DELETE FROM sayimlar WHERE id = ?').run(sayimId), /Onaylanmış sayım kaydı silinemez/);
    } finally {
      yeni.close();
    }
  } finally {
    temizle();
  }
});

test('sürüm 13 açılışta çoklu cihaz ve canlı takip sütunlarını ekler', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kk-coklu-');
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`ALTER TABLE sayim_cihazlari DROP COLUMN bekleyen_sayisi;
        ALTER TABLE sayim_cihazlari DROP COLUMN gonderim_durumu;
        ALTER TABLE sayim_cihazlari DROP COLUMN son_senkron_zamani;
        ALTER TABLE sayim_cihazlari DROP COLUMN aktif_bolum_id;
        ALTER TABLE sayim_cihazlari DROP COLUMN son_hata;
        ALTER TABLE sayim_bolumleri DROP COLUMN bekleyen_sayisi;
        ALTER TABLE sayim_bolumleri DROP COLUMN son_senkron_zamani;
        PRAGMA user_version = 13;`);
    } finally {
      vt.close();
    }
    assert.ok(ac(dbYolu).v >= 14);
    const yeni = new DatabaseSync(dbYolu);
    try {
      for (const s of ['bekleyen_sayisi', 'gonderim_durumu', 'son_senkron_zamani', 'aktif_bolum_id', 'son_hata']) {
        assert.ok(sutunlar(yeni, 'sayim_cihazlari').includes(s), s);
      }
      for (const s of ['bekleyen_sayisi', 'son_senkron_zamani']) {
        assert.ok(sutunlar(yeni, 'sayim_bolumleri').includes(s), s);
      }
    } finally {
      yeni.close();
    }
  } finally {
    temizle();
  }
});

test('sürüm 14 açılışta raf etiketi kataloğunu ve isteğe bağlı bölüm bağlantısını ekler', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-raf-etiketi-');
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`ALTER TABLE sayim_bolumleri DROP COLUMN raf_etiketi_id;
        DROP TABLE raf_etiketleri;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur) VALUES (1, 1, 'karekod');
        INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad) VALUES (last_insert_rowid(), 'deneme-raf-v14', 'Deneme Raf');
        PRAGMA user_version = 14;`);
    } finally {
      vt.close();
    }
    assert.ok(ac(dbYolu).v >= 15);
    const yeni = new DatabaseSync(dbYolu);
    try {
      assert.deepEqual(yeni.prepare('SELECT * FROM raf_etiketleri').all(), []);
      assert.equal(yeni.prepare("SELECT raf_etiketi_id FROM sayim_bolumleri WHERE istemci_id = 'deneme-raf-v14'").get().raf_etiketi_id, null);
    } finally {
      yeni.close();
    }
  } finally {
    temizle();
  }
});

test('sürüm 15 açılışta ikinci sayım tablolarını ve dizinlerini kurar, eski verileri korur', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-ikinci-sayim-');
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`PRAGMA foreign_keys = OFF;
        DROP TABLE IF EXISTS sayim_ikinci_sayim_okumalari;
        DROP TABLE IF EXISTS sayim_ikinci_sayimlar;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur) VALUES (1, 1, 'karekod');
        INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan) VALUES (last_insert_rowid(), 1, 5);
        PRAGMA user_version = 15;`);
    } finally {
      vt.close();
    }
    assert.ok(ac(dbYolu).v >= 16);
    const yeni = new DatabaseSync(dbYolu);
    try {
      const tablolar = yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
      assert.ok(tablolar.includes('sayim_ikinci_sayimlar'));
      assert.ok(tablolar.includes('sayim_ikinci_sayim_okumalari'));
      const dizinler = yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
      assert.ok(dizinler.includes('idx_sayim_ikinci_okuma_seri'));
      assert.equal(yeni.prepare('SELECT sayilan FROM sayim_kalemleri WHERE ilac_id = 1 ORDER BY id DESC LIMIT 1').get().sayilan, 5);
    } finally {
      yeni.close();
    }
  } finally {
    temizle();
  }
});

test('sürüm 18 açılışta normalleştirilmiş GTIN+seri ve okuma kimliği tekil dizinlerini kurar, eski veriyi temizler', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-kk-p02-');
  try {
    ac(dbYolu);
    let sayimId;
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`
        DROP INDEX IF EXISTS uq_sayim_karekodlari_norm_gtin_seri;
        DROP INDEX IF EXISTS uq_sayim_karekodlari_okuma;
        INSERT INTO sayimlar (sube_id, kullanici_id, tur, aciklama) VALUES (1, 1, 'karekod', 'Deneme P0-2 Göç');
      `);
      sayimId = vt.prepare('SELECT last_insert_rowid() AS id').get().id;
      vt.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, skt, ilac_id, okuma_id)
        VALUES (?, '08699504010012', 'GOC-S1', '2029-12-31', NULL, 'goc-okuma-01')`).run(sayimId);
      vt.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, skt, ilac_id, okuma_id)
        VALUES (?, '8699504010012', 'GOC-S1', '2029-12-31', 1, 'goc-okuma-02')`).run(sayimId);
      vt.exec('PRAGMA user_version = 18;');
    } finally {
      vt.close();
    }
    assert.ok(ac(dbYolu).v >= 19);
    const yeni = new DatabaseSync(dbYolu);
    try {
      const dizinler = yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
      assert.ok(dizinler.includes('uq_sayim_karekodlari_norm_gtin_seri'));
      assert.ok(dizinler.includes('uq_sayim_karekodlari_okuma'));
      const kalan = yeni.prepare('SELECT gtin, ilac_id FROM sayim_karekodlari WHERE sayim_id = ?').all(sayimId);
      assert.equal(kalan.length, 1);
      assert.equal(kalan[0].gtin, '8699504010012');
      assert.equal(kalan[0].ilac_id, 1);
      // Başında sıfır olan GTIN ile aynı seri veritabanı düzeyinde reddedilir
      const ekle = yeni.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, okuma_id)
        VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`);
      assert.equal(ekle.run(sayimId, '08699504010012', 'GOC-S1', 'goc-okuma-03').changes, 0);
      // Aynı okuma kimliği farklı seriyle de ikinci kez eklenemez
      assert.equal(ekle.run(sayimId, '8699504010012', 'GOC-S2', 'goc-okuma-02').changes, 0);
      // Farklı seri yeni kimlikle eklenebilir
      assert.equal(ekle.run(sayimId, '8699504010012', 'GOC-S2', 'goc-okuma-04').changes, 1);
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
  assert.ok(liste.indexOf("'raf_etiketleri'") < liste.indexOf("'sayim_bolumleri'"));
  assert.ok(liste.indexOf("'sayim_bolumleri'") < liste.indexOf("'sayim_karekodlari'"), 'bölümler okumalardan önce geri yüklenir');
  assert.ok(liste.indexOf("'sayim_bolumleri'") < liste.indexOf("'sayim_okuma_yanitlari'"));
});
