const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

test('kabuk yeni komut paletini uygulamadan önce bir kez yükler', () => {
  const html = readFileSync(join(__dirname, '../public/index.html'), 'utf8');
  const betikler = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((eslesme) => eslesme[1]);
  assert.deepEqual(betikler.filter((betik) => /\/(?:commandPalette|komutPaleti)\.js$/.test(betik)), ['js/komutPaleti.js']);
  assert.ok(betikler.indexOf('js/app.js') > betikler.indexOf('js/komutPaleti.js'));
  assert.doesNotMatch(html, /^(?:<{7}|={7}|>{7})/m);
});

test('her görünüm betiği açılışta veya sayfa tablosunda yer alır', () => {
  const publicDizin = join(__dirname, '../public');
  const html = readFileSync(join(publicDizin, 'index.html'), 'utf8');
  const kaynak = readFileSync(join(publicDizin, 'js/app.js'), 'utf8');
  const acilista = [...html.matchAll(/<script\b[^>]*\bsrc="js\/views\/([^"]+)\.js"/g)].map((eslesme) => eslesme[1]);
  assert.deepEqual(acilista.sort(), ['anasayfa', 'eArsiv', 'gosterge', 'ilacKarti', 'kullanimEtiketleri', 'satis']);

  const tabloKodu = kaynak.match(/const SAYFA_BETIKLERI = \{[\s\S]*?\n\};/)?.[0];
  assert.ok(tabloKodu, 'Sayfa betikleri tablosu bulunamadı');
  const tablo = runInNewContext(tabloKodu + '\nSAYFA_BETIKLERI');
  const gerektiginde = new Set(Object.values(tablo).flat());
  for (const betik of gerektiginde) {
    const metin = readFileSync(join(publicDizin, 'js/views', betik + '.js'), 'utf8');
    for (const [, bagimli] of metin.matchAll(/import\(`\.\/([\w-]+)\.js\$\{BETIK_SURUMU\}`\)/g)) {
      gerektiginde.add(bagimli);
    }
  }
  const diskte = readdirSync(join(publicDizin, 'js/views'))
    .filter((dosya) => dosya.endsWith('.js'))
    .map((dosya) => dosya.slice(0, -3));
  assert.deepEqual([...acilista, ...gerektiginde].sort(), diskte.sort());
});
