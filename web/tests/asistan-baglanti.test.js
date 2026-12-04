const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dosya = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ai-')), 'anahtar');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = dosya;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
const Anthropic = require('@anthropic-ai/sdk');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

const GECERLI = 'sk-ant-api03-' + 'a'.repeat(40) + 'WXYZ';
const yetkisiz = () => {
  throw new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers());
};

test('baglanti: yalnizca yonetici gorur ve degistirir', async () => {
  const s = await sunucuBaslat();
  try {
    for (const rol of ['kasiyer', 'eczaci']) {
      const c = await girisliIstemci(s.base, rol);
      assert.equal((await c.get('/api/asistan/baglanti')).status, 403, rol);
      assert.equal((await c.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 403, rol);
    }
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, { bagli: false, kaynak: null, iz: null, degistirilebilir: true });
  } finally {
    await s.kapat();
  }
});

test('baglanti: gecersiz bicim ve Anthropic tarafindan reddedilen anahtar kaydedilmez', async () => {
  const s = await sunucuBaslat();
  app.locals.anahtarDogrulayici = yetkisiz;
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    assert.equal((await admin.put('/api/asistan/baglanti', { anahtar: 'merhaba' })).status, 400);
    const r = await admin.put('/api/asistan/baglanti', { anahtar: GECERLI });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /kabul etmedi/);
    assert.equal(fs.existsSync(dosya), false);
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, false);
  } finally {
    delete app.locals.anahtarDogrulayici;
    await s.kapat();
  }
});

test('baglanti: dogrulanan anahtar dosyaya yazilir, yanitlarda ve islem kaydinda anahtar yok, kaldirilabilir', async () => {
  const s = await sunucuBaslat();
  let dogrulanan = null;
  app.locals.anahtarDogrulayici = async (a) => {
    dogrulanan = a;
  };
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const r = await admin.put('/api/asistan/baglanti', { anahtar: '  ' + GECERLI + '  ' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(dogrulanan, GECERLI);
    assert.deepEqual(r.data, { bagli: true, kaynak: 'panel', iz: 'sk-ant-…WXYZ', degistirilebilir: true });
    assert.equal(fs.readFileSync(dosya, 'utf8'), GECERLI);
    if (process.platform !== 'win32') assert.equal(fs.statSync(dosya).mode & 0o777, 0o600);
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, true);
    const tumu = JSON.stringify([(await admin.get('/api/asistan/baglanti')).data, db.prepare("SELECT * FROM islem_kayitlari WHERE yol LIKE '/api/asistan/baglanti%'").all()]);
    assert.ok(!tumu.includes(GECERLI), 'anahtar hicbir yerde gorunmemeli');
    assert.ok(db.prepare("SELECT COUNT(*) AS c FROM islem_kayitlari WHERE yol = '/api/asistan/baglanti' AND yontem = 'PUT'").get().c >= 1, 'baglama islemi kayda girer');
    // Anahtar veritabanina (dolayisiyla yedeklere) yazilmaz
    assert.ok(!JSON.stringify((await admin.get('/api/yedekleme/export')).data).includes(GECERLI));
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 204);
    assert.equal(fs.existsSync(dosya), false);
    assert.equal((await admin.get('/api/asistan/durum')).data.etkin, false);
  } finally {
    delete app.locals.anahtarDogrulayici;
    await s.kapat();
  }
});

test('baglanti: ortam degiskeni varsa panelden degistirilemez', async () => {
  const s = await sunucuBaslat();
  process.env.ANTHROPIC_API_KEY = 'sk-ant-ortam-' + 'b'.repeat(30) + 'QRST';
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const b = (await admin.get('/api/asistan/baglanti')).data;
    assert.deepEqual(b, { bagli: true, kaynak: 'ortam', iz: 'sk-ant-…QRST', degistirilebilir: false });
    assert.equal((await admin.put('/api/asistan/baglanti', { anahtar: GECERLI })).status, 409);
    assert.equal((await admin.del('/api/asistan/baglanti')).status, 409);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  }
});

test('asistan: kredi bitince anlasilir mesaj (402)', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-ortam-' + 'c'.repeat(30);
  const s = await sunucuBaslat();
  app.locals.asistanIstemcisi = {
    beta: {
      messages: {
        toolRunner: async () => {
          throw new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'Your credit balance is too low to access the Anthropic API.', new Headers());
        }
      }
    }
  };
  try {
    const c = await girisliIstemci(s.base, 'eczaci');
    const r = await c.post('/api/asistan', { mesajlar: [{ rol: 'kullanici', metin: 'merhaba' }] });
    assert.equal(r.status, 402);
    assert.match(r.data.error, /kredi/);
  } finally {
    delete app.locals.asistanIstemcisi;
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  }
});
