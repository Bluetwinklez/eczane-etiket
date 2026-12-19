const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const crypto = require('node:crypto');
const { ANLIKSIZ_KUR, anligiOku, anlikNesneleri } = require('../server/semaAnligi');
const { VARSAYILAN_KULLANICILAR } = require('../server/ornekVeri');

const WEB_KOK = path.join(__dirname, '..');

function kur(dbYolu, anlik) {
  const betik = anlik ? "require('./server/db').baseDb.close()" : ANLIKSIZ_KUR;
  execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', betik], {
    cwd: WEB_KOK,
    env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3', ECZAM_DEMO: '' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
}

// Şema (her nesnenin SQL metni ve sütunları) ile bütün tabloların verisi; rastgele tuz/özet ve saatli damgalar maskelenir.
function dokum(dbYolu) {
  const vt = new DatabaseSync(dbYolu, { readOnly: true });
  try {
    const nesneler = vt.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_stat%' ORDER BY type, name").all()
      .map((s) => ({ ...s }));
    const tablolar = nesneler.filter((s) => s.type === 'table').map((s) => s.name);
    const sutunlar = Object.fromEntries(tablolar.map((t) => [t, vt.prepare(`PRAGMA table_xinfo("${t}")`).all().map((k) => ({ ...k }))]));
    const maskele = (deger) => typeof deger === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(deger) ? '<zaman>' : deger;
    const veri = {};
    for (const t of tablolar) {
      if (t === 'sqlite_sequence') {
        // seq 0 satırı (boş tablonun yeniden kurulmasından kalır) ile satırın hiç olmaması aynı sonraki kimliği verir.
        veri[t] = vt.prepare('SELECT name, seq FROM sqlite_sequence WHERE seq > 0 ORDER BY name').all().map((s) => ({ ...s }));
        continue;
      }
      veri[t] = vt.prepare(`SELECT * FROM "${t}"`).all().map((satir) => {
        const kopya = Object.fromEntries(Object.entries(satir).map(([k, v]) => [k, maskele(v)]));
        if (t === 'kullanicilar') kopya.sifre_hash = kopya.sifre_salt = '<rastgele>';
        if (t === 'ayarlar' && kopya.anahtar === 'katalog_seri') kopya.deger = '<rastgele>';
        return kopya;
      }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    }
    return { surum: vt.prepare('PRAGMA user_version').get().user_version, nesneler, sutunlar, veri };
  } finally {
    vt.close();
  }
}

test('şema anlığıyla sıfırdan kurulum, adım adım kurulumla aynı şemayı ve başlangıç verisini üretir', () => {
  const tam = bosDiskDbOlustur('eczam-anlik-tam-');
  const hizli = bosDiskDbOlustur('eczam-anlik-hizli-');
  try {
    kur(tam.dbYolu, false);
    kur(hizli.dbYolu, true);
    const beklenen = dokum(tam.dbYolu);
    const gercek = dokum(hizli.dbYolu);
    assert.deepEqual(gercek.nesneler, beklenen.nesneler);
    assert.deepEqual(gercek.sutunlar, beklenen.sutunlar);
    assert.deepEqual(gercek.veri, beklenen.veri);
    assert.equal(gercek.surum, beklenen.surum);

    // Varsayılan hesapların işçide önceden hesaplanan özetleri eşzamanlı scrypt ile birebir doğrulanır; tuzlar ayrı.
    const vt = new DatabaseSync(hizli.dbYolu, { readOnly: true });
    try {
      const hesaplar = vt.prepare('SELECT kullanici_adi, sifre_hash, sifre_salt, sifre_degistirilmeli FROM kullanicilar ORDER BY id').all();
      assert.deepEqual(hesaplar.map((h) => h.kullanici_adi), VARSAYILAN_KULLANICILAR.map((k) => k.kullaniciAdi));
      assert.equal(new Set(hesaplar.map((h) => h.sifre_salt)).size, hesaplar.length);
      for (const [i, h] of hesaplar.entries()) {
        assert.match(h.sifre_salt, /^[0-9a-f]{32}$/);
        assert.equal(h.sifre_degistirilmeli, 1);
        assert.equal(crypto.scryptSync(VARSAYILAN_KULLANICILAR[i].sifre, h.sifre_salt, 64).toString('hex'), h.sifre_hash);
      }
    } finally {
      vt.close();
    }
  } finally {
    tam.temizle();
    hizli.temizle();
  }
});

test('şema anlığı güncel: adım adım kurulumun son şemasıyla aynı (değilse: cd web && npm run sema-anligi)', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-anlik-guncel-');
  try {
    kur(dbYolu, false);
    const vt = new DatabaseSync(dbYolu, { readOnly: true });
    try {
      const anlik = anligiOku();
      assert.ok(anlik, 'server/semaAnligi.json okunabilmeli');
      assert.equal(anlik.semaSurumu, vt.prepare('PRAGMA user_version').get().user_version);
      assert.deepEqual(anlik.nesneler, anlikNesneleri(vt));
    } finally {
      vt.close();
    }
  } finally {
    temizle();
  }
});

test('önceden hesaplanan parola özeti bir kez kullanılır, sonraki çağrı yeni tuz alır', () => {
  const sifreOnHesap = require('../server/sifreOnHesap');
  sifreOnHesap.onHesapla(['deneme-parola-1', 'deneme-parola-2']);
  const ilk = sifreOnHesap.al('deneme-parola-1');
  assert.ok(ilk);
  assert.equal(crypto.scryptSync('deneme-parola-1', ilk.salt, 64).toString('hex'), ilk.hash);
  assert.equal(sifreOnHesap.al('deneme-parola-1'), null);
  const ikinci = sifreOnHesap.al('deneme-parola-2');
  assert.equal(crypto.scryptSync('deneme-parola-2', ikinci.salt, 64).toString('hex'), ikinci.hash);
  assert.equal(sifreOnHesap.al('listede-olmayan'), null);
});

test('nesnesi olan eski veritabanına anlık uygulanmaz', () => {
  const { bosVeritabaninaUygula } = require('../server/semaAnligi');
  const vt = new DatabaseSync(':memory:');
  try {
    vt.exec('CREATE TABLE eski (id INTEGER)');
    assert.equal(bosVeritabaninaUygula(vt), false);
    assert.equal(vt.prepare("SELECT COUNT(*) AS n FROM sqlite_schema").get().n, 1);
  } finally {
    vt.close();
  }
});
