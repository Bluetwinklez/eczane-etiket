const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isIP } = require('node:net');
const { promisify } = require('node:util');
const { createPrivateKey, createPublicKey, generateKeyPairSync, sign } = require('node:crypto');
const { domainToASCII } = require('node:url');

const calistir = promisify(execFile);
const PROFILLER = ['Public', 'Private', 'Domain'];

// Kural adı kurulum/eczam-guvenlik-duvari.bat ile aynı.
const WINDOWS_DENETIMI = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$durum = @{ kurallar = $null; wifi = $null }
try {
  $durum.kurallar = @(Get-NetFirewallRule -PolicyStore ActiveStore |
    Where-Object DisplayName -eq 'Eczam (telefon baglantisi)' |
    ForEach-Object {
      $port = $_ | Get-NetFirewallPortFilter
      @{
        profil = [string]$_.Profile
        izin = [string]$_.Enabled -eq 'True' -and [string]$_.Direction -eq 'Inbound' -and [string]$_.Action -eq 'Allow'
        protokol = [string]$port.Protocol
        portlar = @($port.LocalPort | ForEach-Object { [string]$_ })
      }
    })
} catch {}
try {
  # NdisPhysicalMedium: Wireless LAN (1), Native 802.11 (9).
  $adaptors = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetAdapter |
    Where-Object { $_.NdisPhysicalMedium -in 1, 9 })
  $durum.wifi = @(Get-NetConnectionProfile | Where-Object {
    $_.InterfaceIndex -in $adaptors.InterfaceIndex
  } | ForEach-Object {
    @{ ad = $_.InterfaceAlias; profil = [string]$_.NetworkCategory }
  })
} catch {}
ConvertTo-Json -InputObject $durum -Compress -Depth 5
`;

function telefonBaglantiAcikMi(env = process.env) {
  return !env.RENDER && env.ECZAM_BULUT !== '1' && env.ECZAM_DEMO !== '1';
}

function telefonKimligi(meydanOkuma) {
  const { db, ayarOku } = require('./db');
  const alan = 'telefon_kurulum_imzasi';
  let pem = ayarOku(alan);
  if (!pem) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    db.prepare('INSERT OR IGNORE INTO ayarlar (anahtar, deger) VALUES (?, ?)')
      .run(alan, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    pem = ayarOku(alan);
  }
  const ozel = createPrivateKey(pem);
  const { x, y } = createPublicKey(ozel).export({ format: 'jwk' });
  const kimlik = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
  return {
    bilgisayar: domainToASCII(os.hostname()),
    kimlik,
    ...(meydanOkuma ? { imza: sign('sha256', Buffer.from('eczam-telefon:' + meydanOkuma), ozel).toString('base64url') } : {})
  };
}

let windowsIstegi;
async function windowsDenetle() {
  if (process.platform !== 'win32') return null;
  if (!windowsIstegi) {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    windowsIstegi = calistir(powershell, ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_DENETIMI], {
      timeout: 8000, maxBuffer: 128 * 1024, windowsHide: true
    }).then(({ stdout }) => JSON.parse(stdout)).catch(() => null).finally(() => { windowsIstegi = null; });
  }
  return windowsIstegi;
}

function portKapsanirMi(port, filtre) {
  if (filtre === 'Any') return true;
  const [ilk, son = ilk] = String(filtre).split('-').map(Number);
  return port >= ilk && port <= son;
}

function guvenlikDuvari(kurallar, portlar) {
  if (!Array.isArray(kurallar)) return { kuralVar: null, profiller: null };
  const profiller = Object.fromEntries(PROFILLER.map((profil) => {
    const izinler = kurallar.filter((kural) => kural.izin && ['TCP', '6', 'Any'].includes(kural.protokol) &&
      kural.profil.split(/,\s*/).some((p) => p === 'Any' || p === profil));
    return [profil, portlar.filter((port) => izinler.some((kural) =>
      kural.portlar.some((filtre) => portKapsanirMi(port, filtre))))];
  }));
  return { kuralVar: kurallar.length > 0, profiller };
}

function dinleyiciBilgisi(sunucu) {
  const bilgi = sunucu?.listening && sunucu.address();
  return typeof bilgi === 'object' && bilgi ? bilgi : null;
}

function arabirimeAcikMi(dinleyici, ip) {
  return dinleyici && (dinleyici.address === '::' || dinleyici.address === ip ||
    (dinleyici.address === '0.0.0.0' && isIP(ip) === 4));
}

function agDurumu({ http, https, sertifika, arabirimler, windows, httpsYonlendirme }) {
  const dinleyiciler = { http: dinleyiciBilgisi(http), https: dinleyiciBilgisi(https) };
  const dinleme = Object.fromEntries(Object.entries(dinleyiciler).map(([tur, bilgi]) => [tur, bilgi?.port ?? null]));
  const wifi = Array.isArray(windows?.wifi) ? windows.wifi : null;
  const wifiAdlari = new Set(wifi?.map((ag) => ag.ad));
  const tekil = new Map();
  const sirali = Object.entries(arabirimler).sort(([a], [b]) => Number(wifiAdlari.has(b)) - Number(wifiAdlari.has(a)));
  for (const [ad, kayitlar] of sirali) {
    for (const { address: ip, internal } of kayitlar || []) {
      const aile = isIP(ip);
      // Tarayıcı URL'lerinde arayüz kimliği gerektiren IPv6 bağlantı-yerel adresleri kullanılamaz.
      if (internal || !aile || /^fe[89ab]/i.test(ip) || ip.includes('%') || tekil.has(ip)) continue;
      const kok = aile === 6 ? `[${ip}]` : ip;
      const adresler = Object.entries(dinleyiciler).filter(([, bilgi]) => arabirimeAcikMi(bilgi, ip))
        .map(([tur, bilgi]) => ({
          tur, adres: `${tur}://${kok}:${bilgi.port}`,
          sertifikaUyumlu: tur === 'https' ? Boolean(sertifika?.checkIP(ip)) : null
        }));
      tekil.set(ip, { ad, ip, adresler });
    }
  }
  const aglar = [...tekil.values()];
  return {
    dinleme, aglar, wifi, httpsYonlendirme,
    guvenlikDuvari: guvenlikDuvari(windows?.kurallar, [...new Set(Object.values(dinleme).filter(Boolean))])
  };
}

async function telefonBaglantiDurumu({ http, https, sertifika } = {}, httpsYonlendirme, tlsDurum) {
  const windows = await windowsDenetle();
  // Ağ kartları listelenemese de dinleyici ve sertifika tanısı kullanılabilsin.
  let arabirimler;
  try {
    arabirimler = os.networkInterfaces();
  } catch (err) {
    if (err.syscall !== 'uv_interface_addresses' && !['EPERM', 'EACCES'].includes(err.code)) throw err;
    arabirimler = null;
  }
  const tls = tlsDurum || {};
  const caIndirilebilir = Boolean(tls.ca_indirilebilir);
  return {
    windowsDestegi: process.platform === 'win32',
    ...telefonKimligi(),
    agOkunamadi: arabirimler === null,
    ...agDurumu({ http, https, sertifika, arabirimler: arabirimler ?? {}, windows, httpsYonlendirme }),
    sertifika: {
      aktif: Boolean(tls.aktif),
      ozelSertifika: Boolean(tls.ozel_sertifika),
      caIndirilebilir,
      caParmakIzi: caIndirilebilir ? (tls.ca_parmak_izi || null) : null,
      indirmeYolu: caIndirilebilir ? '/eczam-ca.crt' : null
    }
  };
}

module.exports = { telefonBaglantiAcikMi, telefonBaglantiDurumu, agDurumu, telefonKimligi };
