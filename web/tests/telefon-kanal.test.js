const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const kok = join(__dirname, '..', '..');
const mobil = readFileSync(join(kok, 'web/public/mobil/mobil.js'), 'utf8');
const depoKodu = readFileSync(join(kok, 'web/public/mobil/baglanti-deposu.js'), 'utf8');
const java = readFileSync(join(kok, 'mobil-uygulama/android/app/src/main/java/com/bluetwinklez/eczam/MainActivity.java'), 'utf8');
const swift = readFileSync(join(kok, 'mobil-uygulama/ios/App/App/AppDelegate.swift'), 'utf8');
const arasi = (metin, bas, son) => {
  const i = metin.indexOf(bas);
  const j = metin.indexOf(son, i + bas.length);
  assert.ok(i >= 0 && j > i, `${bas} … ${son}`);
  return metin.slice(i, j);
};

function sarmalayici({ kanal, plugins, platform, navigator = {}, kopyalanir = true, eczamKanal } = {}) {
  const kayit = { toast: [], kopya: [], istek: [] };
  const window = { isSecureContext: false, eczamKanal };
  if (platform) window.Capacitor = { getPlatform: () => platform, Plugins: plugins };
  if (kanal) {
    window.EczamCihaz = { istek: async (islem, veri, sureMs) => { kayit.istek.push([islem, { ...veri }, sureMs]); return kanal(islem, veri); } };
  }
  const kutu = { style: {}, select() {}, remove() {} };
  const baglam = {
    window, navigator, Map, Date, Promise, clearTimeout,
    // Uzun süreler testte beklenmez; sıra korunur.
    setTimeout: (f, ms) => setTimeout(f, ms / 100),
    toast: (m) => kayit.toast.push(m), esc: String, $: () => null,
    document: {
      body: { appendChild: () => kayit.kopya.push(kutu.value) }, querySelector: () => null,
      createElement: () => kutu, execCommand: () => kopyalanir
    }
  };
  vm.createContext(baglam);
  vm.runInContext(arasi(mobil, '  const androidEklenti', '  // ---------- Tarama') + '\nglobalThis.k = { yerelTarayici, kameraBaslat, paylasimVar, paylas };', baglam);
  return { ...baglam.k, kayit };
}
const yetkili = (yanit) => (islem) => islem === 'cihaz-durum' ? { tara: true, paylas: true } : yanit;
const asili = () => new Promise(() => {});

test('kanal: tarama metni döner, istek seçenek taşımaz', async () => {
  const k = sarmalayici({ kanal: yetkili({ durum: 'tamam', metin: '8690000000012' }) });
  assert.equal(await (await k.yerelTarayici())(), '8690000000012');
  assert.deepEqual(k.kayit.istek.map(([islem, veri]) => [islem, veri]), [['cihaz-durum', {}], ['tara', {}]]);
  assert.ok(k.kayit.istek.every(([, , sure]) => sure > 0));
});

test('kanal: vazgeçme sessizdir; izin, kamera yokluğu ve hata ayrı cümledir', async () => {
  const sonuc = async (durum) => (await sarmalayici({ kanal: yetkili(durum && { durum }) }).yerelTarayici())();
  assert.equal(await sonuc('iptal'), '');
  assert.equal(await sonuc('mesgul'), '');
  await assert.rejects(sonuc('izin'), /Kamera izni kapalı.*elle yazın/);
  await assert.rejects(sonuc('kamera-yok'), /kamera kullanılamıyor.*elle/);
  await assert.rejects(sonuc('hata'), /Kamera açılamadı.*elle/);
  await assert.rejects(sonuc(null), /Kamera açılamadı.*elle/);
});

test('iPhone http: görünen ama yanıtsız eklenti yerine kanal kullanılır', async () => {
  const k = sarmalayici({
    platform: 'ios', kanal: yetkili({ durum: 'tamam', metin: 'KANAL' }),
    plugins: { Share: { canShare: asili, share: asili }, CapacitorBarcodeScanner: { scanBarcode: asili } }
  });
  assert.equal(await (await k.yerelTarayici())(), 'KANAL');
  await k.paylas({ title: 'Ürün', text: 'metin' });
  assert.deepEqual(k.kayit.istek.at(-1).slice(0, 2), ['paylas', { metin: 'metin', baslik: 'Ürün' }]);
  assert.deepEqual(k.kayit.kopya, []);
});

test('yeni iPhone uygulaması: kapalı köprü yoklanmadan kanal kullanılır', async () => {
  let yoklama = 0;
  const k = sarmalayici({
    platform: 'ios', kanal: yetkili({ durum: 'tamam', metin: 'KANAL' }), eczamKanal: 1,
    plugins: { Share: { canShare: async () => { yoklama++; return {}; } }, CapacitorBarcodeScanner: { scanBarcode: asili } }
  });
  assert.equal(await (await k.yerelTarayici())(), 'KANAL');
  assert.equal(yoklama, 0);
});

test('yanıt veren eklenti kanaldan önce gelir; eklenti sonradan susarsa süre dolar', async () => {
  let paylasilan;
  const k = sarmalayici({
    platform: 'ios', kanal: yetkili({ durum: 'tamam', metin: 'KANAL' }),
    plugins: {
      Share: { canShare: async () => ({ value: true }), share: async (v) => { paylasilan = v; } },
      CapacitorBarcodeScanner: { scanBarcode: asili }
    }
  });
  await k.paylas({ text: 'metin' });
  assert.equal(paylasilan.text, 'metin');
  await assert.rejects((await k.yerelTarayici())(), /Kamera açılamadı/);
  assert.deepEqual(k.kayit.istek, []);
});

for (const [ad, kanal] of [
  ['eski Android (hata)', async () => { throw new Error('Cihaz deposu işlemi tamamlanamadı.'); }],
  ['eski iPhone ya da eşleşmemiş (null)', async () => null]
]) {
  test(`${ad}: düğme çizilmez, tek cümle yazılır; paylaşım metni kopyalar`, async () => {
    const k = sarmalayici({ kanal });
    const kamera = { isConnected: true, innerHTML: '' };
    assert.equal(await k.kameraBaslat(kamera, () => {}), null);
    assert.doesNotMatch(kamera.innerHTML, /<button/);
    assert.match(kamera.innerHTML, /uygulamasını güncelleyip.*elle yazın/);
    assert.equal(k.paylasimVar(), true);
    await k.paylas({ text: 'özet' });
    assert.deepEqual(k.kayit.kopya, ['özet']);
    assert.match(k.kayit.toast[0], /metin kopyalandı/);
    let yedek = 0;
    await k.paylas({ text: 'özet' }, () => { yedek++; });
    assert.equal(yedek, 1);
    assert.equal(k.kayit.kopya.length, 1);
    assert.ok(!k.kayit.istek.some(([islem]) => islem === 'tara' || islem === 'paylas'));
  });
}

test('iPhone kanalı yanıt vermezse istek süreyle biter, yanıt verirse sonucu döner', async () => {
  const kur = (postMessage) => {
    const baglam = { webkit: { messageHandlers: { eczamDepo: { postMessage } } }, navigator: {}, setTimeout, clearTimeout, Promise, Error };
    vm.createContext(baglam);
    vm.runInContext(depoKodu, baglam);
    return baglam.EczamCihaz;
  };
  await assert.rejects(kur(asili).istek('tara', {}, 20), /ulaşılamadı/);
  assert.equal(await kur(async (p) => p.islem).istek('durum', {}, 20), 'durum');
});

test('Capacitor köprüsü iki telefonda da yalnız uygulamanın kendi sayfasının ana çerçevesine açıktır', () => {
  const kur = arasi(java, 'protected void onCreate(', 'EdgeToEdge.enable');
  assert.match(kur, /super\.onCreate\(savedInstanceState\);\s*kopruyuKabugaBagla\(\);/, 'ilk sayfa açılmadan kapatılır');
  const kopru = arasi(java, 'private void kopruyuKabugaBagla()', 'protected void onNewIntent(');
  const sira = ['removeJavascriptInterface(kopru)', 'isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;', 'removeWebMessageListener(view, kopru)', 'addWebMessageListener(view, kopru, Collections.singleton("https://localhost")', 'if (!anaCerceve || !isShell(kaynak)', 'intercept(veri)'].map((x) => kopru.indexOf(x));
  assert.ok(sira.every((x, i) => x >= 0 && (!i || x > sira[i - 1])), String(sira));
  assert.doesNotMatch(java, /addJavascriptInterface\(/);
  assert.match(swift, /removeScriptMessageHandler\(forName: "bridge"\)/);
  const kabuk = arasi(swift, 'final class KabukKoprusu', 'final class AcilisMesajlari');
  assert.ok(kabuk.indexOf('guard message.frameInfo.isMainFrame, kaynak.protocol == "capacitor", kaynak.host == "localhost" else { return }') < kabuk.indexOf('asil?.userContentController'));
  assert.match(kabuk, /guard message/);
});

test('Android kanalı: eşleşme her istekte denetlenir, yalnız sabit alanlar geçer', () => {
  const istek = arasi(java, 'private Object depoIstegi(', 'String alan = veri.getString("alan")');
  assert.ok(istek.indexOf('if (!yetkili) return JSONObject.NULL;') < istek.indexOf('cihazIstegi(kaynak, islem, veri)'));
  assert.match(istek, /boolean yetkili = kaynak\.toString\(\)\.equals\(yetkiliAdres\);/);
  const cihaz = arasi(java, 'private JSONObject cihazIstegi(', 'private boolean sayfaOnde(');
  assert.match(cihaz, /"no\|islem\|baslik\|metin" : "no\|islem"\)\) throw/);
  assert.match(cihaz, /length\(\) > 20000/);
  assert.match(cihaz, /length\(\) > 200\)/);
  assert.equal(cihaz.match(/!sayfaOnde\(kaynak\)/g).length, 2, 'paylaşma ve tarama açılmadan önce açık sayfa yeniden denetlenir');
  assert.doesNotMatch(cihaz, /EXTRA_STREAM|FileProvider|Uri\.parse|ACTION_VIEW/);
  const onde = arasi(java, 'private boolean sayfaOnde(', 'private void taramayiAc(');
  for (const kosul of ['equals(yetkiliAdres)', 'sameOrigin(kaynak, Uri.parse(acik))', 'State.RESUMED']) assert.ok(onde.includes(kosul), kosul);
  assert.deepEqual([...java.matchAll(/callPluginMethod\((\w+), "(\w+)"/g)].map((m) => m[2]), ['scanBarcode']);
  assert.match(cihaz, /checkSelfPermission\(Manifest\.permission\.CAMERA\)/);
  assert.match(java, /else bekleyen\.complete\(durum\("izin"\)\);/);
});

test('iPhone kanalı: ana çerçeve, eşleşme ve açık sayfa her istekte denetlenir, yalnız sabit alanlar geçer', () => {
  const giris = arasi(swift, 'WKScriptMessageHandlerWithReply {', 'private func calistir(');
  assert.ok(giris.indexOf('message.frameInfo.isMainFrame') < giris.indexOf('cihazIstegi(islem'));
  assert.match(giris, /adres != nil && adres == self\.yetkiliAdres && !kimlik\.isEmpty/);
  assert.match(giris, /islem == "paylas" \? \["islem", "baslik", "metin"\] : \["islem"\]/);
  assert.match(giris, /Self\.kaynagi\(acik\) == adres/);
  assert.match(giris, /utf16\.count <= 20_000/);
  assert.match(giris, /utf16\.count <= 200 /);
  assert.match(giris, /activityItems: \[metin\]/);
  // Çift dokunuşta ikinci pencere açılmaz ve pencere açılmasa da istek yanıtsız kalmaz.
  assert.match(giris, /presentedViewController == nil && paylasimPenceresi == nil/);
  assert.match(giris, /asyncAfter\(deadline: \.now\(\) \+ 8\) \{ \[weak self\] in\s*yanitla\(/);
  assert.match(giris, /default:\s*bitti\(\["durum": "izin"\]\)/);
  assert.deepEqual([...swift.matchAll(/plugin\(withName: "(\w+)"\)/g)].map((m) => m[1]), ['CapacitorBarcodeScanner', 'PushNotifications']);
  assert.deepEqual([...swift.matchAll(/NSSelectorFromString\("(.+?)"\)/g)].map((m) => m[1]), ['scanBarcode:']);
  assert.doesNotMatch(giris, /UIApplication\.shared\.open|fileURLWithPath/);
});
