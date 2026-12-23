// Depoya iade ve imhada "Geri al": neden zorunlu, stok ve depo hesabı bir kez döner, kayıt işaretli kalır, engel nedeni gösterilir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol, yontem) => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === yontem);
const gunSonra = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`depoya iade ve imha geri alınır, kayıt geri alındı olarak kalır (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const gonder = async (yol, data) => {
      const r = await page.request.post(eczam.base + yol, { data });
      expect([200, 201]).toContain(r.status());
      return r.json();
    };
    const vt = eczam.veritabani;
    const depo = (await gonder('/api/tedarikciler', { firma_adi: 'Geri Alma Deposu' })).id;
    const ilac = (await gonder('/api/ilaclar', { ad: 'Geri Alma Ürünü', barkod: '8690000077771', alis_fiyati: 10, satis_fiyati: 15 })).id;
    await gonder(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 10, parti_no: 'GA1', skt: gunSonra(20) });
    const parti = vt.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ?').get(ilac).id;
    const kalem = (adet) => [{ parti_id: parti, adet, birim_maliyet: 10 }];
    const iade = (await gonder('/api/depo-iade', { tedarikci_id: depo, belge_no: 'GA-IADE', kalemler: kalem(4) })).id;
    const faturali = (await gonder('/api/depo-iade', { tedarikci_id: depo, belge_no: 'GA-FAT', kalemler: kalem(1) })).id;
    const imha = (await gonder('/api/kalite/imhalar', { yontem: 'diger', kalemler: kalem(3) })).id;
    vt.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, fatura_no)
      SELECT sube_id, 'elle', 'onaylandi', 'iade', 'iade', 'Geri Alma Deposu', 'GA-FAT' FROM kullanicilar WHERE kullanici_adi = 'admin'`).run();
    // Bildirim, partinin son çıkışından (imha) sonra yapılmış
    vt.prepare(`INSERT INTO its_bildirimleri (sube_id, tip, gtin, seri_no, parti_no, durum)
      SELECT sube_id, 'deaktivasyon', '08690000077771', 'SERI-77', 'GA1', 'gonderildi' FROM kullanicilar WHERE kullanici_adi = 'admin'`).run();
    const durum = async () => [
      vt.prepare('SELECT miktar FROM ilac_partileri WHERE id = ?').get(parti).miktar,
      (await (await page.request.get(eczam.base + `/api/tedarikciler/${depo}/cari`)).json()).bakiye
    ];
    expect(await durum()).toEqual([2, -50]);

    const denetle = async (secici) => {
      for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
        await page.evaluate(([x, y]) => {
          const kok = globalThis.document.documentElement;
          if (x === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
          if (y) kok.setAttribute('data-tasarim', y); else kok.removeAttribute('data-tasarim');
        }, [tema, tasarim]);
        const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'button-name', 'label']).analyze();
        expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
      }
    };
    const pencere = page.locator('.modal-backdrop');

    await page.goto(eczam.base + '/#depo-iade');
    const satir = (belge) => page.locator('#di-gecmis tbody tr', { hasText: belge });
    // İade faturası kayıtlıysa neden söylenir, düğme sunulmaz
    await satir('GA-FAT').getByRole('button', { name: 'Geri al' }).click();
    await expect(pencere.getByRole('alert')).toContainText('GA-FAT numaralı iade faturası kayıtlı');
    await expect(pencere.locator('#sg-form')).toHaveCount(0);
    await denetle('.modal-backdrop');
    await pencere.getByRole('button', { name: 'Kapat' }).click();
    expect(faturali).toBeGreaterThan(iade);

    await satir('GA-IADE').getByRole('button', { name: 'Geri al' }).click();
    await expect(pencere).toContainText('ters kayıt yazılır');
    await expect(pencere.locator('#sg-its')).toContainText("Program İTS'ye bir şey göndermez");
    await expect(pencere.locator('#sg-neden')).toBeFocused();
    await denetle('.modal-backdrop');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    // Neden boşken istek gitmez
    await pencere.getByRole('button', { name: 'Geri al' }).click();
    await expect(pencere).toHaveCount(1);
    await page.keyboard.type('Yanlış ürün');
    let cevap = yanit(page, `/api/depo-iade/${iade}/geri-al`, 'POST');
    await page.keyboard.press('Enter');
    expect((await cevap).status()).toBe(200);
    await expect(pencere).toHaveCount(0);
    await expect(satir('GA-IADE')).toContainText('Geri alındı');
    await expect(satir('GA-IADE')).toContainText('Yanlış ürün');
    await expect(satir('GA-IADE').getByRole('button', { name: 'Geri al' })).toHaveCount(0);
    expect(await durum()).toEqual([6, -10]);
    await denetle('#di-gecmis');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await satir('GA-IADE').getByRole('button', { name: 'Form' }).click();
    await expect(pencere).toContainText('Geri alındı');
    await pencere.getByRole('button', { name: 'Kapat' }).click();

    await page.goto(eczam.base + '/#kalite');
    await page.getByRole('tab', { name: /İmha Tutanağı/ }).click();
    const imhaSatiri = page.locator('#kalite-icerik tbody tr', { hasText: `#${imha}` });
    await imhaSatiri.getByRole('button', { name: 'Geri al' }).click();
    await expect(pencere.locator('#sg-its')).toContainText('SERI-77');
    await expect(pencere.locator('#sg-its')).toContainText("İTS'ye bildirildi");
    await denetle('.modal-backdrop');
    await pencere.getByLabel('Geri alma nedeni (zorunlu)').fill('Ürün rafta duruyor');
    cevap = yanit(page, `/api/kalite/imhalar/${imha}/geri-al`, 'POST');
    await pencere.getByRole('button', { name: 'Geri al' }).click();
    expect((await cevap).status()).toBe(200);
    await expect(imhaSatiri).toContainText('Ürün rafta duruyor');
    await expect(imhaSatiri.getByRole('button', { name: 'Geri al' })).toHaveCount(0);
    expect(await durum()).toEqual([9, -10]);
    await denetle('#kalite-icerik table:last-of-type');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    expect(hatalar).toEqual([]);
  });
}
