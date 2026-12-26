const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const kilavuzYolu = join(__dirname, '../../docs/TELEFON-BAGLANTI.md');

test('kılavuz aynı ağda kurulumu ve QR eşleştirmesini anlatır', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  assert.match(kilavuz, /personel Wi-Fi ağına bağlayın/);
  assert.match(kilavuz, /yönetici olarak girin ve \*\*Telefonu Bağla\*\*/);
  assert.match(kilavuz, /QR kodunun adresi/);
  assert.match(kilavuz, /Bağlantı QR kodunu okut/);
  assert.match(kilavuz, /eşleştirme kodlarını karşılaştırın\. Kodlar aynıysa.*İzin ver/);
  assert.match(kilavuz, /QR okunmazsa.*Sunucu seç.*Sunucu adresi.*Bağlan/);
  assert.match(kilavuz, /Safari kullanıyorsanız.*Telefon giriş adresini aç/);
});

test('kılavuz iPhone Yerel Ağ izninin ilk seferde ve sonradan açılmasını anlatır', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  assert.match(kilavuz, /Yerel Ağ\*\* izni sorulursa izin verin/);
  assert.match(kilavuz, /Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ.*Eczam/);
});

test('kılavuz sertifikayı indirme, doğrulama ve güvenme sırasını verir', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  assert.match(kilavuz, /\/eczam-ca\.crt[\s\S]*Profil İndirildi[\s\S]*SHA-256 parmak izini[\s\S]*Eşleşiyorsa \*\*Yükle[\s\S]*Sertifika Güven Ayarları[\s\S]*tam güveni açın/);
});

test('kılavuz Windows ağ profilini ve modemde isteğe bağlı adres ayırmayı anlatır', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  assert.match(kilavuz, /Ortak \(Genel\).*yalnızca güvendiğiniz eczane ağında.*Özel/);
  assert.match(kilavuz, /eczam-guvenlik-duvari\.bat/);
  assert.match(kilavuz, /sabit adres \(isteğe bağlı\).*DHCP rezervasyonu.*mevcut adresini ayırın/);
});

test('kılavuz önce modemde ayırmayı, sonra Windows’ta elle adresi ve geri dönüşü anlatır', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  assert.match(kilavuz, /DHCP rezervasyonu[\s\S]*ikinci yol[\s\S]*IP ataması → Düzenle → El ile → IPv4[\s\S]*çakışır[\s\S]*Otomatik \(DHCP\)/);
  assert.match(kilavuz, /yalnız okur, değiştirmez/);
});

test('sorun giderme tablosu her belirtiye olası sebep ve çözüm verir', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  const satirlar = kilavuz.split('## Sorun giderme')[1].split('\n## ')[0]
    .split(/\r?\n/).map((satir) => satir.trim()).filter(Boolean);
  assert.equal(satirlar[0], '| Belirti | Olası sebep | Çözüm |');
  assert.match(satirlar[1], /^\| --- \| --- \| --- \|$/);
  const durumlar = satirlar.slice(2);
  for (const belirti of [
    'Menü yok', 'QR okunmuyor', 'Kodlar farklı', 'Telefon bilgisayarı bulamıyor',
    'Adres listesi boş', 'Adres var ama açılmıyor', 'Safari güven uyarısı veriyor', 'Kayıtlı adres açılamıyor'
  ]) {
    assert.ok(durumlar.some((satir) => satir.startsWith(`| ${belirti} |`)), belirti);
  }
  for (const durum of durumlar) {
    assert.match(durum, /^\| +[^|\s][^|]* \| +[^|\s][^|]* \| +[^|\s][^|]* \|$/);
  }
});

test('kılavuz Hat C denemesini toplam 20 dakikalık sekiz adımla bitirir', () => {
  const kilavuz = readFileSync(kilavuzYolu, 'utf8');
  const adimlar = kilavuz.split('## Hat C — 20 dakikalık deneme (8 adım)')[1].trim().split(/\r?\n/);
  assert.equal(adimlar.length, 8);
  let toplam = 0;
  for (const [sira, adim] of adimlar.entries()) {
    const eslesme = adim.match(/^(\d+)\. \*\*(\d+) dk\*\* — \S/);
    assert.ok(eslesme, adim);
    assert.equal(Number(eslesme[1]), sira + 1);
    toplam += Number(eslesme[2]);
  }
  assert.equal(toplam, 20);
});
