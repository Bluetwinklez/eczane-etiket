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
  assert.deepEqual(kurulumBilgisi(k), { commit: COMMIT, tarih: '2026-12-08T10:00:00Z', kurulum: 'sihirbaz' });
  // PowerShell'in yazdigi BOM'suz, girintili JSON da okunur
  const k2 = klasor('{\r\n  "commit":  "' + COMMIT + '"\r\n}');
  assert.equal(kurulumBilgisi(k2).commit, COMMIT);
  assert.equal(kurulumBilgisi(k2).kurulum, null);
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
