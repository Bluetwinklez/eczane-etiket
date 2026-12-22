// Malı daha önce stoğa girmiş siparişte "Teslim Alındı": pencere sorar, bağlarsa stok değişmez, ayrı teslimatsa eklenir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

test('stoğa girmiş siparişte Teslim Alındı sorar: vazgeçilir, bağlanır ya da ayrı teslimat olarak eklenir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Sentetik Teslim Ürünü', '9900000088828', 10, 50)");
  const ted = ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Teslim Deposu', '7200000002')");
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok ?? 0;
  const durum = (id) => db.prepare('SELECT durum FROM siparisler WHERE id = ?').get(id).durum;
  await girisYap(page.request, eczam);
  const siparisVeGiris = async () => {
    const s = await page.request.post(`${eczam.base}/api/siparisler`, { data: { tedarikci_id: ted, kalemler: [{ ilac_id: urun, istenen_adet: 5, tahmini_birim_fiyat: 10 }] } });
    expect(s.status()).toBe(201);
    const m = await page.request.post(`${eczam.base}/api/mal-kabul`, { data: { tedarikci_id: ted, kalemler: [{ ilac_id: urun, adet: 5, alis_fiyati: 10 }] } });
    expect(m.status()).toBe(201);
    return { siparis: (await s.json()).id, kabul: (await m.json()).id };
  };
  const teslimAl = async (id) => {
    await page.goto(`${eczam.base}/#ana-sayfa`);
    await page.goto(`${eczam.base}/#siparisler`);
    await page.locator('tr', { hasText: '#' + id }).first().click();
    await page.locator('[data-action="teslim_alindi"]').click();
  };
  const tamam = page.getByRole('button', { name: 'Tamam', exact: true });
  const vazgec = page.getByRole('button', { name: 'Vazgeç', exact: true });

  const ilk = await siparisVeGiris();
  expect(stok()).toBe(5);
  await teslimAl(ilk.siparis);
  await expect(page.getByText('Sipariş bu girişe bağlansın mı? Stok değişmez.')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast', 'button-name']).analyze();
  expect(violations).toEqual([]);
  if (process.env.ECZAM_EKRAN_KLASORU) await page.screenshot({ path: `${process.env.ECZAM_EKRAN_KLASORU}/siparis-teslim.png` });
  // İki soruda da vazgeçilirse hiçbir şey yazılmaz
  await vazgec.click();
  await expect(page.getByText('Bu ayrı bir teslimat mı?')).toBeVisible();
  await vazgec.click();
  await expect(page.getByText('Bu ayrı bir teslimat mı?')).toHaveCount(0);
  expect([stok(), durum(ilk.siparis)]).toEqual([5, 'beklemede']);

  await page.locator('[data-action="teslim_alindi"]').click();
  await tamam.click();
  await expect(page.getByText(`mal kabul #${ilk.kabul} girişine bağlandı, stok değişmedi`)).toBeVisible();
  expect([stok(), durum(ilk.siparis)]).toEqual([5, 'teslim_alindi']);

  const ikinci = await siparisVeGiris();
  await teslimAl(ikinci.siparis);
  await vazgec.click();
  await expect(page.getByText('Bu ayrı bir teslimat mı?')).toBeVisible();
  await tamam.click();
  await expect.poll(() => durum(ikinci.siparis)).toBe('teslim_alindi');
  expect(stok()).toBe(15);
  expect(hatalar).toEqual([]);
});
