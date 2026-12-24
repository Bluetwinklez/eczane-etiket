const { test, expect, girisYap } = require('./yardimcilar');

// Uygulamanın cihaz kanalını taklit eder: çalışan, yanıtsız kalan, reddeden ve bu işleri tanımayan (eski) uygulama.
function sahteKabuk(tur) {
  globalThis.kanalIslemleri = [];
  globalThis.kopyalanan = '';
  delete globalThis.Navigator.prototype.share;
  globalThis.document.execCommand = () => {
    globalThis.kopyalanan = globalThis.document.activeElement?.value || '';
    return true;
  };
  const kanal = new globalThis.MessageChannel();
  const depo = new Map();
  kanal.port1.onmessage = ({ data }) => {
    const { no, islem, alan, anahtar, deger, ...ek } = JSON.parse(data);
    let sonuc = null;
    let hata;
    if (islem === 'liste') sonuc = [];
    if (islem === 'oku') sonuc = depo.get(alan + anahtar) ?? null;
    if (islem === 'yaz') sonuc = Boolean(depo.set(alan + anahtar, deger));
    if (islem === 'sil') sonuc = true;
    if (['cihaz-durum', 'tara', 'paylas'].includes(islem)) {
      globalThis.kanalIslemleri.push({ islem, ...ek });
      if (tur === 'yok') hata = 'Cihaz deposu işlemi tamamlanamadı.';
      else if (islem === 'cihaz-durum') sonuc = { tara: true, paylas: true };
      else if (tur === 'yanitsiz') return;
      else if (tur === 'red') sonuc = { durum: islem === 'tara' ? 'izin' : 'hata' };
      else sonuc = islem === 'tara' ? { durum: 'tamam', metin: '8699999999990' } : { durum: 'tamam' };
    }
    kanal.port1.postMessage(JSON.stringify({ no, sonuc, hata }));
  };
  globalThis.addEventListener('DOMContentLoaded', () => globalThis.postMessage('eczam-depo', globalThis.location.origin, [kanal.port2]));
}

test.use({
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile EczamApp/1.0 EczamDepo/1',
  serviceWorkers: 'block'
});

const islemler = (page) => page.evaluate(() => globalThis.kanalIslemleri.map((x) => x.islem));

for (const tur of ['calisir', 'red', 'yanitsiz', 'yok']) {
  test(`cihaz kanalı ${tur}: barkod tarama ve gün sonu paylaşımı takılmaz`, async ({ page, context, eczam }) => {
    await context.route('https://wa.me/**', (rota) => rota.fulfill({ body: 'WhatsApp' }));
    await page.clock.install();
    await page.addInitScript(sahteKabuk, tur);
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/mobil/#/gun-sonu');
    const paylas = page.getByRole('button', { name: 'Özeti paylaş' });
    const whatsApp = tur === 'yok' ? context.waitForEvent('page') : null;
    await paylas.click();
    if (tur === 'yanitsiz') {
      await expect.poll(() => islemler(page)).toContain('paylas');
      await page.clock.fastForward(11_000);
    }
    if (tur === 'calisir') {
      await expect.poll(() => islemler(page)).toContain('paylas');
      const paket = await page.evaluate(() => globalThis.kanalIslemleri.find((x) => x.islem === 'paylas'));
      expect(Object.keys(paket).sort()).toEqual(['islem', 'metin']);
      expect(paket.metin.length).toBeGreaterThan(10);
      expect(await page.evaluate(() => globalThis.kopyalanan)).toBe('');
    } else if (tur === 'yok') {
      expect((await whatsApp).url()).toContain('wa.me/?text=');
    } else {
      await expect(page.getByText('Paylaşım menüsü açılamadı; metin kopyalandı.')).toBeVisible();
      expect((await page.evaluate(() => globalThis.kopyalanan)).length).toBeGreaterThan(10);
    }

    await page.goto(eczam.base + '/mobil/#/tara-islem');
    const tara = page.getByRole('button', { name: 'Barkod tara' });
    if (tur === 'yok') {
      // Test sunucusu 127.0.0.1'de güvenli sayfa sayılır; bu yüzden tarayıcı kamerası denenir, kabuk düğmesi çizilmez.
      await expect.poll(async () => (await islemler(page)).filter((x) => x === 'cihaz-durum').length).toBeGreaterThan(1);
      await expect(tara).toHaveCount(0);
      expect(await islemler(page)).not.toContain('tara');
      return;
    }
    await expect(tara).toBeVisible();
    await tara.click();
    await expect.poll(() => islemler(page)).toContain('tara');
    if (tur === 'red') await expect(page.getByText(/Kamera izni kapalı/)).toBeVisible();
    if (tur === 'yanitsiz') {
      await expect(tara).toBeDisabled();
      await page.clock.fastForward(181_000);
      await expect(page.getByText('Kamera açılamadı. Barkodu elle yazabilirsiniz.')).toBeVisible();
    }
    if (tur !== 'calisir') await expect(tara).toBeEnabled();
  });
}
