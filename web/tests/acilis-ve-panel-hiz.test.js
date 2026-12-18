const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const { baseDb, db, SEMA_SURUMU } = require('../server/db');

const WEB_KOK = path.join(__dirname, '..');

test('guncel sema surumundeki veritabani tekrar acildiginda DDL ve toplu UPDATE calistirmaz', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-sema-hiz-');
  try {
    // 1. acilis: bos veritabani kurulur ve PRAGMA user_version SEMA_SURUMU olur.
    const ilk = execFileSync(process.execPath, [
      '--no-warnings=ExperimentalWarning',
      '-e',
      "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
    ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
    const ilkSonuc = JSON.parse(ilk.trim());
    assert.ok(SEMA_SURUMU >= 1);
    assert.equal(ilkSonuc.v, ilkSonuc.hedef);

    // 2. acilis: mevcut sema surumu ayni oldugundan CREATE TABLE / UPDATE ilaclar tekrar calismaz.
    const ikinci = execFileSync(process.execPath, [
      '--no-warnings=ExperimentalWarning',
      '-e',
      `const { DatabaseSync } = require('node:sqlite');
       let ddlSayisi = 0, updateSayisi = 0;
       const oExec = DatabaseSync.prototype.exec;
       const oPrep = DatabaseSync.prototype.prepare;
       DatabaseSync.prototype.exec = function (sql) {
         if (/CREATE\\s+(?:TABLE|INDEX|TRIGGER|VIEW)|ALTER\\s+TABLE/i.test(sql)) ddlSayisi++;
         return oExec.call(this, sql);
       };
       DatabaseSync.prototype.prepare = function (sql) {
         if (/^\\s*UPDATE\\s+ilaclar\\b/i.test(sql)) updateSayisi++;
         return oPrep.call(this, sql);
       };
       const { baseDb } = require('./server/db');
       console.log(JSON.stringify({ ddlSayisi, updateSayisi, degisim: baseDb.prepare('SELECT total_changes() AS n').get().n }));
       baseDb.close();`
    ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
    const ikinciSonuc = JSON.parse(ikinci.trim());
    assert.equal(ikinciSonuc.ddlSayisi, 0, 'Guncel DB tekrar acilista DDL calistirmamali');
    assert.equal(ikinciSonuc.updateSayisi, 0, 'Guncel DB tekrar acilista ilaclar UPDATE taramasi yapmamali');
    assert.equal(ikinciSonuc.degisim, 0, 'Guncel DB tekrar acilista gereksiz yazma yapmamali');

    // Eski surum benzetimi: user_version 0 yapilinca gocler yeniden calisir ve surumu gunceller.
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec("PRAGMA user_version = 0; DELETE FROM ayarlar WHERE anahtar = 'demo_metin_duzeltildi'; UPDATE ilaclar SET kategori = 'Agri Kesici' WHERE kategori = 'Ağrı Kesici';");
    } finally {
      vt.close();
    }
    const goc = execFileSync(process.execPath, [
      '--no-warnings=ExperimentalWarning',
      '-e',
      "const { baseDb } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, kalan: baseDb.prepare(\"SELECT COUNT(*) AS n FROM ilaclar WHERE kategori = 'Agri Kesici'\").get().n })); baseDb.close();"
    ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
    const gocSonuc = JSON.parse(goc.trim());
    assert.equal(gocSonuc.v, SEMA_SURUMU);
    assert.equal(gocSonuc.kalan, 0, 'Eski surumden gelen DB gocleri calistirmali');
  } finally {
    temizle();
  }
});

test('sunucu acilisinda agir AI ve e-posta SDK paketleri yuklenmez', () => {
  const cikti = execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning',
    '-e',
    `require('./server/app');
     const yuklu = (ad) => {
       try { return Boolean(require.cache[require.resolve(ad)]); } catch { return false; }
     };
     const faturaOku = require('./server/faturaOku');
     const acilis = {
       anthropic: yuklu('@anthropic-ai/sdk'),
       openai: yuklu('openai'),
       nodemailer: yuklu('nodemailer'),
       its: yuklu('./server/kamu/its'),
       medula: yuklu('./server/kamu/medula'),
       faturalar: yuklu('./server/routes/faturalar'),
       qrCozVar: typeof faturaOku.qrCoz === 'function'
     };
     require('./server/routes/asistan');
     console.log(JSON.stringify({ ...acilis, asistanSdk: yuklu('@anthropic-ai/sdk') || yuklu('openai') }));`
  ], { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: ':memory:', ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
  const sonuc = JSON.parse(cikti.trim());
  assert.equal(sonuc.faturalar, true);
  assert.equal(sonuc.qrCozVar, true);
  assert.equal(sonuc.anthropic, false, '@anthropic-ai/sdk acilista yuklenmemeli');
  assert.equal(sonuc.openai, false, 'openai acilista yuklenmemeli');
  assert.equal(sonuc.asistanSdk, false, 'asistan durum rotası sağlayıcı SDK’larını yüklememeli');
  assert.equal(sonuc.nodemailer, false, 'nodemailer acilista yuklenmemeli');
  assert.equal(sonuc.its, false, 'kamu/its acilista yuklenmemeli');
  assert.equal(sonuc.medula, false, 'kamu/medula acilista yuklenmemeli');
});

test('partileriEsitle eksik partileri tek toplu INSERT ile esitler', () => {
  const { partileriEsitle } = require('../server/partiler');
  const subeId = Number(baseDb.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Toplu Parti Subesi')").run().lastInsertRowid);
  const ilacIdler = [];
  const ilacEkle = baseDb.prepare("INSERT INTO ilaclar (ad, skt) VALUES (?, '2032-06-01')");
  const stokEkle = baseDb.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 5)');
  for (let i = 0; i < 5; i++) {
    const id = Number(ilacEkle.run(`Deneme Parti Toplu ${i}`).lastInsertRowid);
    ilacIdler.push(id);
    stokEkle.run(id, subeId);
  }
  let insertSayisi = 0;
  const origPrepare = baseDb.prepare.bind(baseDb);
  baseDb.prepare = function (sql) {
    const stmt = origPrepare(sql);
    if (/^\s*INSERT\s+INTO\s+ilac_partileri\b/i.test(sql)) {
      const origRun = stmt.run.bind(stmt);
      stmt.run = (...a) => {
        insertSayisi++;
        return origRun(...a);
      };
    }
    return stmt;
  };
  try {
    const adet = partileriEsitle();
    assert.equal(adet, 5);
    assert.equal(insertSayisi, 1, 'Eksik partiler satir satir degil tek INSERT...SELECT ile eklenmeli');
  } finally {
    baseDb.prepare = origPrepare;
    baseDb.prepare('DELETE FROM ilac_partileri WHERE sube_id = ?').run(subeId);
    baseDb.prepare('DELETE FROM ilac_stok WHERE sube_id = ?').run(subeId);
    baseDb.prepare(`DELETE FROM ilaclar WHERE id IN (${ilacIdler.join(',')})`).run();
    baseDb.prepare('DELETE FROM subeler WHERE id = ?').run(subeId);
  }
});

test('panel-ozet degisiklik yokken onbellekten doner, yeni satista aninda tazelenir', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const admin = await girisliIstemci(base, 'admin');

  // Ilk istek golge ozeti hesaplar ve onbellege alir
  const ilk = await admin.get('/api/satislar/panel-ozet');
  assert.equal(ilk.status, 200);

  // Ikinci istekte hic degisiklik yokken satis_ozet_* sorgulari tekrar calismamali
  let ozetSorgusu = 0;
  const origPrepare = baseDb.prepare.bind(baseDb);
  baseDb.prepare = function (sql) {
    if (/satis_ozet_(?:gun|urun|kategori)/i.test(sql)) ozetSorgusu++;
    return origPrepare(sql);
  };
  let ikinci;
  try {
    ikinci = await admin.get('/api/satislar/panel-ozet');
  } finally {
    baseDb.prepare = origPrepare;
  }
  assert.equal(ikinci.status, 200);
  assert.deepEqual(ikinci.data, ilk.data);
  assert.equal(ozetSorgusu, 0, 'Veri degismeden gelen ikinci panel-ozet istegi onbellekten donmeli');

  // Yeni satis yazilinca total_changes artar ve panel-ozet aninda guncel sonucu doner
  const ilac = db.prepare('SELECT id, satis_fiyati FROM ilaclar ORDER BY id LIMIT 1').get();
  const satisRes = await admin.post('/api/satislar', {
    kalemler: [{ ilac_id: ilac.id, adet: 1 }],
    odeme_tipi: 'nakit'
  });
  assert.equal(satisRes.status, 201);
  const ucuncu = await admin.get('/api/satislar/panel-ozet');
  assert.equal(ucuncu.status, 200);
  const oncekiBugun = ilk.data.gunluk.at(-1);
  const yeniBugun = ucuncu.data.gunluk.at(-1);
  assert.equal(yeniBugun.adet, oncekiBugun.adet + 1, 'Yeni satis sonrasi panel-ozet aninda guncellenmeli');
});
