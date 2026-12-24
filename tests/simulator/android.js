// Android öykünücüsü: adb + uiautomator (yerel pencereler) ve WebView hata ayıklama kapısı (sayfa içi).
'use strict';
const fs = require('node:fs');
const { agAdresi, bekle, komut, kosulBekle } = require('./ortak');

const PAKET = 'com.bluetwinklez.eczam';
const KAPI = 9333;
const adb = (...a) => komut('adb', a);
const kabuk = (...a) => adb('shell', ...a);

class Android {
  platform = 'android';
  sunucuAdresi = `${agAdresi() || '10.0.2.2'}:3000`;
  telefon = 'android'; // tek öykünücü; tur yalnız boyutu değiştirir
  sayfaHatalari = [];
  #soket;
  #no = 0;
  #bekleyen = new Map();

  async hazirla({ uygulama }) {
    await adb('wait-for-device');
    await kabuk('settings', 'put', 'global', 'window_animation_scale', '0').catch(() => {});
    await adb('install', '-r', uygulama);
    await kabuk('cmd', 'locale', 'set-app-locales', PAKET, '--locales', 'tr-TR').catch(() => {});
    const surum = (await kabuk('getprop', 'ro.build.version.release')).trim();
    const webview = (await kabuk('dumpsys', 'package', 'com.google.android.webview').catch(() => '')).match(/versionName=(\S+)/)?.[1] || '?';
    return `Android ${surum}, WebView ${webview}`;
  }

  async cihazAyarla({ boy, koyu, buyukYazi }) {
    await kabuk('am', 'force-stop', PAKET);
    const [olcu, yogunluk] = boy === 'kucuk' ? ['720x1280', '320'] : ['1344x2992', '480'];
    await kabuk('wm', 'size', olcu);
    await kabuk('wm', 'density', yogunluk);
    await kabuk('cmd', 'uimode', 'night', koyu ? 'yes' : 'no');
    await kabuk('settings', 'put', 'system', 'font_scale', buyukYazi ? '2.0' : '1.0');
    await bekle(3000);
    return `${olcu.replace('x', '×')} (${boy === 'kucuk' ? '360×640' : '448×997'} dp)`;
  }

  async ac() {
    await kabuk('am', 'start', '-W', '-n', `${PAKET}/.MainActivity`);
    await this.baglan();
  }

  async kapat() {
    this.#soket?.close();
    this.#soket = null;
    await kabuk('am', 'force-stop', PAKET);
  }

  async calisiyor() { return Boolean((await kabuk('pidof', PAKET).catch(() => '')).trim()); }

  async baglan() {
    this.#soket?.close();
    const hedef = await kosulBekle('WebView hata ayıklama kapısı', async () => {
      const pid = (await kabuk('pidof', PAKET)).trim();
      await adb('forward', `tcp:${KAPI}`, `localabstract:webview_devtools_remote_${pid}`);
      const liste = await (await fetch(`http://127.0.0.1:${KAPI}/json`, { signal: AbortSignal.timeout(3000) })).json();
      return liste.find((s) => s.type === 'page' && /^https?:/.test(s.url));
    }, { sure: 60000, aralik: 1000 });
    const soket = new WebSocket(hedef.webSocketDebuggerUrl);
    await new Promise((coz, reddet) => { soket.onopen = coz; soket.onerror = () => reddet(new Error('WebView kapısına bağlanılamadı')); });
    this.#soket = soket;
    soket.onmessage = ({ data }) => this.#gelen(JSON.parse(data));
    await this.#gonder('Runtime.enable');
    await this.#gonder('Log.enable');
    await this.#gonder('Page.enable');
  }

  #gelen(m) {
    if (m.id) {
      const b = this.#bekleyen.get(m.id);
      this.#bekleyen.delete(m.id);
      if (m.error) b?.reddet(new Error(m.error.message)); else b?.coz(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      this.sayfaHatalari.push({ tur: 'istisna', metin: `${d.exception?.description || d.text}`.slice(0, 600), yer: `${d.url || ''}:${(d.lineNumber ?? 0) + 1}` });
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      this.sayfaHatalari.push({ tur: 'konsol', metin: m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400), yer: '' });
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      this.sayfaHatalari.push({ tur: 'konsol', metin: m.params.entry.text.slice(0, 400), yer: m.params.entry.url || '' });
    }
  }

  #gonder(method, params = {}) {
    return new Promise((coz, reddet) => {
      if (this.#soket?.readyState !== 1) return reddet(new Error('WebView bağlantısı kapalı'));
      const id = ++this.#no;
      const zaman = setTimeout(() => { this.#bekleyen.delete(id); reddet(new Error(`WebView yanıt vermedi: ${method}`)); }, 15000);
      this.#bekleyen.set(id, { coz: (v) => { clearTimeout(zaman); coz(v); }, reddet: (e) => { clearTimeout(zaman); reddet(e); } });
      this.#soket.send(JSON.stringify({ id, method, params }));
    });
  }

  async degerlendir(ifade) {
    const r = await this.#gonder('Runtime.evaluate', { expression: ifade, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }

  async sifirla() {
    await this.kapat();
    await kabuk('pm', 'clear', PAKET);
  }

  // Kullanıcının Ayarlar'dan kurduğu eczane sertifikasının karşılığı (kullanıcı deposu; sistem deposuna dokunulmaz).
  async sertifikaKur(dosya) {
    await adb('root');
    await bekle(3000);
    await adb('wait-for-device');
    const ozet = (await komut('openssl', ['x509', '-in', dosya, '-noout', '-subject_hash_old'])).trim();
    const dizin = '/data/misc/user/0/cacerts-added';
    await kabuk('mkdir', '-p', dizin);
    await adb('push', dosya, `${dizin}/${ozet}.0`);
    await kabuk('chown', '-R', 'system:system', dizin);
    await kabuk('chmod', '755', dizin);
    await kabuk('chmod', '644', `${dizin}/${ozet}.0`);
    await kabuk('restorecon', '-R', dizin);
  }

  // Gerçek dokunma olayı: düğmenin üstünü başka bir şey örtüyorsa hata verir.
  // Klavye kapanırken sayfa kayarsa dokunuş boşa düşebilir; tıklama öğeye ulaşmadıysa yeniden dokunulur.
  async dokun(secici) {
    for (let deneme = 0; deneme < 3; deneme++) {
      if (deneme) await this.sistemUyarisiniKapat();
      const no = ++this.#no;
      await this.#birKezDokun(secici, no);
      await bekle(500);
      const bosa = await this.degerlendir(`globalThis.__simBekle === ${no} && globalThis.__simTik !== ${no}`).catch(() => false);
      if (!bosa) return;
      console.log(`Dokunuş ${secici} öğesine ulaşmadı, yeniden deneniyor`);
    }
    throw new Error(`${secici} öğesine üç kez dokunuldu, tıklama ulaşmadı`);
  }

  async #birKezDokun(secici, no) {
    // Geç gelen bir bölüm öğeyi kaydırabilir: yeri iki ölçümde aynı kalınca dokunulur.
    let onceki = '';
    const yer = await kosulBekle(`dokunulacak öğe ${secici}`, async () => {
      const o = await this.#yerOlc(secici);
      const ayni = o && onceki === `${o.x},${o.y}`;
      onceki = o ? `${o.x},${o.y}` : '';
      return ayni ? o : null;
    }, { sure: 10000 });
    if (yer.orten) throw new Error(`${secici} öğesine dokunulamıyor; üstünde: ${yer.orten}`);
    await this.degerlendir(`(() => { globalThis.__simBekle = ${no}; const e = [...document.querySelectorAll(${JSON.stringify(secici)})].find((x) => x.getClientRects().length); e?.addEventListener('click', () => { globalThis.__simTik = ${no}; }, { capture: true, once: true }); return true; })()`);
    const nokta = [{ x: yer.x, y: yer.y }];
    await this.#gonder('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: nokta });
    await this.#gonder('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  #yerOlc(secici) {
    return this.degerlendir(`(() => {
      const e = [...document.querySelectorAll(${JSON.stringify(secici)})].find((x) => x.getClientRects().length); if (!e) return null;
      e.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
      const ust = document.elementFromPoint(x, y);
      // Sayfa ekrandan genişse görünen bölüm kayar; dokunma noktası görünen bölüme göredir.
      const g = visualViewport;
      return { x: (x - g.offsetLeft) * g.scale, y: (y - g.offsetTop) * g.scale, orten: ust && (e.contains(ust) || ust.contains(e)) ? '' : (ust ? ust.outerHTML.slice(0, 120) : 'ekran dışı') };
    })()`);
  }

  async yaz(secici, metin) {
    await this.dokun(secici);
    await bekle(300);
    await this.degerlendir(`document.querySelector(${JSON.stringify(secici)}).focus()`);
    await this.#gonder('Input.insertText', { text: metin });
  }

  async ekran(dosya) {
    const png = await komut('adb', ['exec-out', 'screencap', '-p'], { ham: true });
    fs.writeFileSync(dosya, png);
    return png;
  }

  async onPlan() {
    const m = (await kabuk('dumpsys', 'activity', 'activities')).match(/(?:topResumedActivity|ResumedActivity)[=:].*?\s([\w.]+)\/([\w.]+)/);
    return m ? { paket: m[1], etkinlik: m[2], bizim: m[1] === PAKET && /MainActivity/.test(m[2]) } : { paket: '?', bizim: false };
  }

  async geri() { await kabuk('input', 'keyevent', 'KEYCODE_BACK'); await bekle(1200); }

  async oneGetir() {
    for (let i = 0; i < 4 && !(await this.onPlan()).bizim; i++) await this.geri();
    if (!(await this.onPlan()).bizim) await kabuk('am', 'start', '-n', `${PAKET}/.MainActivity`);
    await bekle(800);
  }

  async #pencere() {
    await kabuk('uiautomator', 'dump', '/sdcard/pencere.xml');
    const xml = await kabuk('cat', '/sdcard/pencere.xml');
    return [...xml.matchAll(/<node ([^>]*?)\/?>/g)].map(([, o]) => {
      const al = (ad) => o.match(new RegExp(` ?${ad}="([^"]*)"`))?.[1] || '';
      const [x1, y1, x2, y2] = (al('bounds').match(/\d+/g) || [0, 0, 0, 0]).map(Number);
      return { metin: al('text'), aciklama: al('content-desc'), kimlik: al('resource-id'), paket: al('package'), acik: al('enabled') === 'true', x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, en: x2 - x1 };
    });
  }

  // 'sor': kamera izni henüz verilmemişse doğru döner; 'ver': kullanıcının Ayarlar'dan izin vermesinin karşılığı.
  async kameraIzni(durum) {
    if (durum === 'ver') { await kabuk('pm', 'grant', PAKET, 'android.permission.CAMERA'); return true; }
    return !/android\.permission\.CAMERA: granted=true/.test(await kabuk('dumpsys', 'package', PAKET));
  }

  async izniReddet() {
    for (let i = 0; i < 8; i++) {
      await bekle(1000);
      const o = (await this.#pencere().catch(() => [])).find((x) => /permission_deny_button$/.test(x.kimlik) || /^(Don.t allow|İzin verme)$/i.test(x.metin));
      if (o) { await kabuk('input', 'tap', String(o.x), String(o.y)); return true; }
    }
    return false;
  }

  // Yavaş öykünücüde telefonun ana ekranı donup uyarı penceresi açabilir; Eczam'ın kendi donması gizlenmez.
  async sistemUyarisiniKapat() {
    const ogeler = await this.#pencere().catch(() => []);
    const baslik = ogeler.find((o) => o.kimlik === 'android:id/alertTitle')?.metin || '';
    const bekleDugmesi = ogeler.find((o) => o.kimlik === 'android:id/aerr_wait');
    if (!bekleDugmesi || /eczam/i.test(baslik)) return false;
    console.log(`Öykünücü uyarısı kapatıldı: ${baslik}`);
    await kabuk('input', 'tap', String(bekleDugmesi.x), String(bekleDugmesi.y));
    await bekle(1000);
    return true;
  }

  async fotografEkle(dosya) {
    await this.sistemUyarisiniKapat();
    const ad = dosya.replace(/^.*[\\/]/, '');
    await adb('push', dosya, `/sdcard/Pictures/${ad}`);
    await kabuk('content', 'call', '--uri', 'content://media/', '--method', 'scan_volume', '--arg', 'external_primary').catch(() => {});
    await kabuk('am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', `file:///sdcard/Pictures/${ad}`).catch(() => {});
    await bekle(2000);
  }

  // Telefonun kendi fotoğraf seçicisinde en yeni fotoğraf seçilir.
  async galeridenSec(etiketSecici, kayit) {
    await this.dokun(etiketSecici);
    let secildi = false;
    for (let i = 0; i < 25; i++) {
      await bekle(1500);
      if ((await this.onPlan()).bizim) { if (secildi) return; continue; }
      if (await this.sistemUyarisiniKapat()) continue;
      const ogeler = await this.#pencere().catch(() => []);
      if (i < 12) await kayit(`secici-${i + 1}`);
      const bitir = secildi && ogeler.find((o) => o.acik && o.en && /^(Done|Add.*|Select|Open|Bitti|Ekle.*|Seç|Aç|Tamam)$/i.test(o.metin || o.aciklama));
      const foto = !secildi && ogeler.find((o) => o.en && (/^(Photo taken|Fotoğraf)/i.test(o.aciklama) || /fatura-\d\.jpg/.test(o.metin + o.aciklama) || /icon_thumbnail|media_item/.test(o.kimlik)));
      const hedef = bitir || foto;
      if (hedef) { await kabuk('input', 'tap', String(hedef.x), String(hedef.y)); if (hedef === foto) secildi = true; }
      else if (i % 5 === 4) console.log('Seçici öğeleri: ' + JSON.stringify(ogeler.filter((o) => o.metin || o.aciklama).slice(0, 40)));
    }
    throw new Error('Fotoğraf seçicide fotoğraf seçilemedi');
  }

  async gunluk(dosya) {
    fs.writeFileSync(dosya, await kabuk('logcat', '-d', '-v', 'time', '*:E', 'Capacitor:W', 'Capacitor/Console:S'));
    return (await kabuk('logcat', '-d', '-b', 'crash')).includes(PAKET);
  }
}

module.exports = { Android };
