// Çek / Senet: hesaba işleme, ciro uyarısı, karşılıksızda borcun yeniden açılması ve elle girilmiş aynı ödemenin sorulması.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol, yontem = 'POST') => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === yontem);

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`çek müşteriye işlenir, ciro edilir, karşılıksız çıkınca iki borç açılır (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const gonder = async (yol, data) => (await page.request.post(eczam.base + yol, { data })).json();
    const m = (await gonder('/api/musteriler', { ad_soyad: 'Çekli Deneme' })).id;
    const t = (await gonder('/api/tedarikciler', { firma_adi: 'Ciro Deneme Depo' })).id;
    await gonder(`/api/tedarikciler/${t}/hareketler`, { tip: 'fatura', tutar: 500 });
    eczam.veritabani.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'), 'borc', 300, 'Deneme borcu')").run(m);
    const borclar = async () => [
      (await (await page.request.get(eczam.base + `/api/veresiye/${m}`)).json()).bakiye,
      (await (await page.request.get(eczam.base + `/api/tedarikciler/${t}/cari`)).json()).bakiye
    ];
    const denetle = async (secici) => {
      for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
        await page.evaluate(([x, y]) => {
          const kok = globalThis.document.documentElement;
          if (x === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
          if (y) kok.setAttribute('data-tasarim', y); else kok.removeAttribute('data-tasarim');
        }, [tema, tasarim]);
        const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'select-name', 'label']).analyze();
        expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
      }
    };

    await page.goto(eczam.base + '/#cek-senet');
    const form = page.locator('#cs-form');
    await page.locator('[data-form-ac="cs-yeni"]').click();
    await expect(form).toBeVisible();
    await form.getByLabel('Yön').selectOption('alinan');
    const musteri = form.getByRole('combobox', { name: 'Müşteri ara' });
    await musteri.fill('Çekli');
    await page.getByRole('option', { name: /Çekli Deneme/ }).click();
    await expect(form.locator('#cs-taraf')).toHaveValue('Çekli Deneme');
    await form.getByLabel('Tutar (TL)').fill('120.50');
    await form.getByLabel('Vade tarihi').fill('2031-01-15');
    let cevap = yanit(page, '/api/cek-senet');
    await form.getByRole('button', { name: 'Kaydet' }).click();
    expect((await cevap).status()).toBe(201);
    await expect(form).toBeHidden();
    const satir = page.locator('#cs-tbody tr', { hasText: 'Çekli Deneme' });
    await expect(satir).toContainText('Borcu düşen müşteri: Çekli Deneme');
    expect(await borclar()).toEqual([179.5, 500]);
    await denetle('#cs-tbody');
    expect(await tasma(page)).toBeLessThanOrEqual(1);

    // Ciro: risk yazısı görünür, engel olmaz
    await satir.locator('[data-cs-durum]').selectOption('ciro_edildi');
    const pencere = page.locator('.modal-backdrop');
    await expect(pencere.locator('[data-ciro-risk]')).toContainText('karşılıksız çıkarsa');
    await denetle('.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await pencere.getByLabel('Ciro edilen tedarikçi').selectOption({ label: 'Ciro Deneme Depo' });
    cevap = yanit(page, '/durum', 'PUT');
    await pencere.getByRole('button', { name: 'Ciro et' }).press('Enter');
    expect((await cevap).status()).toBe(200);
    await expect(pencere).toHaveCount(0);
    expect(await borclar()).toEqual([179.5, 379.5]);

    // Liste yalnız portföydekileri gösterir; tümünde ciro edilen belge karşılıksız işaretlenir
    await page.locator('#cs-filtre').selectOption('');
    await satir.getByRole('button', { name: 'Karşılıksız çıktı' }).click();
    const soru = page.getByRole('alertdialog');
    await expect(soru).toContainText('Çekli Deneme, Ciro Deneme Depo');
    cevap = yanit(page, '/durum', 'PUT');
    await soru.getByRole('button', { name: 'Borcu yeniden aç' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(satir).toContainText('hesap kaydı geri alındı');
    expect(await borclar()).toEqual([300, 500]);

    // Eski kayıt: elle girilmiş aynı ödeme sorulur, karar kullanıcınındır
    await gonder(`/api/tedarikciler/${t}/hareketler`, { tip: 'odeme', tutar: 80, odeme_sekli: 'cek' });
    await gonder('/api/cek-senet', { tur: 'senet', yon: 'verilen', taraf: 'Ciro Deneme Depo', tutar: 80, vade_tarihi: '2031-02-01' });
    await page.reload();
    await page.locator('#cs-tbody tr', { hasText: 'Senet' }).getByRole('button', { name: 'Hesaba işle' }).click();
    await expect(pencere.locator('#cs-isle-tedarikci')).toHaveValue(String(t));
    cevap = yanit(page, '/hesaba-isle');
    await pencere.getByRole('button', { name: 'Hesaba işle' }).click();
    expect((await cevap).status()).toBe(409);
    await expect(soru).toContainText('zaten girilmiş');
    cevap = yanit(page, '/hesaba-isle');
    await soru.getByRole('button', { name: 'Ayrı ödeme, sürdür' }).click();
    expect((await cevap).status()).toBe(201);
    await expect(pencere).toHaveCount(0);
    expect(await borclar()).toEqual([300, 340]);
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    expect(hatalar).toEqual([]);
  });
}
