// Yerel veri bulucu: Eczam'in kuruldugu bilgisayarda yuklu eczane programlarini ve
// veri kaynaklarini bulur, okunabilenleri tabloya cevirir.
//  - Klasor taramasi: program klasorlerindeki .dbf/.db/.xls/.csv/.sql/.mdb/.bak ... dosyalari
//  - Windows "yuklu programlar" listesi (kayit defteri)
//  - Yerel SQL Server orneklerindeki veritabanlari (Windows kimlik dogrulamasiyla, salt okunur SELECT)
//  - Access (.mdb/.accdb) dosyalari (Windows'un OLE DB surucusuyle)
// SQL Server / Access okumasi Windows'ta yerlesik PowerShell ile yapilir; ek program kurulmaz.
// Hicbir kaynaga yazilmaz: yalnizca okunur.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { okumaHatasiMetni, veritabaniTablosu, EN_FAZLA_SATIR } = require('./veriOkuyucu');
const { DISK_ESIGI, EN_COK_DISK_SATIRI, satirMetinleri } = require('./tabloDisk');
const EN_COK_ACCESS_TABLOSU = 40; // her tablo ayrı PowerShell süreciyle belleğe alınır
const V = require('./veriTasima');
const yedekIsleri = require('./sqlYedekIsleri');

const ANAHTAR = /eczane|farma|pharma|ecza|medula|ilac|ilaç|recete|reçete/i;
const KENDIMIZ = /eczam/i; // kendi kurulumumuzu atla
const VERI_UZANTI = new Set(['dbf', 'db', 'sqlite', 's3db', 'db3', 'xls', 'xlsx', 'csv', 'txt', 'sql', 'json', 'zip', 'mdb', 'accdb', 'bak', 'fdb', 'gdb', 'mdf', 'ndf']);
const SQL_YEDEK_UZANTI = new Set(['bak', 'mdf', 'ndf']); // başlığına bakılır, her boyda okunur
const OKUNUR = new Set(['dbf', 'db', 'sqlite', 's3db', 'db3', 'xls', 'xlsx', 'csv', 'txt', 'sql', 'json', 'zip']);
const FIREBIRD_UZANTI = new Set(['fdb', 'gdb']);
const KAYNAK_PROFIL_ANAHTARLARI = Object.freeze({
  eski: 'Eski program',
  ana: 'Ana program'
});
const PROFIL_TABLO_TURLERI = new Set(['urun', 'musteri', 'tedarikci', 'gecmis_satis', 'atla']);
const AYAR_UZANTI = new Set(['ini', 'config', 'xml']);
const EN_FAZLA_AYAR_DOSYA = 100;
const EN_BUYUK_AYAR_DOSYA = 1024 * 1024;
const EN_FAZLA_SQL_IPUCU = 50;
const SUNUCU_ANAHTAR = new Set([
  'datasource', 'server', 'servername', 'sqlserver', 'sqlservername', 'sqlsunucu',
  'dbserver', 'dbservername', 'dbsunucu', 'sunucu', 'sunucuadi', 'veritabanisunucu',
  'veritabanisunucusu', 'sqlhost', 'dbhost', 'networkaddress', 'addr', 'address'
]);
const VT_ANAHTAR = new Set([
  'initialcatalog', 'database', 'databasename', 'catalog', 'dbname', 'dbadi',
  'veritabani', 'veritabaniadi', 'vtadi', 'sqldb', 'sqldatabase', 'sqlveritabani'
]);
const DISI_BOLUM = /^(mail|smtp|pop3|imap|ftp|sftp|proxy|http|https|web|api|update|guncelleme?|sms|medula|its|efatura|earsiv)$/i;
const DB_BOLUM = /^(db|sql|database|veritabani|baglanti|connection|vt|mssql|sqlserver)/i;
const SISTEM_VT = new Set(['master', 'tempdb', 'model', 'msdb']);
const ATLA_KLASOR = /^(node_modules|\.git|windows|winsxs|\$recycle\.bin|system volume information|temp|tmp|cache|logs?|backup_old)$/i;
const SISTEM_KLASOR_PARCA = /^(windows|windows\.old|winsxs|system32|syswow64|\$recycle\.bin|system volume information|recovery|boot|perflogs|msocache|windowsapps|windowspowershell|config\.msi|\$winreagent|\$windows\.~bt)$/i;
const EN_FAZLA_DOSYA = 400;
const EN_BUYUK_DOSYA = 1.5 * 1024 * 1024 * 1024;

function kokIcinde(kok, yol) {
  const fark = path.relative(kok, yol);
  return !path.isAbsolute(fark) && fark.split(path.sep)[0] !== '..';
}

function sistemKlasoruMu(yol) {
  const sistemKoku = process.env.SystemRoot;
  if (sistemKoku && path.isAbsolute(yol) && kokIcinde(sistemKoku, yol)) return true;
  return String(yol || '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .some((p) => SISTEM_KLASOR_PARCA.test(p));
}

function izinHatasiMi(err) {
  return Boolean(err && (err.code === 'EACCES' || err.code === 'EPERM'));
}

function sqlHataNedeni(err) {
  const metin = `${err?.code || ''} ${err?.message || ''} ${err?.stderr || ''}`.toLocaleLowerCase('tr-TR');
  if (err?.killed || err?.code === 'ETIMEDOUT' || /timeout|zaman a[sş][ıi]m/.test(metin)) {
    return { kod: 'zaman_asimi', neden: 'SQL Server yanıt vermedi (zaman aşımı). Servisin çalıştığını kontrol edin.' };
  }
  if (izinHatasiMi(err) || /login failed|access denied|permission|yetki|izin|oturum a[çc][ıi]lamad|18456|229/.test(metin)) {
    return { kod: 'izin_yok', neden: 'SQL Server bağlantı izni reddedildi (Windows kullanıcısının okuma yetkisi yok).' };
  }
  if (/connection refused|ba[ğg]lant[ıi] reddedildi|network-related|instance-specific|could not open a connection|server was not found|named pipes|tcp provider|servis/.test(metin)) {
    return { kod: 'baglanti_reddedildi', neden: 'SQL Server bağlantısı reddedildi veya servis çalışmıyor.' };
  }
  return { kod: 'baglanti_reddedildi', neden: 'SQL Server örneğine bağlanılamadı (servis çalışmıyor ya da bağlantı reddedilmiş olabilir).' };
}

function powershellHataNedeni(err) {
  const metin = `${err?.code || ''} ${err?.message || ''}`.toLocaleLowerCase('tr-TR');
  if (err?.killed || err?.code === 'ETIMEDOUT' || /timeout|zaman a[sş][ıi]m/.test(metin)) {
    return { bolum: 'sistem', kod: 'zaman_asimi', hedef: 'Yüklü programlar ve SQL Server', neden: 'Program ve SQL Server taraması zaman aşımına uğradı.' };
  }
  if (izinHatasiMi(err) || /access denied|permission|yetki|izin/.test(metin)) {
    return { bolum: 'sistem', kod: 'izin_yok', hedef: 'Yüklü programlar ve SQL Server', neden: 'Yüklü programlar ve SQL Server örnekleri için erişim izni yok.' };
  }
  return { bolum: 'sistem', kod: 'powershell_hatasi', hedef: 'Yüklü programlar ve SQL Server', neden: 'PowerShell çalıştırılamadı; yüklü programlar ve SQL Server servisleri taranamadı.' };
}

function desteklenirMi() {
  if (process.env.ECZAM_DEMO === '1') return { destek: false, neden: 'Deneme sürümünde bilgisayar taraması kapalı.' };
  if (process.env.RENDER || process.env.ECZAM_BULUT === '1') return { destek: false, neden: 'Sunucu bulutta çalışıyor; eczane bilgisayarındaki programlara erişemez. Eczam\'ı eczane bilgisayarına kurup oradan çalıştırın.' };
  if (process.platform !== 'win32' && !process.env.ECZAM_TARAMA_KOKLERI) return { destek: false, neden: 'Otomatik bulma Windows bilgisayarlarda çalışır.' };
  return { destek: true };
}

function taramaKokleri() {
  if (process.env.ECZAM_TARAMA_KOKLERI) {
    return process.env.ECZAM_TARAMA_KOKLERI.split(';').map((k) => k.trim()).filter(Boolean).map((kok) => {
      try { return fs.realpathSync.native(kok); } catch { return path.resolve(kok); }
    });
  }
  return ['C:\\', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData', path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Desktop'), 'D:\\', 'E:\\'];
}

function gezginKokleri() {
  const etiketler = ['C:', 'Program Files', 'Program Files (x86)', 'ProgramData', 'Belgeler', 'Masaüstü', 'D:', 'E:'];
  return taramaKokleri().flatMap((yol, i) => {
    const tamYol = path.resolve(yol);
    if (!gezginYolu(tamYol, [tamYol])) return [];
    return [{ ad: process.env.ECZAM_TARAMA_KOKLERI ? path.basename(tamYol) : etiketler[i], yol: tamYol }];
  });
}

function gezginYolu(yol, kokler = taramaKokleri().map((k) => path.resolve(k)), dosya = false) {
  if (typeof yol !== 'string' || !path.isAbsolute(yol) || path.resolve(yol) !== yol || sistemKlasoruMu(yol)) return null;
  if (!kokler.some((kok) => kokIcinde(kok, yol))) return null;
  try {
    const st = fs.lstatSync(yol);
    if (dosya ? !st.isFile() : !st.isDirectory()) return null;
    // Sembolik bağlantı, junction ve kısa Windows adlarıyla kök denetiminin aşılmasını engeller.
    const gercek = fs.realpathSync.native(yol);
    if (path.relative(yol, gercek) !== '' || sistemKlasoruMu(gercek)) return null;
    return gercek;
  } catch {
    return null;
  }
}

function klasorListele(yol) {
  const dizin = gezginYolu(yol);
  if (!dizin) return null;
  try {
    const girdiler = fs.readdirSync(dizin, { withFileTypes: true })
      .filter((g) => !sistemKlasoruMu(g.name) && (g.isDirectory() || g.isFile()))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'tr-TR'));
    return { girdiler: girdiler.map((g) => ({ ad: g.name, klasor: g.isDirectory(), ...(g.isDirectory() ? { yol: path.join(dizin, g.name) } : {}) })) };
  } catch {
    return null;
  }
}

function anahtarNormal(s) {
  return String(s || '')
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]/g, '');
}

function xmlCoz(s) {
  return String(s || '')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/gi, '&');
}

function sunucuTemizle(ham) {
  let s = String(ham || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(?:tcp|np|lpc):/i, '').trim();
  if (!s || s.length > 128) return null;
  if (/[;=\r\n<>|?*"]/.test(s)) return null;
  if (/^[a-z]:[\\/]/i.test(s) || /^\\\\[^\\]+\\[^\\]+\\/i.test(s)) return null;
  if (/\.(?:mdb|accdb|db|sqlite|s3db|db3|fdb|gdb|mdf|ldf|bak|xml|ini|config|exe|dll|txt|csv|xls|xlsx|json)$/i.test(s)) return null;
  if (/^https?:\/\//i.test(s)) return null;
  if (!/^[\p{L}\p{N}._()\\,:-]+$/u.test(s)) return null;
  if (s.split('\\').length > 2) return null;
  return s;
}

function veritabaniTemizle(ham) {
  let s = String(ham || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) || (s.startsWith('[') && s.endsWith(']'))) {
    s = s.slice(1, -1).trim();
  }
  if (!s || s.length > 128) return null;
  if (/[;=\r\n<>|?*\\/:"]/.test(s)) return null;
  if (/\.(?:mdb|accdb|db|sqlite|s3db|db3|fdb|gdb|mdf|ldf|bak|xml|ini|config|exe|dll)$/i.test(s)) return null;
  if (SISTEM_VT.has(s.toLocaleLowerCase('tr-TR'))) return null;
  return s;
}

// Baglanti dizesinden yalnizca sunucu ve veritabani adini cikarir; sifre/kullanici okunmaz.
function baglantiDizesiCoz(metin) {
  const s = String(metin || '').trim();
  const jdbc = s.match(/^jdbc:sqlserver:\/\/([^;/?#]+)(.*)$/i);
  if (jdbc) {
    const sunucu = sunucuTemizle(jdbc[1].replace(/:(\d+)$/, ',$1'));
    const kalan = jdbc[2] ? baglantiDizesiCoz(`server=x;${jdbc[2]}`) : null;
    const veritabani = kalan?.veritabani || null;
    return sunucu || veritabani ? { sunucu, veritabani } : null;
  }
  if (!s.includes('=')) return null;
  const parcalar = [];
  let mevcut = '';
  let tirnak = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (tirnak) {
      if (ch === tirnak) tirnak = '';
      mevcut += ch;
    } else if (ch === '"' || ch === "'") {
      tirnak = ch;
      mevcut += ch;
    } else if (ch === ';') {
      if (mevcut.trim()) parcalar.push(mevcut.trim());
      mevcut = '';
    } else {
      mevcut += ch;
    }
  }
  if (mevcut.trim()) parcalar.push(mevcut.trim());
  if (parcalar.length < 2) return null;

  let sunucu = null;
  let veritabani = null;
  let hostAday = null;
  let dbBelirtisi = false;
  for (const p of parcalar) {
    const eq = p.indexOf('=');
    if (eq <= 0) continue;
    const k = anahtarNormal(p.slice(0, eq));
    const v = p.slice(eq + 1).trim();
    if (SUNUCU_ANAHTAR.has(k)) {
      sunucu = sunucu || sunucuTemizle(v);
      dbBelirtisi = true;
    } else if (k === 'host') {
      hostAday = hostAday || sunucuTemizle(v);
    } else if (VT_ANAHTAR.has(k)) {
      veritabani = veritabani || veritabaniTemizle(v);
      dbBelirtisi = true;
    } else if ([
      'integratedsecurity', 'trustedconnection', 'provider', 'userid', 'uid', 'username',
      'driver', 'encrypt', 'trustservercertificate', 'multipleactiveresultsets',
      'applicationintent', 'attachdbfilename', 'port'
    ].includes(k)) {
      dbBelirtisi = true;
    }
  }
  if (!sunucu && hostAday && dbBelirtisi) sunucu = hostAday;
  if (!sunucu && !veritabani) return null;
  return { sunucu, veritabani };
}

function iniIpuclari(metin) {
  const sonuc = [];
  let bolum = '';
  let mevcut = { sunucu: null, veritabani: null, host: null };
  const kapat = () => {
    const hostGecerli = mevcut.host && (mevcut.veritabani || DB_BOLUM.test(bolum) || /\\|local|127\.0\.0\.1/i.test(mevcut.host));
    const s = mevcut.sunucu || (hostGecerli ? mevcut.host : null);
    if (s || mevcut.veritabani) sonuc.push({ sunucu: s, veritabani: mevcut.veritabani });
    mevcut = { sunucu: null, veritabani: null, host: null };
  };
  for (const hamSatir of String(metin || '').split(/\r?\n/)) {
    const satir = hamSatir.trim();
    if (!satir || satir.startsWith(';') || satir.startsWith('#') || satir.startsWith('//')) continue;
    const baslik = satir.match(/^\[([^\]]+)\]$/);
    if (baslik) {
      kapat();
      bolum = anahtarNormal(baslik[1]);
      continue;
    }
    const eq = satir.indexOf('=');
    if (eq <= 0) continue;
    const k = anahtarNormal(satir.slice(0, eq));
    const v = satir.slice(eq + 1).trim();
    if ((v.includes('=') && v.includes(';')) || /^jdbc:sqlserver:\/\//i.test(v)) {
      const c = baglantiDizesiCoz(v);
      if (c) {
        sonuc.push(c);
        continue;
      }
    }
    if (DISI_BOLUM.test(bolum)) continue;
    if (SUNUCU_ANAHTAR.has(k)) mevcut.sunucu = mevcut.sunucu || sunucuTemizle(v);
    else if (k === 'host') mevcut.host = mevcut.host || sunucuTemizle(v);
    else if (VT_ANAHTAR.has(k)) mevcut.veritabani = mevcut.veritabani || veritabaniTemizle(v);
  }
  kapat();
  return sonuc;
}

function xmlIpuclari(metin) {
  const temiz = String(metin || '').replace(/<!--[\s\S]*?-->/g, '');
  const sonuc = [];
  const genel = { sunucu: null, veritabani: null };
  const ozellikDesen = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

  const etiketDesen = /<([a-zA-Z0-9_:-]+)\b([^<>]*)\/?>/g;
  for (const es of temiz.matchAll(etiketDesen)) {
    const etiket = anahtarNormal(es[1]);
    const ozellikler = {};
    for (const oz of es[2].matchAll(ozellikDesen)) {
      ozellikler[anahtarNormal(oz[1])] = xmlCoz(oz[2] ?? oz[3] ?? '');
    }
    const degerler = Object.entries(ozellikler);
    if (!degerler.length) continue;

    let baglantiBulundu = false;
    for (const [, val] of degerler) {
      if ((val.includes('=') && val.includes(';')) || /^jdbc:sqlserver:\/\//i.test(val.trim())) {
        const c = baglantiDizesiCoz(val);
        if (c) {
          sonuc.push(c);
          baglantiBulundu = true;
        }
      }
    }
    if (baglantiBulundu) continue;

    const anahtarAd = ozellikler.key || ozellikler.name || ozellikler.ad;
    const anahtarDeger = ozellikler.value ?? ozellikler.deger;
    if (anahtarAd && anahtarDeger !== undefined) {
      const k = anahtarNormal(anahtarAd);
      if (SUNUCU_ANAHTAR.has(k)) genel.sunucu = genel.sunucu || sunucuTemizle(anahtarDeger);
      else if (VT_ANAHTAR.has(k)) genel.veritabani = genel.veritabani || veritabaniTemizle(anahtarDeger);
      continue;
    }

    if (DISI_BOLUM.test(etiket)) continue;
    let tagSunucu = null;
    let tagVt = null;
    for (const [k, val] of degerler) {
      if (SUNUCU_ANAHTAR.has(k)) tagSunucu = tagSunucu || sunucuTemizle(val);
      else if (VT_ANAHTAR.has(k)) tagVt = tagVt || veritabaniTemizle(val);
    }
    if (tagSunucu || tagVt) sonuc.push({ sunucu: tagSunucu, veritabani: tagVt });
  }

  const ayarDesen = /<setting\b[^>]*\bname\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>[\s\S]*?<value[^>]*>([^<>]*)<\/value>[\s\S]*?<\/setting>/gi;
  for (const es of temiz.matchAll(ayarDesen)) {
    const k = anahtarNormal(es[1] ?? es[2] ?? '');
    const val = xmlCoz(es[3] || '').trim();
    if (!val) continue;
    if ((val.includes('=') && val.includes(';')) || /^jdbc:sqlserver:\/\//i.test(val)) {
      const c = baglantiDizesiCoz(val);
      if (c) {
        sonuc.push(c);
        continue;
      }
    }
    if (SUNUCU_ANAHTAR.has(k)) genel.sunucu = genel.sunucu || sunucuTemizle(val);
    else if (VT_ANAHTAR.has(k)) genel.veritabani = genel.veritabani || veritabaniTemizle(val);
  }

  const ogeDesen = /<([a-zA-Z0-9_:-]+)(?:\s[^<>]*)?>([^<>]+)<\/\1>/g;
  for (const es of temiz.matchAll(ogeDesen)) {
    const k = anahtarNormal(es[1]);
    const val = xmlCoz(es[2]).trim();
    if (!val) continue;
    if ((val.includes('=') && val.includes(';')) || /^jdbc:sqlserver:\/\//i.test(val)) {
      const c = baglantiDizesiCoz(val);
      if (c) {
        sonuc.push(c);
        continue;
      }
    }
    if (SUNUCU_ANAHTAR.has(k)) genel.sunucu = genel.sunucu || sunucuTemizle(val);
    else if (VT_ANAHTAR.has(k)) genel.veritabani = genel.veritabani || veritabaniTemizle(val);
  }

  if (genel.sunucu || genel.veritabani) sonuc.push(genel);
  return sonuc;
}

function ayarIpuclariTekillestir(liste) {
  const gorulen = new Map();
  const vtliSunucular = new Set();
  for (const ip of liste) {
    if (!ip || (!ip.sunucu && !ip.veritabani)) continue;
    const sKey = (ip.sunucu || '').toLocaleLowerCase('tr-TR');
    const vKey = (ip.veritabani || '').toLocaleLowerCase('tr-TR');
    if (sKey && vKey) vtliSunucular.add(sKey);
    const anahtar = `${sKey}|${vKey}`;
    if (!gorulen.has(anahtar)) gorulen.set(anahtar, ip);
  }
  const sonuc = [];
  for (const ip of gorulen.values()) {
    const sKey = (ip.sunucu || '').toLocaleLowerCase('tr-TR');
    if (sKey && !ip.veritabani && vtliSunucular.has(sKey)) continue;
    sonuc.push(ip);
    if (sonuc.length >= EN_FAZLA_SQL_IPUCU) break;
  }
  return sonuc;
}

function ayarMetnindenIpucuCikar(metin, uzanti = 'ini') {
  const uz = String(uzanti || '').replace(/^\./, '').toLowerCase();
  const ham = uz === 'xml' || uz === 'config' ? xmlIpuclari(metin) : iniIpuclari(metin);
  return ayarIpuclariTekillestir(ham);
}

function ayarDosyasiOku(yol, uzanti) {
  try {
    const tampon = fs.readFileSync(yol);
    if (!tampon.length || tampon.length > EN_BUYUK_AYAR_DOSYA) return [];
    let metin;
    if (tampon.length >= 2 && tampon[0] === 0xff && tampon[1] === 0xfe) {
      metin = tampon.subarray(2).toString('utf16le');
    } else {
      metin = tampon.toString('utf8').replace(/^\uFEFF/, '');
    }
    return ayarMetnindenIpucuCikar(metin, uzanti || path.extname(yol).slice(1));
  } catch {
    return [];
  }
}

// Kok klasorlerde adi eczane programina benzeyen klasorleri bul, iclerinde veri dosyalarini topla
function klasorTara(kokler = taramaKokleri(), secim) {
  const programlar = new Map();
  const dosyalar = [];
  const sebepler = [];
  const sqlIpuclari = [];
  let sinirAsildi = false;
  let okunanKokSayisi = 0;
  let gezilenKlasorSayisi = 0;
  let okunanAyarDosya = 0;
  const klasorSiniri = 10000;
  const ekleProgram = (ad, yol) => {
    const k = yol.toLocaleLowerCase('tr-TR');
    if (!programlar.has(k)) programlar.set(k, { ad, yol, kaynak: 'klasor' });
  };
  const gez = (dizin, derinlik, program, durum) => {
    if (dosyalar.length >= EN_FAZLA_DOSYA) {
      sinirAsildi = true;
      return;
    }
    if (derinlik > (secim?.derinlik ?? 5)) return;
    if (secim && gezilenKlasorSayisi++ >= klasorSiniri) return;
    let girdiler;
    try {
      girdiler = fs.readdirSync(dizin, { withFileTypes: true });
    } catch (err) {
      if (izinHatasiMi(err)) durum.izinHatasi++;
      return;
    }
    for (const g of girdiler.sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()) || a.name.localeCompare(b.name, 'tr'))) {
      const yol = path.join(dizin, g.name);
      if (g.isDirectory()) {
        if (sistemKlasoruMu(yol) || (secim ? secim.haric.has(yol) : ATLA_KLASOR.test(g.name))) continue;
        gez(yol, derinlik + 1, program, durum);
      } else if (g.isFile()) {
        const uz = path.extname(g.name).slice(1).toLowerCase();
        if (AYAR_UZANTI.has(uz)) {
          if (okunanAyarDosya < EN_FAZLA_AYAR_DOSYA && sqlIpuclari.length < EN_FAZLA_SQL_IPUCU) {
            let st;
            try {
              st = fs.statSync(yol);
            } catch (err) {
              if (izinHatasiMi(err)) durum.izinHatasi++;
              continue;
            }
            if (st.size > 0 && st.size <= EN_BUYUK_AYAR_DOSYA && !secim?.gorulen.has(yol)) {
              secim?.gorulen.add(yol);
              okunanAyarDosya++;
              for (const ip of ayarDosyasiOku(yol, uz)) {
                sqlIpuclari.push({ sunucu: ip.sunucu, veritabani: ip.veritabani, dosya: g.name, program });
              }
            }
          }
          continue;
        }
        if (!VERI_UZANTI.has(uz)) continue;
        let st;
        try {
          st = fs.statSync(yol);
        } catch (err) {
          if (izinHatasiMi(err)) durum.izinHatasi++;
          continue;
        }
        if (!st.size) continue;
        if ((st.size > EN_BUYUK_DOSYA && !SQL_YEDEK_UZANTI.has(uz)) || ((uz === 'txt' || uz === 'json') && st.size > 50 * 1024 * 1024)) {
          durum.atlananBuyuk++;
          continue;
        }
        if (secim?.gorulen.has(yol)) continue;
        secim?.gorulen.add(yol);
        dosyalar.push({ yol, ad: g.name, uzanti: uz, boyut: st.size, degisme: st.mtime.toISOString(), program });
        if (dosyalar.length >= EN_FAZLA_DOSYA) {
          sinirAsildi = true;
          return;
        }
      }
    }
  };
  for (const kok of kokler) {
    if (sistemKlasoruMu(kok)) continue;
    if (secim) {
      if ([...secim.haric].some((yol) => kokIcinde(yol, kok))) continue;
      const ad = path.basename(kok) || kok;
      const durum = { izinHatasi: 0, atlananBuyuk: 0 };
      const onceki = dosyalar.length;
      gez(kok, 0, ad, durum);
      if (durum.izinHatasi) sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: ad, neden: 'Bazı klasörlere veya dosyalara erişilemedi.' });
      if (durum.atlananBuyuk) sebepler.push({ bolum: 'klasor', kod: 'dosya_cok_buyuk', hedef: ad, neden: `${durum.atlananBuyuk} dosya boyut sınırını aştı.` });
      if (dosyalar.length === onceki && !durum.izinHatasi && !durum.atlananBuyuk) sebepler.push({ bolum: 'klasor', kod: 'dosya_yok', hedef: ad, neden: 'Klasörde desteklenen veri dosyası bulunamadı.' });
      continue;
    }
    let st;
    try {
      st = fs.statSync(kok);
    } catch (err) {
      if (izinHatasiMi(err)) sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: kok, neden: 'Klasöre erişim izni yok.' });
      else sebepler.push({ bolum: 'klasor', kod: 'klasor_yok', hedef: kok, neden: 'Klasör bulunamadı.' });
      continue;
    }
    if (!st.isDirectory()) {
      sebepler.push({ bolum: 'klasor', kod: 'klasor_yok', hedef: kok, neden: 'Klasör bulunamadı.' });
      continue;
    }
    let girdiler;
    try {
      girdiler = fs.readdirSync(kok, { withFileTypes: true });
    } catch (err) {
      if (izinHatasiMi(err)) sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: kok, neden: 'Klasör içeriğini okuma izni yok.' });
      else sebepler.push({ bolum: 'klasor', kod: 'klasor_okunamadi', hedef: kok, neden: 'Klasör okunamadı.' });
      continue;
    }
    okunanKokSayisi++;
    for (const g of girdiler) {
      if (!g.isDirectory() || !ANAHTAR.test(g.name) || KENDIMIZ.test(g.name)) continue;
      const yol = path.join(kok, g.name);
      if (sistemKlasoruMu(yol)) continue;
      ekleProgram(g.name, yol);
      const onceki = dosyalar.length;
      const durum = { izinHatasi: 0, atlananBuyuk: 0 };
      gez(yol, 1, g.name, durum);
      if (durum.izinHatasi > 0) {
        sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: g.name, neden: 'Klasör veya alt klasörlerinden birine erişim izni yok.' });
      }
      if (durum.atlananBuyuk > 0) {
        sebepler.push({ bolum: 'klasor', kod: 'dosya_cok_buyuk', hedef: g.name, neden: `${durum.atlananBuyuk} dosya boyut sınırını aştığı için atlandı.` });
      }
      if (dosyalar.length === onceki && !durum.izinHatasi && !durum.atlananBuyuk) {
        sebepler.push({ bolum: 'klasor', kod: 'dosya_yok', hedef: g.name, neden: 'Klasörde desteklenen veri dosyası bulunamadı.' });
      }
    }
  }
  if (sinirAsildi) {
    sebepler.push({ bolum: 'klasor', kod: 'dosya_siniri', hedef: 'Klasör taraması', neden: `Çok fazla dosya bulundu; ilk ${EN_FAZLA_DOSYA} dosya listelendi.` });
  }
  if (gezilenKlasorSayisi > klasorSiniri) {
    sebepler.push({ bolum: 'klasor', kod: 'klasor_siniri', hedef: 'Klasör taraması', neden: `İlk ${klasorSiniri.toLocaleString('tr-TR')} klasör tarandı. Daha az klasör veya daha küçük bir derinlik seçin.` });
  }
  if (!programlar.size && okunanKokSayisi > 0) {
    sebepler.push({ bolum: 'klasor', kod: 'program_klasoru_yok', hedef: 'Klasör taraması', neden: 'Taranan klasörlerde bilinen bir eczane programı klasörü bulunamadı.' });
  }
  return { programlar: [...programlar.values()], dosyalar, sebepler, sql_ipuclari: ayarIpuclariTekillestir(sqlIpuclari) };
}

// ---- PowerShell kopru: islem adlari + parametreler (testte sahte calistirici enjekte edilir) ----
// Degerler PowerShell'e tek tirnakli metin olarak gecer: icindeki $(...), $degisken ve ` genisletilmez.
// (Dosya/tablo/sunucu adlari eski programdan gelir; "$(...)" iceren bir ad komut calistirmamali.)
const psMetin = (s) => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, (t) => t + t)}'`;
// Baglanti dizesinde ayirac olan ; ve " karakterleri ve satir sonlari atilir
const baglantiDegeri = (s) => String(s ?? '').replace(/[";\r\n]/g, '');
// LocalDB'nin yerel Windows bağlantısı TLS kabul etmiyor. SQL kimliğinde ve
// diğer sunucularda şifreleme zorunlu kalır. Bağlantı hatasında kip değişmez.
const sqlBaglanti = (sunucu, sqlGiris) => {
  const yerelOrnek = !sqlGiris && /^\(localdb\)\\[\p{L}\p{N}_$-][\p{L}\p{N}_$.-]*$/iu.test(sunucu);
  return `
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
function Ac-Kaynak([string]$d) {
  $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  $b.set_DataSource($sunucu)
  $b.set_InitialCatalog($d)
  $b.set_IntegratedSecurity(($null -eq $kimlik))
  $b.set_ApplicationIntent([System.Data.SqlClient.ApplicationIntent]::ReadOnly)
  $b.set_Encrypt(${yerelOrnek ? '$false' : '$true'})
  $b.set_TrustServerCertificate($true)
  $b.set_ConnectTimeout(15)
  $b.set_Pooling($false)
  $cn = New-Object System.Data.SqlClient.SqlConnection
  $cn.ConnectionString = $b.get_ConnectionString()
  if ($null -ne $kimlik) { $cn.Credential = $kimlik }
  try { $cn.Open(); return $cn } catch { $cn.Dispose(); throw }
}`;
};

function sqlBaslat(sunucu, sqlGiris) {
  return `${sqlBaglanti(sunucu, sqlGiris)}
$sunucu = ${psMetin(sunucu)}
$kimlik = $null
${sqlGiris ? `[Console]::InputEncoding = [System.Text.Encoding]::UTF8
$giris = [Console]::In.ReadToEnd() | ConvertFrom-Json
$s = ConvertTo-SecureString -String $giris.sifre -AsPlainText -Force
$s.MakeReadOnly()
$kimlik = New-Object System.Data.SqlClient.SqlCredential -ArgumentList $giris.kullanici, $s
Remove-Variable giris` : ''}`;
}

const SQL_HATA_KODU = `
function Hata-Kodu($e) {
  while ($null -ne $e -and $e -isnot [System.Data.SqlClient.SqlException]) { $e = $e.InnerException }
  if ($null -ne $e) {
    $numaralar = @($e.Errors | ForEach-Object { $_.Number })
    if (4060 -in $numaralar -or 916 -in $numaralar -or 229 -in $numaralar -or 4064 -in $numaralar) { return 'izin_yok' }
    if (18456 -in $numaralar -or 18452 -in $numaralar -or 18486 -in $numaralar -or 18487 -in $numaralar -or 18488 -in $numaralar) { return 'kimlik_gecersiz' }
  }
  return 'sunucu_yok'
}`;

const sqlNesneAdi = (sema, tablo) => [sema, tablo].map((ad) => `[${String(ad).replace(/]/g, ']]')}]`).join('.');
const SQL_SATIRLARI = `
function Oku-Satirlar($komut) {
  $satirlar = New-Object 'System.Collections.Generic.List[object]'
  $r = $komut.ExecuteReader()
  try {
    $basliklar = @(for ($i = 0; $i -lt $r.FieldCount; $i++) { $r.GetName($i) })
    # Tür adı satırlarla gider: "12.000" sayı sütununda on ikidir, metin sütununda biçimine bakılır
    $turler = @(for ($i = 0; $i -lt $r.FieldCount; $i++) { if ($r -is [System.Data.SqlClient.SqlDataReader]) { $r.GetDataTypeName($i) } else { $r.GetFieldType($i).Name } })
    $ondalik = @($turler | ForEach-Object { $_ -ceq 'decimal' })
    while ($r.Read()) {
      $satir = New-Object 'object[]' $r.FieldCount
      for ($i = 0; $i -lt $r.FieldCount; $i++) {
        if ($r.IsDBNull($i)) { continue }
        # 29 haneden uzun ondalık .NET decimal türüne sığmaz
        if ($ondalik[$i]) { $satir[$i] = $r.GetSqlDecimal($i).ToString(); continue }
        $deger = $r.GetValue($i)
        if ($deger -is [byte[]]) { continue }
        if ($deger -is [datetime] -or $deger -is [datetimeoffset]) {
          $satir[$i] = $deger.ToString('yyyy-MM-dd HH:mm:ss.fffffff', [Globalization.CultureInfo]::InvariantCulture)
        } elseif ($deger -is [System.IFormattable]) {
          $satir[$i] = $deger.ToString($null, [Globalization.CultureInfo]::InvariantCulture)
        } else { $satir[$i] = $deger.ToString() }
      }
      $satirlar.Add($satir)
    }
    return @{ basliklar = $basliklar; turler = $turler; satirlar = $satirlar.ToArray() }
  } finally { $r.Dispose() }
}`;

// Büyük tablo: satırlar bellekte ve çıktıda toplanmaz, her satır bir JSON dizisi olarak dosyaya yazılır.
const SQL_DOSYAYA = `
Add-Type -AssemblyName System.Web.Extensions
function Yaz-Satirlar($komut, $yol) {
  $json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $json.MaxJsonLength = [int]::MaxValue
  $y = New-Object System.IO.StreamWriter($yol, $false, (New-Object System.Text.UTF8Encoding($false)))
  try {
    $r = $komut.ExecuteReader()
    try {
      $n = $r.FieldCount
      $basliklar = @(for ($i = 0; $i -lt $n; $i++) { $r.GetName($i) })
      $sql = $r -is [System.Data.SqlClient.SqlDataReader]
      $turler = @(for ($i = 0; $i -lt $n; $i++) { if ($sql) { $r.GetDataTypeName($i) } else { $r.GetFieldType($i).Name } })
      $ondalik = @($turler | ForEach-Object { $_ -ceq 'decimal' })
      $kultur = [Globalization.CultureInfo]::InvariantCulture
      $yazilan = 0
      while ($r.Read()) {
        $satir = New-Object 'object[]' $n
        for ($i = 0; $i -lt $n; $i++) {
          if ($r.IsDBNull($i)) { continue }
          if ($ondalik[$i]) { $satir[$i] = $r.GetSqlDecimal($i).ToString(); continue }
          $deger = $r.GetValue($i)
          if ($deger -is [byte[]]) { continue }
          if ($deger -is [datetime] -or $deger -is [datetimeoffset]) { $satir[$i] = $deger.ToString('yyyy-MM-dd HH:mm:ss.fffffff', $kultur) }
          elseif ($deger -is [System.IFormattable]) { $satir[$i] = $deger.ToString($null, $kultur) }
          else { $satir[$i] = $deger.ToString() }
        }
        $y.Write($json.Serialize($satir)); $y.Write([char]10)
        $yazilan++
      }
      return @{ basliklar = $basliklar; turler = $turler; yazilan = $yazilan }
    } finally { $r.Dispose() }
  } finally { $y.Dispose() }
}`;

const BETIKLER = {
  // Kayit defterindeki yuklu programlar ve yerel SQL Server ornekleri (64/32 bit kayit, calisan servisler, LocalDB)
  programlar: () => `
$ErrorActionPreference='SilentlyContinue'
$k = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$p = Get-ItemProperty $k | Where-Object { $_.DisplayName } | Select-Object DisplayName, InstallLocation, Publisher, DisplayVersion
$s = @()
foreach ($yol in 'HKLM:\\SOFTWARE\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL') {
  $n = Get-ItemProperty $yol
  if ($n) { $s += $n.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Name } }
}
foreach ($yol in 'HKLM:\\SOFTWARE\\Microsoft\\Microsoft SQL Server','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Microsoft SQL Server') {
  $n = Get-ItemProperty $yol
  if ($n -and $n.InstalledInstances) { $s += @($n.InstalledInstances) }
}
$servisler = Get-Service *SQL* | Where-Object { $_.Status -eq 'Running' -and ($_.Name -eq 'MSSQLSERVER' -or $_.Name -like 'MSSQL$*') } | ForEach-Object { if ($_.Name -eq 'MSSQLSERVER') { 'MSSQLSERVER' } else { $_.Name -replace '^MSSQL\\$', '' } }
$l = @()
$ldir = Join-Path $env:LOCALAPPDATA 'Microsoft\\Microsoft SQL Server Local DB\\Instances'
if (Test-Path -LiteralPath $ldir) { $l += Get-ChildItem -LiteralPath $ldir -Directory | ForEach-Object { $_.Name } }
if (Get-Command sqllocaldb -ErrorAction SilentlyContinue) {
  $l += (& sqllocaldb info) | Where-Object { $_ } | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^[\\w$.-]+$' }
}
@{ programlar = @($p); sql = @((@($s) + @($servisler)) | Where-Object { $_ } | Sort-Object -Unique); localdb = @($l | Where-Object { $_ } | Sort-Object -Unique) } | ConvertTo-Json -Depth 4 -Compress`,
  sqlDene: ({ sunucu, sqlGiris }) => `
${sqlBaslat(sunucu, sqlGiris)}
${SQL_HATA_KODU}
try {
  $cn = Ac-Kaynak 'master'
  try {
    $c = $cn.CreateCommand()
    $c.CommandText = 'SELECT name, CONVERT(int, HAS_DBACCESS(name)) FROM sys.databases WHERE database_id > 4 AND state = 0 ORDER BY name'
    $r = $c.ExecuteReader()
    $dbs = @(while ($r.Read()) { @{ ad = $r.GetString(0); satir = $null; durum = 'izin_yok'; erisim = (!$r.IsDBNull(1) -and $r.GetInt32(1) -eq 1) } })
  } finally { $cn.Dispose() }
  foreach ($d in $dbs) {
    if (!$d.erisim) { continue }
    try {
      $cn = Ac-Kaynak $d.ad
      try {
        $c = $cn.CreateCommand(); $c.CommandTimeout = 5
        $c.CommandText = 'SELECT COALESCE(SUM(p.rows), 0) FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id WHERE p.index_id IN (0,1)'
        $d.satir = [int64]$c.ExecuteScalar()
        $d.durum = 'baglandi'
      } finally { $cn.Dispose() }
    } catch { $d.durum = Hata-Kodu $_.Exception }
  }
  @{ durum = 'baglandi'; veritabanlari = $dbs } | ConvertTo-Json -Depth 4 -Compress
} catch { @{ durum = (Hata-Kodu $_.Exception) } | ConvertTo-Json -Compress }`,
  // Bir SQL Server orneginde kullanici veritabanlari, tablolari, satir sayilari ve sutunlari
  sqlListele: ({ sunucu, veritabani, sqlGiris }) => `
${sqlBaslat(sunucu, sqlGiris)}
${SQL_HATA_KODU}
${SQL_SATIRLARI}
$sonuc = New-Object 'System.Collections.Generic.List[object]'
${veritabani ? `$dbs = @(${psMetin(veritabani)})` : `
$cn = Ac-Kaynak 'master'
try {
  $c = $cn.CreateCommand(); $c.CommandText = "SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0"
  $r = $c.ExecuteReader(); $dbs = @(while ($r.Read()) { $r.GetString(0) })
} finally { $cn.Dispose() }
`}
foreach ($d in $dbs) {
  try {
    $cn = Ac-Kaynak $d
    try {
      $c = $cn.CreateCommand(); $c.CommandTimeout = 10
      $c.CommandText = "SELECT o.object_id, s.name, o.name, o.type, c.name FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id LEFT JOIN sys.columns c ON c.object_id = o.object_id WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 ORDER BY s.name, o.name, c.column_id"
      $r = $c.ExecuteReader()
      $nesneler = [ordered]@{}
      try {
        while ($r.Read()) {
          $id = [string]$r.GetInt32(0)
          if (!$nesneler.Contains($id)) {
            $nesneler[$id] = @{ veritabani = $d; sema = $r.GetString(1); tablo = $r.GetString(2); nesne_turu = $r.GetString(3).Trim(); satir = $null; basliklar = (New-Object 'System.Collections.Generic.List[string]'); satirlar = @() }
          }
          if (!$r.IsDBNull(4)) { $nesneler[$id].basliklar.Add($r.GetString(4)) }
        }
      } finally { $r.Dispose() }
      foreach ($t in $nesneler.Values) {
        $t.basliklar = $t.basliklar.ToArray()
        ${veritabani ? `
        $ad = '[' + $t.sema.Replace(']', ']]') + '].[' + $t.tablo.Replace(']', ']]') + ']'
        try {
          $c.CommandText = 'SELECT COUNT_BIG(*) FROM ' + $ad
          $t.satir = [int64]$c.ExecuteScalar()
        } catch { $t.sayim_hatasi = $true }
        try {
          $c.CommandText = 'SELECT TOP 5 * FROM ' + $ad
          $ornek = Oku-Satirlar $c
          $t.basliklar = $ornek.basliklar
          $t.turler = $ornek.turler
          $t.satirlar = $ornek.satirlar
        } catch { $t.onizleme_hatasi = $true }` : ''}
        $sonuc.Add($t)
      }
    } finally { $cn.Dispose() }
  } catch {
    ${veritabani ? "@{ durum = (Hata-Kodu $_.Exception) } | ConvertTo-Json -Compress; return" : "[Console]::Error.WriteLine('ECZAM_YEREL_SQL'); $sonuc.Add(@{ veritabani = $d; taranamadi = (Hata-Kodu $_.Exception) })"}
  }
}
ConvertTo-Json -InputObject ($sonuc.ToArray()) -Depth 6 -Compress`,
  // Seçilen tabloyu bir aktarım için oku.
  // dosya verilirse satırlar oraya yazılır, çıktıda yalnız başlıklar ve sayılar döner.
  sqlAktar: ({ sunucu, veritabani, sema, tablo, ust, sqlGiris, dosya }) => `
${sqlBaslat(sunucu, sqlGiris)}
${SQL_SATIRLARI}
${dosya ? SQL_DOSYAYA : ''}
$cn = Ac-Kaynak ${psMetin(veritabani)}
try {
  $c = $cn.CreateCommand(); $c.CommandTimeout = 120
  $c.CommandText = ${psMetin(`SELECT COUNT_BIG(*) FROM ${sqlNesneAdi(sema, tablo)}`)}
  $sayim = [int64]$c.ExecuteScalar()
  $c.CommandText = ${psMetin(`SELECT TOP ${Math.min(dosya ? EN_COK_DISK_SATIRI : EN_FAZLA_SATIR, Math.max(1, Number.parseInt(ust, 10) || EN_FAZLA_SATIR))} * FROM ${sqlNesneAdi(sema, tablo)}`)}
  $sonuc = ${dosya ? `Yaz-Satirlar $c ${psMetin(dosya)}` : 'Oku-Satirlar $c'}
  $sonuc.satir = $sayim
  ConvertTo-Json -InputObject $sonuc -Depth 6 -Compress
} finally { $cn.Dispose() }`,
  // Hazır T-SQL komutlarını master bağlantısında sırayla çalıştırır (sqlYedekSunucu.js). Hatada yalnız numara döner.
  sqlKomutlar: ({ sunucu, komutlar, sqlGiris }) => `
${sqlBaslat(sunucu, sqlGiris)}
${SQL_SATIRLARI}
$sonuclar = New-Object 'System.Collections.Generic.List[object]'
$komutlar = @(${komutlar.map((k) => `@{ sql = ${psMetin(k.sql)}; sure = ${Math.trunc(Number(k.sure)) || 60}; okur = ${k.okur ? '$true' : '$false'} }`).join(', ')})
try {
  $cn = Ac-Kaynak 'master'
  try {
    foreach ($k in $komutlar) {
      $c = $cn.CreateCommand(); $c.CommandTimeout = $k.sure; $c.CommandText = $k.sql
      if ($k.okur) { $sonuclar.Add((Oku-Satirlar $c)) } else { [void]$c.ExecuteNonQuery(); $sonuclar.Add(@{ basliklar = @(); satirlar = @() }) }
    }
  } finally { $cn.Dispose() }
  ConvertTo-Json -InputObject @{ durum = 'tamam'; sonuclar = $sonuclar.ToArray() } -Depth 6 -Compress
} catch {
  $e = $_.Exception
  while ($null -ne $e -and $e -isnot [System.Data.SqlClient.SqlException]) { $e = $e.InnerException }
  $numaralar = @(if ($null -ne $e) { $e.Errors | ForEach-Object { $_.Number } })
  ConvertTo-Json -InputObject @{ durum = 'hata'; numaralar = $numaralar } -Compress
}`,
  // Access dosyasindaki tablolar ve sutunlar
  accessListele: ({ dosya }) => `
$ErrorActionPreference='Stop'
$sonuc = @()
foreach ($pr in 'Microsoft.ACE.OLEDB.16.0','Microsoft.ACE.OLEDB.12.0','Microsoft.Jet.OLEDB.4.0') {
  try {
    $cn = New-Object System.Data.OleDb.OleDbConnection ("Provider=$pr;Data Source=" + ${psMetin(baglantiDegeri(dosya))} + ';Mode=Read')
    $cn.Open()
    $t = $cn.GetSchema('Tables') | Where-Object { $_.TABLE_TYPE -eq 'TABLE' }
    foreach ($x in $t) {
      $ad = $x.TABLE_NAME
      $sut = ($cn.GetSchema('Columns', @($null, $null, $ad)) | Sort-Object ORDINAL_POSITION | ForEach-Object { $_.COLUMN_NAME }) -join '|'
      $guvenliAd = $ad.Replace(']', ']]')
      $c = $cn.CreateCommand(); $c.CommandText = "SELECT COUNT(*) FROM [$guvenliAd]"; $say = $c.ExecuteScalar()
      $sonuc += @{ tablo = $ad; satir = [int64]$say; sutunlar = $sut; surucu = $pr }
    }
    $cn.Close(); break
  } catch {
    [Console]::Error.WriteLine('ECZAM_YEREL_ACCESS')
  }
}
@($sonuc) | ConvertTo-Json -Depth 3 -Compress`,
  accessAktar: ({ dosya, tablo, surucu, cikti }) => `
$ErrorActionPreference='Stop'
${SQL_SATIRLARI}
$cn = New-Object System.Data.OleDb.OleDbConnection ${psMetin(`Provider=${baglantiDegeri(surucu)};Data Source=${baglantiDegeri(dosya)};Mode=Read`)}; $cn.Open()
try {
  $c = $cn.CreateCommand(); $c.CommandText = ${psMetin(`SELECT TOP ${EN_FAZLA_SATIR} * FROM [${String(tablo).replace(/]/g, ']]')}]`)}
  $sonuc = Oku-Satirlar $c
} finally { $cn.Dispose() }
[System.IO.File]::WriteAllText(${psMetin(cikti)}, (ConvertTo-Json -InputObject $sonuc -Depth 6 -Compress))
'{"ok":true}'`
};

function gercekPowershell(islem, parametreler = {}) {
  const betik = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${BETIKLER[islem](parametreler)}`;
  // Jet (eski .mdb) surucusu yalnizca 32 bit; ilk deneme 64 bit PowerShell
  const exe = parametreler.x86 ? path.join(process.env.SystemRoot || 'C:\\Windows', 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
  return new Promise((coz, reddet) => {
    const surec = childProcess.execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', betik], { timeout: parametreler.sureMs || 180000, signal: parametreler.signal, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      // Hata ayrıntısında dosya yolu ve bağlantı bilgisi olabilir.
      const kodlar = String(stderr || '').split(/\r?\n/);
      if (kodlar.includes('ECZAM_YEREL_SQL')) console.error('Yerel kaynak: bir SQL veritabanı taranamadı.');
      if (kodlar.includes('ECZAM_YEREL_ACCESS')) console.error('Yerel kaynak: bir Access sürücüsüyle dosya taranamadı.');
      if (err) {
        const teshis = sqlHataNedeni(err);
        return reddet(Object.assign(new Error('PowerShell işlemi tamamlanamadı'), { code: err.code, killed: err.killed, teshis }));
      }
      const metin = String(stdout || '').trim();
      try {
        coz(metin ? JSON.parse(metin) : null);
      } catch {
        reddet(new Error('PowerShell çıktısı okunamadı'));
      }
    });
    if (parametreler.sqlGiris) {
      surec.stdin.on('error', () => {});
      surec.stdin.end(JSON.stringify(parametreler.sqlGiris), 'utf8');
    }
  });
}

let powershell = gercekPowershell;
const powershellAyarla = (fn) => (powershell = fn || gercekPowershell);
const psCalistir = (islem, parametreler) => powershell(islem, parametreler);
const dizi = (x) => (Array.isArray(x) ? x : x ? [x] : []);

// Sutun adlarindan tablonun ise yarayip yaramadigini puanla (urun/musteri/tedarikci)
function tabloPuani(sutunlar, ad = '') {
  const basliklar = sutunlar.split('|').filter(Boolean);
  const tur = V.turTahmin(ad, basliklar);
  const es = V.eslestir(tur, basliklar);
  const alanlar = new Set(Object.values(es));
  const eksik = V.eksikAlan(tur, es);
  let puan = alanlar.size;
  if (tur === 'urun' && alanlar.has('barkod') && (alanlar.has('satis_fiyati') || alanlar.has('stok'))) puan += 4;
  if (tur === 'musteri' && alanlar.has('ad_soyad') && (alanlar.has('telefon') || alanlar.has('tc_no'))) puan += 3;
  if (tur === 'tedarikci' && alanlar.has('firma_adi') && alanlar.has('vergi_no')) puan += 3;
  return { tur, puan: eksik ? 0 : puan, alanlar: [...alanlar] };
}

function sqlOrnekAdi(ad) {
  const temiz = String(ad || '').trim();
  if (!temiz) return null;
  if (/^\(localdb\)\\/i.test(temiz)) return `(localdb)\\${temiz.slice('(localdb)\\'.length)}`;
  if (/^(?:\.|localhost|127\.0\.0\.1|\(local\))(?:\\.+)?$/i.test(temiz)) return temiz;
  const ornek = temiz.replace(/^MSSQL\$/i, '');
  return /^MSSQLSERVER$/i.test(ornek) ? 'localhost' : `localhost\\${ornek}`;
}

function localdbOrnekAdi(ad) {
  const temiz = String(ad || '').trim();
  if (!temiz) return null;
  return /^\(localdb\)\\/i.test(temiz) ? `(localdb)\\${temiz.slice('(localdb)\\'.length)}` : `(localdb)\\${temiz}`;
}

function sqlOrnekleriTopla(r) {
  const gorulen = new Map();
  const ekle = (sunucu) => {
    if (!sunucu) return;
    const anahtar = sunucu.toLocaleLowerCase('tr-TR');
    if (!gorulen.has(anahtar)) gorulen.set(anahtar, sunucu);
  };
  for (const ad of [...dizi(r?.sql), ...dizi(r?.sql32), ...dizi(r?.servisler)]) ekle(sqlOrnekAdi(ad));
  for (const ad of dizi(r?.localdb)) ekle(localdbOrnekAdi(ad));
  return [...gorulen.values()];
}

const SQL_DURUM = {
  baglandi: 'Bağlandı.',
  sunucu_yok: 'Sunucu bulunamadı veya yanıt vermedi.',
  kimlik_gecersiz: 'Kullanıcı adı ya da şifre yanlış.',
  izin_yok: 'Bu kullanıcının veritabanına erişim izni yok.'
};

async function sqlSunuculari() {
  if (process.platform !== 'win32' && powershell === gercekPowershell) return [];
  return sqlOrnekleriTopla(await powershell('programlar'));
}

function sqlAyarlari({ sunucu, giris, kullanici, sifre }) {
  if (typeof sunucu !== 'string' || sunucu.length > 256) return null;
  const ad = sunucu.trim();
  const [makine, ornek] = ad.split('\\');
  const yerel = ['.', 'localhost', '127.0.0.1', '(local)', '(localdb)', os.hostname().toLocaleLowerCase('tr-TR')];
  if (/^\(localdb\)$/i.test(ad)) return null;
  if (!yerel.includes(makine.toLocaleLowerCase('tr-TR')) || (ad.includes('\\') && !/^[\p{L}\p{N}_$-][\p{L}\p{N}_$.-]*$/u.test(ornek || '')) || ad.split('\\').length > 2) return null;
  if (giris === 'windows') return { sunucu: ad };
  if (giris !== 'sql' || typeof kullanici !== 'string' || !kullanici.trim() || kullanici.length > 128 || typeof sifre !== 'string' || !sifre || sifre.length > 128) return null;
  return { sunucu: ad, sqlGiris: { kullanici: kullanici.trim(), sifre } };
}

function kaynakProfiliTemizle(anahtar, girdi = {}, { klasorDogrula = true } = {}) {
  const profilAnahtari = String(anahtar || '');
  if (!Object.hasOwn(KAYNAK_PROFIL_ANAHTARLARI, profilAnahtari)) {
    return { hata: 'Geçersiz profil türü. Yalnızca "eski" veya "ana" profili kullanılabilir.' };
  }
  const ham = girdi && typeof girdi === 'object' && !Array.isArray(girdi) ? girdi : {};
  const adHam = ham.ad === undefined || ham.ad === null ? '' : String(ham.ad).trim();
  if (adHam.length > 80) return { hata: 'Profil adı en fazla 80 karakter olabilir.' };
  const ad = adHam || KAYNAK_PROFIL_ANAHTARLARI[profilAnahtari];

  const klasorListesiAl = (deger) => {
    if (deger === undefined || deger === null) return { liste: [] };
    if (!Array.isArray(deger) || deger.length > 100) return { hata: 'Klasör listesi en fazla 100 klasör içerebilir.' };
    const sonuc = [];
    const gorulen = new Set();
    for (const oge of deger) {
      if (typeof oge !== 'string' || !oge.trim() || oge.length > 512 || oge.includes('\0')) {
        return { hata: 'Seçilen klasörlerden biri geçersiz.' };
      }
      const yol = klasorDogrula ? gezginYolu(oge) : (path.isAbsolute(oge) && !sistemKlasoruMu(oge) ? path.resolve(oge) : null);
      if (!yol) return { hata: 'Seçilen klasörlerden birine erişilemiyor.' };
      if (!gorulen.has(yol)) {
        gorulen.add(yol);
        sonuc.push(yol);
      }
    }
    return { liste: sonuc };
  };

  const dahilSonuc = klasorListesiAl(ham.klasorler);
  if (dahilSonuc.hata) return { hata: dahilSonuc.hata };
  const haricSonuc = klasorListesiAl(ham.haric);
  if (haricSonuc.hata) return { hata: haricSonuc.hata };

  const derinlik = ham.derinlik === undefined || ham.derinlik === null ? 2 : Number(ham.derinlik);
  if (!Number.isInteger(derinlik) || derinlik < 0 || derinlik > 8) {
    return { hata: 'Alt klasör derinliği 0–8 arasında olmalı.' };
  }

  let sql = null;
  if (ham.sql && typeof ham.sql === 'object' && !Array.isArray(ham.sql)) {
    const sunucuHam = typeof ham.sql.sunucu === 'string' ? ham.sql.sunucu.trim() : '';
    if (sunucuHam) {
      const sunucuDenetim = sqlAyarlari({ sunucu: sunucuHam, giris: 'windows' });
      if (!sunucuDenetim) return { hata: 'Geçerli bir yerel SQL Server adı girin.' };
      const giris = ham.sql.giris === 'sql' ? 'sql' : 'windows';
      let kullanici = '';
      if (giris === 'sql') {
        const kHam = typeof ham.sql.kullanici === 'string' ? ham.sql.kullanici.trim() : '';
        if (kHam.length > 128 || /[;\r\n\0]/.test(kHam)) return { hata: 'SQL kullanıcı adı geçersiz.' };
        kullanici = kHam;
      }
      const vtHam = ham.sql.veritabanlari;
      const veritabanlari = [];
      if (vtHam !== undefined && vtHam !== null) {
        if (!Array.isArray(vtHam) || vtHam.length > 20) return { hata: 'En fazla 20 veritabanı saklanabilir.' };
        const gorulenVt = new Set();
        for (const vt of vtHam) {
          if (typeof vt !== 'string' || !vt.trim() || vt.length > 128 || vt.includes('\0')) {
            return { hata: 'Seçilen veritabanı adlarından biri geçersiz.' };
          }
          const temizVt = vt.trim();
          const anahtarVt = temizVt.toLocaleLowerCase('tr-TR');
          if (!gorulenVt.has(anahtarVt)) {
            gorulenVt.add(anahtarVt);
            veritabanlari.push(temizVt);
          }
        }
      }
      // Sifre ve baglanti dizesi profilde asla saklanmaz.
      sql = { sunucu: sunucuDenetim.sunucu, giris, kullanici, veritabanlari };
    }
  }

  const tabloTurleri = {};
  if (ham.tablo_turleri && typeof ham.tablo_turleri === 'object' && !Array.isArray(ham.tablo_turleri)) {
    const girdiler = Object.entries(ham.tablo_turleri);
    if (girdiler.length > 200) return { hata: 'En fazla 200 tablo türü saklanabilir.' };
    for (const [kaynak, tur] of girdiler) {
      const k = String(kaynak || '').trim();
      if (!k || k.length > 200 || k.includes('\0')) continue;
      if (PROFIL_TABLO_TURLERI.has(tur)) tabloTurleri[k] = tur;
    }
  }

  if (!dahilSonuc.liste.length && !sql && !Object.keys(tabloTurleri).length) {
    return { hata: 'Kaydetmek için en az bir klasör, SQL Server veya tablo türü seçin.' };
  }

  return {
    profil: {
      anahtar: profilAnahtari,
      ad,
      klasorler: dahilSonuc.liste,
      haric: haricSonuc.liste,
      derinlik,
      sql,
      tablo_turleri: tabloTurleri,
      guncelleme: typeof ham.guncelleme === 'string' && !klasorDogrula ? ham.guncelleme : new Date().toISOString()
    }
  };
}

function kaynakProfiliOkuJson(anahtar, hamJson) {
  if (!hamJson) return null;
  try {
    const veri = JSON.parse(hamJson);
    const sonuc = kaynakProfiliTemizle(anahtar, veri, { klasorDogrula: false });
    return sonuc.profil || null;
  } catch {
    return null;
  }
}

function sqlDurumu(kod) {
  const durum = Object.hasOwn(SQL_DURUM, kod) ? kod : 'sunucu_yok';
  return { durum, mesaj: SQL_DURUM[durum] };
}

async function sqlDene(ayar) {
  try {
    const sonuc = await powershell('sqlDene', ayar);
    return {
      ...sqlDurumu(sonuc?.durum),
      veritabanlari: dizi(sonuc?.veritabanlari).map((d) => ({ ad: d.ad, satir: d.satir, ...sqlDurumu(d.durum) }))
    };
  } catch {
    return { ...sqlDurumu('sunucu_yok'), veritabanlari: [] };
  }
}

function sqlTablo(kaynak, sonuc, sqlGiris, onizleme = false) {
  const basliklar = sonuc.basliklar;
  const gizliSutunlar = basliklar.map((ad) =>
    /sifre|parola|password|passwd|^pwd$|connectionstring|connstr|baglantidize|token|secret|apikey/.test(
      ad.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[^a-z]/g, '')
    )
  );
  const satirlar = sonuc.satirlar.slice(0, onizleme ? 5 : EN_FAZLA_SATIR).map((s) => s.map((deger, i) => {
    if (gizliSutunlar[i]) return null;
    if (typeof deger !== 'string') return deger;
    if (sqlGiris?.sifre && deger.includes(sqlGiris.sifre)) return null;
    if (/\b(?:data source|server|initial catalog|database|provider|uid|pwd|password|integrated security)\s*=.*;/is.test(deger)) return null;
    return onizleme ? deger.slice(0, 200) : deger;
  }));
  return { ...veritabaniTablosu(kaynak, basliklar, satirlar, sonuc.satir, onizleme), ...(sonuc.turler?.length === basliklar.length && { turler: sonuc.turler }) };
}

async function sqlSecileniOku(ayar, veritabani) {
  const uyari = (metin) => ({ tablolar: [], uyarilar: [`${veritabani}: ${metin}`] });
  let sonuc;
  try {
    sonuc = await powershell('sqlListele', { ...ayar, veritabani });
  } catch {
    return uyari(SQL_DURUM.sunucu_yok);
  }
  if (sonuc?.durum) return uyari(sqlDurumu(sonuc.durum).mesaj);
  const tablolar = dizi(sonuc).map((t) => ({
    ...sqlTablo(`${veritabani} › ${t.sema}.${t.tablo}`, t, ayar.sqlGiris, true),
    sql_kaynak: { sunucu: ayar.sunucu, veritabani, sema: t.sema, tablo: t.tablo, sql_giris: Boolean(ayar.sqlGiris) },
    nesne_turu: t.nesne_turu === 'V' ? 'gorunum' : 'tablo',
    onizleme_hatasi: Boolean(t.onizleme_hatasi),
    yalniz_onizleme: true
  }));
  return tablolar.length ? { tablolar, uyarilar: [] } : uyari('Tablo veya görünüm bulunamadı.');
}

// Büyük satış/hareket tablosu mu: bütün satırları geçici dosyaya alınır (tabloDisk.js)
const diskeAlinir = (t) => t.toplam_satir > DISK_ESIGI && V.buyukTabloMu(t.basliklar);

// İşçide çalışır: PowerShell'in yazdığı dosyadan bellekte tutulacak ilk satırları ve satır özetini çıkarır.
function sqlDosyasiniOku({ dosya, enCokSatir }) {
  const ozet = crypto.createHash('sha256');
  const satirlar = [];
  for (const metin of satirMetinleri(dosya)) {
    ozet.update(metin + '\n');
    if (satirlar.length < enCokSatir) satirlar.push(JSON.parse(metin));
  }
  return { satirlar, ozet: ozet.digest('hex') };
}

async function sqlTabloHazirla(t, ayar) {
  if (diskeAlinir(t)) {
    const dosya = yedekIsleri.geciciAc();
    try {
      const r = await powershell('sqlAktar', { ...t.sql_kaynak, ...ayar, ust: EN_COK_DISK_SATIRI, dosya, sureMs: 20 * 60 * 1000 });
      const ayni = r?.basliklar?.length === t.basliklar.length && r.basliklar.every((ad, i) => ad === t.basliklar[i]);
      if (!ayni) {
        yedekIsleri.geciciSil(dosya);
        return null;
      }
      const { satirlar, ozet } = await agirIs().calistir('sqlDosyaOku', { dosya, enCokSatir: EN_FAZLA_SATIR });
      return {
        ...t, ...sqlTablo(t.kaynak, { ...r, satirlar }, ayar.sqlGiris), yalniz_onizleme: false, onizleme_hatasi: false,
        disk: { yol: dosya, satir: r.yazilan }, dosya_ozeti: crypto.createHash('sha256').update(`${t.kaynak}\0${JSON.stringify(t.basliklar)}\0${ozet}`).digest('hex')
      };
    } catch (err) {
      yedekIsleri.geciciSil(dosya);
      throw err;
    }
  }
  const sonuc = await powershell('sqlAktar', { ...t.sql_kaynak, ...ayar, ust: EN_FAZLA_SATIR });
  if (!sonuc.basliklar || sonuc.basliklar.length !== t.basliklar.length || sonuc.basliklar.some((ad, i) => ad !== t.basliklar[i])) return null;
  return { ...t, ...sqlTablo(t.kaynak, sonuc, ayar.sqlGiris), yalniz_onizleme: false, onizleme_hatasi: false };
}

// ---- Tarama: programlar + kaynaklar ----
async function tara(secim) {
  const d = desteklenirMi();
  if (!d.destek) return { ...d, programlar: [], kaynaklar: [], sebepler: [], sql_ipuclari: [] };
  const { programlar, dosyalar, sebepler, sql_ipuclari } = secim ? klasorTara(secim.klasorler, { ...secim, gorulen: new Set() }) : klasorTara();
  const kaynaklar = [];
  const id = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
  for (const f of dosyalar) {
    const yedekNedeni = SQL_YEDEK_UZANTI.has(f.uzanti) ? sqlYedekEngeli(f.yol) : undefined;
    const okunur = yedekNedeni === null || OKUNUR.has(f.uzanti) || ((f.uzanti === 'mdb' || f.uzanti === 'accdb') && process.platform === 'win32');
    kaynaklar.push({
      id: id('d:' + f.yol),
      tur: f.uzanti === 'mdb' || f.uzanti === 'accdb' ? 'access' : 'dosya',
      bicim: FIREBIRD_UZANTI.has(f.uzanti) ? 'firebird' : okunur && yedekNedeni === null ? 'sqlyedek' : null,
      program: f.program,
      ad: f.ad,
      yol: f.yol,
      boyut: f.boyut,
      degisme: f.degisme,
      okunur,
      sunucu_ile: !okunur && SQL_YEDEK_UZANTI.has(f.uzanti) && yedekIsleri.dosyaKimligi(f.yol)?.tur === 'sikisik',
      neden: okunur ? null : yedekNedeni || { fdb: 'Firebird veritabanı (.fdb/.gdb) doğrudan okunamaz; eski programdan listeleri Excel\'e aktarıp aşağıdan yükleyin.', gdb: 'Firebird veritabanı (.fdb/.gdb) doğrudan okunamaz; eski programdan listeleri Excel\'e aktarıp aşağıdan yükleyin.' }[f.uzanti] || 'Bu bilgisayarda okunamıyor'
    });
  }
  let sqlOrnekleri = [];
  if (secim) return { destek: true, programlar, kaynaklar, sebepler, sql_ipuclari };
  if (process.platform === 'win32' || powershell !== gercekPowershell) {
    try {
      const r = (await powershell('programlar')) || {};
      for (const p of dizi(r.programlar)) {
        if (ANAHTAR.test(`${p.DisplayName} ${p.Publisher || ''}`) && !KENDIMIZ.test(p.DisplayName) && !sistemKlasoruMu(p.InstallLocation)) programlar.push({ ad: p.DisplayName, yol: p.InstallLocation || null, surum: p.DisplayVersion || null, kaynak: 'kayit' });
      }
      sqlOrnekleri = sqlOrnekleriTopla(r);
      if (!sqlOrnekleri.length) {
        sebepler.push({ bolum: 'sqlserver', kod: 'sql_servisi_yok', hedef: 'SQL Server', neden: 'Bu bilgisayarda kurulu bir SQL Server servisi bulunamadı.' });
      }
    } catch (err) {
      sebepler.push(powershellHataNedeni(err));
    }
  } else {
    sebepler.push({ bolum: 'sqlserver', kod: 'sql_servisi_yok', hedef: 'SQL Server', neden: 'SQL Server taraması yalnızca Windows bilgisayarlarda çalışır.' });
  }
  for (const sunucu of sqlOrnekleri) {
    let tablolar;
    try {
      tablolar = dizi(await powershell('sqlListele', { sunucu }));
    } catch (err) {
      const { kod, neden } = err.teshis || sqlHataNedeni(err);
      sebepler.push({ bolum: 'sqlserver', kod, hedef: `SQL Server (${sunucu})`, neden });
      continue;
    }
    // Tek tek taranamayan veritabanları da ekranda görünsün; yalnız sade neden gider
    for (const t of tablolar.filter((x) => x.taranamadi)) {
      const neden = t.taranamadi === 'izin_yok' || t.taranamadi === 'kimlik_gecersiz'
        ? 'Bu veritabanını okuma izniniz yok; listede gösterilmedi.'
        : 'Bu veritabanı taranamadı (meşgul, kapalı ya da yanıt vermiyor olabilir); listede gösterilmedi.';
      sebepler.push({ bolum: 'sqlserver', kod: t.taranamadi === 'izin_yok' || t.taranamadi === 'kimlik_gecersiz' ? 'izin_yok' : 'veritabani_taranamadi', hedef: `${t.veritabani} (SQL Server ${sunucu})`, neden });
    }
    if (tablolar.length && tablolar.every((x) => x.taranamadi)) continue;
    tablolar = tablolar.filter((x) => !x.taranamadi);
    if (!tablolar.length) {
      sebepler.push({ bolum: 'sqlserver', kod: 'veritabani_yok', hedef: `SQL Server (${sunucu})`, neden: 'SQL Server örneğine bağlanıldı ancak okunabilecek kullanıcı veritabanı veya tablo bulunamadı.' });
      continue;
    }
    // Veritabani bazinda grupla; eczane programina ait gibi duran veritabanlari once
    const gruplar = new Map();
    for (const t of tablolar) {
      if (!gruplar.has(t.veritabani)) gruplar.set(t.veritabani, []);
      gruplar.get(t.veritabani).push(t);
    }
    for (const [vt, ts] of gruplar) {
      kaynaklar.push({
        id: id(`s:${sunucu}:${vt}`),
        tur: 'sqlserver',
        program: ANAHTAR.test(vt) ? vt : null,
        ad: `${vt} (SQL Server ${sunucu})`,
        sunucu,
        veritabani: vt,
        okunur: true,
        tablo_sayisi: ts.length
      });
    }
  }
  // Onerilen kaynaklar ustte: SQL Server > Access > veri dosyalari (yeni ve buyuk olan once)
  const sira = { sqlserver: 0, access: 1, dosya: 2 };
  kaynaklar.sort((a, b) => sira[a.tur] - sira[b.tur] || (b.okunur ? 1 : 0) - (a.okunur ? 1 : 0) || String(b.degisme || '').localeCompare(String(a.degisme || '')));
  return { destek: true, programlar, kaynaklar, sebepler, sql_ipuclari };
}

// ---- SQL Server yedeği (.bak) ve veri dosyası (.mdf) ----
// null: okunabilir görünüyor; metin: neden seçilemediği
function sqlYedekEngeli(yol) {
  const k = yedekIsleri.dosyaKimligi(yol);
  const uzanti = path.extname(yol).toLowerCase();
  if (!k && (uzanti === '.mdf' || uzanti === '.ndf')) {
    return `Bu ${uzanti} dosyası doğrudan açılamıyor: SQL Server dosyayı kullanıyor olabilir ya da dosya bozuk. SQL Server bölümünden veritabanına bağlanın; olmazsa .bak yedeği alıp onu seçin ya da listeleri Excel'e aktarın.`;
  }
  if (!k) return 'SQL Server yedeği değil ya da başka bir program tarafından kullanılıyor; dosyayı kullanan programı kapatıp yeniden tarayın.';
  if (k.tur === 'sikisik') return 'Sıkıştırılmış ya da şifrelenmiş SQL Server yedeği; işaretleyip okuyun, bu bilgisayardaki SQL Server ile açmanız önerilir.';
  return null;
}

// Birlikte seçilen bölünmüş yedek parçaları ve .mdf + .ndf dosyaları tek kaynak olur.
function yedekleriGrupla(kaynaklar) {
  const sonuc = [];
  const takimlar = new Map();
  const mdfler = kaynaklar.filter((k) => k.bicim === 'sqlyedek' && path.extname(k.ad).toLowerCase() === '.mdf');
  for (const k of kaynaklar) {
    if (k.bicim !== 'sqlyedek') { sonuc.push(k); continue; }
    const kim = yedekIsleri.dosyaKimligi(k.yol);
    const anahtar = kim?.tur === 'bak' && kim.parca > 1 ? `b:${kim.takim}` : kim?.tur === 'mdf' && mdfler.length === 1 ? 'm' : `t:${k.yol}`;
    const g = takimlar.get(anahtar);
    if (g) g.yollar.push(k.yol);
    else {
      const yeni = { ...k, yollar: [k.yol] };
      takimlar.set(anahtar, yeni);
      sonuc.push(yeni);
    }
  }
  return sonuc;
}

function yedekHatasi(err) {
  if (err?.code === 'AGIR_IS_ZAMAN_ASIMI') return new Error('Dosya 5 dakikada okunamadı. Dosyayı bu bilgisayarın kendi diskine kopyalayıp yeniden deneyin.');
  // Doğrudan okuyucunun açamadığı ama SQL Server'ın açabileceği yedek
  if (err?.code === 'SUNUCU_ILE') return Object.assign(new Error(err.message), { sunucuIle: true });
  if (err?.code === 'AGIR_IS_SIRA_DOLU') return new Error('Program şu anda meşgul; biraz sonra yeniden deneyin.');
  return err;
}
const agirIs = () => require('./agirIs');

// Açılamayan .mdf/.ndf için okuyucunun yedek diliyle yazılmış nedeni yerine ne yapılacağı söylenir.
// Eksik parça (.ndf) uyarıları olduğu gibi kalır.
function veriDosyasiHatasi(err, ad) {
  const uzanti = path.extname(String(ad)).toLowerCase();
  if ((uzanti !== '.mdf' && uzanti !== '.ndf') || err.constructor !== Error || err.code !== undefined || /\.ndf/.test(err.message) || /meşgul|5 dakikada/.test(err.message)) return err;
  return new Error(`Bu ${uzanti} dosyası doğrudan açılamadı; dosya bozuk, yarım kopyalanmış, şifreli ya da veri dosyası olmayabilir. Eski programın bilgisayarında SQL Server'dan .bak yedeği alıp onu seçin ya da listeleri Excel'e aktarıp yükleyin.`);
}

// Tabloları önizlemeyle listeler; satırlar yedekTabloHazirla ile, seçilen tablo için okunur.
async function yedekOku(yollar, ad, secenek) {
  let r;
  try {
    r = await agirIs().calistir('sqlYedekListe', { yollar }, secenek);
  } catch (err) {
    throw veriDosyasiHatasi(yedekHatasi(err), ad);
  }
  const bilgi = `${ad}: "${r.veritabani}" veritabanı${r.tarih ? `, yedek tarihi ${r.tarih.slice(8, 10)}.${r.tarih.slice(5, 7)}.${r.tarih.slice(0, 4)} ${r.tarih.slice(11, 16)}` : ''}, ${r.tablolar.length} tablo. Aktaracağınız tabloların türünü seçin.`;
  const puanli = r.tablolar.map((t) => ({ t, puan: t.satir ? tabloPuani(t.basliklar.join('|'), t.tablo).puan : -1 }));
  puanli.sort((a, b) => b.puan - a.puan || b.t.satir - a.t.satir);
  return {
    tablolar: puanli.map(({ t }) => ({
      ...sqlTablo(`${r.veritabani} › ${t.sema}.${t.tablo}`, t, null, true),
      sql_kaynak: { yedek: true, yollar, kayit: r.kayit, sema: t.sema, tablo: t.tablo, sql_giris: false },
      nesne_turu: 'tablo',
      onizleme_hatasi: t.onizleme_hatasi,
      yalniz_onizleme: true
    })),
    uyarilar: [bilgi, ...r.uyarilar.map((u) => `${ad}: ${u}`)],
    sunucuIle: r.sunucuIle
  };
}

async function yedekTabloHazirla(t, enCokBayt, secenek) {
  const { yollar, kayit, sema, tablo } = t.sql_kaynak;
  let sonuc;
  const disk = diskeAlinir(t) ? yedekIsleri.geciciAc() : null;
  try {
    sonuc = await agirIs().calistir('sqlYedekTablo', { yollar, kayit, sema, tablo, enCokSatir: EN_FAZLA_SATIR, enCokBayt, disk, diskSatir: EN_COK_DISK_SATIRI }, secenek);
  } catch (err) {
    if (disk) yedekIsleri.geciciSil(disk);
    throw yedekHatasi(err);
  }
  return {
    ...t, ...sqlTablo(t.kaynak, sonuc, null), okuma_uyarilari: sonuc.uyarilar, yalniz_onizleme: false, onizleme_hatasi: false,
    ...(sonuc.disk && { disk: sonuc.disk })
  };
}

// SQL Server'da açılan geçici veritabanının tabloları; kaynak adında asıl veritabanı görünür.
async function geciciVtOku(ayar, { ad, veritabani }) {
  const r = await sqlSecileniOku(ayar, ad);
  const puanli = r.tablolar.map((t) => ({ t, puan: t.toplam_satir ? tabloPuani(t.basliklar.join('|'), t.sql_kaynak.tablo).puan : -1 }));
  puanli.sort((a, b) => b.puan - a.puan || (b.t.toplam_satir || 0) - (a.t.toplam_satir || 0));
  return {
    tablolar: puanli.map(({ t }) => ({
      ...t, kaynak: `${veritabani} › ${t.sql_kaynak.sema}.${t.sql_kaynak.tablo}`,
      sql_kaynak: { ...t.sql_kaynak, sql_giris: false, gecici: ad }
    })),
    uyarilar: r.uyarilar.map((u) => u.replaceAll(ad, veritabani))
  };
}

// ---- Secilen kaynagi tablolara cevir ----
async function kaynakOku(k, secenek) {
  if (k.bicim === 'sqlyedek') return yedekOku(k.yollar || [k.yol], k.ad, secenek);
  if (k.tur === 'dosya') return require('./veriDosyaCoz').dosyaCoz({ yol: k.yol, ad: k.ad }, secenek);
  if (k.tur === 'sqlserver') return sqlSecileniOku({ sunucu: k.sunucu }, k.veritabani);
  const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yerel-'));
  const tablolar = [];
  const uyarilar = [];
  try {
    if (k.tur === 'access') {
      let liste = [];
      for (const x86 of [false, true]) {
        try {
          liste = dizi(await powershell('accessListele', { dosya: k.yol, x86 }));
          if (liste.length) {
            liste = liste.map((t) => ({ ...t, x86 }));
            break;
          }
        } catch {
          /* diger mimariyi dene */
        }
      }
      if (!liste.length) uyarilar.push(`${k.ad}: Access sürücüsü bulunamadı ya da dosya kilitli. Eski programı kapatıp tekrar deneyin veya listeleri Excel'e aktarın.`);
      const puanli = liste
        .filter((t) => t.satir > 0)
        .map((t) => ({ ...t, ...tabloPuani(t.sutunlar, t.tablo) }));
      const sirali = puanli.filter((t) => t.puan >= 3).sort((a, b) => b.puan - a.puan);
      const asil = sirali.slice(0, 8);
      // Stok, barkod ya da fiyat ayrı tablodaysa birleştirilebilsin diye onlar da okunur
      const ek = asil.length ? puanli.filter((t) => t.puan < 3 && t.alanlar.some((a) => ['stok', 'barkod', 'satis_fiyati', 'alis_fiyati', 'bakiye', 'telefon'].includes(a)))
        .sort((a, b) => b.alanlar.length - a.alanlar.length || b.satir - a.satir).slice(0, 8) : [];
      // Kalan tablolar da puan sırasıyla okunur. Her tablo belleğe alındığı için tablo sayısı ve ek satır
      // toplamı sınırlıdır; sığmayanlar sayısıyla bildirilir. Düşük puanlılar kendiliğinden seçilmez.
      const adaylar = [...asil, ...ek];
      const kalanlar = [...sirali.slice(8), ...puanli.filter((t) => t.puan < 3 && !ek.includes(t)).sort((a, b) => b.puan - a.puan || b.satir - a.satir)];
      const okunmayan = [];
      let ekSatir = 0;
      for (const t of kalanlar) {
        const satir = Math.min(t.satir, EN_FAZLA_SATIR);
        if (adaylar.length >= EN_COK_ACCESS_TABLOSU || ekSatir + satir > EN_FAZLA_SATIR) { okunmayan.push(t.tablo); continue; }
        ekSatir += satir;
        adaylar.push(t.puan < 3 ? { ...t, oto_disi: true } : t);
      }
      if (okunmayan.length) {
        uyarilar.push(`${k.ad}: ${okunmayan.length} tablo okunmadı (bellek ve süre sınırı): ${okunmayan.slice(0, 10).join(', ')}${okunmayan.length > 10 ? '…' : ''}. Aradığınız liste bunlardaysa eski programdan Excel'e aktarıp yükleyin.`);
      }
      for (const [i, t] of adaylar.entries()) {
        const cikti = path.join(gecici, `a${i}.json`);
        try {
          await powershell('accessAktar', { dosya: k.yol, tablo: t.tablo, surucu: t.surucu, cikti, x86: t.x86 });
          const x = sqlTablo(`${k.ad} › ${t.tablo}`, { ...JSON.parse(fs.readFileSync(cikti, 'utf8')), satir: t.satir }, null);
          if (x.kesme_uyarisi) uyarilar.push(x.kesme_uyarisi);
          if (x.satirlar.length) tablolar.push(t.oto_disi ? { ...x, oto_disi: true } : x);
        } catch (err) {
          uyarilar.push(`${t.tablo}: okunamadı (${okumaHatasiMetni(err)})`);
        }
      }
    }
  } finally {
    fs.rmSync(gecici, { recursive: true, force: true });
  }
  return { tablolar, uyarilar };
}

module.exports = { sqlDosyasiniOku, desteklenirMi, tara, kaynakOku, klasorTara, ayarMetnindenIpucuCikar, ayarDosyasiOku, gezginKokleri, gezginYolu, klasorListele, sqlSunuculari, sqlAyarlari, sqlDene, sqlSecileniOku, sqlTabloHazirla, geciciVtOku, psCalistir, yedekleriGrupla, yedekOku, yedekTabloHazirla, KAYNAK_PROFIL_ANAHTARLARI, kaynakProfiliTemizle, kaynakProfiliOkuJson, tabloPuani, powershellAyarla, BETIKLER };
