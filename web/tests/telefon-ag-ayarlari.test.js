const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
require('./helpers'); // bellek içi veritabanı
const { powershellCiktisi, bilgisayarAgi } = require('../server/telefonBaglanti');

// Uydurma ağ: RFC 5737 belge adresleri ve yerel yönetilen MAC.
const kart = (address, ek = {}) => ({ address, internal: false, mac: '02:00:5e:10:00:0a', netmask: '255.255.255.0', cidr: address + '/24', ...ek });
const arabirimler = {
  'Loopback Pseudo-Interface 1': [kart('127.0.0.1', { internal: true, mac: '00:00:00:00:00:00' })],
  'Kablosuz Ağ Bağlantısı 2': [kart('192.0.2.23'), { address: 'fd00::23', internal: false }],
  'vEthernet (İç Anahtar)': [kart('198.51.100.1')]
};
// Türkçe Windows: kart adları Türkçe, Get-Net* değerleri İngilizce kalır; çıktı BOM ile başlayabilir.
const turkceCikti = '\uFEFF' + JSON.stringify({
  profiller: [{ no: 12, profil: 'Public' }, { no: 30, profil: 'Public' }],
  ipler: [{ no: 1, ip: '127.0.0.1', kaynak: 'WellKnown' }, { no: 12, ip: '192.0.2.23', kaynak: 'Dhcp' }, { no: 30, ip: '198.51.100.1', kaynak: 'Manual' }],
  gecitler: [{ no: 12, gecit: '192.0.2.1' }]
}) + '\r\n';

test('Türkçe Windows çıktısından profil, DHCP, MAC ve ağ geçidi okunur; sanal kart elenir', () => {
  assert.deepEqual(bilgisayarAgi(arabirimler, powershellCiktisi(turkceCikti)), [{
    ad: 'Kablosuz Ağ Bağlantısı 2', ip: '192.0.2.23', mac: '02-00-5E-10-00-0A', maske: '255.255.255.0', onek: 24,
    gecit: '192.0.2.1', atama: 'dhcp', profil: 'Public'
  }]);
});

test('kablolu bağlantı, elle girilen adres ve etki alanı profili ayrı tanınır', () => {
  const [sonuc] = bilgisayarAgi({ Ethernet: [kart('192.0.2.40')] }, {
    profiller: [{ no: 7, profil: 'DomainAuthenticated' }],
    ipler: [{ no: 7, ip: '192.0.2.40', kaynak: 'Manual' }],
    gecitler: [{ no: 7, gecit: '0.0.0.0' }, { no: 9, gecit: '192.0.2.99' }]
  });
  assert.equal(sonuc.atama, 'elle');
  assert.equal(sonuc.profil, 'Domain');
  assert.equal(sonuc.gecit, null, 'başka kartın geçidi yazılmaz');
});

test('okunamayan bilgi uydurulmaz', () => {
  for (const ag of [undefined, null, { profiller: null, ipler: null, gecitler: null }, powershellCiktisi('Erişim engellendi.')]) {
    const [sonuc] = bilgisayarAgi({ Ethernet: [kart('192.0.2.40', { mac: '00:00:00:00:00:00', netmask: undefined, cidr: null })] }, ag);
    assert.deepEqual(sonuc, { ad: 'Ethernet', ip: '192.0.2.40', mac: null, maske: null, onek: null, gecit: null, atama: null, profil: null });
  }
  assert.deepEqual(bilgisayarAgi(null, null), []);
  assert.equal(bilgisayarAgi({ Ethernet: [kart('169.254.10.20')] }, null)[0].atama, 'yok');
});

test('Windows denetimi sabit, süreli ve salt okunur komutlarla çalışır; biri düşerse öteki kalır', async (t) => {
  const cagrilar = [];
  const yol = require.resolve('../server/telefonBaglanti');
  const onceki = require.cache[yol];
  const { execFile } = childProcess;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    require.cache[yol] = onceki;
    childProcess.execFile = execFile;
  });
  t.mock.method(require('node:os'), 'networkInterfaces', () => arabirimler);
  // t.mock, execFile'ın promisify karşılığını gerçek işleve yönlendirir; bu yüzden elle değiştirilir.
  childProcess.execFile = (dosya, args, secenek, bitti) => {
    cagrilar.push({ dosya, args, secenek });
    if (args.at(-1).includes('Get-NetFirewallRule')) return bitti(new Error('zaman aşımı'));
    return bitti(null, { stdout: turkceCikti });
  };
  delete require.cache[yol];
  const { telefonBaglantiDurumu } = require('../server/telefonBaglanti');
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  const durum = await telefonBaglantiDurumu();
  assert.equal(durum.guvenlikDuvari.kuralVar, null);
  assert.equal(durum.wifi, null);
  assert.equal(durum.bilgisayarAgi[0].gecit, '192.0.2.1');
  assert.equal(cagrilar.length, 2);
  for (const { dosya, args, secenek } of cagrilar) {
    assert.match(dosya, /powershell\.exe$/);
    assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
    assert.equal(args.length, 4);
    assert.ok(secenek.timeout > 0 && secenek.timeout <= 10_000);
    assert.equal(secenek.shell, undefined);
    assert.doesNotMatch(args[3], /\b(?:Set|New|Remove|Enable|Disable|Restart|Invoke|Start)-\w+|netsh|ipconfig/i);
  }
});
