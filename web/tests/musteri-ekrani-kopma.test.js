// Sunucu baglantisi kopunca musteriye donuk ekranda eski sepet kalmamali
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const KOD = fs.readFileSync(path.join(__dirname, '../public/js/musteri-ekrani.js'), 'utf8');

// Sayfayi sahte saat, sahte EventSource ve sahte DOM ile calistirir
function ekranAc() {
  let simdi = 0;
  let sira = 0;
  const zamanlar = new Map();
  const ogeler = {};
  const kaynaklar = [];
  const kanallar = [];
  class EventSource {
    constructor() { this.readyState = 0; this.olaylar = {}; kaynaklar.push(this); }
    addEventListener(ad, f) { this.olaylar[ad] = f; }
    close() { this.readyState = 2; this.kapandi = true; }
  }
  class BroadcastChannel { constructor() { kanallar.push(this); } }
  const baglam = {
    location: { hash: '#anahtar' }, EventSource, BroadcastChannel, window: { BroadcastChannel },
    document: { getElementById: (id) => (ogeler[id] ||= { textContent: '', innerHTML: '', hidden: false }) },
    setInterval: () => 0,
    setTimeout: (f, ms) => { zamanlar.set(++sira, { f, an: simdi + ms }); return sira; },
    clearTimeout: (id) => zamanlar.delete(id)
  };
  vm.runInNewContext(KOD, baglam);
  const ilerle = (ms) => {
    const son = simdi + ms;
    for (;;) {
      const [id, z] = [...zamanlar].sort((a, b) => a[1].an - b[1].an)[0] || [];
      if (!z || z.an > son) break;
      simdi = z.an;
      zamanlar.delete(id);
      z.f();
    }
    simdi = son;
  };
  const sayfa = () => Object.values(ogeler).map((o) => o.innerHTML + o.textContent).join(' ');
  return { ilerle, sayfa, kaynaklar, kanallar, son: () => kaynaklar.at(-1) };
}
const SEPET = { durum: 'sepet', kalemler: [{ ad: 'Sentetik Ürün', adet: 1, tutar: 77 }], ara_toplam: 77, indirim: 0, toplam: 77 };
const gonder = (kaynak, d) => kaynak.onmessage({ data: JSON.stringify(d) });

test('bağlantı kopunca sepet silinir, ekran bekleme yazar ve bağlantı gelince kendiliğinden döner', () => {
  const e = ekranAc();
  gonder(e.son(), SEPET);
  // tek hata ve geciken bir nabiz ekrani degistirmez
  e.son().onerror();
  e.ilerle(11000);
  assert.match(e.sayfa(), /Sentetik Ürün/);
  e.son().olaylar.nabiz?.({});
  e.ilerle(14000);
  assert.match(e.sayfa(), /Sentetik Ürün/);

  e.ilerle(2000);
  assert.match(e.sayfa(), /Bağlantı bekleniyor/);
  assert.doesNotMatch(e.sayfa(), /Sentetik Ürün|77,00/, 'sepetten sayfada iz kalmaz');
  e.kanallar[0].onmessage({ data: SEPET });
  assert.doesNotMatch(e.sayfa(), /Sentetik Ürün/, 'kopukken kasa sekmesi de sepet yazamaz');

  // sessizce olen baglanti yenisiyle degistirilir; sunucu donunce ekran gelir
  e.ilerle(60000);
  assert.ok(e.kaynaklar.length > 2 && e.kaynaklar[0].kapandi);
  gonder(e.son(), { durum: 'bos', kalemler: [], sube: 'Merkez' });
  assert.match(e.sayfa(), /Hoş geldiniz/);
});

test('sunucu akışa görülebilir nabız yollar', async () => {
  const sunucu = await sunucuBaslat();
  const kontrol = new AbortController();
  try {
    const admin = await girisliIstemci(sunucu.base, 'admin');
    const { anahtar } = (await admin.get('/api/musteri-ekrani/anahtar')).data;
    const yanit = await fetch(`${sunucu.base}/api/musteri-ekrani/akis?anahtar=${anahtar}`, { signal: kontrol.signal });
    const okuyucu = yanit.body.getReader();
    const zaman = setTimeout(() => kontrol.abort(), 9000);
    let metin = '';
    while (!metin.includes('event: nabiz\ndata:')) metin += Buffer.from((await okuyucu.read()).value).toString('utf8');
    clearTimeout(zaman);
  } finally {
    kontrol.abort();
    await sunucu.kapat();
  }
});
