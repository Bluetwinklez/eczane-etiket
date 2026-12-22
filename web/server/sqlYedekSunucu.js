// "SQL Server ile aç": doğrudan okunamayan yedeği (sıkıştırılmış, şifreli, sütun deposu, bilinmeyen sürüm)
// bu bilgisayardaki SQL Server'da YENİ ve rastgele adlı bir geçici veritabanına geri yükler, tabloları mevcut
// sqlListele/sqlAktar yoluyla okutur ve sonra yalnızca o veritabanını kaldırır.
// Kurallar:
//  - Ad her zaman burada üretilir (EczamGecici_ + 24 onaltılık hane); dışarıdan veritabanı adı alınmaz.
//  - REPLACE hiç kullanılmaz; her dosya yeni açılan klasöre taşınır (MOVE).
//  - Ad, RESTORE'dan önce ayarlara yazılır. Silme için ad hem desene hem bu kayda uymalıdır.
//  - SQL şifresi kaydedilmez; geçici veritabanı açıkken onu kaldırabilmek için yalnız bellekte durur.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { db, ayarOku, ayarYaz } = require('./db');

const AD_DESENI = /^EczamGecici_[0-9a-f]{24}$/;
const KLASOR_DESENI = /^EczamGeciciVT-[0-9a-f]{24}$/;
const KAYIT_ONEK = 'sql_gecici_vt:';
const YUKLEME_SN = 45 * 60;
const PAY = 512 * 1024 * 1024; // disk denetiminde boş kalması gereken yer
const EN_COK_ACIK = 3;

// ---- T-SQL metinleri: metin N'..' ile, ad [..] ile kaçırılır ----
const tMetin = (s) => {
  if (String(s).includes('\0')) throw new Error('Dosya adı geçersiz.');
  return `N'${String(s).replace(/'/g, "''")}'`;
};
const tAd = (s) => `[${String(s).replace(/]/g, ']]')}]`;
const diskler = (yollar) => yollar.map((y) => `DISK = ${tMetin(y)}`).join(', ');
function geciciAdDenetle(ad) {
  if (typeof ad !== 'string' || !AD_DESENI.test(ad)) throw new Error('Geçici veritabanı adı geçersiz.');
  return ad;
}
const T = {
  sunucu: () => "SELECT CONVERT(nvarchar(128), SERVERPROPERTY('ProductVersion')) AS surum, CASE WHEN IS_SRVROLEMEMBER('sysadmin') = 1 OR IS_SRVROLEMEMBER('dbcreator') = 1 OR HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE') = 1 THEN 1 ELSE 0 END AS yetki",
  etiket: (yol) => `RESTORE LABELONLY FROM ${diskler([yol])}`,
  baslik: (yollar) => `RESTORE HEADERONLY FROM ${diskler(yollar)}`,
  dosyalar: (yollar, sira) => `RESTORE FILELISTONLY FROM ${diskler(yollar)} WITH FILE = ${sira}`,
  yukle: (ad, yollar, sira, tasima) =>
    `RESTORE DATABASE ${tAd(geciciAdDenetle(ad))} FROM ${diskler(yollar)} WITH FILE = ${sira}, ${tasima.map(([m, h]) => `MOVE ${tMetin(m)} TO ${tMetin(h)}`).join(', ')}, RECOVERY`,
  varMi: (ad) => `SELECT COUNT(*) AS adet FROM sys.databases WHERE name = ${tMetin(geciciAdDenetle(ad))}`,
  tekKullanici: (ad) => `IF EXISTS (SELECT 1 FROM sys.databases WHERE name = ${tMetin(geciciAdDenetle(ad))} AND state = 0) ALTER DATABASE ${tAd(ad)} SET SINGLE_USER WITH ROLLBACK IMMEDIATE`,
  kaldir: (ad) => `IF DB_ID(${tMetin(geciciAdDenetle(ad))}) IS NOT NULL DROP DATABASE ${tAd(ad)}`
};

// Doğrudan okunabilen yedek almak için kullanıcıya verilen komut. Ortak Belgeler her Windows'ta vardır.
const okunurYedekTsql = (ad = 'VERITABANI_ADI') =>
  `BACKUP DATABASE ${tAd(ad)}\nTO DISK = N'C:\\Users\\Public\\Documents\\eczam-okunur.bak'\nWITH COPY_ONLY, INIT, NO_COMPRESSION;`;

// ---- Hatalar: SQL Server hata numarasından kod, koddan açıklama ----
const SURUM_ADI = { 9: '2005', 10: '2008', 11: '2012', 12: '2014', 13: '2016', 14: '2017', 15: '2019', 16: '2022', 17: '2025' };
const surumAdi = (n) => (SURUM_ADI[n] ? `SQL Server ${SURUM_ADI[n]}` : n ? `SQL Server iç sürüm ${n}` : 'daha yeni bir SQL Server');
const ACIKLAMA = {
  yetki: () => 'Bu Windows ya da SQL kullanıcısının veritabanı oluşturma yetkisi yok (dbcreator ya da sysadmin gerekir). Yetkili bir SQL kullanıcısıyla deneyin ya da Eczam\'ı yönetici hesabıyla çalıştırın.',
  kimlik: () => 'Kullanıcı adı ya da şifre yanlış.',
  sunucu_yok: () => 'SQL Server\'a bağlanılamadı. Servisin çalıştığını kontrol edip yeniden deneyin.',
  surum: (b) => `Yedek ${surumAdi(b.yedek)} ile alınmış; bu bilgisayardaki ${b.sunucu ? surumAdi(b.sunucu) : 'SQL Server'} bu yedeği açamıyor. Yedeği aynı ya da daha yeni sürümün kurulu olduğu bilgisayarda açın ya da orada aşağıdaki komutla okunabilir yedek alın.`,
  klasor: () => 'SQL Server yedeğin bulunduğu klasörü okuyamıyor. İzin verirseniz yedek, SQL Server\'ın okuyabildiği geçici bir klasöre kopyalanır ve iş bitince silinir.',
  sertifika: () => 'Bu yedek şifreli ve şifreyi açan sertifika bu SQL Server\'da yok. Sertifika olmadan bu yedeği kimse açamaz. Yedeği eski programın SQL Server\'ının çalıştığı bilgisayarda açın ya da orada sıkıştırmasız ve şifresiz bir tam yedek alın. Veritabanının kendisi şifreliyse (TDE) alınan yedek de şifreli olur; o durumda Eczam\'ı o bilgisayarda çalıştırıp veritabanını "SQL Server seç" bölümünden okuyun.',
  parca: () => 'Bu yedek birden çok dosyaya bölünmüş. Bütün parçaları birlikte seçip (ya da yükleyip) yeniden deneyin.',
  tam_yok: () => 'Bu dosyada tam yedek yok; fark, günlük ya da kısmi yedek tek başına açılamaz. Aynı veritabanının TAM yedeğini seçin.',
  disk: (b) => `Diskte yeterli yer yok. Geçici veritabanı için ${b.yer} yaklaşık ${gb(b.gerek)} GB gerekiyor, ${gb(b.bos)} GB boş. Yer açıp yeniden deneyin.`,
  disk_sunucu: () => 'SQL Server geçici veritabanı için diskte yeterli yer bulamadı. Yer açıp yeniden deneyin.',
  sinir: () => 'Veritabanı bu SQL Server sürümünün boyut sınırını aşıyor (Express ve LocalDB: 10 GB). Yedeği sınırı olmayan bir SQL Server\'da açın ya da listeleri Excel\'e aktarın.',
  ozellik: () => 'Veritabanı, bu SQL Server sürümünde bulunmayan bir özellik kullanıyor. Yedeği eski programın SQL Server\'ında açın ya da listeleri Excel\'e aktarın.',
  bozuk: () => 'SQL Server yedeği okuyamadı; dosya bozuk, eksik ya da bu SQL Server\'dan daha yeni bir sürümden olabilir. Dosyayı kaynağından yeniden kopyalayın ya da yeni bir tam yedek alın.',
  hedef: () => 'SQL Server geçici klasöre yazamadı. Eczam\'ı yönetici hesabıyla çalıştırıp yeniden deneyin.',
  zaman: () => 'SQL Server yedeği süresi içinde açamadı. Bilgisayar boşken yeniden deneyin.',
  iptal: () => 'İşlem iptal edildi.',
  mesgul: () => 'Şu anda başka bir yedek SQL Server ile açılıyor ya da açık. Önce onun geçici veritabanını kaldırın.',
  dosya_yok: () => 'Yedek dosyası bulunamadı veya erişilemiyor. Dosyayı yeniden seçin.',
  diger: (b) => `SQL Server yedeği açamadı${b.no ? ` (hata ${b.no})` : ''}. Yedeği eski programın bilgisayarında açın ya da orada aşağıdaki komutla okunabilir yedek alın.`
};
const gb = (n) => (n / 1024 ** 3).toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
class AcmaHatasi extends Error {
  constructor(kod, bilgi = {}) {
    super(ACIKLAMA[kod](bilgi));
    this.kod = kod;
  }
}
const HATA_NO = [
  ['kimlik', [18456, 18452, 18486, 18487, 18488]],
  ['sertifika', [33111, 33101, 15507, 15581]],
  ['yetki', [262, 3110, 229, 300, 5011]],
  ['surum', [3169, 948]],
  ['parca', [3132, 3231, 3247]],
  ['klasor', [3201]],
  ['disk_sunucu', [3257, 1105, 112]],
  ['sinir', [1827]],
  ['ozellik', [909, 905, 33117]],
  ['hedef', [5123, 5133, 3634, 3156]],
  ['bozuk', [3241, 3242, 3243, 3183, 3189, 3203, 3246, 824, 823]],
  ['zaman', [-2]],
  ['sunucu_yok', [-1, 2, 53, 26, 40, 10060, 10061, 1225, -2146893019]]
];
function numaradanHata(numaralar, bilgi) {
  for (const [kod, liste] of HATA_NO) if (numaralar.some((n) => liste.includes(n))) return new AcmaHatasi(kod, bilgi);
  return new AcmaHatasi('diger', { no: numaralar[0] });
}

// ---- PowerShell köprüsü ----
const Y = () => require('./yerelKaynak');
const dizi = (x) => (Array.isArray(x) ? x : x === null || x === undefined ? [] : [x]);

// Komutları master bağlantısında sırayla çalıştırır; her sonuç satır nesnelerine çevrilir.
async function calistir(ayar, komutlar, { signal, bilgi } = {}) {
  let r;
  try {
    r = await Y().psCalistir('sqlKomutlar', { ...ayar, komutlar, sureMs: komutlar.reduce((n, k) => n + k.sure, 30) * 1000, signal });
  } catch (err) {
    if (signal?.aborted) throw new AcmaHatasi('iptal');
    throw new AcmaHatasi(err?.killed ? 'zaman' : 'diger');
  }
  if (r?.durum !== 'tamam') throw numaradanHata(dizi(r?.numaralar).map(Number), bilgi);
  return dizi(r.sonuclar).map((s) => dizi(s?.satirlar).map((satir) => Object.fromEntries(dizi(s.basliklar).map((ad, i) => [ad, satir[i] ?? null]))));
}
const sor = (sql, sure = 60) => ({ sql, sure, okur: true });
const yap = (sql, sure) => ({ sql, sure, okur: false });

// ---- Geçici klasör ----
const yerelDbMi = (sunucu) => /^\(localdb\)\\/i.test(sunucu);
const temelKlasor = (sunucu) => (yerelDbMi(sunucu) || process.platform !== 'win32' ? fs.realpathSync.native(os.tmpdir()) : process.env.ProgramData || 'C:\\ProgramData');
function servisHesabi(sunucu) {
  const ornek = sunucu.split('\\')[1];
  return ornek && !/^MSSQLSERVER$/i.test(ornek) ? `NT SERVICE\\MSSQL$${ornek}` : 'NT SERVICE\\MSSQLSERVER';
}
let klasorIzni = (klasor, sunucu) => new Promise((coz, reddet) => {
  // Müşteri bilgisi içerir: yalnız klasörün sahibi (Eczam), yöneticiler, sistem ve SQL Server servisi erişir.
  childProcess.execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe'),
    [klasor, '/inheritance:r', '/grant:r', '*S-1-3-4:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', `${servisHesabi(sunucu)}:(OI)(CI)F`],
    { windowsHide: true, timeout: 30000 }, (err) => (err ? reddet(err) : coz()));
});
const klasorIzniVarsayilan = klasorIzni;
const klasorIzniAyarla = (fn) => (klasorIzni = fn || klasorIzniVarsayilan);
let bosYer = (klasor) => { const s = fs.statfsSync(klasor); return s.bavail * s.bsize; };
const bosYerVarsayilan = bosYer;
const bosYerAyarla = (fn) => (bosYer = fn || bosYerVarsayilan);

// Klasör adı veritabanının rastgele bölümünü taşır: kayıtla uyuşmayan klasör silinmez.
const klasorYolu = (sunucu, ad) => path.join(temelKlasor(sunucu), `EczamGeciciVT-${ad.slice(-24)}`);
async function klasorAc(sunucu, ad) {
  const klasor = klasorYolu(sunucu, ad);
  fs.mkdirSync(klasor); // varsa hata verir; hazır klasör kullanılmaz
  try {
    if (!yerelDbMi(sunucu) && process.platform === 'win32') await klasorIzni(klasor, sunucu);
  } catch {
    fs.rmdirSync(klasor);
    throw new AcmaHatasi('hedef');
  }
  return klasor;
}
function klasorSil(kayit) {
  if (!kayit.klasor) return true;
  // Yalnız bu programın adlandırdığı ve adı veritabanınınkiyle aynı rastgele bölümü taşıyan klasör
  const son = path.basename(kayit.klasor);
  if (!path.isAbsolute(kayit.klasor) || !KLASOR_DESENI.test(son) || son.slice(-24) !== kayit.ad.slice(-24)) return true;
  try {
    // Bağlantı (junction) izlenmez; rmSync bağlantının kendisini siler.
    fs.rmSync(kayit.klasor, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return true;
  } catch {
    return false;
  }
}

// ---- Kayıt ve kaldırma ----
const acik = new Map(); // ad -> { ayar, kayit }
const kayitYaz = (k) => ayarYaz(KAYIT_ONEK + k.ad, JSON.stringify(k));
const kayitSil = (ad) => db.prepare('DELETE FROM ayarlar WHERE anahtar = ?').run(KAYIT_ONEK + ad);
function kayitOku(ad) {
  if (!AD_DESENI.test(String(ad))) return null;
  try {
    const k = JSON.parse(ayarOku(KAYIT_ONEK + ad));
    return k && k.ad === ad && typeof k.sunucu === 'string' ? k : null;
  } catch {
    return null;
  }
}
let bekle = (ms) => new Promise((coz) => { setTimeout(coz, ms); });
const bekleVarsayilan = bekle;
const bekleAyarla = (fn) => (bekle = fn || bekleVarsayilan);

// Yalnız hem desene hem kayda uyan veritabanını kaldırır. yarim: RESTORE kesildi; sunucu iptali henüz
// bitirmemiş olabilir, bu yüzden yokluğu bir kez daha doğrulanır. false: kaldırılamadı, kayıt durur.
async function vtKaldir(ad, ayar, { yarim = false } = {}) {
  const kayit = kayitOku(ad);
  if (!kayit || kayit.sunucu !== ayar.sunucu) return false;
  let yok = 0;
  for (let i = 0; i < 6; i++) {
    if (i) await bekle(2000);
    try {
      await calistir(ayar, [yap(T.tekKullanici(ad), 60)]);
    } catch { /* geri yükleme yarım kaldıysa bu adım çalışmaz; DROP yine denenir */ }
    try {
      const [, [say]] = await calistir(ayar, [yap(T.kaldir(ad), 120), sor(T.varMi(ad))]);
      if (Number(say?.adet) !== 0) { yok = 0; continue; }
      if (++yok < (yarim ? 2 : 1)) continue;
      if (!klasorSil(kayit)) return false;
      kayitSil(ad);
      return true;
    } catch (err) {
      yok = 0;
      if (err.kod === 'kimlik') return false;
    }
  }
  return false;
}

const kapananlar = new Map();
function kapat(ad, secenek) {
  if (kapananlar.has(ad)) return kapananlar.get(ad);
  const a = acik.get(ad);
  if (!a) return Promise.resolve(true);
  const is = vtKaldir(ad, a.ayar, secenek).catch(() => false).then((oldu) => {
    if (!oldu) console.error('Geçici SQL veritabanı kaldırılamadı; sonraki açılışta yeniden denenecek.');
    return oldu;
  }).finally(() => {
    acik.delete(ad);
    kapananlar.delete(ad);
  });
  kapananlar.set(ad, is);
  return is;
}
const hepsiniKapat = () => Promise.all([...acik.keys()].map((ad) => kapat(ad)));
const acikAyar = (ad) => (kapananlar.has(ad) ? null : acik.get(ad)?.ayar || null);

// Önceki çalışmadan kalanlar: açılışta Windows kimliğiyle, SQL girişiyle açılanlar aynı sunucuya
// yeniden bağlanıldığında o girişle kaldırılır.
async function kalanlariSil(ayar = null) {
  const satirlar = db.prepare('SELECT anahtar FROM ayarlar WHERE anahtar >= ? AND anahtar < ?').all(KAYIT_ONEK, `${KAYIT_ONEK}\uffff`);
  let silinen = 0;
  for (const { anahtar } of satirlar) {
    const ad = anahtar.slice(KAYIT_ONEK.length);
    const kayit = kayitOku(ad);
    if (!kayit || acik.has(ad)) continue;
    if (ayar ? kayit.sunucu !== ayar.sunucu : kayit.giris === 'sql') continue;
    // Sunucu adı kayıttan gelse de yerel sunucu denetiminden yeniden geçer.
    const gecerli = ayar || Y().sqlAyarlari({ sunucu: kayit.sunucu, giris: 'windows' });
    if (gecerli && await vtKaldir(ad, gecerli)) silinen++;
  }
  return silinen;
}

// ---- Açma ----
function tamYedekSec(basliklar) {
  const tamlar = basliklar.filter((b) => Number(b.BackupType) === 1 && Number.isInteger(Number(b.Position)) && Number(b.Position) > 0);
  if (!tamlar.length) throw new AcmaHatasi('tam_yok');
  return tamlar.sort((a, b) => String(a.BackupFinishDate || '').localeCompare(String(b.BackupFinishDate || '')) || Number(a.Position) - Number(b.Position)).at(-1);
}

// Bölünmüş yedekte öbür parçalar aynı analizdeki diğer dosyalardan bulunur.
async function parcalariTopla(ayar, yollar, digerleri, etiket, hazirla, signal) {
  const gerek = Number(etiket?.FamilyCount) || 1;
  if (gerek <= yollar.length) return yollar;
  const parcalar = new Map([[String(etiket.FamilySequenceNumber), yollar[0]]]);
  for (const [i, asil] of [...yollar.slice(1), ...digerleri].entries()) {
    const yol = i < yollar.length - 1 ? asil : await hazirla(asil);
    try {
      const [[e]] = await calistir(ayar, [sor(T.etiket(yol))], { signal });
      if (e?.MediaSetId && e.MediaSetId === etiket.MediaSetId && !parcalar.has(String(e.FamilySequenceNumber))) parcalar.set(String(e.FamilySequenceNumber), yol);
    } catch (err) {
      if (err.kod === 'iptal') throw err;
    }
  }
  if (parcalar.size < gerek) throw new AcmaHatasi('parca');
  return [...parcalar].sort((a, b) => Number(a[0]) - Number(b[0])).map(([, yol]) => yol);
}

let aciliyor = false;
// Döner: { ad, veritabani, tarih, yollar }. Hata olursa oluşturulan her şey kaldırılmış olur.
async function ac(ayar, yollar, { kopyala = false, digerleri = [], signal } = {}) {
  if (aciliyor || acik.size >= EN_COK_ACIK) throw new AcmaHatasi('mesgul');
  aciliyor = true;
  try {
    await kalanlariSil(ayar).catch(() => {});
    return await acIc(ayar, yollar, { kopyala, digerleri, signal });
  } finally {
    aciliyor = false;
  }
}

async function acIc(ayar, asilYollar, { kopyala, digerleri, signal }) {
  const [[s]] = await calistir(ayar, [sor(T.sunucu())], { signal });
  const sunucuSurumu = Number.parseInt(s?.surum, 10) || null;
  if (Number(s?.yetki) !== 1) throw new AcmaHatasi('yetki');

  const ad = `EczamGecici_${crypto.randomBytes(12).toString('hex')}`;
  const kayit = { ad, sunucu: ayar.sunucu, giris: ayar.sqlGiris ? 'sql' : 'windows', klasor: klasorYolu(ayar.sunucu, ad), zaman: new Date().toISOString() };
  const yerDenetle = (gerek) => {
    const temel = temelKlasor(ayar.sunucu);
    const bos = bosYer(temel);
    if (bos < gerek + PAY) throw new AcmaHatasi('disk', { yer: `${path.parse(temel).root} sürücüsünde`, gerek: gerek + PAY, bos });
  };
  let yarim = false;
  // Ad ve klasör, oluşturulmadan önce kaydedilir: program burada kapansa da kalanlar bulunur.
  kayitYaz(kayit);
  acik.set(ad, { ayar, kayit });
  try {
    await klasorAc(ayar.sunucu, ad);
    let n = 0;
    const hazirla = async (yol) => {
      if (!kopyala) return yol;
      yerDenetle(fs.statSync(yol).size);
      const hedef = path.join(kayit.klasor, `yedek${++n}.bak`);
      await pipeline(fs.createReadStream(yol), fs.createWriteStream(hedef, { flags: 'wx' }), { signal });
      return hedef;
    };
    let yollar = [];
    for (const y of asilYollar) yollar.push(await hazirla(y));
    const [[etiket]] = await calistir(ayar, [sor(T.etiket(yollar[0]))], { signal });
    yollar = await parcalariTopla(ayar, yollar, digerleri, etiket, hazirla, signal);
    const [basliklar] = await calistir(ayar, [sor(T.baslik(yollar), 300)], { signal });
    const b = tamYedekSec(basliklar);
    const bilgi = { yedek: Number(b.SoftwareVersionMajor) || null, sunucu: sunucuSurumu };
    if (bilgi.yedek && sunucuSurumu && bilgi.yedek > sunucuSurumu) throw new AcmaHatasi('surum', bilgi);
    const sira = Number(b.Position);
    const [dosyalar] = await calistir(ayar, [sor(T.dosyalar(yollar, sira), 300)], { signal, bilgi });
    if (!dosyalar.length || dosyalar.some((d) => !d.LogicalName)) throw new AcmaHatasi('bozuk');
    yerDenetle(dosyalar.reduce((n, d) => n + (Number(d.Size) || 0), 0));
    // Dosya adları yedekten alınmaz, burada üretilir.
    const tasima = dosyalar.map((d, i) => [d.LogicalName, path.join(kayit.klasor, `vt${i}${{ D: i ? '.ndf' : '.mdf', L: '.ldf' }[d.Type] || ''}`)]);
    const [[varMi]] = await calistir(ayar, [sor(T.varMi(ad))], { signal });
    if (Number(varMi?.adet) !== 0) throw new AcmaHatasi('diger');
    yarim = true;
    await calistir(ayar, [yap(T.yukle(ad, yollar, sira, tasima), YUKLEME_SN)], { signal, bilgi });
    yarim = false;
    return { ad, veritabani: b.DatabaseName || ad, tarih: b.BackupFinishDate || null };
  } catch (err) {
    if (yarim) await kapat(ad, { yarim: true });
    else {
      // Veritabanı hiç oluşturulmadı; yalnız klasör ve kayıt kaldırılır.
      acik.delete(ad);
      if (klasorSil(kayit)) kayitSil(ad);
    }
    if (err instanceof AcmaHatasi) throw err;
    if (signal?.aborted) throw new AcmaHatasi('iptal');
    if (err?.code === 'ENOSPC') throw new AcmaHatasi('disk_sunucu');
    if (['ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) throw new AcmaHatasi('dosya_yok');
    throw new AcmaHatasi('diger');
  }
}

module.exports = { T, AD_DESENI, KAYIT_ONEK, AcmaHatasi, okunurYedekTsql, ac, kapat, hepsiniKapat, acikAyar, kalanlariSil, vtKaldir, servisHesabi, klasorIzniAyarla, bosYerAyarla, bekleAyarla };
