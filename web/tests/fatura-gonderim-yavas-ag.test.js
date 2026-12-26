// Telefondan fatura gönderimi yavaş ağda: ilerleyen yükleme süre dolunca kesilmez, donan bağlantı kesilir.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const kod = fs.readFileSync(require.resolve('../public/mobil/fatura-gonderim.js'), 'utf8');

function ortam() {
  let simdi = 0;
  let no = 0;
  const isler = new Map();
  const kur = (is, ms) => { isler.set(++no, { is, an: simdi + ms }); return no; };
  const ilerlet = (ms) => {
    const son = simdi + ms;
    for (;;) {
      const sira = [...isler].filter(([, x]) => x.an <= son).sort((a, b) => a[1].an - b[1].an)[0];
      if (!sira) break;
      isler.delete(sira[0]);
      simdi = sira[1].an;
      sira[1].is();
    }
    simdi = son;
  };
  class Olayli {
    constructor() { this.dinleyen = {}; }
    addEventListener(ad, is) { (this.dinleyen[ad] ||= []).push(is); }
    yay(ad, olay = {}) { (this.dinleyen[ad] || []).forEach((is) => is(olay)); }
  }
  let istek;
  class XMLHttpRequest extends Olayli {
    constructor() { super(); this.upload = new Olayli(); istek = this; }
    get timeout() { return this.sure || 0; }
    set timeout(ms) { this.sure = ms; if (this.bas !== undefined) this.kur(); }
    kur() { isler.delete(this.is); if (this.sure) this.is = kur(() => this.bitir('timeout'), Math.max(0, this.bas + this.sure - simdi)); }
    open() {}
    setRequestHeader() {}
    // Tarayıcı kuralı: timeout, gönderimin başından sayılan toplam süredir
    send() { this.bas = simdi; this.kur(); }
    abort() { this.bitir('abort'); }
    bitir(ad) { if (this.bitti) return; this.bitti = true; isler.delete(this.is); this.yay(ad); this.yay('loadend'); }
  }
  const baglam = { XMLHttpRequest, DOMException, Date: { now: () => simdi } };
  baglam.window = baglam;
  vm.runInNewContext(kod, baglam);
  return { gonder: baglam.FaturaGonderim.gonder, ilerlet, istek: () => istek };
}

test('dakikalarca süren ama ilerleyen yükleme tamamlanır', async () => {
  const o = ortam();
  const sonuc = o.gonder({ sayfalar: [] }, 'a');
  sonuc.catch(() => {});
  for (let i = 1; i <= 10; i++) {
    o.ilerlet(60000);
    o.istek().upload.yay('progress', { lengthComputable: true, loaded: i, total: 10 });
  }
  o.istek().upload.yay('load');
  o.ilerlet(60000);
  Object.assign(o.istek(), { status: 201, responseText: '{"id":7}' });
  o.istek().bitir('load');
  assert.deepEqual(JSON.parse(JSON.stringify(await (await sonuc).json())), { id: 7 });
});

test('90 saniye hiç ilerlemeyen gönderim kesilir', async () => {
  const o = ortam();
  const sonuc = o.gonder({ sayfalar: [] }, 'a');
  o.ilerlet(60000);
  o.istek().upload.yay('progress', { lengthComputable: true, loaded: 1, total: 10 });
  o.ilerlet(89000);
  assert.ok(!o.istek().bitti);
  o.ilerlet(2000);
  await assert.rejects(sonuc, { name: 'AbortError' });
});
