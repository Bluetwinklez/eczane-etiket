const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-bos-'));
process.env.ECZANEM_YEDEK_DIZINI = path.join(gecici, 'yedekler');

let sunucu;
let admin;
let eczaci;
let db;
let incele;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  ({ db } = require('../server/db'));
  ({ incele } = require('../server/ornekKaldir'));
});
after(async () => {
  await sunucu.kapat();
  fs.rmSync(gecici, { recursive: true, force: true });
});

const SAYIM = `const { db } = require('./server/db');
  const n = (t) => db.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n;
  process.stdout.write(JSON.stringify(Object.fromEntries(['subeler', 'kullanicilar', 'ilaclar', 'ilac_stok', 'musteriler', 'tedarikciler', 'urun_rehberi'].map((t) => [t, n(t)]))));`;

function ac(dosya, ornek, once = '') {
  const env = { ...process.env, ECZANEM_DB_PATH: dosya, ECZAM_ORNEK_VERI: ornek };
  delete env.ECZAM_DEMO;
  const r = spawnSync(process.execPath, ['-e', once ? `${once};${SAYIM}` : SAYIM], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('örnek veri anahtarı: sihirbaz kurulumu ve başlatıcı boş açar; demo, geliştirme ve test örnekli', () => {
  const { ornekVeriIstenirMi } = require('../server/ornekVeri');
  const yok = () => null;
  const sihirbaz = () => ({ kurulum: 'sihirbaz' });
  assert.equal(ornekVeriIstenirMi({}, yok), true);
  assert.equal(ornekVeriIstenirMi({}, sihirbaz), false);
  assert.equal(ornekVeriIstenirMi({ ECZAM_ORNEK_VERI: '0' }, yok), false);
  assert.equal(ornekVeriIstenirMi({ ECZAM_ORNEK_VERI: '1' }, sihirbaz), true);
  assert.equal(ornekVeriIstenirMi({ ECZAM_DEMO: '1', ECZAM_ORNEK_VERI: '0' }, sihirbaz), true);
  const bat = fs.readFileSync(path.join(__dirname, '..', '..', 'kurulum', 'eczam-sunucu.bat'), 'utf8');
  assert.match(bat, /if not defined ECZAM_ORNEK_VERI set "ECZAM_ORNEK_VERI=0"/);
});

test('gerçek kurulum tek boş şube ve varsayılan kullanıcılarla açılır, sonraki açılışlarda da bir şey eklenmez', () => {
  const dosya = path.join(gecici, 'gercek.db');
  const bos = { subeler: 1, kullanicilar: 3, ilaclar: 0, ilac_stok: 0, musteriler: 0, tedarikciler: 0, urun_rehberi: 0 };
  assert.deepEqual(ac(dosya, '0'), bos);
  assert.deepEqual(ac(dosya, '0'), bos);
});

test('var olan veritabanı hiçbir şey kazanmaz ve kaybetmez', () => {
  const dosya = path.join(gecici, 'eski.db');
  const ilk = ac(dosya, '1');
  assert.equal(ilk.subeler, 2);
  assert.equal(ilk.ilaclar, 16);
  assert.deepEqual(ac(dosya, '0'), ilk);
  // Depoları olmayan eski kuruluma da örnek depo eklenmez
  const silinmis = ac(dosya, '0', "require('./server/db').db.prepare('DELETE FROM tedarikciler').run()");
  assert.equal(silinmis.tedarikciler, 0);
  assert.equal(ac(dosya, '0').tedarikciler, 0);
});

// Degisikligi geri alinan bir islem icinde yapip inceleme sonucuna bakar
function dene(degisiklik, kontrol, subeId = 1) {
  db.exec('BEGIN');
  try {
    degisiklik();
    kontrol(incele(subeId));
  } finally {
    db.exec('ROLLBACK');
  }
}
const calistir = (sql, ...p) => () => db.prepare(sql).run(...p);
const silinirMi = (sonuc, grup, id) => sonuc.silinecek[grup].some((k) => k.id === id);

test('dokunulmamış örneklerin hepsi listelenir; kullanılan şube kalır', () => {
  const s = incele(1);
  assert.deepEqual(s.sayilar, { urunler: 16, musteriler: 2, tedarikciler: 2, subeler: 1 });
  assert.match(s.kalan.find((k) => k.ad === 'Merkez Eczane').neden, /kullandığınız şube/);
});

test('boş kalan örnek şube yalnız kullanıcının şubesi değilse silinir', () => {
  assert.deepEqual(incele(1).silinecek.subeler.map((x) => x.id), [2]);
  dene(calistir("UPDATE kullanicilar SET sube_id = 2 WHERE id = 3"), (s) => assert.ok(!silinirMi(s, 'subeler', 2)));
  dene(calistir('UPDATE ilac_stok SET stok = 61 WHERE ilac_id = 1 AND sube_id = 2'), (s) => assert.ok(!silinirMi(s, 'subeler', 2)));
  dene(calistir("UPDATE kullanicilar SET sube_id = 1"), (s) => assert.ok(!silinirMi(s, 'subeler', 2)), 2);
  dene(calistir("UPDATE subeler SET adres = 'Yeni Cad. 1' WHERE id = 2"), (s) => assert.ok(!silinirMi(s, 'subeler', 2)));
  dene(() => {
    db.prepare('UPDATE kullanicilar SET sube_id = 1').run();
    db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('deneme:2', 'x')").run();
  }, (s) => assert.ok(!silinirMi(s, 'subeler', 2)));
});

test('herhangi bir alanı değiştirilmiş kayıt silinmez', () => {
  const alanlar = {
    ilaclar: ['urunler', ["ad = ad || ' x'", "kategori = 'Diğer'", "uretici = 'X'", 'receteli = 1', 'kritik_stok = 99', 'alis_fiyati = 16', 'satis_fiyati = 25', "skt = '2031-01-01'", "raf_konumu = 'Z9'", 'hizli_tus = 0', "etken_madde = 'x'", 'min_yas = 1', 'kutu_gun = 5', 'gorsel_surum = 1', "recete_turu = 'kirmizi'", 'skt = NULL']],
    musteriler: ['musteriler', ["telefon = '05000000000'", "adres = 'Gerçek adres'", "saglik_notu = 'alerji'", 'veresiye_limiti = 100', "dogum_tarihi = '1980-01-01'", 'ileti_izni = 1', "acik_riza_tarihi = '2026-01-01'", "ad_soyad = 'Ahmet Yılmaz (baba)'", 'email = NULL']],
    tedarikciler: ['tedarikciler', ["telefon = '0'", "yetkili = 'Ali'", 'vade_gun = 45', "vergi_no = '1234567890'", "email = 'a@b.c'", "firma_adi = 'Gerçek Depo'"]]
  };
  for (const [tablo, [grup, degisiklikler]] of Object.entries(alanlar)) {
    for (const d of degisiklikler) dene(calistir(`UPDATE ${tablo} SET ${d} WHERE id = 1`), (s) => assert.ok(!silinirMi(s, grup, 1), `${tablo}: ${d}`));
  }
  dene(calistir('UPDATE ilac_stok SET stok = stok - 1 WHERE ilac_id = 1 AND sube_id = 1'), (s) => assert.ok(!silinirMi(s, 'urunler', 1)));
  dene(calistir("UPDATE urun_rehberi SET kaynak = 'eczaci'"), (s) => assert.equal(s.sayilar.urunler, 13));
});

test('şemadaki her bağlantı (satış, fatura, borç, reçete, sayım...) kaydı korur', () => {
  const HEDEF = { ilaclar: ['urunler', 1], musteriler: ['musteriler', 1], tedarikciler: ['tedarikciler', 1], subeler: ['subeler', 2] };
  const tablolar = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'ilac_arama%'").all();
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON');
  let denenen = 0;
  try {
    for (const { name } of tablolar) {
      if (['ilac_stok', 'urun_rehberi'].includes(name) || /^alis_rapor_|^fatura_bildirimleri$|^katalog_/.test(name)) continue;
      const sutunlar = db.prepare(`PRAGMA table_info("${name}")`).all();
      for (const f of db.prepare(`PRAGMA foreign_key_list("${name}")`).all()) {
        if (!HEDEF[f.table] || name === f.table) continue;
        const [grup, id] = HEDEF[f.table];
        const zorunlu = sutunlar.filter((s) => s.name !== f.from && (s.notnull && s.dflt_value === null));
        const adlar = [f.from, ...zorunlu.map((s) => s.name)];
        dene(() => {
          if (grup === 'subeler') db.prepare('UPDATE kullanicilar SET sube_id = 1').run();
          db.prepare(`INSERT INTO "${name}" (${adlar.map((a) => `"${a}"`).join(', ')}) VALUES (${adlar.map(() => '?').join(', ')})`)
            .run(id, ...zorunlu.map((s) => (/INT|REAL|NUM/i.test(s.type) ? 987654 : `x${s.name}`)));
        }, (s) => assert.ok(!silinirMi(s, grup, id), `${name}.${f.from} -> ${f.table}`));
        denenen++;
      }
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA ignore_check_constraints = OFF');
  }
  assert.ok(denenen > 100, `${denenen} bağlantı denendi`);
});

test('kimliksiz bağlantılar (TC, ad, barkod, sepet JSON) da kaydı korur', () => {
  dene(calistir("INSERT INTO satislar (sube_id, toplam_tutar, hasta_tc) VALUES (1, 1, '12345678901')"), (s) => assert.ok(!silinirMi(s, 'musteriler', 1)));
  dene(calistir("INSERT INTO istekler (sube_id, urun_adi, musteri_adi) VALUES (1, 'x', 'Ahmet Yılmaz')"), (s) => assert.ok(!silinirMi(s, 'musteriler', 1)));
  dene(calistir("INSERT INTO faturalar (sube_id, tedarikci_ad, kaynak) VALUES (1, 'Hedef İlaç Dağıtım', 'elle')"), (s) => assert.ok(!silinirMi(s, 'tedarikciler', 1)));
  dene(calistir("INSERT INTO bekleyen_sepetler (sube_id, veri) VALUES (1, ?)", JSON.stringify({ musteri_id: 2, kalemler: [{ ilac_id: 3, adet: 1 }] })), (s) => {
    assert.ok(!silinirMi(s, 'musteriler', 2));
    assert.ok(!silinirMi(s, 'urunler', 3));
    assert.ok(silinirMi(s, 'urunler', 4));
  });
});

test('aynı adlı gerçek müşteri örnek sayılmaz', () => {
  dene(calistir("INSERT INTO musteriler (ad_soyad, telefon) VALUES ('Ahmet Yılmaz', '05320000000')"), (s) => {
    assert.equal(s.sayilar.musteriler, 2);
    assert.ok(!s.kalan.some((k) => k.tur === 'Müşteri'));
  });
});

test('kaldırma: yalnız yönetici, onayla, önce yedek alır, kullanılmışları bırakır, kayda geçer', async () => {
  assert.equal((await eczaci.get('/api/sistem/ornek-veri')).status, 403);
  assert.equal((await eczaci.post('/api/sistem/ornek-veri/kaldir', {})).status, 403);

  // Gerçek kullanım: ürün 1 satıldı, müşteri 1 veresiye aldı, gerçek bir ürün eklendi
  const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'veresiye', musteri_id: 1 });
  assert.equal(satis.status, 201, JSON.stringify(satis.data));
  const gercek = await admin.post('/api/ilaclar', { ad: 'Gerçek Ürün', barkod: '8690000000001', satis_fiyati: 10 });
  assert.equal(gercek.status, 201);

  const onizleme = (await admin.get('/api/sistem/ornek-veri')).data;
  assert.equal(onizleme.sayilar.urunler, 15);
  assert.equal(onizleme.sayilar.musteriler, 1);
  // Satılan ürünün ikinci şubede örnek stoğu durduğu için o şube de kalır
  assert.equal(onizleme.sayilar.subeler, 0);
  assert.match(onizleme.kalan.find((k) => k.ad === 'Parol 500mg 20 Tablet').neden, /değiştirilmiş|satış|stok/);
  assert.equal((await admin.post('/api/sistem/ornek-veri/kaldir', {})).status, 409);
  assert.equal((await admin.post('/api/sistem/ornek-veri/kaldir', { onay: 'eski' })).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilaclar').get().n, 17);

  const r = await admin.post('/api/sistem/ornek-veri/kaldir', { onay: onizleme.onay });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(fs.existsSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, r.data.yedek)));
  assert.deepEqual(db.prepare('SELECT ad FROM ilaclar ORDER BY id').all().map((x) => x.ad), ['Parol 500mg 20 Tablet', 'Gerçek Ürün']);
  assert.deepEqual(db.prepare('SELECT id FROM musteriler').all().map((x) => x.id), [1]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tedarikciler').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilac_stok s LEFT JOIN ilaclar i ON i.id = s.ilac_id WHERE i.id IS NULL').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM satis_kalemleri WHERE ilac_id = 1').get().n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE kaynak = 'ornek_veri'").get();
  assert.equal(JSON.parse(kayit.detay).urunler, 15);
  assert.equal((await admin.post('/api/sistem/ornek-veri/kaldir', { onay: onizleme.onay })).status, 409);
  assert.equal(db.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'ornek_veri_kaldirildi'").get().deger, '1');
});

test('300 MB üstü yedek için ne yapılacağı söylenir', () => {
  const yonlendirici = require('../server/routes/yedekleme');
  let yanit;
  const res = { status: (kod) => ({ json: (v) => { yanit = { kod, ...v }; } }) };
  yonlendirici.stack.at(-1).handle({ type: 'entity.too.large' }, {}, res, () => {});
  assert.equal(yanit.kod, 413);
  assert.match(yanit.error, /300 MB.*web\\data/);
});
