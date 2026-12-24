// iOS Simülatörü: simctl (kurma, açma, ekran görüntüsü), webinspectord köprüsü (sayfa içi) ve
// XCUITest (telefonun kendi fotoğraf seçicisi; bkz. ios-secici/).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { agAdresi, bekle, komut, kosulBekle } = require('./ortak');

const PAKET = 'com.bluetwinklez.eczam';
const simctl = (...a) => komut('xcrun', ['simctl', ...a], { sure: 240000 });

class Ios {
  platform = 'ios';
  sayfaHatalari = [];
  #kimlik;
  #kopru;
  #no = 0;
  #bekleyen = new Map();
  #hedef = null;
  #cihazlar = {};
  #secici;
  #uygulama;

  sunucuAdresi = `${agAdresi() || '127.0.0.1'}:3000`;

  async hazirla({ uygulama, secici } = {}) {
    this.#uygulama = uygulama;
    this.#secici = secici;
    const varOlan = Object.values(JSON.parse(await simctl('list', 'devices', 'available', '-j')).devices).flat();
    const { runtimes } = JSON.parse(await simctl('list', 'runtimes', 'available', '-j'));
    const sira = (s) => s.split('.').reduce((t, n) => t * 1000 + Number(n), 0) * (s.split('.').length === 2 ? 1000 : 1);
    const calisma = runtimes.filter((r) => /iOS/.test(r.name)).sort((a, b) => sira(b.version) - sira(a.version))[0];
    const turler = calisma.supportedDeviceTypes.filter((t) => /^iPhone/.test(t.name));
    const bul = (...desenler) => desenler.map((d) => turler.find((t) => d.test(t.name))).find(Boolean) || turler[0];
    for (const [boy, tur] of [['kucuk', bul(/^iPhone SE/, /mini$/, /^iPhone \d+e$/)], ['buyuk', bul(/Pro Max$/, /Plus$/)]]) {
      const kimlik = varOlan.find((c) => c.name === `Eczam ${boy}`)?.udid || (await simctl('create', `Eczam ${boy}`, tur.identifier, calisma.identifier)).trim();
      this.#cihazlar[boy] = { kimlik, ad: tur.name };
    }
    return `${calisma.name}: ${this.#cihazlar.kucuk.ad}, ${this.#cihazlar.buyuk.ad}`;
  }

  // İlk açılış birkaç dakika sürer; derleme sürerken başlatılır (iş akışındaki "Küçük telefonu önceden aç").
  async oncedenAc() {
    console.log(await this.hazirla());
    await simctl('boot', this.#cihazlar.kucuk.kimlik); // ikisi birden açılırsa derleme üç kat uzuyor
  }

  async cihazAyarla({ boy, koyu, buyukYazi }) {
    const c = this.#cihazlar[boy];
    if (this.#kimlik && this.#kimlik !== c.kimlik) await simctl('shutdown', this.#kimlik).catch(() => {});
    if (this.#kimlik === c.kimlik) await simctl('terminate', c.kimlik, PAKET).catch(() => {});
    this.#kimlik = c.kimlik;
    await komut('xcrun', ['simctl', 'bootstatus', c.kimlik, '-b'], { sure: 600000 });
    if (!c.kurulu) {
      await simctl('install', c.kimlik, this.#uygulama);
      c.kurulu = true;
    }
    await simctl('ui', c.kimlik, 'appearance', koyu ? 'dark' : 'light');
    await simctl('ui', c.kimlik, 'content_size', buyukYazi ? 'accessibility-extra-extra-extra-large' : 'large');
    return c.ad;
  }

  get telefon() { return this.#kimlik; }

  async sifirla() {
    await this.kapat();
    await simctl('uninstall', this.#kimlik, PAKET);
    await simctl('install', this.#kimlik, this.#uygulama);
  }

  // Kullanıcının kurup güven verdiği eczane sertifikasının karşılığı.
  async sertifikaKur(dosya) { await simctl('keychain', this.#kimlik, 'add-root-cert', dosya); }

  async ac() {
    await simctl('launch', '--terminate-running-process', this.#kimlik, PAKET, '-AppleLanguages', '(tr)', '-AppleLocale', 'tr_TR');
    await bekle(1500);
    await this.baglan();
  }

  async kapat() {
    this.#kopru?.kill();
    this.#kopru = null;
    await simctl('terminate', this.#kimlik, PAKET).catch(() => {});
  }

  async calisiyor() { return new RegExp(`UIKitApplication:${PAKET}`).test(await simctl('spawn', this.#kimlik, 'launchctl', 'list')); }

  async baglan() {
    const yol = (await simctl('getenv', this.#kimlik, 'RWI_LISTEN_SOCKET').catch(() => '')).trim()
      || (await komut('/bin/sh', ['-c', "lsof -U 2>/dev/null | grep -o '/private/tmp/com.apple.launchd[^ ]*webinspectord_sim.socket' | tail -1"])).trim();
    if (!yol) throw new Error('Simülatörün WebView denetçi soketi bulunamadı');
    let sonHata = 'yanıt yok';
    for (let deneme = 0; deneme < 4; deneme++) {
      this.#kopru?.kill();
      this.#hedef = null;
      const kopru = this.#kopru = spawn('python3', [path.join(__dirname, 'ios_kopru.py'), yol, PAKET], { stdio: ['pipe', 'pipe', 'inherit'] });
      kopru.stdin.on('error', () => {});
      readline.createInterface({ input: kopru.stdout }).on('line', (s) => { if (kopru === this.#kopru) this.#gelen(s); });
      try {
        await kosulBekle('WebView denetçi hedefi', () => this.#hedef, { sure: 20000 });
        await this.#gonder('Runtime.enable');
        await this.#gonder('Console.enable');
        return;
      } catch (e) { sonHata = e.message; }
    }
    throw new Error('iOS WebView denetçisine bağlanılamadı: ' + sonHata);
  }

  #gelen(satir) {
    let m;
    try { m = JSON.parse(satir); } catch { return; }
    if (m.durum) { console.log('Köprü: ' + satir); return; }
    const p = m.params || {};
    if (m.method === 'Target.targetCreated' && p.targetInfo.type === 'page' && !p.targetInfo.isProvisional) this.#hedef = p.targetInfo.targetId;
    else if (m.method === 'Target.didCommitProvisionalTarget') this.#hedefDegisti(p.newTargetId);
    else if (m.method === 'Target.targetDestroyed' && p.targetId === this.#hedef) this.#hedef = null;
    else if (m.method === 'Target.dispatchMessageFromTarget') this.#sayfadan(JSON.parse(p.message));
  }

  #hedefDegisti(kimlik) {
    this.#hedef = kimlik;
    this.#gonder('Runtime.enable').catch(() => {});
    this.#gonder('Console.enable').catch(() => {});
  }

  #sayfadan(m) {
    if (m.id) {
      const b = this.#bekleyen.get(m.id);
      this.#bekleyen.delete(m.id);
      if (m.error) b?.reddet(new Error(m.error.message)); else b?.coz(m.result);
    } else if (m.method === 'Console.messageAdded' && m.params.message.level === 'error') {
      const { source, text, url, line } = m.params.message;
      this.sayfaHatalari.push({ tur: source === 'javascript' ? 'istisna' : 'konsol', metin: String(text).slice(0, 600), yer: url ? `${url}:${line || ''}` : '' });
    }
  }

  #gonder(method, params = {}) {
    return new Promise((coz, reddet) => {
      if (!this.#hedef || !this.#kopru) return reddet(new Error('WebView bağlantısı yok'));
      const id = ++this.#no;
      const zaman = setTimeout(() => { this.#bekleyen.delete(id); reddet(new Error(`WebView yanıt vermedi: ${method}`)); }, 15000);
      this.#bekleyen.set(id, { coz: (v) => { clearTimeout(zaman); coz(v); }, reddet: (e) => { clearTimeout(zaman); reddet(e); } });
      this.#kopru.stdin.write(JSON.stringify({ id: 1e6 + id, method: 'Target.sendMessageToTarget', params: { targetId: this.#hedef, message: JSON.stringify({ id, method, params }) } }) + '\n');
    });
  }

  async degerlendir(ifade) {
    const r = await this.#gonder('Runtime.evaluate', { expression: ifade, returnByValue: true, emulateUserGesture: true });
    if (r.wasThrown) throw new Error(r.result.description || JSON.stringify(r.result.value));
    return r.result.value;
  }

  // Simülatörde dokunma komutu yoktur: öğenin üstünün açık olduğu denetlenir, sonra kullanıcı hareketi olarak tıklanır.
  async dokun(secici) {
    const orten = await kosulBekle(`dokunulacak öğe ${secici}`, () => this.degerlendir(`(() => {
      const e = [...document.querySelectorAll(${JSON.stringify(secici)})].find((x) => x.getClientRects().length); if (!e) return null;
      e.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = e.getBoundingClientRect();
      const ust = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!ust || !(e.contains(ust) || ust.contains(e))) return ust ? ust.outerHTML.slice(0, 120) : 'ekran dışı';
      e.click(); return 'tamam';
    })()`), { sure: 10000 });
    if (orten !== 'tamam') throw new Error(`${secici} öğesine dokunulamıyor; üstünde: ${orten}`);
  }

  async yaz(secici, metin) {
    await this.dokun(secici);
    await this.degerlendir(`(() => { const e = document.querySelector(${JSON.stringify(secici)}); e.focus(); e.value = ${JSON.stringify(metin)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  }

  async ekran(dosya) {
    await simctl('io', this.#kimlik, 'screenshot', '--type=png', dosya);
    return fs.readFileSync(dosya);
  }

  async onPlan() {
    const v = await this.degerlendir('document.visibilityState').catch(() => 'bilinmiyor');
    return { paket: v === 'visible' ? PAKET : 'başka uygulama', bizim: v === 'visible' };
  }

  async geri() {}

  async oneGetir() {
    if (!await this.calisiyor()) return this.ac();
    await simctl('launch', this.#kimlik, PAKET);
    await bekle(1500);
  }

  async fotografEkle(dosya) { await simctl('addmedia', this.#kimlik, dosya); await bekle(1500); }

  async galeridenSec(etiketSecici, kayit) {
    await this.degerlendir(`document.querySelector(${JSON.stringify(etiketSecici)}).scrollIntoView({ block: 'center' })`);
    let bitti = false;
    const test = komut('xcodebuild', ['test-without-building', '-xctestrun', this.#secici, '-destination', `id=${this.#kimlik}`,
      '-only-testing:SeciciTest/SeciciTest/testGaleridenSec'], { sure: 240000 }).finally(() => { bitti = true; });
    test.catch(() => {});
    for (let i = 1; !bitti && i <= 30; i++) { await bekle(4000); if (!bitti) await kayit(`secici-${i}`).catch(() => {}); }
    try { await test; } catch (e) {
      console.log(String(e.cikti || '').slice(-12000));
      throw new Error('Fotoğraf seçicide fotoğraf seçilemedi (XCUITest günlüğüne bakın)', { cause: e });
    }
  }

  async gunluk(dosya) {
    fs.writeFileSync(dosya, await simctl('spawn', this.#kimlik, 'log', 'show', '--last', '45m', '--style', 'compact', '--predicate', 'process == "App" AND (messageType >= 16 OR eventMessage CONTAINS "to present")').catch((e) => e.message));
    const dizin = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
    return fs.existsSync(dizin) && fs.readdirSync(dizin).some((d) => /^App-.*\.ips$/.test(d));
  }
}

module.exports = { Ios };
if (require.main === module) new Ios().oncedenAc().catch((e) => { console.error(e.message); process.exit(1); });
