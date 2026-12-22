// SGK reçete grubu eczacının seçimiyle: kalıcı seçim, otomatiğe dönüş, Medula listesinden öneri, kapalı/kilitli dönem ve şube sınırı.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const { db, SEMA_SURUMU } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const S = require('../server/sgkAlacak');
const R = require('../server/sgkAlacakRapor');
const yedek = require('../server/yedek');
const { kilitAyarla } = require('../server/donemKilidi');

const bugun = yerelGun();
const DONEM = bugun.slice(0, 7);
const U = '/api/sgk-alacak';
let sunucu;
let admin;
let eczaci;
let kasiyer;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  for (const [no, tutar] of [['GRP1', 100], ['GRP2', 40]]) {
    const satis = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, recete_no) VALUES (1, ?, ?, 'sgk', ?)").run(tutar, tutar, no).lastInsertRowid);
    db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, ?, 1, ?, 1, ?)').run(satis, 'PAROL 500 MG', tutar, tutar);
    db.prepare('INSERT INTO medula_receteler (sube_id, recete_no, alim_tarihi, toplam, odenecek, satis_id) VALUES (1, ?, ?, ?, ?, ?)').run(no, bugun, tutar, tutar, satis);
  }
});
test.after(() => sunucu.kapat());

const sec = (nolar, grup, istemci = eczaci, ek = '') => istemci.put(`${U}/receteler/${DONEM}/grup${ek}`, { recete_nolar: nolar, grup });
const liste = async () => (await eczaci.get(`${U}/receteler/${DONEM}`)).data;
const satir = async (no) => (await liste()).receteler.find((r) => r.recete_no === no);

test('seçilen grup listede, ana sayfada, dökümde, taslakta ve karşılaştırmada kullanılır; otomatiğe döner', async () => {
  assert.deepEqual([(await satir('GRP1')).grup, (await satir('GRP1')).elle], ['B', false]);
  const r = await sec(['GRP1'], 'C');
  assert.equal(r.status, 200);
  assert.equal(r.data.degisen, 1);
  const g = await satir('GRP1');
  assert.deepEqual([g.grup, g.elle, g.otomatik_grup], ['C', true, 'B']);

  let ana = (await eczaci.get('/api/satislar/sgk-gruplari')).data.bugun;
  assert.deepEqual([ana.B, ana.C, ana.toplam], [{ adet: 1, tutar: 40 }, { adet: 1, tutar: 100 }, { adet: 2, tutar: 140 }]);
  assert.deepEqual(R.dokum(1, DONEM).gruplar.map((x) => [x.grup, x.beklenen_kurus]), [['B', 4000], ['C', 10000]]);
  assert.deepEqual(R.taslakOnizle(1, DONEM).gruplar.map((x) => [x.grup, x.odenecek_kurus]).sort(), [['B', 4000], ['C', 10000]]);
  assert.equal(R.receteKarsilastir(1, DONEM, 'C').eczam.odenecek_kurus, 10000);

  // Birden çoğu birlikte; A, B, C dışındaki grup ana sayfada adıyla ayrı görünür
  assert.equal((await sec(['GRP1', 'GRP2'], 'kan')).data.degisen, 2);
  ana = (await eczaci.get('/api/satislar/sgk-gruplari')).data.bugun;
  assert.equal(ana.C, null);
  assert.deepEqual(ana.diger, [{ kod: 'kan', ad: 'Kan ürünü', adet: 2, tutar: 140 }]);
  assert.equal((await admin.put(U + '/ayar', { gruplar: [{ kod: 'A', ad: 'A' }, { kod: 'B', ad: 'B' }] })).status, 409, 'seçili grubu olan ayar silinemez');

  assert.equal((await sec(['GRP1', 'GRP2'], null)).status, 200);
  assert.deepEqual([(await satir('GRP1')).grup, (await satir('GRP1')).elle], ['B', false]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sgk_recete_gruplari').get().n, 0);
  ana = (await eczaci.get('/api/satislar/sgk-gruplari')).data.bugun;
  assert.deepEqual([ana.B, ana.C, ana.diger], [{ adet: 2, tutar: 140 }, null, undefined]);
});

test('Medula fatura listesi başka grup gösteriyorsa önerilir, kendiliğinden uygulanmaz', async () => {
  const fatura = (grup) => S.faturaEkle(1, null, { donem: DONEM, grup, tur: 'ana', odenecek: 100 });
  const c = fatura('C');
  const ekle = (f) => db.prepare("INSERT INTO sgk_fatura_receteleri (sube_id, fatura_id, recete_no) VALUES (1, ?, 'GRP1')").run(f);
  ekle(c);
  let g = await satir('GRP1');
  assert.equal(g.grup, 'B');
  assert.deepEqual([g.oneri.grup, g.oneri.grup_adi], ['C', 'C grubu']);
  assert.equal((await satir('GRP2')).oneri, null);
  await sec(['GRP1'], 'C');
  assert.equal((await satir('GRP1')).oneri, null, 'kabul edilen öneri kalkar');
  await sec(['GRP1'], null);
  ekle(fatura('A'));
  assert.equal((await satir('GRP1')).oneri, null, 'iki ayrı grupta görünen reçete için öneri yapılmaz');
  db.exec('DELETE FROM sgk_fatura_receteleri; DELETE FROM sgk_fatura_gecmisi; DELETE FROM sgk_faturalari');
});

test('geçersiz istek, yabancı reçete, yetki ve başka şube reddedilir', async () => {
  for (const [nolar, grup] of [[[], 'C'], ['GRP1', 'C'], [['GRP1'], 'yok'], [['GRP1'], undefined], [[5], 'C'], [['GRP1'], '']]) {
    assert.equal((await sec(nolar, grup)).status, 400, JSON.stringify([nolar, grup]));
  }
  assert.equal((await sec(['GRP1', 'BASKA'], 'C')).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sgk_recete_gruplari').get().n, 0, 'yarım kayıt kalmaz');
  assert.equal((await sec(['GRP1'], 'C', kasiyer)).status, 403);
  const ikinci = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('İkinci')").run().lastInsertRowid);
  assert.equal((await sec(['GRP1'], 'C', eczaci, `?sube_id=${ikinci}`)).status, 404);
  assert.equal((await sec(['GRP1'], 'C', admin, `?sube_id=${ikinci}`)).status, 404, 'reçete o şubede yok');
});

test('kilitli tarih ve kapalı SGK döneminde grup değişmez', async () => {
  db.prepare('UPDATE medula_receteler SET alim_tarihi = ? WHERE recete_no = ?').run(yerelGun(-1), 'GRP2');
  const donem = yerelGun(-1).slice(0, 7);
  kilitAyarla(yerelGun(-1));
  try {
    const r = await eczaci.put(`${U}/receteler/${donem}/grup`, { recete_nolar: ['GRP2'], grup: 'C' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /kilitli/);
  } finally {
    kilitAyarla(null);
    db.prepare('UPDATE medula_receteler SET alim_tarihi = ? WHERE recete_no = ?').run(bugun, 'GRP2');
  }
  assert.equal((await sec(['GRP2'], 'C')).status, 200);
  assert.equal((await eczaci.post(`/api/sgk-donem/${DONEM}/kapat`, { zorla: true, gerekce: 'test' })).status, 200);
  for (const grup of ['A', null]) {
    const r = await sec(['GRP2'], grup);
    assert.equal(r.status, 409);
    assert.match(r.data.error, /kapalı/);
  }
  assert.equal((await liste()).kapali, true);
  assert.equal((await satir('GRP2')).grup, 'C', 'kapalı dönemde seçim kullanılmaya devam eder');
  R.taslakOlustur(1, null, DONEM);
  assert.equal(db.prepare("SELECT odenecek_kurus AS k FROM sgk_faturalari WHERE grup = 'C'").get().k, 4000);
  db.exec("DELETE FROM sgk_fatura_gecmisi; DELETE FROM sgk_faturalari; UPDATE medula_receteler SET donem_id = NULL; DELETE FROM sgk_donemleri");
});

test('grup seçimi JSON yedeğe girer ve geri yüklenir', async () => {
  await sec(['GRP1'], 'C');
  const tablolar = Object.fromEntries(yedek.TABLO_SIRASI.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()]));
  assert.equal(tablolar.sgk_recete_gruplari.length, 2);
  await sec(['GRP1', 'GRP2'], null);
  yedek.geriYukle(tablolar);
  assert.deepEqual(db.prepare('SELECT recete_no, grup FROM sgk_recete_gruplari ORDER BY recete_no').all().map((x) => ({ ...x })),
    [{ recete_no: 'GRP1', grup: 'C' }, { recete_no: 'GRP2', grup: 'C' }]);
});

test('sürüm 29 veritabanı yükseltilince boş kurulumla aynı şema oluşur', () => {
  assert.ok(SEMA_SURUMU >= 30);
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-grup-sema-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const oku = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      return { surum: vt.prepare('PRAGMA user_version').get().user_version,
        sema: vt.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_stat%' ORDER BY type, name").all().map((r) => ({ ...r })) };
    } finally { vt.close(); }
  };
  try {
    ac();
    const bos = oku();
    const vt = new DatabaseSync(dbYolu);
    try { vt.exec('DROP TABLE sgk_recete_gruplari; PRAGMA user_version = 29'); } finally { vt.close(); }
    ac();
    assert.deepEqual(oku(), bos);
  } finally { temizle(); }
});
