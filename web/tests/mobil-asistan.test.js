const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ortam = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/mobil/asistan-sohbet.js'), 'utf8'), ortam);
const { anla, bicim } = ortam.window.EczamSohbet;

test('mobil kısayollar ve takip soruları doğru rapora gider', () => {
  for (const [soru, komut] of [
    ['Bugünün satış özeti', 'Satış özeti'], ['Bugün kaç fatura var?', 'Fatura özeti'],
    ['Fatura özeti', 'Fatura özeti'], ['Son 30 gün satış özeti', 'Son 30 gün satış özeti'],
    ['Stoğu bitmek üzere olanlar', 'Kritik stok'], ["SKT'si yaklaşan ürünler", 'Miadı yaklaşanlar'],
    ['Bu ay kaç kutu bedelsiz ürün aldım?', 'Bu ay kaç kutu bedelsiz ürün aldım?'],
  ]) assert.equal(anla(soru).komut, komut);
  assert.equal(anla('Parol stokta var mı?').urun, 'Parol');
  for (const soru of ['stok değeri ne kadar', 'stok degeri ne kadar', 'bugün iade var mı', 'iade var mı', 'kasada para kaldı mı']) assert.deepEqual({ ...anla(soru) }, { komut: soru });
  assert.equal(anla('Ney?').acikla, true);
  assert.equal(anla('Peki son 7 gün?', { tur: 'fatura' }).komut, 'Son 7 gün fatura özeti');
  assert.equal(anla('son 7 gün').komut, 'son 7 gün');
  assert.equal(anla('son 91 gün', { tur: 'fatura' }).komut, 'son 91 gün');
});

test('mobil asistan çizgili tabloyu satır kartı yapar ve işaretlemeyi etkisiz tutar', () => {
  const esc = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const html = bicim('## Özet\n| Para | Adet | Bilinen | Tutar |\n|--|--|--|--|\n| TRY | 1 | 0 | Yok |\n| USD | 2 | 2 | 10 |\n- **Not** <img onerror=foo>\n<script>bad()</script>', esc);
  assert.equal(html.match(/<dl /g).length, 2);
  assert.match(html, /<dt>Tutar<\/dt><dd>Yok/);
  assert.match(html, /<strong>Not<\/strong>/);
  assert.doesNotMatch(html, /<img|<script|\||##|\*\*/);
  assert.match(bicim('A | B\n--|--\n0 | <svg>', esc), /&lt;svg&gt;/);
});
