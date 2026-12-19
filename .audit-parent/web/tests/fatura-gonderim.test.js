'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const KAYNAK_YOL = path.resolve(__dirname, '../public/mobil/fatura-gonderim.js');
const KAYNAK_KOD = fs.readFileSync(KAYNAK_YOL, 'utf8');

class SahteOlayHedefi {
  constructor() {
    this._listeners = new Map();
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) {
      this._listeners.set(type, new Set());
    }
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    const set = this._listeners.get(type);
    if (set) set.delete(fn);
  }

  emit(type, event = {}) {
    const set = this._listeners.get(type);
    if (set) {
      for (const fn of [...set]) {
        fn(event);
      }
    }
    const propHandler = this['on' + type];
    if (typeof propHandler === 'function') {
      propHandler(event);
    }
  }
}

function ortamOlustur() {
  const istekler = [];

  class SahteXMLHttpRequest extends SahteOlayHedefi {
    constructor() {
      super();
      this.method = null;
      this.url = null;
      this.async = null;
      this.headers = {};
      this.timeout = 0;
      this.status = 0;
      this.responseText = '';
      this.sentBody = undefined;
      this.aborted = false;
      this.upload = new SahteOlayHedefi();
      istekler.push(this);
    }

    open(method, url, async = true) {
      this.method = method;
      this.url = url;
      this.async = async;
    }

    setRequestHeader(name, value) {
      this.headers[name] = value;
    }

    send(body) {
      this.sentBody = body;
    }

    abort() {
      this.aborted = true;
      this.emit('abort', {});
    }
  }

  const context = {
    XMLHttpRequest: SahteXMLHttpRequest,
    DOMException,
    TypeError,
    Error,
    Promise,
    JSON,
    Math,
    Number,
    String
  };
  context.window = context;
  context.globalThis = context;

  vm.createContext(context);
  vm.runInContext(KAYNAK_KOD, context, { filename: 'fatura-gonderim.js' });

  return {
    FaturaGonderim: context.window.FaturaGonderim,
    istekler
  };
}

test('basarili gonderim: basliklar, timeout, upload progress ve yuklendi akisi', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const ilerlemeler = [];
  let yuklendiSayisi = 0;

  const govde = { faturaNo: 'FTR-2026-001', tutar: 1250.5 };
  const promise = FaturaGonderim.gonder(govde, 'idemp-anahtar-1', {
    ilerleme: (yuzde) => ilerlemeler.push(yuzde),
    yuklendi: () => {
      yuklendiSayisi += 1;
    }
  });

  assert.equal(istekler.length, 1);
  const xhr = istekler[0];
  assert.equal(xhr.method, 'POST');
  assert.equal(xhr.url, '/api/faturalar');
  assert.equal(xhr.async, true);
  assert.equal(xhr.timeout, 90000);
  assert.equal(xhr.headers['Content-Type'], 'application/json');
  assert.equal(xhr.headers['Idempotency-Key'], 'idemp-anahtar-1');
  assert.deepEqual(JSON.parse(xhr.sentBody), govde);

  // Toplam bilinmiyorsa ilerleme cagrilmamali
  xhr.upload.emit('progress', { lengthComputable: false, loaded: 50, total: 0 });
  assert.deepEqual(ilerlemeler, []);

  // Toplam biliniyorsa 0..100 yuzde bildirilmeli
  xhr.upload.emit('progress', { lengthComputable: true, loaded: 33, total: 100 });
  xhr.upload.emit('progress', { lengthComputable: true, loaded: 100, total: 100 });
  assert.deepEqual(ilerlemeler, [33, 100]);

  // Upload tamamlaninca sunucu yaniti beklenirken yuklendi() cagrilmali
  xhr.upload.emit('load', {});
  assert.equal(yuklendiSayisi, 1);

  xhr.status = 201;
  xhr.responseText = JSON.stringify({ id: 99, durum: 'kaydedildi' });
  xhr.emit('load', {});

  const yanit = await promise;
  assert.equal(yanit.status, 201);
  assert.equal(yanit.ok, true);
  assert.deepEqual(await yanit.json(), { id: 99, durum: 'kaydedildi' });
});

test('HTTP hata cevaplari (401, 409, 500) resolve eder ve json() doner', async () => {
  for (const status of [401, 409, 500]) {
    const { FaturaGonderim, istekler } = ortamOlustur();
    const promise = FaturaGonderim.gonder({ test: true }, `key-${status}`);
    const xhr = istekler[0];

    xhr.status = status;
    xhr.responseText = JSON.stringify({ hata: `durum-${status}` });
    xhr.emit('load', {});

    const yanit = await promise;
    assert.equal(yanit.status, status);
    assert.equal(yanit.ok, false);
    assert.deepEqual(await yanit.json(), { hata: `durum-${status}` });
  }
});

test('bozuk JSON cevabinda yanit resolve eder ancak json() reddeder', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const promise = FaturaGonderim.gonder({ test: 1 }, 'key-bozuk');
  const xhr = istekler[0];

  xhr.status = 200;
  xhr.responseText = '{gecersiz-json';
  xhr.emit('load', {});

  const yanit = await promise;
  assert.equal(yanit.status, 200);
  assert.equal(yanit.ok, true);
  await assert.rejects(() => yanit.json(), { name: 'SyntaxError' });
});

test('ag hatasinda TypeError ile reddeder', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const promise = FaturaGonderim.gonder({ test: 1 }, 'key-ag');
  const xhr = istekler[0];

  xhr.emit('error', {});

  await assert.rejects(promise, (err) => {
    assert.equal(err instanceof TypeError, true);
    assert.equal(err.name, 'TypeError');
    return true;
  });
});

test('zaman asiminda DOMException AbortError ile reddeder', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const promise = FaturaGonderim.gonder({ test: 1 }, 'key-timeout');
  const xhr = istekler[0];

  xhr.emit('timeout', {});

  await assert.rejects(promise, (err) => {
    assert.equal(err instanceof DOMException, true);
    assert.equal(err.name, 'AbortError');
    return true;
  });
});

test('onceden iptal edilmis AbortSignal ile XHR acilmadan AbortError doner', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    FaturaGonderim.gonder({ test: 1 }, 'key-pre-abort', { signal: controller.signal }),
    (err) => {
      assert.equal(err instanceof DOMException, true);
      assert.equal(err.name, 'AbortError');
      return true;
    }
  );
  assert.equal(istekler.length, 0);
});

test('gonderim sirasinda AbortController.abort() XHR iptal eder ve AbortError doner', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const controller = new AbortController();

  const promise = FaturaGonderim.gonder({ test: 1 }, 'key-mid-abort', {
    signal: controller.signal
  });
  const xhr = istekler[0];

  controller.abort();

  await assert.rejects(promise, (err) => {
    assert.equal(err instanceof DOMException, true);
    assert.equal(err.name, 'AbortError');
    return true;
  });
  assert.equal(xhr.aborted, true);
});

test('istek tamamlaninca AbortSignal dinleyicisi temizlenir', async () => {
  const { FaturaGonderim, istekler } = ortamOlustur();
  const controller = new AbortController();
  const signal = controller.signal;

  const eklenenler = [];
  const kaldirilanlar = [];
  const origAdd = signal.addEventListener.bind(signal);
  const origRemove = signal.removeEventListener.bind(signal);

  signal.addEventListener = (type, fn, opts) => {
    eklenenler.push({ type, fn });
    return origAdd(type, fn, opts);
  };
  signal.removeEventListener = (type, fn, opts) => {
    kaldirilanlar.push({ type, fn });
    return origRemove(type, fn, opts);
  };

  const promise = FaturaGonderim.gonder({ test: 1 }, 'key-cleanup', { signal });
  const xhr = istekler[0];

  assert.equal(eklenenler.length, 1);
  assert.equal(eklenenler[0].type, 'abort');

  xhr.status = 200;
  xhr.responseText = '{"ok":true}';
  xhr.emit('load', {});
  xhr.emit('loadend', {});

  await promise;

  assert.equal(kaldirilanlar.length, 1);
  assert.equal(kaldirilanlar[0].type, 'abort');
  assert.equal(kaldirilanlar[0].fn, eklenenler[0].fn);
});
