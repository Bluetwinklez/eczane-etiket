// Fatura listesinden silme: yalnız stoğa ve borca işlenmemiş faturada düğme vardır, sorar, revizyonu eskiyse silmez
const { test, expect, girisYap } = require('./yardimcilar');

function ekle(eczam, no, durum, ted = 'Deneme Ecza Deposu') {
  const r = eczam.veritabani.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', ?, ?, ?, ?, 'TRY', 100, 10, 110)`).run(durum, ted, no, new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10));
  return Number(r.lastInsertRowid);
}

test('listeden silinir; vazgeçince durur; stoğa alınmış faturada düğme yoktur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const bos = ekle(eczam, null, 'bekliyor', null);
  const kalan = ekle(eczam, 'SIL2026000000002', 'okundu');
  const stokta = ekle(eczam, 'SIL2026000000003', 'onaylandi');
  const mk = vt.prepare("INSERT INTO mal_kabulleri (sube_id, kullanici_id, fatura_no, toplam_tutar, fatura_id) VALUES (1, 1, 'SIL2026000000003', 110, ?)").run(stokta);
  vt.prepare('UPDATE faturalar SET mal_kabul_id = ? WHERE id = ?').run(Number(mk.lastInsertRowid), stokta);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#faturalar');
  const satir = (id) => page.locator(`#fa-liste-kart tr[data-id="${id}"]`);
  const sil = (id) => satir(id).getByRole('button', { name: /^Sil:/ });
  await expect(satir(stokta)).toBeVisible();
  await expect(sil(stokta)).toHaveCount(0);

  await sil(bos).click();
  const pencere = page.locator('.modal');
  await expect(pencere).toContainText('geri alınamaz');
  await expect(page.locator('#fa-secili-detay')).toBeHidden(); // satır tıklaması sayılmaz
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(satir(bos)).toBeVisible();

  await sil(bos).click();
  await page.locator('.modal').getByRole('button', { name: 'Sil', exact: true }).click();
  await expect(satir(bos)).toHaveCount(0);
  await expect(satir(kalan)).toBeVisible();
  expect(vt.prepare('SELECT id FROM faturalar WHERE id IN (?, ?, ?) ORDER BY id').all(bos, kalan, stokta).map((f) => f.id)).toEqual([kalan, stokta]);
});

test('liste açıkken başkasının değiştirdiği fatura silinmez', async ({ page, eczam }) => {
  const id = ekle(eczam, 'SIL2026000000009', 'okundu');
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  const dugme = page.locator(`#fa-liste-kart tr[data-id="${id}"] .fa-satir-sil`);
  await expect(dugme).toBeVisible();
  eczam.veritabani.prepare('UPDATE faturalar SET revizyon = revizyon + 1 WHERE id = ?').run(id);
  await dugme.click();
  await page.locator('.modal').getByRole('button', { name: 'Sil', exact: true }).click();
  await expect(page.locator('.toast.error')).toBeVisible();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM faturalar WHERE id = ?').get(id).n).toBe(1);
});

for (const [en, boy] of [[1366, 768], [390, 844]]) {
  test(`${en}px: Sil düğmesi durum yazısının üstüne binmez, taşmaz`, async ({ page, eczam }) => {
    ekle(eczam, null, 'bekliyor', null);
    ekle(eczam, 'SIL2026000000010', 'kontrol');
    await page.setViewportSize({ width: en, height: boy });
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#faturalar');
    await expect(page.locator('.fa-satir-sil')).toHaveCount(2);
    for (const tr of await page.locator('#fa-liste-kart tbody tr').all()) {
      const s = await tr.locator('.fa-satir-sil').boundingBox();
      expect(s.x + s.width).toBeLessThanOrEqual(en);
      expect(s.height).toBeGreaterThanOrEqual(32);
      for (const o of await tr.locator('.badge:visible, td.num > b, .fa-durum-hucre small:visible').all()) {
        const k = await o.boundingBox();
        expect(k.x + k.width <= s.x || k.y + k.height <= s.y || k.y >= s.y + s.height, await o.textContent()).toBe(true);
      }
    }
    if (process.env.CIKTI) await page.screenshot({ path: `${process.env.CIKTI}/sil-${en}.png` });
  });
}
