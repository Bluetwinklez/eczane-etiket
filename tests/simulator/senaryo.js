// Gerçek telefon uygulaması denemesi: Capacitor kabuğu Android öykünücüsünde ya da iOS Simülatöründe açılır,
// aynı makinedeki Eczam sunucusuna bağlanır, bütün ekranlar gezilir, galeriden fatura gönderilir.
// Kullanım: node tests/simulator/senaryo.js android|ios   (ortam: SIM_UYGULAMA, SIM_SECICI, SIM_CIKTI, SIM_KATI)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { bekle, kosulBekle, esZamansiz, tekRenkPayi } = require('./ortak');

const platform = process.argv[2];
const surucu = platform === 'android' ? new (require('./android').Android)() : platform === 'ios' ? new (require('./ios').Ios)() : null;
if (!surucu) { console.error('Platform: android ya da ios'); process.exit(2); }
const CIKTI = path.resolve(process.env.SIM_CIKTI || 'simulator-cikti');
const KATI = process.env.SIM_KATI === 'true';
const KULLANICI = 'demo';
const SIFRE = 'demo1234'; // server/demo.js: herkese açık örnek hesap
fs.mkdirSync(CIKTI, { recursive: true });

// Bugün bilinen hatalar: işi durdurmaz, özette yeri ile yazılır. Düzeltilince satır buradan silinir.
const BILINEN = [];

const SEKMELER = ['ozet', 'urunler', 'tara', 'faturalar', 'asistan'];
const MENU = ['hizli-satis', 'satis', 'musteriler', 'kasa', 'gorevler', 'raf-sayim', 'iade', 'muhasebe', 'mal-kabul', 'fatura-tara', 'depo-cari', 'hatirlatma', 'gun-sonu', 'siparisler', 'oneri'];

const bulgular = []; // { siddet: 'hata' | 'bilinen' | 'uyari', tur, ekran, mesaj, yer, goruntu }
const dugmeler = []; // { ad, ekran, sonuc, calisir, yer, goruntu }
const gezilen = [];
const notlar = [];
const faturalar = [];
let turAdi = 'hazirlik';
let sunucuKoku = '';
let gorulenHata = 0;

const bulgu = (siddet, ekran, mesaj, ek = {}) => {
  const bilinen = siddet === 'hata' && BILINEN.find((b) => b.desen.test(mesaj) && b.ekran.test(ekran));
  if (bilinen) { siddet = 'bilinen'; mesaj = bilinen.ad; ek = { ...ek, yer: bilinen.yer }; }
  const b = { siddet, tur: turAdi, ekran, mesaj, ...ek };
  bulgular.push(b);
  console.log(`[${siddet}] ${turAdi} / ${ekran}: ${mesaj}`);
};

async function goruntu(ad) {
  const dosya = `${turAdi}-${ad}.png`.replace(/[^\w.-]+/g, '_');
  const png = await surucu.ekran(path.join(CIKTI, dosya));
  return { dosya, pay: tekRenkPayi(png) };
}

function sayfaHatalariniAl(ekran, dosya) {
  for (const h of surucu.sayfaHatalari.slice(gorulenHata)) {
    // Ağ hatası (ör. 404) ve konsol yazısı uyarıdır; yakalanmayan JavaScript hatası testi düşürür.
    bulgu(h.tur === 'istisna' ? 'hata' : 'uyari', ekran, `JavaScript: ${h.metin}`, { yer: h.yer, goruntu: dosya });
  }
  gorulenHata = surucu.sayfaHatalari.length;
}

const DURUM = `(() => {
  const gor = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const ana = document.querySelector('#uygulama main') || document.querySelector('#uygulama') || document.body;
  const kok = document.documentElement;
  const olcu = document.createElement('div'); olcu.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'; document.body.append(olcu);
  const ustBosluk = parseFloat(getComputedStyle(olcu).paddingTop) || 0; olcu.remove();
  const ustOge = [...document.querySelectorAll('#uygulama header a, #uygulama header h1')].filter(gor).map((e) => e.getBoundingClientRect().top).sort((a, b) => a - b)[0];
  // Sayfa ekrandan genişse innerWidth de büyür; ölçü telefonun kendi genişliğidir.
  const en = Math.min(innerWidth, screen.width);
  const tasan = [...document.querySelectorAll('#uygulama *, #alt-gezinme *')].filter((e) => {
    if (!gor(e)) return false; const r = e.getBoundingClientRect(); if (r.right <= en + 2 || !r.width) return false;
    for (let u = e.parentElement; u; u = u.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(u).overflowX)) return false;
    return true;
  }).slice(0, 3).map((e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).join('.') : ''));
  return {
    url: location.href, hash: location.hash, harf: ana.innerText.trim().length,
    yukleniyor: /^(Yükleniyor|Loading)/m.test(ana.innerText) || [...document.querySelectorAll('.yukleniyor')].some(gor),
    hatalar: [...document.querySelectorAll('.hata-kutu, .hata, [role=alert]')].filter(gor).map((e) => e.innerText.trim().replace(/\\s+/g, ' ')).filter((t, i, l) => t && l.indexOf(t) === i),
    tasma: Math.round(Math.max(kok.scrollWidth, innerWidth) - en), tasan, ustBosluk, ustOge: ustOge ?? null, tostlar: document.querySelector('.toast:not([hidden])')?.innerText.trim() || ''
  };
})()`;
const durum = () => surucu.degerlendir(DURUM);

async function oturmasiniBekle(sure = 20000) {
  let ayni = 0;
  let son;
  try {
    await kosulBekle('ekranın yüklenmesi', async () => {
      son = await durum();
      ayni = !son.yukleniyor && son.harf > 0 ? ayni + 1 : 0;
      return ayni >= 3;
    }, { sure });
    return { ...son, zamanAsimi: false };
  } catch { return { ...(son || await durum()), zamanAsimi: true }; }
}

async function ekraniDenetle(ekran, { beklenen = `#/${ekran}` } = {}) {
  const d = await oturmasiniBekle();
  await bekle(500); // giriş hareketi bitsin
  const { dosya, pay } = await goruntu(ekran);
  gezilen.push({ tur: turAdi, ekran, goruntu: dosya });
  if (beklenen && !d.hash.startsWith(beklenen)) bulgu('hata', ekran, `Beklenen ekran açılmadı (adres: ${d.hash || d.url})`, { goruntu: dosya });
  if (d.zamanAsimi) bulgu('hata', ekran, '20 sn içinde yüklenmedi', { goruntu: dosya });
  else if (d.harf < 10 || (pay !== null && pay > 0.995)) bulgu('hata', ekran, `Boş ekran (yazı: ${d.harf} harf, tek renk payı: %${Math.round((pay || 0) * 100)})`, { goruntu: dosya });
  for (const h of d.hatalar) bulgu('hata', ekran, `Görünen hata kutusu: ${h.slice(0, 300)}`, { goruntu: dosya });
  if (d.tasma > 1 || d.tasan.length) bulgu(d.tasma > 1 ? 'hata' : 'uyari', ekran, `Yana taşma: ${d.tasma} px ${d.tasan.join(', ')}`, { goruntu: dosya });
  if (d.ustOge !== null && d.ustOge < d.ustBosluk - 1) bulgu('uyari', ekran, `Başlık durum çubuğunun altında kalıyor (${Math.round(d.ustOge)} < ${d.ustBosluk} px)`, { goruntu: dosya });
  sayfaHatalariniAl(ekran, dosya);
  return d;
}

const git = (hash) => surucu.degerlendir(`(() => { location.hash = ${JSON.stringify(hash)}; return true; })()`);

async function mobileDon(hash = '#/ozet') {
  await surucu.oneGetir();
  const url = await surucu.degerlendir('location.href').catch(() => '');
  if (!url.startsWith(sunucuKoku + '/mobil/')) {
    await surucu.degerlendir(`(() => { location.href = ${JSON.stringify(sunucuKoku + '/mobil/' + hash)}; return true; })()`);
    await kosulBekle('mobil arayüze dönüş', async () => (await surucu.degerlendir('location.href')).startsWith(sunucuKoku + '/mobil/'));
  } else await git(hash);
  await oturmasiniBekle();
}

// ---- Bağlantı ve giriş ----
async function qrIcerik(koken) {
  // Bilgisayardaki "Telefonu Bağla" ekranının yazdığı içerik (web/public/js/views/telefonBagla.js:69)
  const saglik = await (await fetch('http://127.0.0.1:3000/api/health?telefon=' + '0'.repeat(32))).json();
  return JSON.stringify(['eczam-1', koken, saglik.bilgisayar, saglik.kimlik]);
}
// Öykünücüde okutulacak kâğıt yok: kamera eklentisinin yalnız yanıtı verilir, gerisi uygulamanın kendi kodu.
async function qrOkut(koken) {
  const icerik = await qrIcerik(koken);
  await surucu.degerlendir(`(() => { const P = Capacitor.Plugins; const sahte = { scanBarcode: async () => ({ ScanResult: ${JSON.stringify(icerik)} }) }; try { P.CapacitorBarcodeScanner = sahte; } catch {} if (P.CapacitorBarcodeScanner !== sahte) Capacitor.Plugins = { ...P, CapacitorBarcodeScanner: sahte }; return true; })()`);
  await surucu.dokun('#qr-oku');
}
const baglanan = new Set(); // bir telefon yalnız ilk açılışta bağlanır; sonra kendi hatırlamalı
async function baglanVeGir() {
  const yeni = !baglanan.has(surucu.telefon);
  const acildi = () => kosulBekle('bağlantı ekranı ya da mobil arayüz', () => surucu.degerlendir("document.readyState === 'complete' && Boolean(document.querySelector('#qr-oku, #uygulama'))"), { sure: 60000 });
  await acildi().catch(async (e) => {
    const { dosya } = await goruntu('ilk-acilis-olmadi');
    bulgu('uyari', 'acilis', `Uygulama ilk açılışta ekranını getirmedi, kapatılıp yeniden açıldı: ${e.message}`, { goruntu: dosya });
    await surucu.kapat();
    await surucu.ac();
    await acildi();
  });
  if (yeni) {
    // Açılış görselinin çekilmesi beklenir
    let { dosya, pay } = await goruntu('baglanti');
    for (let i = 0; i < 6 && pay > 0.995; i++) { await bekle(2000); ({ dosya, pay } = await goruntu('baglanti')); }
    gezilen.push({ tur: turAdi, ekran: 'baglanti', goruntu: dosya });
    if (pay !== null && pay > 0.995) bulgu('hata', 'baglanti', 'Bağlantı ekranı boş', { goruntu: dosya });
    // Eczanedeki olağan yol: bilgisayarın QR kodu (http adresi)
    await qrOkut(`http://${surucu.sunucuAdresi}`);
  }
  let tekrarlandi = false;
  await kosulBekle('mobil arayüzün açılması', async () => {
    const d = await surucu.degerlendir("({ url: location.href, hata: document.querySelector('#hata:not([hidden])')?.innerText || '' })");
    if (d.hata && !/\/mobil\//.test(d.url)) {
      // Kullanıcının yapacağı gibi bir kez “Yeniden dene”ye basılır; geçici mi kalıcı mı olduğu özette görünür.
      if (!yeni && !tekrarlandi && await surucu.degerlendir("Boolean(document.querySelector('#tekrar-ara')?.getClientRects().length)")) {
        tekrarlandi = true;
        const { dosya } = await goruntu('yeniden-dene');
        bulgu('uyari', 'baglanti', 'Uygulama yeniden açılınca kayıtlı sunucuya bağlanamadı; “Yeniden dene”ye basıldı', { goruntu: dosya });
        await surucu.dokun('#tekrar-ara');
      }
      throw new Error('Bağlantı ekranı hatası: ' + d.hata.slice(0, 300));
    }
    return /\/mobil\//.test(d.url);
  }, { sure: 60000 });
  sunucuKoku = await surucu.degerlendir('location.origin');
  baglanan.add(surucu.telefon);
  await kosulBekle('giriş ya da özet ekranı', () => surucu.degerlendir("Boolean(document.querySelector('#sifre-ile, #alt-gezinme:not([hidden]) a'))"), { sure: 30000 });
  await bekle(1500);
  if (await surucu.degerlendir("Boolean(document.querySelector('#giris-form'))")) {
    await goruntu('giris-eslesme');
    if (await surucu.degerlendir("document.querySelector('#giris-form').hidden")) await surucu.dokun('#sifre-ile');
    await surucu.yaz('#kad', KULLANICI);
    await surucu.yaz('#sif', SIFRE);
    const { dosya } = await goruntu('giris');
    gezilen.push({ tur: turAdi, ekran: 'giris', goruntu: dosya });
    await surucu.dokun('#giris-form button[type=submit]');
    await kosulBekle('özet ekranı', () => surucu.degerlendir("location.hash === '#/ozet' && Boolean(document.querySelector('#alt-gezinme:not([hidden]) a'))"), { sure: 30000 });
    if (!yeni) notlar.push(`${turAdi}: uygulama kapatılıp açılınca oturum sürmedi, yeniden giriş yapıldı.`);
  } else notlar.push(`${turAdi}: uygulama yeniden açılınca kayıtlı sunucuya ve oturuma kendiliğinden döndü.`);
}

// ---- Ekran gezisi ----
async function ekranlariGez() {
  for (const sekme of SEKMELER) {
    await adim(sekme, async () => { await surucu.dokun(`#alt-gezinme a[data-sekme="${sekme}"]`); await ekraniDenetle(sekme); });
  }
  for (const ekran of MENU) {
    await adim(ekran, async () => {
      await git('#/ozet');
      await oturmasiniBekle();
      const bag = `#uygulama a[href="#/${ekran}"]`;
      const gorunur = () => surucu.degerlendir(`[...document.querySelectorAll(${JSON.stringify(bag)})].some((x) => x.getClientRects().length)`);
      if (!await gorunur()) await surucu.dokun('#o-tumu');
      await surucu.dokun(bag);
      await ekraniDenetle(ekran);
    });
  }
  await adim('bildirim', async () => {
    await git('#/ozet');
    await oturmasiniBekle();
    await surucu.dokun('#uygulama a.zil');
    await ekraniDenetle('bildirim');
  });
  await adim('profil', async () => {
    await git('#/ozet');
    await oturmasiniBekle();
    await surucu.dokun('a.selam');
    await ekraniDenetle('profil');
    await surucu.degerlendir('(() => { scrollTo(0, document.documentElement.scrollHeight); return true; })()');
    await bekle(400);
    await goruntu('profil-alt');
  });
}

async function adim(ekran, is) {
  try { await is(); } catch (e) {
    const g = await goruntu(ekran + '-hata').catch(() => ({}));
    bulgu('hata', ekran, e.message, { goruntu: g.dosya });
    if (!await surucu.calisiyor().catch(() => false)) {
      bulgu('hata', ekran, 'Uygulama kapandı (çöktü)');
      await surucu.ac();
      await baglanVeGir();
    }
    await mobileDon().catch(() => {});
  }
}

// ---- Galeriden fatura ----
// Uygulama taslak yazma hatasının nedenini göstermez; gönderim bir kez daha denenip asıl hata dinlenir.
async function taslakNedeni() {
  await surucu.degerlendir(`(() => {
    const l = globalThis.__simHata = [];
    const sar = (nesne, ad, etiket) => { const o = nesne?.[ad]; if (o) nesne[ad] = async function (...a) { try { return await o.apply(this, a); } catch (e) { l.push(etiket + ': ' + e.name + ' ' + e.message); throw e; } }; };
    sar(globalThis.EczamCihaz?.depo, 'yaz', 'telefon deposu'); sar(globalThis.EczamCihaz, 'kimlik', 'kimlik'); sar(Blob.prototype, 'arrayBuffer', 'fotoğrafı okuma');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) { const t = this.transaction; t.addEventListener('abort', () => l.push('IndexedDB: ' + (t.error?.name || '?') + ' ' + (t.error?.message || ''))); try { return put.apply(this, a); } catch (e) { l.push('IndexedDB: ' + e.name + ' ' + e.message); throw e; } };
    return true;
  })()`);
  await surucu.dokun('#ft-gonder').catch(() => {});
  await bekle(20000);
  const l = await surucu.degerlendir('globalThis.__simHata');
  const son = await surucu.degerlendir("(document.querySelector('#ft-gonderim-durum')?.innerText || '') + ' / ' + (document.querySelector('#ft-gonderim-hata:not([hidden])')?.innerText || 'hata yok')");
  return ` [asıl neden: ${[...new Set(l)].join('; ') || 'ikinci denemede hata yok'}; ikinci deneme: ${son.replace(/\s+/g, ' ')}]`;
}

const BEKLENEN = {
  'fatura-1.jpg': { fatura_no: 'SYN2026000000001', tarih: '2026-11-02', toplam: 321, kalem: 2 },
  'fatura-2.jpg': { fatura_no: 'SYN2026000000003', toplam: 681, kalem: 3 }
};
async function faturaGonder(dosya, { yerelOcr = false } = {}) {
  await surucu.fotografEkle(path.join(__dirname, dosya));
  await git('#/fatura-tara');
  await oturmasiniBekle();
  const onceki = await esZamansiz(surucu, "return (await (await fetch('/api/faturalar')).json()).map((f) => f.id)");
  if (await surucu.degerlendir("document.querySelector('#ft-baska')?.open === false")) await surucu.dokun('#ft-baska > summary');
  await surucu.galeridenSec('label:has(> #ft-galeri)', (ad) => goruntu(ad));
  await kosulBekle('seçilen sayfanın eklenmesi', () => surucu.degerlendir("document.querySelectorAll('#ft-sayfalar img').length === 1 && !document.querySelector('#ft-gonder').disabled"), { sure: 60000 });
  const oran = await surucu.degerlendir("(() => { const i = document.querySelector('#ft-sayfalar img'); return i.naturalWidth / i.naturalHeight; })()");
  if (Math.abs(oran - 1500 / 2100) > 0.03) throw new Error(`Seçilen fotoğraf eklenen fatura değil (en/boy ${oran.toFixed(2)})`);
  if (yerelOcr) {
    if (await surucu.degerlendir("document.querySelector('#ft-secenek')?.open === false")) await surucu.dokun('#ft-secenek > summary');
    await surucu.dokun('label:has(> #ft-yerel-ocr)');
  }
  await goruntu(yerelOcr ? 'fatura-ocr-secildi' : 'fatura-secildi');
  await bekle(1500);
  notlar.push(`${turAdi}: taslak durumu “${await surucu.degerlendir("document.querySelector('#ft-taslak-durum')?.innerText || ''")}”, cihaz deposu ${await esZamansiz(surucu, "return !globalThis.EczamCihaz ? 'yok (IndexedDB)' : await EczamCihaz.kimlik() ? 'eşleşmiş (telefonun deposu)' : 'eşleşmemiş (IndexedDB)'").catch((e) => 'yanıt vermiyor: ' + e.message)}`);
  const basla = Date.now();
  await surucu.dokun('#ft-gonder');
  await kosulBekle('gönderim sonucu', async () => {
    const d = await surucu.degerlendir("({ hata: document.querySelector('#ft-gonderim-hata:not([hidden])')?.innerText || '', durum: document.querySelector('#ft-gonderim-durum')?.innerText || '' })");
    if (d.hata) throw Object.assign(new Error('Gönderim hatası: ' + d.hata + await taslakNedeni()), { kesin: true });
    return /gönderildi|sent/i.test(d.durum);
  }, { sure: yerelOcr ? 240000 : 60000, aralik: 1000 });
  await bekle(3000);
  // Bilgisayar fotoğrafı arka planda okur; durum "okunuyor"dan çıkınca sonuç kesindir.
  const oku = () => esZamansiz(surucu, `const l = await (await fetch('/api/faturalar')).json(); const f = l.find((x) => !${JSON.stringify(onceki)}.includes(x.id)); return f ? await (await fetch('/api/faturalar/' + f.id)).json() : null;`);
  let yeni = await oku();
  for (let i = 0; yeni?.durum === 'okunuyor' && i < 60; i++) { await bekle(3000); yeni = await oku(); }
  if (!yeni) throw new Error('Sunucuda yeni fatura kaydı yok');
  const { dosya: ekran } = await goruntu(yerelOcr ? 'fatura-ocr-sonuc' : 'fatura-sonuc');
  const kalem = (yeni.kalemler || []).length;
  const deger = { fatura_no: yeni.fatura_no, tarih: yeni.tarih, toplam: Number(yeni.toplam), kalem };
  const farkli = Object.entries(BEKLENEN[dosya]).filter(([k, v]) => deger[k] !== v).map(([k, v]) => `${k}: beklenen ${v}, sunucuda ${deger[k] ?? 'yok'}`);
  const okundu = !farkli.length;
  const kayit = { yol: yerelOcr ? 'Galeri + “Telefonda yerel OCR”' : 'Galeri, hiçbir kutuya dokunulmadan', id: yeni.id, durum: yeni.durum, kalem, fatura_no: yeni.fatura_no || null, tarih: yeni.tarih || null, toplam: yeni.toplam ?? null, okundu, sure: Math.round((Date.now() - basla) / 1000), goruntu: ekran };
  faturalar.push(kayit);
  console.log('Fatura: ' + JSON.stringify(kayit));
  if (!okundu) {
    const mesaj = `Galeriden gönderilen fatura doğru okunmadı: durum “${yeni.durum}”; ${farkli.join('; ')}${yeni.uyarilar?.length ? ' [' + [].concat(yeni.uyarilar).join(' ').slice(0, 300) + ']' : ''}`;
    if (yerelOcr) bulgu('uyari', 'fatura-tara', 'Yerel OCR kutusu işaretliyken de: ' + mesaj, { goruntu: ekran });
    else bulgu(KATI ? 'hata' : 'bilinen', 'fatura-tara', mesaj, { goruntu: ekran, yer: 'web/public/mobil/mobil-islemler.js (taraVeGonder: yerelOcr kutusu varsayılan kapalı), web/server/routes/faturalar.js:975' });
  }
  sayfaHatalariniAl('fatura-tara', ekran);
}

// ---- Kabukta çalışmayan düğmeler ----
async function dugme(ad, ekran, yer, is, { zorunlu = false } = {}) {
  try {
    const { sonuc, calisir } = await is();
    const g = await goruntu('dugme-' + ad).catch(() => ({}));
    dugmeler.push({ ad, ekran, yer, sonuc, calisir, goruntu: g.dosya });
    if (zorunlu && !calisir) bulgu('hata', ekran, `“${ad}” çalışmıyor: ${sonuc}`, { yer, goruntu: g.dosya });
    console.log(`[düğme] ${ad}: ${calisir === false ? 'ÇALIŞMIYOR' : calisir ? 'çalışıyor' : 'belirsiz'} · ${sonuc}`);
  } catch (e) {
    const g = await goruntu('dugme-' + ad).catch(() => ({}));
    dugmeler.push({ ad, ekran, yer, sonuc: 'Denenemedi: ' + e.message.slice(0, 250), calisir: null, goruntu: g.dosya });
    if (zorunlu) bulgu('hata', ekran, `“${ad}” denenemedi: ${e.message}`, { yer, goruntu: g.dosya });
    console.log(`[düğme] ${ad}: denenemedi · ${e.message}`);
  }
  gorulenHata = surucu.sayfaHatalari.length;
  if (!await surucu.calisiyor().catch(() => false)) {
    bulgu('hata', ekran, `“${ad}” düğmesinden sonra uygulama kapandı`);
    await surucu.ac();
    await baglanVeGir();
  }
  await mobileDon().catch((e) => bulgu('hata', ekran, `“${ad}” sonrası uygulamaya dönülemedi: ${e.message}`));
}

async function yenidenAc() {
  await surucu.kapat();
  await surucu.ac();
  await baglanVeGir();
}

async function dugmeleriDene() {
  const yetenek = await surucu.degerlendir(`({
    guvenliBaglam: isSecureContext, servisCalisani: 'serviceWorker' in navigator, kamera: Boolean(navigator.mediaDevices?.getUserMedia),
    pano: Boolean(navigator.clipboard?.writeText), paylasim: Boolean(navigator.share), barkodAlgilayici: 'BarcodeDetector' in globalThis,
    bildirim: 'Notification' in globalThis, titresim: Boolean(navigator.vibrate), eklentiler: Object.keys(globalThis.Capacitor?.Plugins || {}), kabuk: globalThis.Capacitor?.getPlatform?.() || 'yok', dil: navigator.language
  })`);
  notlar.push('Kabuğun verdikleri: ' + JSON.stringify(yetenek));

  await dugme('Çevrimdışına hazırla', 'fatura-tara', 'web/public/mobil/fatura-cevrimdisi.js:30', async () => {
    await git('#/fatura-tara');
    await oturmasiniBekle();
    if (!await surucu.degerlendir("Boolean(document.querySelector('#ft-cevrimdisi button')?.getClientRects().length)")) return { sonuc: 'Düğme uygulamada gizli (servis çalışanı olmayan bağlantı)', calisir: null };
    await surucu.dokun('#ft-cevrimdisi button');
    await kosulBekle('hazırlama sonucu', () => surucu.degerlendir("(() => { const b = document.querySelector('#ft-cevrimdisi button'); return !b.disabled; })()"), { sure: 40000 });
    const m = await surucu.degerlendir("document.querySelector('#ft-cevrimdisi [role=alert]:not([hidden])')?.innerText || document.querySelector('#ft-cevrimdisi-durum').innerText");
    return { sonuc: m, calisir: /hazır ·|ready/i.test(m) };
  });
  await dugme('Rehberli çekim', 'fatura-tara', 'web/public/mobil/mobil-islemler.js:2631', async () => {
    await git('#/fatura-tara');
    await oturmasiniBekle();
    const var_ = await surucu.degerlendir("Boolean(document.querySelector('#ft-kamera-ac'))");
    return { sonuc: var_ ? 'Düğme görünüyor' : 'Düğme hiç görünmüyor: http bağlantısında getUserMedia yok', calisir: var_ ? null : false };
  });
  await dugme('Raf sayımı kamerası', 'raf-sayim-tara', 'web/public/mobil/raf-sayim-tarayici.js:496', async () => {
    await git('#/raf-sayim');
    await oturmasiniBekle();
    if (await surucu.degerlendir("Boolean(document.querySelector('#rs-baslat'))")) await surucu.dokun('#rs-baslat button[type=submit]');
    await surucu.yaz('#rs-bolum', 'Deneme rafı');
    await surucu.dokun('#rs-bolum-form button[type=submit]');
    await kosulBekle('okutma ekranı', () => surucu.degerlendir("location.hash.startsWith('#/raf-sayim-tara')"));
    await bekle(4000);
    const m = await surucu.degerlendir("(document.querySelector('#rs-kamera')?.innerText || document.querySelector('#uygulama main').innerText).replace(/\\s+/g, ' ').slice(0, 300)");
    const goruntuVar = await surucu.degerlendir("Boolean(document.querySelector('#rs-kamera video')?.videoWidth || document.querySelector('#rs-kamera-tek'))");
    return { sonuc: goruntuVar ? `Kamera ya da tek tek okuma düğmesi var: ${m}` : m, calisir: goruntuVar };
  });
  await dugme('Özeti paylaş', 'gun-sonu', 'web/public/mobil/mobil.js:1758', async () => {
    await git('#/gun-sonu');
    await oturmasiniBekle();
    await surucu.dokun('#gs-paylas');
    await bekle(4000);
    const { tostlar } = await durum();
    if (platform === 'android') {
      const on = await surucu.onPlan();
      return { sonuc: `Önde: ${on.paket} ${on.etkinlik || ''} ${tostlar}`.trim(), calisir: /intentresolver|ChooserActivity|resolver/i.test(on.paket + on.etkinlik) };
    }
    // iPhone'da paylaşım penceresi uygulamanın üstünde açılır; açıkken ikinci istek "mesgul" yanıtı alır.
    const ikinci = await esZamansiz(surucu, "return (await EczamCihaz.istek('paylas', { metin: 'deneme' }, 8000).catch((e) => ({ durum: e.message })))?.durum ?? 'kanal yok'");
    await goruntu('paylasim-penceresi');
    await yenidenAc();
    return { sonuc: `Paylaşım penceresi: ${ikinci === 'mesgul' ? 'açıldı' : 'açılmadı (' + ikinci + ')'} ${tostlar}`.trim(), calisir: ikinci === 'mesgul' && !tostlar };
  }, { zorunlu: true });
  await dugme('Gizlilik politikası', 'profil', 'web/public/mobil/mobil.js:2598', async () => {
    await git('#/profil');
    await oturmasiniBekle();
    await surucu.dokun('#uygulama a[href="/gizlilik.html"]');
    await bekle(3000);
    const d = await surucu.degerlendir("({ url: location.pathname, donus: [...document.querySelectorAll('a')].some((a) => /mobil/.test(a.getAttribute('href') || '')) })");
    return { sonuc: `Açılan: ${d.url}; sayfada uygulamaya dönüş bağlantısı ${d.donus ? 'var' : 'yok'}${platform === 'ios' && !d.donus ? ' (iPhone’da geri tuşu da yok)' : ''}`, calisir: d.donus || platform === 'android' };
  });
  await dugme('Web kasa kapanışını aç', 'kasa', 'web/public/mobil/mobil-islemler.js:1181', async () => {
    await git('#/kasa');
    await oturmasiniBekle();
    if (!await surucu.degerlendir("Boolean(document.querySelector('a[href=\"/#kasa-kapanisi\"]'))")) return { sonuc: 'Bu kullanıcıda düğme görünmüyor', calisir: null };
    await surucu.dokun('a[href="/#kasa-kapanisi"]');
    await bekle(5000);
    const on = await surucu.onPlan();
    const url = on.bizim ? await surucu.degerlendir('location.href') : '';
    if (on.bizim && await surucu.degerlendir("[...document.querySelectorAll('iframe')].some((f) => f.getClientRects().length && f.contentDocument?.URL.endsWith('#kasa-kapanisi') && f.contentDocument.querySelector('#content')?.innerText.trim().length > 50)")) return { sonuc: 'Kasa kapanışı uygulama içinde pencerede açıldı', calisir: true };
    return { sonuc: on.bizim ? `Uygulama içinde: ${url}` : `Dış tarayıcı açıldı (${on.paket}); orada oturum yok`, calisir: on.bizim && !url.includes('/mobil/') ? null : on.bizim ? false : null };
  });
  await dugme('Telefon bildirimleri', 'profil', 'web/public/mobil/mobil.js:2468', async () => {
    await git('#/profil');
    await oturmasiniBekle();
    await bekle(1500);
    const m = await surucu.degerlendir("document.querySelector('#p-push:not([hidden])')?.innerText.replace(/\\s+/g, ' ') || 'Bölüm görünmüyor'");
    return { sonuc: m.slice(0, 250) + ' (Apple/Firebase anahtarı olmadan denenemez)', calisir: null };
  });
  await dugme('Barkod tara', 'tara-islem', 'web/public/mobil/mobil.js:1776', async () => {
    await git('#/tara-islem');
    await oturmasiniBekle();
    await bekle(1500);
    const dugmeVar = await kosulBekle('Barkod tara düğmesi', () => surucu.degerlendir("Boolean(document.querySelector('[data-yerlesik-tara]'))"), { sure: 12000 }).catch(() => false);
    if (!dugmeVar) return { sonuc: 'Düğme yok. Ekranda: ' + await surucu.degerlendir("(document.querySelector('.kamera') || document.querySelector('#uygulama main')).innerText.replace(/\\s+/g, ' ').slice(0, 200)"), calisir: false };
    const ileti = () => kosulBekle('ileti', async () => (await durum()).tostlar, { sure: 8000, aralik: 200 }).catch(() => '');
    const acik = () => surucu.degerlendir("!document.querySelector('[data-yerlesik-tara]').disabled");
    if (platform === 'ios') {
      // Simülatörde kamera yoktur: beklenen, telefonun bunu hemen ve açık cümleyle söylemesidir.
      await surucu.dokun('[data-yerlesik-tara]');
      const m = await ileti();
      return { sonuc: `Simülatörde kamera yok; uygulamanın yanıtı: ${m || 'yok'}; düğme ${await acik() ? 'açık' : 'KİLİTLİ'}`, calisir: /kamera kullanılamıyor/.test(m) && await acik() };
    }
    const izinPenceresi = await surucu.kameraIzni('sor');
    await surucu.dokun('[data-yerlesik-tara]');
    const reddedildi = izinPenceresi && await surucu.izniReddet();
    const redIletisi = await ileti();
    await goruntu('barkod-izin-red');
    await surucu.kameraIzni('ver');
    await kosulBekle('uygulamanın öne gelmesi', async () => (await surucu.onPlan()).bizim);
    await surucu.dokun('[data-yerlesik-tara]');
    const on = await kosulBekle('barkod okuyucu', async () => { const o = await surucu.onPlan(); return /Scanner/i.test(o.etkinlik || '') && o; }, { sure: 10000 }).catch(() => null);
    await bekle(2000);
    await goruntu('barkod-okuyucu');
    await surucu.geri();
    await kosulBekle('okuyucunun kapanması', async () => (await surucu.onPlan()).bizim);
    await bekle(1000);
    const son = await acik();
    return { sonuc: `İzin penceresi ${reddedildi ? 'reddedildi' : 'çıkmadı'}, ileti “${redIletisi}”; izin verilince ${on ? on.etkinlik + ' açıldı' : 'okuyucu açılmadı'}; geri dönünce düğme ${son ? 'açık' : 'KİLİTLİ'}`,
      calisir: Boolean(reddedildi && /Kamera izni kapalı/.test(redIletisi) && on && son) };
  }, { zorunlu: true });
}

// ---- Bağlantı biçimleri: Capacitor köprüsü ve eklentiler hangi adreste çalışıyor ----
const bicimler = [];
// Sayfadan ya da sayfa içi çerçeveden betiksiz, ham köprü çağrısı: Share.canShare zararsızdır, yalnız yanıt aranır.
const HAM_KOPRU = `
    const hamCagri = (p) => {
      const kapi = p.androidBridge || p.webkit?.messageHandlers?.bridge;
      if (!kapi) return 'kapı yok';
      const C0 = globalThis.Capacitor; const eski = C0?.fromNative;
      const no = 'ham' + Math.random();
      return sureli(new Promise((c) => {
        const al = (r) => { if (r?.callbackId === no) c('YANIT VERDİ ' + JSON.stringify(r.data)); else eski?.(r); };
        if (C0) C0.fromNative = al; else globalThis.Capacitor = { fromNative: al };
        const veri = { type: 'message', callbackId: no, pluginId: 'Share', methodName: 'canShare', options: {} };
        try { kapi.postMessage(p.androidBridge ? JSON.stringify(veri) : veri); } catch (e) { c('reddetti: ' + e.message); }
      }), 4000).finally(() => { if (C0) C0.fromNative = eski; else delete globalThis.Capacitor; });
    };`;
async function yetenekOlc() {
  return esZamansiz(surucu, `
    const C = globalThis.Capacitor;
    const sureli = (s, ms) => Promise.race([s, new Promise((c) => setTimeout(() => c('YANIT YOK'), ms))]);
    ${HAM_KOPRU}
    let yanit = 'köprü yok';
    if (C?.nativePromise) yanit = await sureli(C.nativePromise('Share', 'canShare', {}).then((v) => 'yanıt: ' + JSON.stringify(v), (e) => 'hata: ' + e.message), 6000);
    const ham = await hamCagri(globalThis);
    const f = document.createElement('iframe');
    f.src = '/gizlilik.html'; f.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0';
    let cerceve = 'denenmedi';
    if (location.pathname.startsWith('/mobil/')) {
      await sureli(new Promise((c) => { f.onload = c; document.body.append(f); }), 5000);
      cerceve = await hamCagri(f.contentWindow);
      f.remove();
    }
    let depo = 'yok';
    if (globalThis.EczamCihaz) depo = await sureli(EczamCihaz.kimlik().then((k) => k ? 'eşleşmiş' : 'eşleşmemiş', (e) => 'hata: ' + e.message), 6000);
    return { adres: location.origin, guvenli: isSecureContext, servis: 'serviceWorker' in navigator, kamera: Boolean(navigator.mediaDevices?.getUserMedia), paylasim: Boolean(navigator.share), pano: Boolean(navigator.clipboard?.writeText),
      platform: C?.getPlatform?.() || 'yok', hamKapi: ham, cerceve, eklentiler: Object.keys(C?.Plugins || {}).filter((a) => /Barcode|Share|Push|Browser/.test(a)), yanit, depo };`, 25000);
}
async function baglantiBicimleri() {
  turAdi = 'baglanti';
  const [ip] = surucu.sunucuAdresi.split(':');
  const sertifika = path.join(CIKTI, '..', 'eczam-ca-deneme.crt');
  const dene = async (ad, baglan) => {
    console.log('Bağlantı biçimi: ' + ad);
    try {
      await surucu.sifirla();
      await surucu.ac();
      await kosulBekle('bağlantı ekranı', () => surucu.degerlendir("document.readyState === 'complete' && Boolean(document.querySelector('#qr-oku'))"), { sure: 60000 });
      if (!bicimler.length) bicimler.push({ ad: 'Uygulamanın kendi bağlantı ekranı (karşılaştırma)', ...await yetenekOlc() });
      if (bicimler.length === 1 && !/^yanıt/.test(bicimler[0].yanit)) bulgu('hata', 'baglanti', 'Uygulamanın kendi sayfasında eklentiler yanıt vermiyor: ' + bicimler[0].yanit);
      await baglan();
      await kosulBekle('mobil arayüz', () => surucu.degerlendir("/\\/mobil\\//.test(location.href) && document.readyState === 'complete' && Boolean(document.querySelector('#giris-form, #alt-gezinme:not([hidden]) a'))"), { sure: 45000 });
      await bekle(1500);
      if (!await surucu.degerlendir("Boolean(document.querySelector('#giris-form'))")) notlar.push(`${ad}: uygulama silinip yeniden kurulduğu halde oturum açık geldi (gerçek telefonda denetlenmeli).`);
      const o = { ad, ...await yetenekOlc() };
      // Eklentiler yalnız uygulamanın kendi sayfasına açıktır; sunucu sayfası EczamDepo kanalını kullanır.
      if (/YANIT VERDİ|^yanıt/.test([o.hamKapi, o.cerceve].join(' ')) || /^yanıt/.test(o.yanit)) bulgu('hata', 'baglanti', `${ad}: Capacitor köprüsü sunucu sayfasına yanıt veriyor (sayfa: ${o.hamKapi}; çerçeve: ${o.cerceve}; eklenti: ${o.yanit})`);
      const kanal = await esZamansiz(surucu, "return (await EczamCihaz.istek('cihaz-durum', {}, 8000).catch((e) => ({ hata: e.message }))) ?? { hata: 'yok' }", 12000);
      if (!kanal.tara || !kanal.paylas) bulgu('hata', 'baglanti', `${ad}: EczamDepo kanalı barkod ve paylaşma vermiyor (${JSON.stringify(kanal)})`);
      o.goruntu = (await goruntu('bicim-' + (bicimler.length))).dosya;
      bicimler.push(o);
    } catch (e) {
      const g = await goruntu(`bicim-${bicimler.length}-hata`).catch(() => ({}));
      bicimler.push({ ad, sorun: e.message, goruntu: g.dosya });
      bulgu('hata', 'baglanti', `${ad}: ölçülemedi: ${e.message}`, { goruntu: g.dosya });
    }
    console.log(JSON.stringify(bicimler.at(-1)));
  };
  const yazarak = async () => { await surucu.dokun('#elle'); await surucu.yaz('#adres', surucu.sunucuAdresi); await surucu.dokun('#baglan'); };
  const okutarak = (koken) => () => qrOkut(koken);
  // iPhone'da her biçim yaklaşık bir dakika sürer; http sayfası orada QR ile ölçülür.
  if (platform === 'android') await dene('Adres elle yazıldı, sertifika kurulu değil', yazarak);
  await dene('QR okutuldu (bilgisayarın varsayılan QR’ı: http)', okutarak(`http://${ip}:3000`));
  fs.writeFileSync(sertifika, await (await fetch('http://127.0.0.1:3000/eczam-ca.crt')).text());
  await surucu.sertifikaKur(sertifika);
  await dene('Adres elle yazıldı, Eczam sertifikası telefonda kurulu', yazarak);
  await dene('QR okutuldu (https adresi seçilmiş), sertifika kurulu', okutarak(`https://${ip}:3443`));
}

// ---- Turlar ----
const TURLAR = [
  { ad: 'kucuk-acik-tr', boy: 'kucuk', tam: true },
  { ad: 'kucuk-dev-yazi-tr', boy: 'kucuk', buyukYazi: true },
  { ad: 'buyuk-koyu-en', boy: 'buyuk', koyu: true, dil: 'en', ocr: true }
];

async function tur(t) {
  turAdi = t.ad;
  const basla = Date.now();
  const cihaz = await surucu.cihazAyarla(t);
  console.log(`== Tur ${t.ad}: ${cihaz}`);
  await surucu.ac();
  await baglanVeGir().catch(async (e) => {
    // Yalnız denetçi bağlantısı koptuysa bir kez yeniden açılır; uygulamanın kendi hatası turu durdurur.
    if (!/^WebView (yanıt vermedi|bağlantısı yok)/.test(e.message)) throw e;
    const { dosya } = await goruntu('denetci-koptu');
    bulgu('uyari', 'acilis', `İlk bağlantıda WebView denetçisi yanıt vermedi, uygulama bir kez yeniden açıldı: ${e.message}`, { goruntu: dosya });
    await yenidenAc();
  });
  if (t.dil) {
    await git('#/profil');
    await oturmasiniBekle();
    await surucu.dokun(`[data-dil="${t.dil}"]`);
    await bekle(2500);
    await kosulBekle('dil değişimi', () => surucu.degerlendir(`globalThis.EczamDil?.dil === ${JSON.stringify(t.dil)} && document.readyState === 'complete'`));
  }
  await ekranlariGez();
  if (t.tam) {
    await adim('fatura-tara', () => faturaGonder('fatura-1.jpg'));
    await mobileDon();
    await dugmeleriDene();
  }
  if (t.ocr) await adim('fatura-tara', () => faturaGonder('fatura-2.jpg', { yerelOcr: true }));
  if (t.buyukYazi) {
    const yazi = await surucu.degerlendir("(() => { const e = document.createElement('span'); e.style.cssText = 'font-size:16px;line-height:normal;position:absolute'; e.textContent = 'Eczam'; document.body.append(e); const y = e.getBoundingClientRect().height; e.remove(); return y; })()");
    notlar.push(`${t.ad}: 16 px yazının satır yüksekliği ${yazi.toFixed(1)} px (normalde yaklaşık 18-19). ${yazi > 24 ? 'Telefonun büyük yazı ayarı uygulamada etkili.' : 'Telefonun büyük yazı ayarı uygulamada ETKİSİZ.'}`);
  }
  await surucu.kapat();
  notlar.push(`${t.ad}: ${cihaz}, ${Math.round((Date.now() - basla) / 1000)} sn`);
}

function ozetYaz(bilgi, sure) {
  const sayi = (s) => bulgular.filter((b) => b.siddet === s);
  const h = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  // Aynı bulgu birkaç turda çıkarsa tek satırda gösterilir
  const tablo = (liste) => {
    const tekil = new Map();
    for (const b of liste) {
      const k = b.ekran + b.mesaj;
      if (tekil.has(k)) tekil.get(k).turlar.add(b.tur); else tekil.set(k, { ...b, turlar: new Set([b.tur]) });
    }
    return ['| Ekran | Bulgu | Dosya/satır | Tur | Görüntü |', '|---|---|---|---|---|',
      ...[...tekil.values()].map((b) => `| ${h(b.ekran)} | ${h(b.mesaj)} | ${h(b.yer)} | ${[...b.turlar].join(', ')} | ${h(b.goruntu)} |`)].join('\n');
  };
  const satirlar = [
    `## Gerçek telefon uygulaması denemesi: ${platform === 'ios' ? 'iOS Simülatörü' : 'Android öykünücüsü'}`,
    `${bilgi} · ${Math.round(sure / 60)} dk · ${gezilen.length} ekran görüldü · ${sayi('hata').length} hata, ${sayi('bilinen').length} bilinen hata, ${sayi('uyari').length} uyarı`,
    '### Galeriden gönderilen fatura',
    ...faturalar.map((f) => `- ${f.yol}: **${f.okundu ? 'OKUNDU' : 'OKUNMADI'}** (Fatura #${f.id}, durum “${f.durum}”, ${f.kalem} kalem, no ${f.fatura_no || 'yok'}, tarih ${f.tarih || 'yok'}, toplam ${f.toplam ?? 'yok'}, ${f.sure} sn, ${f.goruntu})`),
    faturalar.length ? `- Okunmayan fatura bu çalıştırmada ${KATI ? 'işi düşürür (strict açık).' : 'yalnız yazılır, işi düşürmez (strict kapalı).'}` : '- Fatura gönderilemedi.',
    ...(bicimler.length ? ['### Bağlantı biçimleri ve telefon eklentileri', '| Bağlantı | Adres | Capacitor | Ham köprü çağrısı (sayfa; sayfa içi çerçeve) | Eklenti çağrısı (Share.canShare) | Eczam cihaz deposu | Güvenli bağlam | Servis çalışanı | Web kamerası |', '|---|---|---|---|---|---|---|---|---|',
      ...bicimler.map((b) => b.sorun ? `| ${b.ad} | ölçülemedi: ${h(b.sorun)} | | | | | | | |` : `| ${b.ad} | ${b.adres} | ${b.platform} (${b.eklentiler.join(', ') || 'eklenti yok'}) | ${h(b.hamKapi)}; çerçeve: ${h(b.cerceve)} | ${h(b.yanit)} | ${h(b.depo)} | ${b.guvenli ? 'evet' : 'hayır'} | ${b.servis ? 'var' : 'yok'} | ${b.kamera ? 'var' : 'yok'} |`)] : []),
    '### Kabukta çalışmayan ya da denenemeyen düğmeler',
    '| Düğme | Ekran | Durum | Sonuç | Dosya/satır | Görüntü |', '|---|---|---|---|---|---|',
    ...dugmeler.map((d) => `| ${h(d.ad)} | ${d.ekran} | ${d.calisir === false ? '**çalışmıyor**' : d.calisir ? 'çalışıyor' : 'belirsiz'} | ${h(d.sonuc)} | ${d.yer} | ${h(d.goruntu)} |`),
    '### Hatalar', sayi('hata').length ? tablo(sayi('hata')) : 'Yok.',
    '### Bilinen hatalar', sayi('bilinen').length ? tablo(sayi('bilinen')) : 'Yok.',
    '### Uyarılar', sayi('uyari').length ? tablo(sayi('uyari')) : 'Yok.',
    '### Notlar', ...notlar.map((n) => '- ' + n)
  ];
  const metin = satirlar.join('\n\n').replace(/\|\n\n\|/g, '|\n|').replace(/\n\n- /g, '\n- ');
  fs.writeFileSync(path.join(CIKTI, 'ozet.md'), metin + '\n');
  fs.writeFileSync(path.join(CIKTI, 'ozet.json'), JSON.stringify({ platform, bilgi, sure, bulgular, dugmeler, faturalar, bicimler, gezilen, notlar }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, metin + '\n');
}

(async () => {
  const basla = Date.now();
  let bilgi = '';
  try {
    bilgi = await surucu.hazirla({ uygulama: process.env.SIM_UYGULAMA, secici: process.env.SIM_SECICI });
    for (const t of TURLAR) {
      if (platform === 'ios' && t.buyukYazi) continue; // iPhone'da büyük yazı ayarı uygulamayı etkilemiyor (ölçüldü: 16 px yazı büyümüyor)
      try { await tur(t); } catch (e) {
        const g = await goruntu('tur-durdu').catch(() => ({}));
        bulgu('hata', 'tur', 'Tur yarıda kaldı: ' + e.message, { goruntu: g.dosya });
        await surucu.kapat().catch(() => {});
      }
    }
    await baglantiBicimleri().catch((e) => bulgu('hata', 'baglanti', 'Bağlantı biçimleri denenemedi: ' + e.message));
    if (await surucu.gunluk(path.join(CIKTI, 'cihaz-gunlugu.txt')).catch(() => false)) bulgu('hata', 'uygulama', 'Cihazda uygulama çökmesi kaydı var (cihaz-gunlugu.txt)');
  } catch (e) {
    bulgu('hata', 'hazirlik', e.message);
  }
  ozetYaz(bilgi, (Date.now() - basla) / 1000);
  process.exit(bulgular.some((b) => b.siddet === 'hata') ? 1 : 0);
})();
