// Tek tıkla güncelleme: arka planda sürüm kontrolü (açılışta ve 6 saatte bir), sonuç önbelleği,
// kurulum sihirbazı için doğrulanmış indirme + sessiz kurulum, git kurulumu için eczam-guncelle.bat.
// Güvenlik: yalnızca sabit GitHub deposunun yayın dosyaları indirilir (yönlendirme yalnızca GitHub varlık
// sunucularına), SHA-256 tutmazsa dosya silinir, eski ya da aynı sürüme dönülmez, kurulumdan önce
// doğrulanmış veritabanı yedeği alınır. Ağ, yedek ve kurulum adımları testte sahtelenebilir (ayarla()).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const surum = require('./surum');

const ALTI_SAAT = 6 * 60 * 60 * 1000;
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
  const alinan = await yedek.aktarimOncesiYedekAl();
  const test = yedek.yedekTestiSonucu(alinan.dosya);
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
function varsayilanBaslatici({ tur, klasor, kurulumDosyasi, kok }) {
  const { spawn } = require('node:child_process');
  const satirlar = ['@echo off', 'chcp 65001 >nul'];
  const sonuc = guvenliYol(path.join(klasor, 'sonuc.txt'));
  if (tur === 'sihirbaz') {
    satirlar.push(
      `"${guvenliYol(kurulumDosyasi)}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /LOG="${guvenliYol(path.join(klasor, 'kurulum.log'))}"`,
      `echo %ERRORLEVEL%>"${sonuc}"`,
      `wscript //B //Nologo "${guvenliYol(path.join(kok, 'kurulum', 'eczam-gizli-baslat.vbs'))}"`
    );
  } else {
    satirlar.push(
      `call "${guvenliYol(path.join(kok, 'kurulum', 'eczam-guncelle.bat'))}" sessiz`,
      `echo %ERRORLEVEL%>"${sonuc}"`
    );
  }
  const betik = path.join(klasor, 'guncelle.cmd');
  fs.writeFileSync(betik, satirlar.join('\r\n') + '\r\n', { flag: 'wx' });
  const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  const surec = spawn(cmd, ['/d', '/c', betik], { cwd: klasor, detached: true, stdio: 'ignore', windowsHide: true });
  surec.unref();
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
    durum.sonuc = v.sonuc;
    durum.son_kontrol = v.son_kontrol;
    durum.son_hata = typeof v.son_hata === 'string' ? v.son_hata.slice(0, 300) : null;
  } catch { /* önbellek yoksa ya da bozuksa yeniden kontrol edilir */ }
}

function onbellekYaz() {
  if (!ayar.onbellekDosyasi) return;
  const gecici = ayar.onbellekDosyasi + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.mkdirSync(path.dirname(ayar.onbellekDosyasi), { recursive: true });
    fs.writeFileSync(gecici, JSON.stringify({ sonuc: durum.sonuc, son_kontrol: durum.son_kontrol, son_hata: durum.son_hata }), { flag: 'wx' });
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

function onbellekTaze() {
  const t = Date.parse(durum.son_kontrol);
  return Number.isFinite(t) && ayar.simdi() - t < ALTI_SAAT && ayar.simdi() >= t;
}

function zamanlayiciBaslat() {
  if (zamanlayici) return zamanlayici;
  onbellekOku();
  bekleyeniSonuclandir();
  setTimeout(() => {
    if (!onbellekTaze()) kontrolEt().catch(() => {});
  }, 30 * 1000).unref();
  zamanlayici = setInterval(() => {
    bekleyeniSonuclandir();
    if (!onbellekTaze()) kontrolEt().catch(() => {});
  }, 15 * 60 * 1000);
  zamanlayici.unref();
  return zamanlayici;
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
  const s = durum.sonuc || { durum: 'bilinmiyor' };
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
    gecmis: gecmis()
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
  gecmiseYaz({ tur: b.tur, eski: b.eski, yeni: b.tur === 'sihirbaz' ? b.yeni : yerelSurumAdi(yerel), sonuc: basarili ? 'basarili' : 'basarisiz', aciklama, kullanici: b.kullanici || null });
  klasorSil(b.klasor);
  if (islem && islem.asama === 'yeniden_basliyor') islem = null;
  return null;
}

// ---- Güncelleme ----
function asama(ad) {
  islem.asama = ad;
  console.error(`Güncelleme: ${ASAMA_METNI[ad]}`);
}

async function sihirbazAdimlari(uzak, yerel, kullanici) {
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
    asama('yedek');
    await yedekAdimi();
    asama('kuruluyor');
    db().ayarYaz('guncelleme_bekleyen', JSON.stringify({ tur: 'sihirbaz', eski: yerel.etiket, yeni: uzak.etiket, klasor, zaman: zaman(), kullanici }));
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

async function gitAdimlari(uzak, yerel, kullanici) {
  const klasor = await fsp.mkdtemp(path.join(ayar.geciciKok, GECICI_ONEK));
  let devret = false;
  try {
    asama('yedek');
    await yedekAdimi();
    asama('kuruluyor');
    db().ayarYaz('guncelleme_bekleyen', JSON.stringify({ tur: 'git', eski: yerel.kisa, eskiCommit: yerel.commit, yeni: uzak.kisa, klasor, zaman: zaman(), kullanici }));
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
async function guncelle({ hedef, kullanici } = {}) {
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
  islemSozu = adimlar(uzak, yerel, kullanici).catch((hata) => {
    const mesaj = hata instanceof GuncellemeHatasi ? hata.message : 'Güncelleme tamamlanamadı: ' + hata.message;
    islem = { ...islem, asama: 'hata', hata: mesaj };
    gecmiseYaz({ tur, eski: yerelSurumAdi(yerel), yeni: tur === 'sihirbaz' ? uzak.etiket : uzak.kisa, sonuc: 'basarisiz', aciklama: mesaj, kullanici: kullanici || null });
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
  sonIslem: () => islemSozu,
  GuncellemeHatasi,
  _ic: { indir, adresDenetle, ozetCoz, varsayilanBaslatici, varsayilanYedek, guvenliYol, GECICI_ONEK }
};
