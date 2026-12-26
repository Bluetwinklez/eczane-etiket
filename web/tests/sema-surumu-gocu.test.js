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
