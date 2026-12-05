const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { coz, yukle } = require('../server/ortamDosyasi');

test('ayar dosyasi: aciklama, tirnak, # iceren sifre ve BOM', () => {
  const a = coz('﻿# aciklama\r\nMEDULA_KULLANICI=123\r\nMEDULA_SIFRE=a#b = c\nBOS=\n TIRNAK = "x y" \nTEK=\'z\'\n1KOTU=x\nesitsiz\n=deger\n');
  assert.deepEqual(a, { MEDULA_KULLANICI: '123', MEDULA_SIFRE: 'a#b = c', BOS: '', TIRNAK: 'x y', TEK: 'z' });
});

test('ayar dosyasi: tanimli ortam degiskenini ezmez, bos degeri yazmaz, dosya yoksa sorun cikmaz', () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-env-'));
  const yol = path.join(klasor, '.env');
  try {
    fs.writeFileSync(yol, 'ITS_KULLANICI=dosyadan\nITS_SIFRE=gizli\nBOS=\nYENI=1\n');
    const ortam = { ITS_KULLANICI: 'onceden', YENI: '' };
    assert.deepEqual(yukle(yol, ortam), ['ITS_SIFRE', 'YENI']);
    assert.deepEqual(ortam, { ITS_KULLANICI: 'onceden', ITS_SIFRE: 'gizli', YENI: '1' });
    assert.deepEqual(yukle(path.join(klasor, 'yok.env'), ortam), []);
  } finally {
    fs.rmSync(klasor, { recursive: true, force: true });
  }
});

test('ornek ayar dosyasinda gercek deger yok ve sunucu acilista dosyayi okur', () => {
  const ornek = coz(fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8'));
  assert.deepEqual(ornek, {}, 'ornekte butun satirlar kapali olmali');
  const giris = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.ok(giris.indexOf("require('./ortamDosyasi').yukle()") < giris.indexOf("require('./app')"), 'ayarlar uygulamadan once yuklenir');
});
