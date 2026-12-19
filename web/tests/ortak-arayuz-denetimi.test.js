const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');

const oku = (yol) => readFileSync(join(__dirname, '..', 'public', 'js', yol), 'utf8');

const onaylar = [
  ["views/yedekleme.js", "Mevcut tüm veri", "Geri yükle"],
  ["views/veresiye.js", "Ödeme planı iptal", "Planı iptal et"],
  ["views/urunRehberi.js", "Eczacı düzenlemesi", "Rehberi yeniden oluştur"],
  ["views/sistem.js", "müşteri kartı anonimleştirilsin", "Anonimleştir"],
  ["app.js", "Bu cihaz dahil tüm oturumlarınız", "Oturumları kapat"],
  ["views/musteriler.js", "Müşteri kartı anonimleştirilsin", "Anonimleştir"],
  ["views/musteriler.js", "await UI.onay(mesaj", "Kartları birleştir"],
  ["telefonEslesme.js", "Bu telefon kaldırılsın mı", "Telefonu kaldır"],
  ["views/hediyeCekleri.js", "Çek iptal edilsin mi", "Çeki iptal et"],
  ["views/kalite.js", "Bu cihaz bağlantısı iptal", "Bağlantıyı iptal et"],
  ["views/faturalar.js", "Yerel OCR çalıştırılınca", "Yerel OCR çalıştır"],
  ["views/faturalar.js", "Yeniden okununca", "Yeniden oku"],
  ["views/istekler.js", "Paylaşılan mevcut bağlantı", "Bağlantıyı kapat"],
  ["views/kullanicilar.js", "Bu kullanıcının tüm açık oturumları", "Oturumları kapat"],
  ["views/kullanicilar.js", "Bu kullanıcının iki adımlı girişi", "İki adımlı girişi sıfırla"],
  ["views/malKabul.js", "Yine de stoğa kaydedilsin mi", "Stoğa kaydet"]
];

test('silme olmayan işlemlerin onay düğmesinde Türkçe ve İngilizce işlem adı bulunur', () => {
  const sozluk = oku('web-dil.js');
  for (const [dosya, mesaj, etiket] of onaylar) {
    const satir = oku(dosya).split('\n').find((s) => s.includes(mesaj) && s.includes('await UI.'));
    assert.ok(satir?.includes('UI.onay('), `${dosya} — ${mesaj}`);
    assert.ok(satir.includes(`onayMetni: '${etiket}'`), `${dosya} — ${etiket}`);
    assert.ok(sozluk.includes(`"${etiket}": "`), etiket);
  }
});

test('toast varsayılan olarak bilgi bildirir ve kısmi Mal Kabul aktarımı hata sayılmaz', () => {
  const gosterilen = [];
  const ortam = {
    window: {},
    WebDil: { t: (metin) => metin },
    setTimeout() {},
    document: {
      getElementById: () => ({ appendChild: (oge) => gosterilen.push(oge) }),
      createElement: () => ({})
    }
  };
  const ui = runInNewContext(oku('ui.js') + '\nUI;', ortam);
  ui.toast('Bilgi');
  ui.toast('Uyarı', 'warning');
  ui.toast('Hata', 'error');
  assert.deepEqual(gosterilen.map((oge) => oge.className), ['toast info', 'toast warning', 'toast error']);
  const aktarim = oku('views/malKabul.js').split('\n').find((s) => s.includes('satır forma aktarıldı'));
  assert.match(aktarim, /atlanan \? 'info' : 'success'/);
});

test('giriş yoklaması oturumsuzken 204, normal /me 401, oturum açılınca 200 döner', async () => {
  const sunucu = await sunucuBaslat();
  try {
    const anonim = istemci(sunucu.base);
    assert.equal((await anonim.get('/api/auth/me')).status, 401);
    const yoklama = await anonim.get('/api/auth/me?yoklama=1');
    assert.equal(yoklama.status, 204);
    assert.equal(yoklama.data, null);
    assert.equal(yoklama.headers.get('cache-control'), 'no-store');
    assert.match(oku('giris.js'), /Api\.get\('\/api\/auth\/me\?yoklama=1'\)/);

    const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
    const oturum = await eczaci.get('/api/auth/me?yoklama=1');
    assert.equal(oturum.status, 200);
    assert.deepEqual(oturum.data, (await eczaci.get('/api/auth/me')).data);
  } finally {
    await sunucu.kapat();
  }
});
