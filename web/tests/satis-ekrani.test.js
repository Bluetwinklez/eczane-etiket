const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const kok = join(__dirname, '..', '..');
const oku = (yol) => readFileSync(join(kok, yol), 'utf8');

test('hızlı satış ekranı satis.html düzeninin ana bölümlerini içerir', () => {
  const js = oku('web/public/js/views/satis.js');
  assert.match(js, /class="satis-izgara"/);
  assert.match(js, /class="satis-tur-serit"/);
  assert.match(js, /class="segman"[^>]*role="tablist"/);
  assert.match(js, /class="barkod-bar"/);
  assert.match(js, /id="pos-arama"[^>]*class="barkod-girdi"/);
  assert.match(js, /class="recete-kutu"/);
  assert.match(js, /class="satis-sepet-tablo"/);
  assert.match(js, /<tbody id="sepet-liste"><\/tbody>/);
  assert.match(js, /class="satis-kart odeme-panel"/);
  assert.match(js, /class="net-toplam-kutu"[\s\S]*?id="sepet-toplam"/);
  assert.match(js, /class="odeme-secenekleri"[^>]*role="radiogroup"/);
  assert.match(js, /class="banknot-cipler"/);
  assert.match(js, /<footer class="f-cubuk"/);
});

test('hızlı satış ekranı mevcut kimlikleri, kısayolları ve performans işaretlerini korur', () => {
  const js = oku('web/public/js/views/satis.js');
  for (const kimlik of [
    'pos-arama', 'arama-tbody', 'sepet-liste', 'sepet-toplam',
    'pos-ara-toplam', 'pos-indirim', 'pos-indirim-tutari', 'pos-odeme',
    'pos-nakit', 'pos-nakit-alinan', 'pos-para-ustu', 'pos-karma',
    'pos-cek', 'pos-sigorta', 'pos-recete', 'pos-recete-panel',
    'pos-beklet', 'pos-bekleyenler', 'pos-bekleyen-sayi', 'pos-tamamla',
    'pos-iptal', 'pos-musteri-ekrani', 'pos-sepet-cubuk'
  ]) {
    assert.ok(js.includes(`id="${kimlik}"`) || js.includes(`id: '${kimlik}'`), `${kimlik} eksik`);
  }
  assert.match(js, /class="cart-item/);
  assert.match(js, /class="name"/);
  assert.match(js, /performance\.mark\('pos-enter'/);
  assert.match(js, /performance\.mark\('pos-sepet-mutasyonu'\)/);
  assert.match(js, /performance\.measure\('pos-enter-sepet'/);
  for (const tus of ["'F2'", "'F3'", "'F5'", "'F7'", "'F8'", "'F11'", "'F12'"]) {
    assert.ok(js.includes(tus), `${tus} kısayolu eksik`);
  }
  // F9 genel hızlı satış penceresine aittir, satis.js tarafından tutulmaz
  assert.doesNotMatch(js, /e\.key === 'F9'/);
});

test('hızlı satış ekranında taslaktaki örnek veriler bulunmaz', () => {
  const js = oku('web/public/js/views/satis.js');
  for (const ornek of ['Amoksisilin', 'Pantoprazol', '3K8M4P2', 'Hasta A.', 'Hekim D.', '440,00', '3/3 Karekod']) {
    assert.equal(js.includes(ornek), false, `Örnek veri kalmış: ${ornek}`);
  }
});

test('hızlı satış stilleri gündüz ve gece tasarım değişkenlerini kullanır', () => {
  const tasarim = oku('web/public/css/tasarim.css');
  for (const degisken of ['--ez-green-border', '--ez-warn-border', '--ez-purple-border', '--ez-alt-cubuk-yukseklik']) {
    assert.ok(tasarim.includes(`${degisken}:`), `${degisken} eksik`);
  }
  const pro = oku('web/public/css/eczam-pro.css');
  const satisBolumu = pro.split('7. HIZLI SATIŞ / KASA EKRANI')[1] || '';
  assert.ok(satisBolumu.length > 0, 'Hızlı satış CSS bölümü eksik');
  assert.match(satisBolumu, /\.satis-izgara\s*\{/);
  assert.match(satisBolumu, /\.net-toplam-kutu\s*\{/);
  assert.match(satisBolumu, /\.f-cubuk\s*\{/);
  assert.equal(/#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\brgba?\s*\(/i.test(satisBolumu), false, 'Hızlı satış CSS sabit renk içermemeli');
});
