const test = require('node:test');
const assert = require('node:assert/strict');
const { xlsxYaz } = require('../server/xlsxYaz');
const { dosyaOku, zipDosyalari } = require('../server/xlsxOku');

test('150 bin satırlık Excel raporunda blok sınırları, en geniş sütun ve son satır korunur', () => {
  const satirlar = Array.from({ length: 150000 }, (_, i) => [i]);
  satirlar[0] = ['Ürün'];
  satirlar[1023][26] = 'İlaç & Krem';
  satirlar[1024][1] = '=1+1';
  const dosya = xlsxYaz([{ ad: 'Faturalar', satirlar }]);
  const xml = dosyaOku(dosya, zipDosyalari(dosya), 'xl/worksheets/sheet1.xml');
  assert.equal(xml.match(/<row /g).length, satirlar.length);
  assert.ok(xml.includes('<c r="AA1024" t="inlineStr"><is><t xml:space="preserve">İlaç &amp; Krem</t>'));
  assert.ok(xml.includes('<c r="B1025" t="inlineStr" s="3">'));
  assert.ok(xml.includes('<c r="A150000"><v>149999</v></c>'));
  assert.ok(xml.includes('<autoFilter ref="A1:AA150000"/>'));
});
