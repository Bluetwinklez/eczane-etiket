const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dosya = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ai-')), 'anahtar');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = dosya;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
delete process.env.OPENAI_API_KEY;
delete process.env.ECZAM_OPENAI_MODEL;
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

const GECERLI = 'sk-ant-api03-' + 'a'.repeat(40) + 'WXYZ';
const ORTAM_ANAHTAR = 'sk-ant-ortam-' + 'b'.repeat(30) + 'QRST';
const OPENAI_ANAHTAR = 'sk-proj-' + 'd'.repeat(40) + 'LMNO';

function temizleKaynaklar() {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.ECZAM_OPENAI_MODEL;
  delete app.locals.asistanIstemcisi;
  fs.rmSync(dosya, { force: true });
}

test('baglanti: yalnizca yonetici gorur; yeni panel kaydi ve silme kapali', async () => {
  temizleKaynaklar();
  const s = await sunucuBaslat();
  try {
    for (const rol of ['kasiyer', 'eczaci']) {
      const c = await girisliIstemci(s.base, rol);
      assert.equal((await c.get('/api/asistan/baglanti')).status, 403, rol);
      assert.equal((await c.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 403, rol);
      assert.equal((await c.del('/api/asistan/baglanti')).status, 403, rol);
    }
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, {
      bagli: false,
      saglayici: null,
      kaynak: null,
      iz: null,
      model: null,
      degistirilebilir: false,
      eskiDosyaVar: false
    });
    assert.equal((await admin.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 409);
    assert.equal(fs.existsSync(dosya), false, 'panelden yeni anahtar dosyasi yazilmamali');
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 409);
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('kabul 1 — hicbir kaynak yok: dis saglayici kapali, web yerel modda calisir', async () => {
  temizleKaynaklar();
  const s = await sunucuBaslat();
  let disCagri = 0;
  app.locals.asistanIstemcisi = {
    beta: { messages: { toolRunner: async () => { disCagri++; return { content: [{ type: 'text', text: 'dis' }] }; } } }
  };
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    assert.deepEqual((await admin.get('/api/asistan/durum')).data, { etkin: false, saglayici: null });
    const pencereDurum = (await admin.get('/api/asistan/durum?pencere=1')).data;
    assert.equal(pencereDurum.etkin, false);
    assert.equal(pencereDurum.yerel, true);

    const yerel = await admin.post('/api/asistan', {
      pencere: true,
      yerel: true,
      mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }]
    });
    assert.equal(yerel.status, 200, JSON.stringify(yerel.data));
    assert.match(yerel.data.yanit, /Kritik stok/);
    assert.equal(disCagri, 0, 'yerel modda dis saglayici cagrilmamali');

    const eskiMobil = await admin.post('/api/asistan', {
      pencere: false,
      mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }]
    });
    assert.equal(eskiMobil.status, 503);
    assert.equal(eskiMobil.data.kapali, true);
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('kabul 2 — yalniz eski yerel dosya: salt okunur calisir, silinmez, yedek/yanit/kayitta anahtar yok', async () => {
  temizleKaynaklar();
  fs.writeFileSync(dosya, JSON.stringify({ saglayici: 'anthropic', anahtar: GECERLI, model: null }), { mode: 0o600 });
  const s = await sunucuBaslat();
  let cagri = 0;
  app.locals.asistanIstemcisi = {
    beta: {
      messages: {
        toolRunner: async () => {
          cagri++;
          return { content: [{ type: 'text', text: 'Eski dosya ile ozet.' }] };
        }
      }
    }
  };
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, {
      bagli: true,
      saglayici: 'anthropic',
      kaynak: 'panel',
      iz: 'sk-ant-…WXYZ',
      model: null,
      degistirilebilir: false,
      eskiDosyaVar: true
    });
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, true);
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 409);
    assert.equal(fs.existsSync(dosya), true, 'eski anahtar dosyasi kendiliginden silinmemeli');

    const r = await admin.post('/api/asistan', { pencere: false, mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(cagri, 1);

    const tumu = JSON.stringify([
      b,
      r.data,
      db.prepare("SELECT * FROM islem_kayitlari WHERE yol LIKE '/api/asistan%'").all(),
      (await admin.get('/api/yedekleme/export')).data
    ]);
    assert.ok(!tumu.includes(GECERLI), 'anahtar hicbir yanitta, kayitta veya yedekte gorunmemeli');
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('kabul 3 — yalniz ortam degiskeni: ortam oncelikli, panelden degistirilemez', async () => {
  temizleKaynaklar();
  process.env.ANTHROPIC_API_KEY = ORTAM_ANAHTAR;
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, {
      bagli: true,
      saglayici: 'anthropic',
      kaynak: 'ortam',
      iz: 'sk-ant-…QRST',
      model: null,
      degistirilebilir: false,
      eskiDosyaVar: false
    });
    assert.equal((await admin.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 409);
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 409);
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('kabul 4 — ortam ve eski dosya birlikte: ortam oncelikli, eski dosya silinmez', async () => {
  temizleKaynaklar();
  fs.writeFileSync(dosya, JSON.stringify({ saglayici: 'openai', anahtar: OPENAI_ANAHTAR, model: 'gpt-5.4' }), { mode: 0o600 });
  process.env.ANTHROPIC_API_KEY = ORTAM_ANAHTAR;
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, {
      bagli: true,
      saglayici: 'anthropic',
      kaynak: 'ortam',
      iz: 'sk-ant-…QRST',
      model: null,
      degistirilebilir: false,
      eskiDosyaVar: true
    });
    assert.equal(fs.existsSync(dosya), true, 'eski dosya kendiliginden silinmemeli');
    assert.equal((await admin.get('/api/asistan/durum')).data.saglayici, 'anthropic');
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('asistan: kredi bitince anlasilir mesaj (402)', async () => {
  temizleKaynaklar();
  process.env.ANTHROPIC_API_KEY = 'sk-ant-ortam-' + 'c'.repeat(30);
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = {
    beta: {
      messages: {
        toolRunner: async () => {
          throw new Anthropic.BadRequestError(
            400,
            { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } },
            'Your credit balance is too low to access the Anthropic API.',
            new Headers()
          );
        }
      }
    }
  };
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }] });
    assert.equal(r.status, 402);
    assert.match(r.data.error, /kredi/);
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('openai: eski sohbet yalniz secili guvenli raporu gonderir, model arac calistiramaz', async () => {
  temizleKaynaklar();
  process.env.OPENAI_API_KEY = OPENAI_ANAHTAR;
  process.env.ECZAM_OPENAI_MODEL = 'gpt-5.4';
  const s = await sunucuBaslat();
  const cagrilar = [];
  app.locals.asistanIstemcisi = {
    chat: {
      completions: {
        create: async (params) => {
          cagrilar.push(JSON.parse(JSON.stringify(params)));
          return { choices: [{ finish_reason: 'stop', message: { content: 'Satış özeti.' } }] };
        }
      }
    }
  };
  try {
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const r = await kasiyer.post('/api/asistan', {
      pencere: false,
      mesajlar: [
        { rol: 'kullanici', metin: 'Zornek Deneksoy TOKEN_SENTETIK' },
        { rol: 'asistan', metin: 'TOKEN_SENTETIK' },
        { rol: 'kullanici', metin: 'Satış özeti' }
      ]
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { yanit: 'Satış özeti.', urunler: [] });
    assert.equal(cagrilar.length, 1);
    const [ilk] = cagrilar;
    assert.equal(ilk.model, 'gpt-5.4');
    assert.equal(ilk.store, false);
    assert.equal(ilk.messages[0].role, 'system');
    assert.equal(ilk.messages.length, 2);
    assert.ok(!Object.hasOwn(ilk, 'tools'));
    assert.doesNotMatch(JSON.stringify(ilk), /Zornek|Deneksoy|TOKEN_SENTETIK|tahmini_kar|en_cok_satanlar/);
    const rapor = JSON.parse(ilk.messages[1].content.slice(ilk.messages[1].content.indexOf('\n') + 1)).guvenilmeyen_veri;
    assert.ok(Object.hasOwn(rapor, 'ciro'));
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});

test('openai: kota bitince 402', async () => {
  temizleKaynaklar();
  process.env.OPENAI_API_KEY = OPENAI_ANAHTAR;
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = {
    chat: {
      completions: {
        create: async () => {
          throw new OpenAI.RateLimitError(
            429,
            { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' },
            'You exceeded your current quota',
            new Headers()
          );
        }
      }
    }
  };
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }] });
    assert.equal(r.status, 402, JSON.stringify(r.data));
    assert.match(r.data.error, /platform\.openai\.com/);
  } finally {
    temizleKaynaklar();
    await s.kapat();
  }
});
