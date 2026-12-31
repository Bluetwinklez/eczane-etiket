// Ciddi uyarı onayı sütunları (SEMA_SURUMU 45) eski veritabanına eklenir. Veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const { bosDiskDbOlustur } = require('./hiz-fiksturu');

const WEB_KOK = path.join(__dirname, '..');

function ac(dbYolu) {
  const cikti = execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
  return JSON.parse(cikti.trim().split('\n').pop());
}

test('sürüm 44 (1.14.154) veritabanına ciddi uyarı onayı sütunları (45) eklenir: satır sayıları ve eski satışlar değişmez', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-onay-sema-');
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
    vt.exec(`ALTER TABLE satislar DROP COLUMN etkilesim_onay_tarihi;
      ALTER TABLE satislar DROP COLUMN etkilesim_onaylayan_id;
      INSERT INTO ilaclar (id, ad, satis_fiyati) VALUES (9001, 'Deneme Krem', 10);
      INSERT INTO satislar (id, sube_id, kullanici_id, toplam_tutar, odeme_tipi) VALUES (901, 1, 1, 10, 'nakit');
      INSERT INTO satis_kalemleri (id, satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (901, 901, 9001, 'Deneme Krem', 1, 10, 10);
      PRAGMA user_version = 44`);
    vt.close();
    const eski = oku();
    assert.ok(!('etkilesim_onaylayan_id' in eski.satislar[0]));
    for (let i = 0; i < 2; i++) {
      const son = ac(dbYolu);
      assert.equal(son.v, son.hedef);
      assert.ok(son.v >= 45);
      assert.deepEqual(oku(), { ...eski, satislar: eski.satislar.map((r) => ({ ...r, etkilesim_onaylayan_id: null, etkilesim_onay_tarihi: null })) });
    }
  } finally {
    temizle();
  }
});
