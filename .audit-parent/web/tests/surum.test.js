const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { kurulumBilgisi, surumBilgisi, guncellemeKontrol } = require('../server/surum');

const COMMIT = 'a'.repeat(40);

function klasor(icerik) {
  const k = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-surum-'));
  if (icerik !== undefined) fs.writeFileSync(path.join(k, 'surum.json'), icerik);
  return k;
}

test('surum: kurulum sihirbazinin yazdigi surum.json okunur', () => {
  const k = klasor(JSON.stringify({ surum: '1.0.0', commit: COMMIT, tarih: '2026-12-08T10:00:00Z', kurulum: 'sihirbaz' }));
  assert.deepEqual(kurulumBilgisi(k), { commit: COMMIT, tarih: '2026-12-08T10:00:00Z', kurulum: 'sihirbaz', etiket: null });
  // PowerShell'in yazdigi BOM'suz, girintili JSON da okunur
  const k2 = klasor('{\r\n  "commit":  "' + COMMIT + '"\r\n}');
  assert.equal(kurulumBilgisi(k2).commit, COMMIT);
  assert.equal(kurulumBilgisi(k2).kurulum, null);
  const k3 = klasor(JSON.stringify({ commit: COMMIT, kurulum: 'sihirbaz', etiket: '1.7.0', yayinEtiketi: 'v2.9.0' }));
  assert.equal(kurulumBilgisi(k3).etiket, 'v2.9.0');
});

test('surum: bozuk ya da eksik surum.json yok sayilir', () => {
  assert.equal(kurulumBilgisi(klasor()), null);
  for (const bozuk of ['', 'json degil', '[]', 'null', '"metin"', '{}', '{"commit":"kisa"}', '{"commit":123}', `{"commit":"${'Z'.repeat(40)}"}`]) {
    assert.equal(kurulumBilgisi(klasor(bozuk)), null, bozuk);
  }
});

test('surum: gelistirme kopyasinda (git) kurulum turu git olur ve guncelleme denetlenir', async () => {
  const yerel = surumBilgisi();
  if (!yerel.commit) return; // git klasoru olmayan ortam
  assert.equal(yerel.kurulum, 'git');
  assert.match(yerel.commit, /^[0-9a-f]{40}$/);
  const ayni = await guncellemeKontrol(async () => ({ ok: true, json: async () => ({ sha: yerel.commit, commit: { message: 'x' } }) }));
  assert.equal(ayni.durum, 'guncel');
  const yeni = await guncellemeKontrol(async () => ({ ok: true, json: async () => ({ sha: 'b'.repeat(40), commit: { message: 'Yeni\nayrinti' } }) }));
  assert.equal(yeni.durum, 'yeni_surum_var');
  assert.equal(yeni.uzak.mesaj, 'Yeni');
});

const SIHIRBAZ = { commit: COMMIT, kurulum: 'sihirbaz', etiket: 'v2.9.0' };
function stable(tag, options = {}) {
  return {
    tag_name: tag, draft: false, prerelease: false, published_at: '2026-12-08T12:00:00Z',
    assets: [
      { name: 'Eczam-Kurulum.exe', state: 'uploaded', size: 65000000 },
      { name: 'Eczam-Kurulum.exe.sha256', state: 'uploaded', size: 85 }
    ], ...options
  };
}
function mockRelease(release) {
  return async (url) => {
    assert.equal(url, 'https://api.github.com/repos/Bluetwinklez/eczane-etiket/releases/latest');
    return { ok: true, json: async () => release };
  };
}

test('sihirbaz: daha yeni yayınlanmış ve eksiksiz paket gösterilir', async () => {
  const x = await guncellemeKontrol(mockRelease(stable('v2.10.0')), SIHIRBAZ);
  assert.equal(x.durum, 'yeni_surum_var');
  assert.equal(x.uzak.etiket, 'v2.10.0');
});

test('sihirbaz: aynı veya eski sürüm güncelleme sayılmaz', async () => {
  for (const tag of ['v2.9.0', 'v2.8.9', 'v1.20.0']) {
    const x = await guncellemeKontrol(mockRelease(stable(tag)), SIHIRBAZ);
    assert.equal(x.durum, 'guncel', tag);
  }
});

test('sihirbaz: eski etiket paketi, eksik özet, ön sürüm ve bozuk yanıt yanlış bildirim üretmez', async () => {
  for (const release of [
    stable('v2.10.0', { assets: [{ name: 'EczaneEtiket.exe', state: 'uploaded', size: 50000000 }] }),
    stable('v2.10.0', { assets: [stable('v2.10.0').assets[0]] }),
    stable('v2.10.0', { assets: [{ ...stable('v2.10.0').assets[0], size: 0 }, stable('v2.10.0').assets[1]] }),
    stable('v2.10.0', { prerelease: true }),
    stable('v2.10.0', { draft: true }),
    stable('v2.10.0-beta.1'),
    null
  ]) {
    assert.notEqual((await guncellemeKontrol(mockRelease(release), SIHIRBAZ)).durum, 'yeni_surum_var');
  }
});

test('sihirbaz: etiketsiz deneme kopyası ağ isteği veya eski sürüme dönüş önermez', async () => {
  let cagrildi = false;
  const x = await guncellemeKontrol(async () => { cagrildi = true; }, { ...SIHIRBAZ, etiket: null });
  assert.equal(cagrildi, false);
  assert.equal(x.durum, 'bilinmiyor');
});

test('sihirbaz: ağ kesintisi güncelleme olarak görünmez', async () => {
  const x = await guncellemeKontrol(async () => { throw Error('offline'); }, SIHIRBAZ);
  assert.equal(x.durum, 'kontrol_edilemedi');
});

test('web paketinin surumu programin surumuyle ayni (Sistem sayfasi ve kurulumdaki surum.json bunu gosterir)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const kok = path.join(__dirname, '..', '..');
  const etiket = /__version__ = "([^"]+)"/.exec(fs.readFileSync(path.join(kok, 'eczane_etiket', '__init__.py'), 'utf8'))[1];
  const pyproject = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(kok, 'pyproject.toml'), 'utf8'))[1];
  const web = JSON.parse(fs.readFileSync(path.join(kok, 'web', 'package.json'), 'utf8')).version;
  const kilit = JSON.parse(fs.readFileSync(path.join(kok, 'web', 'package-lock.json'), 'utf8'));
  assert.equal(pyproject, etiket);
  assert.equal(web, etiket, 'web/package.json sürümü programın sürümüyle aynı olmalı');
  assert.equal(kilit.version, etiket);
  assert.equal(kilit.packages[''].version, etiket);
});
