// Tek tıkla güncelleme: arka planda sürüm kontrolü (açılışta ve 6 saatte bir), sonuç önbelleği,
// kurulum sihirbazı için doğrulanmış indirme + sessiz kurulum, git kurulumu için eczam-guncelle.bat.
// Güvenlik: yalnızca sabit GitHub deposunun yayın dosyaları indirilir (yönlendirme yalnızca GitHub varlık
// sunucularına), SHA-256 tutmazsa dosya silinir, eski ya da aynı sürüme dönülmez, kurulumdan önce
// doğrulanmış veritabanı yedeği alınır. Ağ, yedek ve kurulum adımları testte sahtelenebilir (ayarla()).
// Otomatik güncelleme (varsayılan açık): yeni sürüm, ayarlanan gece penceresinde (02:00–05:00) aynı güncelle()
// akışıyla kurulur; son 15 dakikada satış/kasa hareketi ya da son 10 dakikada kullanıcı işlemi varsa beklenir,
// bir sürüm 2 kez başarısız olursa o sürüm için otomatik deneme durur.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const surum = require('./surum');
const { arkaIs, bakimda } = require('./yazmaKilidi');

const ALTI_SAAT = 6 * 60 * 60 * 1000;
const PENCERE_KONTROL_ARALIGI = 30 * 60 * 1000;
const SATIS_BEKLEME = 15 * 60 * 1000;
const KULLANICI_BEKLEME = 10 * 60 * 1000;
const YENIDEN_DENEME = 15 * 60 * 1000;
const BASARISIZ_BEKLEME = 24 * 60 * 60 * 1000;
const EN_COK_OTOMATIK_HATA = 2;
const OTOMATIK_KULLANICI = 'otomatik';
const VARSAYILAN_OTOMATIK = Object.freeze({ acik: true, baslangic: '02:00', bitis: '05:00' });
const SAAT_DENETIMI = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ELLE_KONTROL_ARALIGI = 60 * 1000;
const BEKLEYEN_ZAMAN_ASIMI = 30 * 60 * 1000;
const EN_BUYUK_KURULUM = 600 * 1024 * 1024;
const EN_BUYUK_OZET = 1024;
const EN_COK_YONLENDIRME = 5;
const EN_COK_GECMIS = 20;
const GECICI_ONEK = 'eczam-guncelleme-';
const KURULUM_ADI = 'Eczam-Kurulum.exe';
const KOK = path.join(__dirname, '..', '..');
// GitHub yayın dosyaları github.com'dan bu varlık sunucularına yönlendirilir; başka adrese gidilmez.
const IZINLI_SUNUCULAR = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);
const ASAMA_METNI = {
  kontrol: 'Yeni sürüm denetleniyor',
  indiriliyor: 'Kurulum dosyası indiriliyor',
  dogrulaniyor: 'Kurulum dosyası doğrulanıyor (SHA-256)',
  yedek: 'Veritabanı yedeği alınıyor ve doğrulanıyor',
  kuruluyor: 'Kurulum başlatılıyor',
  yeniden_basliyor: 'Eczam yeniden başlıyor',
  hata: 'Güncelleme durduruldu'
};

class GuncellemeHatasi extends Error {
  constructor(mesaj, kod = 'guncelleme_hatasi', durumKodu = 409) {
    super(mesaj);
    this.kod = kod;
    this.durumKodu = durumKodu;
  }
}

function varsayilanOnbellekYolu() {
  const dbYolu = process.env.ECZANEM_DB_PATH;
  if (dbYolu === ':memory:') return null;
  return path.join(dbYolu ? path.dirname(path.resolve(dbYolu)) : path.join(__dirname, '..', 'data'), 'guncelleme-durumu.json');
}

async function varsayilanYedek() {
  const yedek = require('./yedek');
  const alinan = await yedek.gunlukYedekAl({ zorla: true, bekle: true });
  const test = await yedek.yedekTestiIscide(alinan.dosya);
  return { basarili: Boolean(test.basarili), dosya: alinan.dosya, hata: test.hata };
}

// cmd dosyasına yazılan yollarda kabuk için anlamlı karakter olmamalı.
function guvenliYol(yol) {
  if (typeof yol !== 'string' || !path.isAbsolute(yol) || /["%^&|<>!\r\n]/.test(yol)) {
    throw new GuncellemeHatasi('Kurulum klasörünün yolu güvenli biçimde çalıştırılamıyor.', 'yol_gecersiz');
  }
  return yol;
}

// Sunucu kurulum sırasında kapanır; kurulum ayrı (bağımsız) bir cmd sürecinde çalışır, bitince çıkış kodunu
// yazar ve sunucuyu yeniden açar. cmd dosyası geçici klasördedir: kurulum program dosyalarını ezerken
// çalışan betik değişmez.
// Çıkış kodu önce geçici dosyaya yazılıp taşınır. "echo %ERRORLEVEL%>dosya" kullanılmaz: kod 0-9 iken cmd
// "0>" ifadesini tanıtıcı yönlendirmesi sayar, dosya boş kalır.
function guncelleBetigi({ tur, klasor, kurulumDosyasi, kok }) {
  const sonuc = guvenliYol(path.join(klasor, 'sonuc.txt'));
  const satirlar = ['@echo off', 'setlocal EnableExtensions DisableDelayedExpansion', 'chcp 65001 >nul'];
  if (tur === 'sihirbaz') {
    satirlar.push(`"${guvenliYol(kurulumDosyasi)}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /LOG="${guvenliYol(path.join(klasor, 'kurulum.log'))}"`);
  } else {
    satirlar.push(`call "${guvenliYol(path.join(kok, 'kurulum', 'eczam-guncelle.bat'))}" sessiz`);
  }
  satirlar.push(
    'set "KOD=%ERRORLEVEL%"',
    `>"${sonuc}.yeni" echo %KOD%`,
    `move /y "${sonuc}.yeni" "${sonuc}" >nul`
  );
  // "bekle": eski sunucunun kilidi bırakılana kadar en çok 60 sn bekler, hemen vazgeçmez.
  if (tur === 'sihirbaz') satirlar.push(`wscript //B //Nologo "${guvenliYol(path.join(kok, 'kurulum', 'eczam-gizli-baslat.vbs'))}" bekle`);
  return satirlar.join('\r\n') + '\r\n';
}

// guncelle.cmd sunucunun süreç ağacından tamamen bağımsız başlatılır. Neden:
// - Node (libuv) çocuk süreci kalıtılabilir tüm tanıtıcılarla açar. Sunucu eczam-sunucu.bat içinde çalışır ve
//   bat'ın "9>>data\sunucu.kilit" kilit tanıtıcısı node'a, oradan doğrudan açılan cmd'ye geçer. Kurulum bitince
//   eczam-gizli-baslat.vbs kilidi dolu görür ve sunucuyu açmadan çıkar.
// - Sunucu açılış görevinden (Görev Zamanlayıcı) çalışıyorsa süreçleri görevin iş nesnesindedir (job object);
//   görev bitince ya da kurulum görevi yeniden kaydedince bu nesnedeki süreçler kapatılabilir.
// Win32_Process.Create (WMI) süreci WMI hizmetinin sağlayıcı sürecinden, iş nesnesinden ayrılarak açar: üst süreç,
// konsol, iş nesnesi ve tanıtıcı kalıtımı sunucuyla paylaşılmaz. Aynı kullanıcı için yönetici yetkisi gerekmez.
// WMI kullanılamazsa yedek yol: wscript, cmd'yi ShellExecute ile (tanıtıcı kalıtımı olmadan) açar ve hemen çıkar.
const WMI_BETIGI = [
  "$ErrorActionPreference = 'Stop'",
  "$b = ([wmiclass]'Win32_ProcessStartup').CreateInstance()",
  '$b.ShowWindow = 0',
  "$r = ([wmiclass]'Win32_Process').Create($env:GUNCELLEME_KOMUTU, $env:GUNCELLEME_KLASORU, $b)",
  'if ($r.ReturnValue -ne 0) { exit (10 + [int]$r.ReturnValue) }',
  'exit 0'
].join('; ');

function execFileSozu(dosya, argumanlar, secenek) {
  const { execFile } = require('node:child_process');
  return new Promise((tamam, hata) => {
    execFile(dosya, argumanlar, secenek, (err) => (err ? hata(err) : tamam()));
  });
}

function spawnAyrik(dosya, argumanlar, secenek) {
  const { spawn } = require('node:child_process');
  spawn(dosya, argumanlar, { ...secenek, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

async function varsayilanBaslatici(secenek, { calistirFn = execFileSozu, spawnFn = spawnAyrik } = {}) {
  const { klasor } = secenek;
  const icerik = guncelleBetigi(secenek);
  const betik = guvenliYol(path.join(klasor, 'guncelle.cmd'));
  fs.writeFileSync(betik, icerik, { flag: 'wx' });
  const sistem = process.env.SystemRoot || 'C:\\Windows';
  const cmd = path.join(sistem, 'System32', 'cmd.exe');
  const komut = `"${cmd}" /d /c ""${betik}""`;
  try {
    await calistirFn(path.join(sistem, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WMI_BETIGI],
      { cwd: klasor, windowsHide: true, timeout: 60 * 1000, env: { ...process.env, GUNCELLEME_KOMUTU: komut, GUNCELLEME_KLASORU: klasor } });
    return 'wmi';
  } catch (hata) {
    console.error('Güncelleme: WMI ile başlatılamadı, wscript ile deneniyor: ' + (hata && hata.message));
  }
  const vbs = guvenliYol(path.join(klasor, 'baslat.vbs'));
  // wscript Türkçe karakterli yolu ancak BOM'lu UTF-16 dosyada doğru okur.
  const satir = `CreateObject("WScript.Shell").Run """${cmd}"" /d /c """"${betik}""""", 0, False\r\n`;
  fs.writeFileSync(vbs, '\ufeff' + satir, { encoding: 'utf16le', flag: 'wx' });
  spawnFn(path.join(sistem, 'System32', 'wscript.exe'), ['//B', '//Nologo', vbs], { cwd: klasor });
  return 'wscript';
}

let ayar;
let durum;
let islem;
let kontrolSozu;
let islemSozu;
let zamanlayici;

function sifirla() {
  ayar = {
    fetchFn: (...args) => fetch(...args),
    surumFn: surum.surumBilgisi,
    yedekAl: varsayilanYedek,
    baslatici: varsayilanBaslatici,
    geciciKok: os.tmpdir(),
    onbellekDosyasi: varsayilanOnbellekYolu(),
    kok: KOK,
    platform: process.platform,
    simdi: () => Date.now()
  };
  durum = { sonuc: null, son_kontrol: null, son_hata: null, son_elle: 0, yuklendi: false };
  islem = null;
  kontrolSozu = null;
  islemSozu = null;
  if (zamanlayici) clearInterval(zamanlayici);
  zamanlayici = null;
}
sifirla();

// Testler ağ, yedek, kurulum ve saat adımlarını değiştirir.
function ayarla(degisiklik = {}) {
  Object.assign(ayar, degisiklik);
}

const zaman = () => new Date(ayar.simdi()).toISOString();

function db() {
  return require('./db');
}

function jsonOku(anahtar, varsayilan) {
  try {
    const deger = JSON.parse(db().ayarOku(anahtar) || 'null');
    return deger ?? varsayilan;
  } catch {
    return varsayilan;
  }
}

function gecmis() {
  const liste = jsonOku('guncelleme_gecmisi', []);
  return Array.isArray(liste) ? liste.slice(0, EN_COK_GECMIS) : [];
}

function gecmiseYaz(kayit) {
  const liste = [{ zaman: zaman(), ...kayit }, ...gecmis()].slice(0, EN_COK_GECMIS);
  db().ayarYaz('guncelleme_gecmisi', JSON.stringify(liste));
  const satir = `Güncelleme: ${kayit.eski || '?'} → ${kayit.yeni || '?'} ${kayit.sonuc}${kayit.aciklama ? ' (' + kayit.aciklama + ')' : ''}`;
  if (kayit.sonuc === 'basarisiz') {
    console.error(satir);
    try { require('./hataGunlugu').hataKaydet('guncelleme', satir); } catch { /* günlük yazılamazsa güncelleme sonucu yine saklanır */ }
  } else {
    console.error(satir);
  }
}

function kurulumTuru(yerel) {
  return yerel && (yerel.kurulum === 'sihirbaz' || yerel.kurulum === 'git') ? yerel.kurulum : 'bilinmiyor';
}

const yerelSurumAdi = (yerel) => (yerel.kurulum === 'sihirbaz' ? yerel.etiket : yerel.kisa) || yerel.surum || null;

// Önbellekteki sonuç başka bir sürümün (eski süreç) gözüyle yazılmış olabilir; her zaman şu anki yerel sürümle
// yeniden karşılaştırılır. uzak <= yerel ise asla 'yeni_surum_var' dönmez.
function yerelAnahtar(yerel) {
  if (!yerel) return null;
  return (yerel.kurulum === 'sihirbaz' ? yerel.etiket : yerel.commit) || null;
}

function sonucuDogrula(sonuc, yerel = ayar.surumFn()) {
  if (!sonuc || sonuc.durum !== 'yeni_surum_var') return sonuc;
  const uzak = sonuc.uzak;
  let yeni = false;
  if (uzak && yerel && yerel.kurulum === 'sihirbaz') {
    yeni = surum.KARARLI_ETIKET.test(uzak.etiket || '') && surum.KARARLI_ETIKET.test(yerel.etiket || '')
      && surum.etiketKarsilastir(uzak.etiket, yerel.etiket) > 0;
  } else if (uzak && yerel && yerel.kurulum === 'git') {
    yeni = Boolean(uzak.commit) && uzak.commit !== yerel.commit;
  }
  return yeni ? sonuc : { ...sonuc, durum: 'guncel' };
}

// ---- Önbellek (GitHub saatte 60 istek sınırı; sunucu yeniden başlasa da sık sorulmaz) ----
function onbellekOku() {
  if (durum.yuklendi) return;
  durum.yuklendi = true;
  if (!ayar.onbellekDosyasi) return;
  try {
    const v = JSON.parse(fs.readFileSync(ayar.onbellekDosyasi, 'utf8'));
    if (!v || typeof v !== 'object' || !v.sonuc || typeof v.sonuc.durum !== 'string') return;
    const kontrol = Date.parse(v.son_kontrol);
    if (!Number.isFinite(kontrol)) return;
    // Önbellek başka bir yerel sürümde yazıldıysa (kurulumdan sonra) geçersizdir; kısa sürede yeniden kontrol edilir.
    if (v.yerel_surum !== yerelAnahtar(ayar.surumFn())) return;
    durum.sonuc = sonucuDogrula(v.sonuc);
    durum.son_kontrol = v.son_kontrol;
    durum.son_hata = typeof v.son_hata === 'string' ? v.son_hata.slice(0, 300) : null;
  } catch { /* önbellek yoksa ya da bozuksa yeniden kontrol edilir */ }
}

function onbellekYaz() {
  if (!ayar.onbellekDosyasi) return;
  const gecici = ayar.onbellekDosyasi + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.mkdirSync(path.dirname(ayar.onbellekDosyasi), { recursive: true });
    fs.writeFileSync(gecici, JSON.stringify({ yerel_surum: yerelAnahtar(ayar.surumFn()), sonuc: durum.sonuc, son_kontrol: durum.son_kontrol, son_hata: durum.son_hata }), { flag: 'wx' });
    fs.renameSync(gecici, ayar.onbellekDosyasi);
  } catch (hata) {
    fs.rmSync(gecici, { force: true });
    console.warn('Güncelleme önbelleği yazılamadı:', hata.message);
  }
}

// ---- Kontrol ----
async function kontrolEt({ elle = false } = {}) {
  onbellekOku();
  if (kontrolSozu) return kontrolSozu;
  if (elle && ayar.simdi() - durum.son_elle < ELLE_KONTROL_ARALIGI) return durum.sonuc;
  if (elle) durum.son_elle = ayar.simdi();
  kontrolSozu = (async () => {
    let sonuc;
    try {
      sonuc = await surum.guncellemeKontrol(ayar.fetchFn, ayar.surumFn());
    } catch {
      sonuc = { durum: 'kontrol_edilemedi', aciklama: 'Güncelleme kontrolü tamamlanamadı' };
    }
    durum.son_kontrol = zaman();
    if (sonuc.durum === 'kontrol_edilemedi') {
      durum.son_hata = String(sonuc.aciklama || 'Kontrol edilemedi').slice(0, 300);
      // Son başarılı sonuç korunur; GitHub'a ulaşılamaması bilinen yeni sürümü gizlemesin.
      if (!durum.sonuc || durum.sonuc.durum === 'kontrol_edilemedi') durum.sonuc = sonuc;
    } else {
      durum.son_hata = null;
      durum.sonuc = sonuc;
    }
    onbellekYaz();
    return durum.sonuc;
  })().finally(() => { kontrolSozu = null; });
  return kontrolSozu;
}

function onbellekTaze(sure = ALTI_SAAT) {
  const t = Date.parse(durum.son_kontrol);
  return Number.isFinite(t) && ayar.simdi() - t < sure && ayar.simdi() >= t;
}

// Pencere içinde yeni sürüm gün içinde yayınlansa da o gece kurulsun diye daha sık denetlenir.
function kontrolSuresi() {
  const a = otomatikAyar();
  return a.acik && pencereIcinde(a) ? PENCERE_KONTROL_ARALIGI : ALTI_SAAT;
}

async function zamanlayiciAdimi() {
  if (bakimda()) return undefined;
  bekleyeniSonuclandir();
  if (!onbellekTaze(kontrolSuresi())) await kontrolEt().catch(() => {});
  return otomatikDene();
}

function zamanlayiciBaslat() {
  if (zamanlayici) return zamanlayici;
  onbellekOku();
  bekleyeniSonuclandir();
  const adim = () => zamanlayiciAdimi().catch((hata) => console.warn('Otomatik güncelleme adımı:', hata.message));
  setTimeout(adim, 30 * 1000).unref();
  zamanlayici = setInterval(adim, 15 * 60 * 1000);
  zamanlayici.unref();
  return zamanlayici;
}

// ---- Otomatik güncelleme ----
function otomatikAyarCoz(metin) {
  let v = null;
  try {
    v = metin ? JSON.parse(metin) : null;
  } catch { /* bozuk ayar varsayılana döner */ }
  if (!v || typeof v !== 'object') return { ...VARSAYILAN_OTOMATIK };
  const saatGecerli = SAAT_DENETIMI.test(v.baslangic) && SAAT_DENETIMI.test(v.bitis) && v.baslangic !== v.bitis;
  return {
    acik: v.acik !== false,
    baslangic: saatGecerli ? v.baslangic : VARSAYILAN_OTOMATIK.baslangic,
    bitis: saatGecerli ? v.bitis : VARSAYILAN_OTOMATIK.bitis
  };
}

function otomatikAyar() {
  return otomatikAyarCoz(db().ayarOku('guncelleme_otomatik'));
}

// Yalnızca yönetici çağırır (rota denetler). Kayıt anında geçerli olur; yeniden başlatma gerekmez.
function otomatikAyarKaydet(girdi = {}) {
  const eski = otomatikAyar();
  const yeni = { ...eski };
  if (girdi.acik !== undefined) {
    if (typeof girdi.acik !== 'boolean') throw new GuncellemeHatasi('Otomatik güncelleme açık ya da kapalı olmalı.', 'gecersiz_ayar', 400);
    yeni.acik = girdi.acik;
  }
  for (const alan of ['baslangic', 'bitis']) {
    if (girdi[alan] === undefined) continue;
    if (typeof girdi[alan] !== 'string' || !SAAT_DENETIMI.test(girdi[alan])) throw new GuncellemeHatasi('Saat SS:DD biçiminde olmalı.', 'gecersiz_ayar', 400);
    yeni[alan] = girdi[alan];
  }
  if (yeni.baslangic === yeni.bitis) throw new GuncellemeHatasi('Başlangıç ve bitiş saati aynı olamaz.', 'gecersiz_ayar', 400);
  db().ayarYaz('guncelleme_otomatik', JSON.stringify(yeni));
  return yeni;
}

const dakikaya = (saat) => Number(saat.slice(0, 2)) * 60 + Number(saat.slice(3, 5));

// Bilgisayarın yerel saatine göre; bitiş başlangıçtan küçükse pencere gece yarısını aşar (ör. 23:00–02:00).
function pencereIcinde(a, an = ayar.simdi()) {
  const t = new Date(an);
  const d = t.getHours() * 60 + t.getMinutes();
  const bas = dakikaya(a.baslangic);
  const bit = dakikaya(a.bitis);
  return bas < bit ? d >= bas && d < bit : d >= bas || d < bit;
}

// SQLite datetime('now') biçimi (UTC).
const sqliteZaman = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

// Satış/kasa hareketi ya da kullanıcının veri değiştiren isteği yakın zamanda olduysa kurulum ertelenir.
// İleri tarihli kayıtlar (ör. Medula aktarımı öğlen 12:00 yazar) yanlışlıkla engellemesin diye üst sınır vardır.
function mesgulMu(an = ayar.simdi()) {
  const etkinlik = etkinlikler(an);
  const acikIs = etkinlik.some((e) => e.acik);
  if (acikIs) return { kod: 'acik_islem', mesaj: 'Açık satış veya stok çalışması var; işlem bitene kadar bekleniyor' };
  if (etkinlik.length) return { kod: 'yakin_islem', mesaj: 'Son 15 dakikada satış veya stok çalışması vardı' };
  const ust = sqliteZaman(an + 5 * 60 * 1000);
  const satisSiniri = sqliteZaman(an - SATIS_BEKLEME);
  const { db: v } = db();
  const satis = v.prepare('SELECT 1 FROM satislar WHERE tarih >= ? AND tarih <= ? LIMIT 1').get(satisSiniri, ust)
    || v.prepare('SELECT 1 FROM kasa_hareketleri WHERE tarih >= ? AND tarih <= ? LIMIT 1').get(satisSiniri, ust);
  if (satis) return { kod: 'son_satis', mesaj: 'Son 15 dakikada satış ya da kasa hareketi var' };
  const kullanici = v.prepare(`SELECT 1 FROM islem_kayitlari
    WHERE tarih >= ? AND tarih <= ? AND kullanici_id IS NOT NULL
      AND yol NOT LIKE '/api/sistem/guncelleme%' AND yol NOT LIKE '/api/sistem/istemci-hata%' LIMIT 1`)
    .get(sqliteZaman(an - KULLANICI_BEKLEME), ust);
  if (kullanici) return { kod: 'kullanici_etkin', mesaj: 'Son 10 dakikada programda işlem yapıldı' };
  return null;
}

// İçerik, ürün veya sepet saklanmaz. Kimlik ve şube yalnız oturumdan alınır.
function etkinlikler(an = ayar.simdi()) {
  const liste = jsonOku('guncelleme_etkinlik', []);
  return Array.isArray(liste) ? liste.filter((e) => e && Number.isFinite(e.son) && e.son <= an && an - e.son <= SATIS_BEKLEME) : [];
}

function etkinlikBildir({ istemci, acik }, kullanici) {
  if (!/^[a-zA-Z0-9-]{16,64}$/.test(istemci || '') || typeof acik !== 'boolean') {
    throw new GuncellemeHatasi('Etkinlik bildirimi geçersiz.', 'gecersiz_etkinlik', 400);
  }
  const an = ayar.simdi();
  const liste = etkinlikler(an);
  const eski = liste.find((e) => e.istemci === istemci && e.kullanici_id === kullanici.id && e.sube_id === kullanici.sube_id);
  if (eski) {
    if (acik || eski.acik) eski.son = an;
    eski.acik = acik;
  } else if (acik) {
    liste.push({ istemci, acik, son: an, kullanici_id: kullanici.id, sube_id: kullanici.sube_id });
  }
  db().ayarYaz('guncelleme_etkinlik', JSON.stringify(liste));
}

function sonrakiPencere(an, a = otomatikAyar()) {
  if (pencereIcinde(a, an)) return an;
  const t = new Date(an);
  t.setHours(Number(a.baslangic.slice(0, 2)), Number(a.baslangic.slice(3, 5)), 0, 0);
  if (t.getTime() < an) t.setDate(t.getDate() + 1);
  return t.getTime();
}

function erteleme() {
  const e = jsonOku('guncelleme_erteleme', null);
  return e && e.hedef === hedefAdi(sonucuDogrula(durum.sonuc), kurulumTuru(ayar.surumFn())) && Number.isFinite(e.zaman) ? e : null;
}

function yenidenPlanla(engel, sure = YENIDEN_DENEME) {
  const hedef = hedefAdi(sonucuDogrula(durum.sonuc), kurulumTuru(ayar.surumFn()));
  const zaman = Math.max(erteleme()?.zaman || 0, ayar.simdi() + sure);
  db().ayarYaz('guncelleme_erteleme', JSON.stringify({ hedef, zaman, ...engel }));
}

function ertele() {
  if (['kuruluyor', 'yeniden_basliyor'].includes(islem?.asama) || jsonOku('guncelleme_bekleyen', null)) {
    throw new GuncellemeHatasi('Başlamış kurulum ertelenemez.', 'suruyor');
  }
  const sonuc = sonucuDogrula(durum.sonuc);
  if (sonuc?.durum !== 'yeni_surum_var') throw new GuncellemeHatasi('Bekleyen güncelleme yok.', 'yeni_surum_yok');
  yenidenPlanla({ kod: 'ertelendi', mesaj: 'Güncelleme 30 dakika ertelendi' }, 30 * 60 * 1000);
}

class GuncellemeErtelemesi extends GuncellemeHatasi {}

// İndirmeden ve yedekten sonra yeniden okunur; denetim ile başlatıcı arasında await yoktur.
function kurulumOncesiDenetle(otomatik) {
  if (bakimda()) throw new GuncellemeErtelemesi('Yedek geri yükleniyor; güncelleme sonra yapılacak', 'geri_yukleme');
  const e = erteleme();
  const mesgul = otomatik ? mesgulMu() : (etkinlikler().some((v) => v.acik)
    ? { kod: 'acik_islem', mesaj: 'Açık satış veya stok çalışması var; işlem bitene kadar bekleniyor' } : null);
  let engel = e && e.zaman > ayar.simdi() ? e : mesgul;
  if (otomatik) {
    const a = otomatikAyar();
    if (!a.acik) engel = { kod: 'kapali', mesaj: 'Otomatik güncelleme kapatıldı' };
    else if (!pencereIcinde(a)) engel = { kod: 'pencere_disi', mesaj: 'Güncelleme saat aralığı sona erdi' };
  }
  if (!engel) return;
  if (otomatik && engel.kod !== 'kapali' && !(e && e.zaman > ayar.simdi())) yenidenPlanla(engel);
  throw new GuncellemeErtelemesi(engel.mesaj, engel.kod);
}

// Aynı sürüm için tekrar deneme döngüsü yok: 24 saat içinde başarısızsa beklenir, 2 başarısızlıktan sonra durur.
function surumHatalari(hedef) {
  const hatalar = gecmis().filter((g) => g.yeni === hedef && g.sonuc === 'basarisiz');
  const son = hatalar.reduce((enYeni, g) => Math.max(enYeni, Date.parse(g.zaman) || 0), 0);
  return { sayi: hatalar.length, son };
}

function hedefAdi(sonuc, tur) {
  const uzak = sonuc && sonuc.uzak;
  if (!uzak) return null;
  return tur === 'sihirbaz' ? uzak.etiket : uzak.kisa;
}

// Otomatik kurulumun şimdi başlayıp başlayamayacağını söyler. engel: { kod, mesaj } ya da null.
function otomatikEngel({ ayarlar = otomatikAyar(), an = ayar.simdi(), mesgulDenetle = true } = {}) {
  if (!ayarlar.acik) return { kod: 'kapali', mesaj: 'Otomatik güncelleme kapalı' };
  if (ayar.platform !== 'win32') return { kod: 'platform', mesaj: 'Otomatik güncelleme yalnızca Windows kurulumunda çalışır' };
  const tur = kurulumTuru(ayar.surumFn());
  if (tur === 'bilinmiyor') return { kod: 'kurulum_bilinmiyor', mesaj: 'Kurulum türü bilinmiyor; güncelleme elle yapılmalı' };
  const dogru = sonucuDogrula(durum.sonuc);
  const hedef = dogru && dogru.durum === 'yeni_surum_var' ? hedefAdi(dogru, tur) : null;
  if (!hedef) return { kod: 'yeni_surum_yok', mesaj: 'Yeni sürüm yok' };
  const h = surumHatalari(hedef);
  if (h.sayi >= EN_COK_OTOMATIK_HATA) return { kod: 'durduruldu', mesaj: `${hedef} sürümü ${h.sayi} kez kurulamadı; otomatik deneme durduruldu, elle güncelleyin` };
  if (h.sayi && an - h.son < BASARISIZ_BEKLEME) return { kod: 'yakinda_basarisiz', mesaj: `${hedef} sürümü son 24 saatte kurulamadı; yarın yeniden denenecek` };
  if (islemSuruyor() || jsonOku('guncelleme_bekleyen', null)) return { kod: 'suruyor', mesaj: 'Bir güncelleme zaten sürüyor' };
  if (!pencereIcinde(ayarlar, an)) return { kod: 'pencere_disi', mesaj: `Güncelleme ${ayarlar.baslangic}–${ayarlar.bitis} arasında yapılır` };
  if (mesgulDenetle) {
    const m = mesgulMu(an);
    if (m) return m;
  }
  const e = erteleme();
  if (e && e.zaman > an) return { kod: 'ertelendi', mesaj: e.mesaj };
  return null;
}

let otomatikSuruyor = false;

// Zamanlayıcıdan çağrılır; koşullar uygunsa yöneticinin "Şimdi güncelle" düğmesiyle aynı akışı başlatır.
async function otomatikDene() {
  if (otomatikSuruyor) return { basladi: false, engel: { kod: 'suruyor' } };
  otomatikSuruyor = true;
  try {
    const engel = otomatikEngel();
    if (engel) {
      if (['son_satis', 'kullanici_etkin', 'acik_islem', 'yakin_islem'].includes(engel.kod)) yenidenPlanla(engel);
      return { basladi: false, engel };
    }
    const hedef = hedefAdi(sonucuDogrula(durum.sonuc), kurulumTuru(ayar.surumFn()));
    console.error(`Otomatik güncelleme başlıyor: ${hedef}`);
    try {
      return await guncelle({ hedef, kullanici: OTOMATIK_KULLANICI, otomatik: true });
    } catch (hata) {
      if (!(hata instanceof GuncellemeHatasi)) throw hata;
      console.warn('Otomatik güncelleme başlamadı:', hata.message);
      return { basladi: false, engel: { kod: hata.kod, mesaj: hata.message } };
    }
  } finally {
    otomatikSuruyor = false;
  }
}

// Arayüz için: ayar, şu anki engel ve yeni sürüm bekliyorsa ne zaman kurulacağı.
function otomatikDurum() {
  const a = otomatikAyar();
  const engel = otomatikEngel({ ayarlar: a });
  const bekliyor = Boolean(engel && engel.kod === 'pencere_disi');
  const pencereSimdi = a.acik && pencereIcinde(a);
  const basSaat = Number(a.baslangic.slice(0, 2));
  const e = erteleme();
  const planlanabilir = !engel || ['pencere_disi', 'ertelendi', 'son_satis', 'kullanici_etkin', 'acik_islem', 'yakin_islem'].includes(engel.kod);
  const mesgulBekleme = ['son_satis', 'kullanici_etkin', 'acik_islem', 'yakin_islem'].includes(engel?.kod) ? ayar.simdi() + YENIDEN_DENEME : 0;
  const sonraki = a.acik && planlanabilir ? sonrakiPencere(Math.max(ayar.simdi(), e?.zaman || 0, mesgulBekleme)) : null;
  return {
    ...a,
    pencere_icinde: pencereSimdi,
    sonraki_deneme: sonraki === null ? null : new Date(sonraki).toISOString(),
    erteleme_bitis: e ? new Date(e.zaman).toISOString() : null,
    // sonraki: 'simdi' (pencere açık, koşullar uygunsa birkaç dakikada başlar), 'bu_gece' ya da 'pencerede'
    sonraki: !engel ? 'simdi' : (bekliyor ? (basSaat >= 18 || basSaat < 6 ? 'bu_gece' : 'pencerede') : null),
    engel: engel && !['kapali', 'yeni_surum_yok', 'pencere_disi'].includes(engel.kod) ? engel : null
  };
}

// ---- Durum (API) ----
function disaUzak(uzak) {
  if (!uzak || typeof uzak !== 'object') return null;
  const notlar = Array.isArray(uzak.notlar) ? uzak.notlar : [];
  return {
    etiket: uzak.etiket ?? null,
    commit: uzak.commit ?? null,
    kisa: uzak.kisa ?? null,
    tarih: uzak.tarih ?? null,
    mesaj: uzak.mesaj ?? null,
    boyut: Number.isSafeInteger(uzak.boyut) ? uzak.boyut : null,
    notlar
  };
}

function guncellenebilirMi(sonuc, tur) {
  sonuc = sonucuDogrula(sonuc);
  return Boolean(sonuc && sonuc.durum === 'yeni_surum_var' && tur !== 'bilinmiyor' && ayar.platform === 'win32' && !islemSuruyor());
}

function islemSuruyor() {
  return Boolean(islem && islem.asama !== 'hata');
}

async function durumGetir() {
  onbellekOku();
  bekleyeniSonuclandir();
  if (!durum.son_kontrol) await kontrolEt().catch(() => {});
  const yerel = ayar.surumFn();
  const tur = kurulumTuru(yerel);
  const s = sonucuDogrula(durum.sonuc, yerel) || { durum: 'bilinmiyor' };
  const bekleyen = jsonOku('guncelleme_bekleyen', null);
  return {
    durum: s.durum,
    aciklama: s.aciklama || null,
    yerel,
    uzak: disaUzak(s.uzak),
    kurulum_turu: tur,
    kurulu_surum: yerelSurumAdi(yerel),
    son_kontrol: durum.son_kontrol,
    son_hata: durum.son_hata,
    guncellenebilir: guncellenebilirMi(s, tur),
    islem: islem ? { asama: islem.asama, mesaj: islem.hata || ASAMA_METNI[islem.asama], hedef: islem.hedef, baslangic: islem.baslangic } : null,
    bekleyen: bekleyen && typeof bekleyen === 'object' ? { yeni: bekleyen.yeni, eski: bekleyen.eski, zaman: bekleyen.zaman } : null,
    gecmis: gecmis(),
    otomatik: otomatikDurum()
  };
}

// ---- İndirme ----
function adresDenetle(adres, ilk) {
  let u;
  try {
    u = new URL(adres);
  } catch {
    throw new GuncellemeHatasi('İndirme adresi geçersiz.', 'adres_izinsiz');
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || !IZINLI_SUNUCULAR.has(u.hostname)) {
    throw new GuncellemeHatasi('İndirme izin verilmeyen bir adrese yönlendirildi.', 'adres_izinsiz');
  }
  if ((ilk || u.hostname === 'github.com') && !u.pathname.startsWith(`/${surum.DEPO}/releases/download/`)) {
    throw new GuncellemeHatasi('İndirme beklenen yayın adresinden yapılmıyor.', 'adres_izinsiz');
  }
  return u.href;
}

async function indir(adres, { enCok, hedef, zamanAsimi }) {
  let simdiki = adresDenetle(adres, true);
  for (let adim = 0; adim <= EN_COK_YONLENDIRME; adim++) {
    const yanit = await ayar.fetchFn(simdiki, {
      redirect: 'manual',
      headers: { Accept: 'application/octet-stream', 'User-Agent': 'eczam-guncelleme' },
      signal: AbortSignal.timeout(zamanAsimi)
    });
    if ([301, 302, 303, 307, 308].includes(yanit.status)) {
      const konum = yanit.headers && yanit.headers.get('location');
      if (!konum) throw new GuncellemeHatasi('GitHub yönlendirme adresi vermedi.', 'indirme_hatasi');
      simdiki = adresDenetle(new URL(konum, simdiki).href, false);
      continue;
    }
    if (!yanit.ok || !yanit.body) throw new GuncellemeHatasi(`İndirme başarısız (HTTP ${yanit.status}).`, 'indirme_hatasi');
    const uzunluk = Number(yanit.headers && yanit.headers.get('content-length'));
    if (Number.isFinite(uzunluk) && uzunluk > enCok) throw new GuncellemeHatasi('İndirilen dosya beklenenden büyük.', 'indirme_hatasi');
    const ozet = crypto.createHash('sha256');
    const parcalar = [];
    let boyut = 0;
    const dosya = hedef ? await fsp.open(hedef, 'wx', 0o600) : null;
    try {
      for await (const parca of yanit.body) {
        const tampon = Buffer.from(parca);
        boyut += tampon.length;
        if (boyut > enCok) throw new GuncellemeHatasi('İndirilen dosya beklenenden büyük.', 'indirme_hatasi');
        ozet.update(tampon);
        if (dosya) await dosya.write(tampon);
        else parcalar.push(tampon);
      }
      if (dosya) await dosya.sync();
    } finally {
      if (dosya) await dosya.close();
    }
    return { boyut, sha256: ozet.digest('hex'), icerik: dosya ? null : Buffer.concat(parcalar) };
  }
  throw new GuncellemeHatasi('Çok fazla yönlendirme.', 'indirme_hatasi');
}

function ozetCoz(icerik) {
  const ilk = String(icerik).replace(/^\uFEFF/, '').split(/\r?\n/)[0].trim();
  const m = /^([0-9a-fA-F]{64})(?:\s+\*?(\S+))?$/.exec(ilk);
  if (!m || (m[2] && m[2] !== KURULUM_ADI)) throw new GuncellemeHatasi('SHA-256 özet dosyası okunamadı.', 'ozet_gecersiz');
  return m[1].toLowerCase();
}

function geciciKlasorMu(klasor) {
  if (typeof klasor !== 'string') return false;
  const kok = path.resolve(ayar.geciciKok);
  const tam = path.resolve(klasor);
  return path.dirname(tam) === kok && path.basename(tam).startsWith(GECICI_ONEK);
}

function klasorSil(klasor) {
  if (geciciKlasorMu(klasor)) fs.rmSync(klasor, { recursive: true, force: true });
}

// ---- Bekleyen güncellemenin sonucu (sunucu yeniden açılınca) ----
function bekleyeniSonuclandir() {
  const b = jsonOku('guncelleme_bekleyen', null);
  if (!b || typeof b !== 'object') return null;
  let kod = null;
  if (geciciKlasorMu(b.klasor)) {
    try {
      const metin = fs.readFileSync(path.join(b.klasor, 'sonuc.txt'), 'utf8').trim();
      if (/^-?\d{1,10}$/.test(metin)) kod = Number(metin);
    } catch { /* kurulum henüz bitmedi */ }
  }
  const yerel = ayar.surumFn();
  const basarili = b.tur === 'sihirbaz'
    ? yerel.etiket === b.yeni && (kod === null || kod === 0)
    : kod === 0 && Boolean(yerel.commit) && yerel.commit !== b.eskiCommit;
  const yas = ayar.simdi() - Date.parse(b.zaman);
  if (!basarili && kod === null && Number.isFinite(yas) && yas < BEKLEYEN_ZAMAN_ASIMI) return b;
  db().ayarYaz('guncelleme_bekleyen', '');
  let aciklama = null;
  if (!basarili) {
    aciklama = kod === null ? 'Kurulum sonucu alınamadı' : `Kurulum çıkış kodu ${kod}`;
    if (kod === 0 && b.tur === 'sihirbaz') aciklama = 'Kurulum bitti ama sürüm değişmedi';
  }
  gecmiseYaz({
    tur: b.tur, eski: b.eski, yeni: b.tur === 'sihirbaz' || !basarili ? b.yeni : yerelSurumAdi(yerel),
    sonuc: basarili ? 'basarili' : 'basarisiz', aciklama, kullanici: b.kullanici || null, otomatik: b.otomatik === true
  });
  klasorSil(b.klasor);
  if (islem && islem.asama === 'yeniden_basliyor') islem = null;
  return null;
}

// ---- Güncelleme ----
function asama(ad) {
  islem.asama = ad;
  console.error(`Güncelleme: ${ASAMA_METNI[ad]}`);
}

async function sihirbazAdimlari(uzak, yerel, kullanici, otomatik) {
  const klasor = await fsp.mkdtemp(path.join(ayar.geciciKok, GECICI_ONEK));
  let devret = false;
  try {
    const temel = `https://github.com/${surum.DEPO}/releases/download/${uzak.etiket}/`;
    asama('indiriliyor');
    const ozetDosyasi = await indir(temel + KURULUM_ADI + '.sha256', { enCok: EN_BUYUK_OZET, zamanAsimi: 30 * 1000 });
    const beklenen = ozetCoz(ozetDosyasi.icerik.toString('utf8'));
    const kurulumDosyasi = path.join(klasor, KURULUM_ADI);
    const inen = await indir(temel + KURULUM_ADI, { enCok: Math.min(EN_BUYUK_KURULUM, uzak.boyut || EN_BUYUK_KURULUM), hedef: kurulumDosyasi, zamanAsimi: 15 * 60 * 1000 });
    asama('dogrulaniyor');
    if (uzak.boyut && inen.boyut !== uzak.boyut) throw new GuncellemeHatasi('İndirilen dosyanın boyutu yayındakiyle aynı değil.', 'boyut_tutmadi');
    if (!crypto.timingSafeEqual(Buffer.from(inen.sha256, 'hex'), Buffer.from(beklenen, 'hex'))) {
      fs.rmSync(kurulumDosyasi, { force: true });
      throw new GuncellemeHatasi('Kurulum dosyasının SHA-256 özeti tutmadı; dosya silindi, kurulum yapılmadı.', 'sha_tutmadi');
    }
    // Kurulumdan hemen önce sürüm yeniden denetlenir (geri sürüme izin yok).
    const simdiki = ayar.surumFn();
    if (!surum.KARARLI_ETIKET.test(simdiki.etiket || '') || surum.etiketKarsilastir(uzak.etiket, simdiki.etiket) <= 0) {
      throw new GuncellemeHatasi('Yayındaki sürüm kurulu sürümden yeni değil; kurulum yapılmadı.', 'eski_surum');
    }
    kurulumOncesiDenetle(otomatik);
    asama('yedek');
    await yedekAdimi();
    kurulumOncesiDenetle(otomatik);
    asama('kuruluyor');
    db().ayarYaz('guncelleme_bekleyen', JSON.stringify({ tur: 'sihirbaz', eski: yerel.etiket, yeni: uzak.etiket, klasor, zaman: zaman(), kullanici, otomatik }));
    try {
      await ayar.baslatici({ tur: 'sihirbaz', klasor, kurulumDosyasi, kok: ayar.kok });
    } catch (hata) {
      db().ayarYaz('guncelleme_bekleyen', '');
      throw hata instanceof GuncellemeHatasi ? hata : new GuncellemeHatasi('Kurulum başlatılamadı: ' + hata.message, 'baslatilamadi');
    }
    devret = true;
    asama('yeniden_basliyor');
  } finally {
    if (!devret) klasorSil(klasor);
  }
}

async function gitAdimlari(uzak, yerel, kullanici, otomatik) {
  const klasor = await fsp.mkdtemp(path.join(ayar.geciciKok, GECICI_ONEK));
  let devret = false;
  try {
    kurulumOncesiDenetle(otomatik);
    asama('yedek');
    await yedekAdimi();
    kurulumOncesiDenetle(otomatik);
    asama('kuruluyor');
    db().ayarYaz('guncelleme_bekleyen', JSON.stringify({ tur: 'git', eski: yerel.kisa, eskiCommit: yerel.commit, yeni: uzak.kisa, klasor, zaman: zaman(), kullanici, otomatik }));
    try {
      await ayar.baslatici({ tur: 'git', klasor, kok: ayar.kok });
    } catch (hata) {
      db().ayarYaz('guncelleme_bekleyen', '');
      throw hata instanceof GuncellemeHatasi ? hata : new GuncellemeHatasi('Güncelleme başlatılamadı: ' + hata.message, 'baslatilamadi');
    }
    devret = true;
    asama('yeniden_basliyor');
  } finally {
    if (!devret) klasorSil(klasor);
  }
}

async function yedekAdimi() {
  let sonuc;
  try {
    sonuc = await ayar.yedekAl();
  } catch (hata) {
    throw new GuncellemeHatasi('Veritabanı yedeği alınamadı: ' + hata.message, 'yedek_hatasi');
  }
  if (!sonuc || sonuc.basarili !== true) {
    throw new GuncellemeHatasi('Veritabanı yedeği doğrulanamadı; güncelleme yapılmadı.' + (sonuc && sonuc.hata ? ' ' + sonuc.hata : ''), 'yedek_hatasi');
  }
}

// Yalnızca yönetici çağırır (rota denetler). hedef: kullanıcının pencerede gördüğü sürüm; arada değiştiyse durur.
async function guncelle({ hedef, kullanici, otomatik = false } = {}) {
  otomatik = otomatik === true;
  if (islemSuruyor()) throw new GuncellemeHatasi('Bir güncelleme zaten sürüyor.', 'suruyor');
  if (jsonOku('guncelleme_bekleyen', null)) throw new GuncellemeHatasi('Önceki güncellemenin sonucu bekleniyor.', 'suruyor');
  if (ayar.platform !== 'win32') throw new GuncellemeHatasi('Tek tıkla güncelleme yalnızca Windows kurulumunda kullanılabilir.', 'platform');
  const yerel = ayar.surumFn();
  const tur = kurulumTuru(yerel);
  if (tur === 'bilinmiyor') throw new GuncellemeHatasi('Kurulum türü bilinmiyor; güncelleme elle yapılmalı.', 'kurulum_bilinmiyor');
  islem = { asama: 'kontrol', hedef: typeof hedef === 'string' ? hedef.slice(0, 64) : null, baslangic: zaman(), hata: null };
  let uzak;
  try {
    // Önbellek değil, GitHub'ın şu anki yanıtı kullanılır.
    const sonuc = await surum.guncellemeKontrol(ayar.fetchFn, yerel);
    if (sonuc.durum === 'kontrol_edilemedi') throw new GuncellemeHatasi(sonuc.aciklama || 'Güncelleme kontrol edilemedi.', 'kontrol_edilemedi', 502);
    if (sonuc.durum !== 'yeni_surum_var') {
      throw new GuncellemeHatasi(sonuc.durum === 'guncel' ? 'Program zaten güncel; daha eski ya da aynı sürüm kurulmaz.' : (sonuc.aciklama || 'Yeni sürüm bulunamadı.'), 'yeni_surum_yok');
    }
    uzak = sonuc.uzak;
    if (tur === 'sihirbaz' && surum.etiketKarsilastir(uzak.etiket, yerel.etiket) <= 0) {
      throw new GuncellemeHatasi('Yayındaki sürüm kurulu sürümden yeni değil.', 'eski_surum');
    }
    const gorulen = tur === 'sihirbaz' ? uzak.etiket : uzak.kisa;
    if (!hedef || hedef !== gorulen) throw new GuncellemeHatasi('Yayındaki sürüm değişti; pencereyi yenileyip yeniden deneyin.', 'hedef_degisti');
    durum.sonuc = sonuc;
    durum.son_kontrol = zaman();
    durum.son_hata = null;
    onbellekYaz();
  } catch (hata) {
    islem = null;
    throw hata;
  }
  const adimlar = tur === 'sihirbaz' ? sihirbazAdimlari : gitAdimlari;
  islemSozu = arkaIs(() => adimlar(uzak, yerel, kullanici, otomatik), { bekle: true }).catch((hata) => {
    if (hata instanceof GuncellemeErtelemesi) {
      islem = otomatik ? null : { ...islem, asama: 'hata', hata: hata.message };
      return;
    }
    const mesaj = hata instanceof GuncellemeHatasi ? hata.message : 'Güncelleme tamamlanamadı: ' + hata.message;
    islem = { ...islem, asama: 'hata', hata: mesaj };
    gecmiseYaz({ tur, eski: yerelSurumAdi(yerel), yeni: tur === 'sihirbaz' ? uzak.etiket : uzak.kisa, sonuc: 'basarisiz', aciklama: mesaj, kullanici: kullanici || null, otomatik });
  });
  return { basladi: true, hedef: tur === 'sihirbaz' ? uzak.etiket : uzak.kisa };
}

module.exports = {
  ayarla,
  sifirla,
  kontrolEt,
  durumGetir,
  guncelle,
  zamanlayiciBaslat,
  bekleyeniSonuclandir,
  otomatikAyar,
  otomatikAyarCoz,
  otomatikAyarKaydet,
  otomatikDurum,
  otomatikDene,
  ertele,
  etkinlikBildir,
  zamanlayiciAdimi,
  sonIslem: () => islemSozu,
  GuncellemeHatasi,
  _ic: { pencereIcinde, mesgulMu, otomatikEngel, indir, adresDenetle, ozetCoz, varsayilanBaslatici, guncelleBetigi, WMI_BETIGI, varsayilanYedek, guvenliYol, GECICI_ONEK }
};
