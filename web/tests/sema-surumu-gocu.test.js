const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const { bosDiskDbOlustur } = require('./hiz-fiksturu');

const WEB_KOK = path.join(__dirname, '..');
const BEKLENEN_TABLOLAR = ['alis_rapor_surumleri', 'alis_rapor_kuyrugu', 'tedarik_kampanyalari', 'tedarik_kampanya_urunleri'];

function ac(dbYolu) {
  const cikti = execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
  return JSON.parse(cikti.trim().split('\n').pop());
}

function nesneler(dbYolu) {
  const vt = new DatabaseSync(dbYolu);
  try {
    return {
      tablolar: vt.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
      tetikleyiciler: vt.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_alis_rapor_%'").all().map((r) => r.name)
    };
  } finally {
    vt.close();
  }
}

for (const eskiSurum of [2, 0]) {
  test(`user_version ${eskiSurum} olan eski veritabanı açılışta alış raporu tablo ve tetikleyicilerini kurar`, () => {
    const { dbYolu, temizle } = bosDiskDbOlustur('eczam-a09-sema-');
    try {
      const ilk = ac(dbYolu);
      assert.equal(ilk.v, ilk.hedef);
      assert.ok(ilk.hedef >= 3);
      const tam = nesneler(dbYolu);
      for (const tablo of BEKLENEN_TABLOLAR) assert.ok(tam.tablolar.includes(tablo), tablo);
      assert.ok(tam.tetikleyiciler.length >= 15, 'fatura, kalem, mal kabul, cari hareket ve gider tetikleyicileri');

      // Eski sürüm: tablolar ve tetikleyiciler yok, sürüm kaydı eski ya da hiç yok.
      const vt = new DatabaseSync(dbYolu);
      try {
        for (const { name } of vt.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_alis_rapor_%'").all()) vt.exec(`DROP TRIGGER ${name}`);
        vt.exec('DROP TABLE alis_rapor_kuyrugu; DROP TABLE alis_rapor_surumleri; PRAGMA user_version = ' + eskiSurum);
      } finally {
        vt.close();
      }
      const bos = nesneler(dbYolu);
      assert.equal(bos.tetikleyiciler.length, 0);
      assert.ok(!bos.tablolar.includes('alis_rapor_kuyrugu'));

      const son = ac(dbYolu);
      assert.equal(son.v, son.hedef);
      const yeni = nesneler(dbYolu);
      for (const tablo of BEKLENEN_TABLOLAR) assert.ok(yeni.tablolar.includes(tablo), tablo);
      assert.deepEqual([...yeni.tetikleyiciler].sort(), [...tam.tetikleyiciler].sort());
    } finally {
      temizle();
    }
  });
}

test('sürüm 26 veritabanının yükseltilmesi, boş kurulumla aynı şemayı verir ve ikinci açılış bir şey değiştirmez', () => {
  const { SGK_ALACAK_TABLOLARI } = require('../server/sgkAlacakSema');
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-sgk-sema-');
  const sema = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      return vt.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_stat%' ORDER BY type, name").all().map((r) => ({ ...r }));
    } finally { vt.close(); }
  };
  try {
    ac(dbYolu);
    const bosKurulum = sema();
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec('PRAGMA foreign_keys = OFF');
      for (const t of [...SGK_ALACAK_TABLOLARI].reverse()) vt.exec(`DROP TABLE ${t}`);
      vt.exec('PRAGMA user_version = 26');
    } finally { vt.close(); }
    assert.notDeepEqual(sema(), bosKurulum);
    const son = ac(dbYolu);
    assert.equal(son.v, son.hedef);
    assert.deepEqual(sema(), bosKurulum);
    ac(dbYolu);
    assert.deepEqual(sema(), bosKurulum);
  } finally { temizle(); }
});

test('sürüm 40 veritabanına asistan işlemleri tablosu (41) eklenir, kayıtlar kalır, ikinci açılış bir şey değiştirmez', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-asistan-sema-');
  const oku = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      return { sema: vt.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name").all().map((r) => ({ ...r })),
        kategori: vt.prepare("SELECT COUNT(*) n FROM ayarlar WHERE anahtar = 'deneme_goc'").get().n };
    } finally {
      vt.close();
    }
  };
  try {
    ac(dbYolu);
    const tam = oku();
    assert.ok(tam.sema.some((r) => r.name === 'asistan_islemleri'));
    const vt = new DatabaseSync(dbYolu);
    vt.exec("DROP TABLE asistan_islemleri; INSERT INTO ayarlar (anahtar, deger) VALUES ('deneme_goc', '1'); PRAGMA user_version = 40");
    vt.close();
    for (let i = 0; i < 2; i++) {
      const son = ac(dbYolu);
      assert.equal(son.v, son.hedef);
      assert.ok(son.v >= 41);
      assert.deepEqual(oku(), { ...tam, kategori: 1 });
    }
  } finally {
    temizle();
  }
});

test('sürüm 41 (1.14.147) veritabanına iadelerin nakit_iade sütunu (42) eklenir: hiçbir satır değişmez, eski iadeler nakit çıkışı sayılmaz', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-nakit-iade-sema-');
  const oku = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      const tablolar = vt.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name").all();
      return Object.fromEntries(tablolar.map(({ name }) => [name, vt.prepare(`SELECT * FROM "${name}"`).all().map((r) => ({ ...r }))]));
    } finally {
      vt.close();
    }
  };
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    vt.exec(`ALTER TABLE iadeler DROP COLUMN nakit_iade;
      INSERT INTO musteriler (id, ad_soyad) VALUES (901, 'Deneme Müşteri');
      INSERT INTO satislar (id, sube_id, kullanici_id, musteri_id, toplam_tutar, odeme_tipi, tarih) VALUES
        (901, 1, 1, 901, 100, 'veresiye', '2026-03-02 09:00:00'), (902, 1, 1, NULL, 50, 'nakit', '2026-03-02 09:05:00');
      INSERT INTO iadeler (id, satis_id, sube_id, toplam_tutar, odeme_tipi, tarih) VALUES
        (901, 901, 1, 40.35, 'veresiye', '2026-03-02 10:00:00'), (902, 902, 1, 20, 'nakit', '2026-03-02 10:05:00');
      INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, satis_id, odeme_tipi, tarih) VALUES
        (901, 1, 'borc', 100, 901, NULL, '2026-03-02 09:00:00'), (901, 1, 'tahsilat', 100, NULL, 'nakit', '2026-03-02 09:30:00'), (901, 1, 'iade', 40.35, 901, NULL, '2026-03-02 10:00:00');
      PRAGMA user_version = 41`);
    vt.close();
    const eski = oku();
    assert.ok(!('nakit_iade' in eski.iadeler[0]));
    for (let i = 0; i < 2; i++) {
      const son = ac(dbYolu);
      assert.equal(son.v, son.hedef);
      assert.ok(son.v >= 42);
      assert.deepEqual(oku(), { ...eski, iadeler: eski.iadeler.map((r) => ({ ...r, nakit_iade: 0 })) });
    }
    // Aynı günün kasası, muhasebesi ve müşteri bakiyesi 1.14.147'deki değerlerdir: nakit 50 - 20 + 100, veresiye 100 - 40,35
    const cikti = execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e',
      `const g = '2026-03-02'; const o = require('./server/routes/kasaKapanislari').gununOzeti(1, g); const m = require('./server/routes/muhasebe').kasaHesapla(1, g, g)[0];
       console.log(JSON.stringify([o.nakit, m.nakit, o.veresiye, m.veresiye, o.iade, o.veresiye_nakit_iade, require('./server/cari').musteriBakiyesi(901)])); process.exit(0);`
    ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(cikti.trim().split('\n').pop()), [130, 130, 59.65, 59.65, 60.35, 0, -40.35]);
  } finally {
    temizle();
  }
});

test('sürüm 43 (1.14.151) veritabanına plan dışı hareketler tablosu ve satista_receteli sütunu (44) eklenir: hiçbir satır değişmez', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-plan-puan-sema-');
  const oku = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      const tablolar = vt.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name").all();
      return Object.fromEntries(tablolar.map(({ name }) => [name, vt.prepare(`SELECT * FROM "${name}"`).all().map((r) => ({ ...r }))]));
    } finally {
      vt.close();
    }
  };
  try {
    ac(dbYolu);
    const vt = new DatabaseSync(dbYolu);
    // 902 numaralı plan 1.14.151'de kart birleştirilirken yeniden yazılmış: ödenmiş ilk taksiti silinmiş, başlangıcı ilerlemiş
    vt.exec(`DROP TABLE odeme_plani_disi_hareketler;
      ALTER TABLE satis_kalemleri DROP COLUMN satista_receteli;
      INSERT INTO ilaclar (id, ad, satis_fiyati) VALUES (9001, 'Deneme Krem', 10);
      INSERT INTO musteriler (id, ad_soyad) VALUES (901, 'Deneme Müşteri');
      INSERT INTO satislar (id, sube_id, kullanici_id, musteri_id, toplam_tutar, odeme_tipi, kazanilan_puan) VALUES (901, 1, 1, 901, 10, 'nakit', 10);
      INSERT INTO satis_kalemleri (id, satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (901, 901, 9001, 'Deneme Krem', 1, 10, 10);
      INSERT INTO cari_hareketler (id, musteri_id, sube_id, tip, tutar, odeme_tipi) VALUES
        (901, 901, 1, 'borc', 500, NULL), (902, 901, 1, 'tahsilat', 100, 'nakit'), (903, 901, 1, 'tahsilat', 80, 'nakit'), (904, 901, 1, 'tahsilat', 30, 'nakit');
      INSERT INTO odeme_planlari (id, musteri_id, toplam, taksit_sayisi, baslangic_hareket_id) VALUES (902, 901, 200, 3, 903);
      INSERT INTO odeme_plani_taksitleri (plan_id, sira, vade, tutar) VALUES (902, 2, '2099-01-01', 100), (902, 3, '2099-02-01', 100);
      PRAGMA user_version = 43`);
    vt.close();
    const eski = oku();
    for (let i = 0; i < 2; i++) {
      const son = ac(dbYolu);
      assert.equal(son.v, son.hedef);
      assert.ok(son.v >= 44);
      assert.deepEqual(oku(), { ...eski, odeme_plani_disi_hareketler: [], satis_kalemleri: eski.satis_kalemleri.map((r) => ({ ...r, satista_receteli: null })) });
    }
    const cikti = execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e',
      `const [p] = require('./server/odemePlani').musteriPlanlari(901); console.log(JSON.stringify([p.odenen, p.kalan, p.taksitler.map((t) => t.kalan)])); process.exit(0);`
    ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(cikti.trim().split('\n').pop()), [30, 170, [70, 100]], 'yeniden yazılmış plan eskisi gibi sürer');
  } finally {
    temizle();
  }
});
