/* global SayfaIsleri, StokCikisiGeriAl */
// Kalite ve guvenlik: soguk zincir sicaklik defteri, ilac geri cagirma takibi, imha tutanagi
(function () {
  const YONTEMLER = { lisansli_firma: 'Lisanslı imha firması', depo_iadesi: 'Depoya iade', diger: 'Diğer' };

  function sekmeCubugu(sekmeler, aktif) {
    return `<div class="sekmeler" role="tablist">${sekmeler
      .map((s) => `<button type="button" role="tab" class="sekme ${s.k === aktif ? 'aktif' : ''}" data-sekme="${s.k}" aria-selected="${s.k === aktif}">${s.ad}</button>`)
      .join('')}</div>`;
  }

  async function sensorleriCiz(kutu) {
    const sensorler = await Api.get('/api/kalite/sensorler');
    kutu.innerHTML = `
      <form id="sensor-form" class="form-grid">
        <div><label for="sensor-ad">Cihaz adı</label><input id="sensor-ad" name="ad" maxlength="40" required /></div>
        <div><label for="sensor-alt">Alt eşik (°C)</label><input id="sensor-alt" name="alt" type="text" inputmode="decimal" data-sayi-alan="1" step="0.1" value="2" required /></div>
        <div><label for="sensor-ust">Üst eşik (°C)</label><input id="sensor-ust" name="ust" type="text" inputmode="decimal" data-sayi-alan="1" step="0.1" value="8" required /></div>
        <div class="form-actions"><button type="submit" class="secondary">Cihaz belirteci oluştur</button></div>
      </form>
      <ul>${sensorler.map((c) => `<li>${UI.esc(c.ad)} · #${c.id} · ${c.alt_esik}–${c.ust_esik} °C
        ${c.iptal_zamani ? '<span class="badge muted">İptal edildi</span>' : `<button type="button" class="danger" data-sensor-iptal="${c.id}">Belirteci iptal et</button>`}
      </li>`).join('')}</ul>`;
    kutu.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const dugme = form.querySelector('button');
      dugme.disabled = true;
      try {
        const cihaz = await Api.post('/api/kalite/sensorler', {
          ad: form.ad.value, alt_esik: Number(form.alt.value), ust_esik: Number(form.ust.value)
        });
        const m = SayfaIsleri.pencereAc(kutu.closest('main'), `<h3>Cihaz #${cihaz.id}</h3><p>Belirteç bir kez gösterilir. Cihazı yapılandırırken kaydedin.</p>
          <label for="sensor-belirtec">Cihaz belirteci</label><input id="sensor-belirtec" readonly />
          <p class="form-ipucu">POST /api/kalite/sensor. Authorization başlığı: Bearer ve ardından belirteç.
            JSON gövdesindeki cihaz alanına ${cihaz.id} yazın. Zaman alanı saat dilimi içeren ISO 8601 biçiminde olmalı.</p>
          <button type="button">Tamam</button>`);
        m.querySelector('input').value = cihaz.belirtec;
        m.querySelector('button').addEventListener('click', () => UI.closeModal(m));
        await sensorleriCiz(kutu);
      } catch (err) {
        UI.toast(err.message, 'error');
        dugme.disabled = false;
      }
    }));
    kutu.querySelectorAll('[data-sensor-iptal]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
      if (!(await UI.onay('Bu cihaz bağlantısı iptal edilsin mi?', { onayMetni: 'Bağlantıyı iptal et', tehlikeli: true }))) return;
      try {
        await Api.del('/api/kalite/sensorler/' + b.dataset.sensorIptal);
        await sensorleriCiz(kutu);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    })));
  }

  async function sicaklikCiz(kutu, yonetici) {
    const veri = await Api.get('/api/kalite/sicaklik?gun=14&limit=200');
    const { min, max } = veri.aralik;
    const o = veri.ozet;
    const son = veri.kayitlar[0];
    const sapma = veri.kayitlar.find((k) => k.aralik_disi);
    const noktalar = veri.gunler;
    const G = 640, Y = 180, sol = 42, sag = 24, ust = 12, alt = 24;
    const altDeger = Math.min(0, ...noktalar.map((n) => n.min));
    const ustDeger = Math.max(12, ...noktalar.map((n) => n.max));
    const y = (v) => ust + (1 - (v - altDeger) / (ustDeger - altDeger)) * (Y - ust - alt);
    const x = (i) => sol + (noktalar.length < 2 ? (G - sol - sag) / 2 : (i * (G - sol - sag)) / (noktalar.length - 1));
    const grafik = noktalar.length
      ? `<svg viewBox="0 0 ${G} ${Y}" class="grafik-svg" role="img" aria-label="Günlük en düşük ve en yüksek sıcaklıklar">
          <rect x="${sol}" y="${y(max)}" width="${G - sol - sag}" height="${y(min) - y(max)}" class="sicaklik-bant"/>
          ${[altDeger, min, max, ustDeger].map((v) => `<text x="${sol - 6}" y="${y(v) + 4}" class="eksen-yazi" text-anchor="end">${v}°</text>`).join('')}
          ${noktalar.map((n, i) => `<g><title>${UI.esc(n.gun)} · En düşük ${n.min} °C · En yüksek ${n.max} °C</title>
            <line x1="${x(i)}" x2="${x(i)}" y1="${y(n.min)}" y2="${y(n.max)}" class="seri seri-1"/>
            <circle cx="${x(i)}" cy="${y(n.min)}" r="4" class="sicaklik-nokta"/>
            <circle cx="${x(i)}" cy="${y(n.max)}" r="4" class="sicaklik-nokta"/>
            <text x="${x(i)}" y="${Y - 4}" class="eksen-yazi" text-anchor="middle">${UI.esc(n.gun.slice(8))}</text></g>`).join('')}
        </svg>`
      : '<div class="empty-state">Henüz ölçüm yok.</div>';

    kutu.innerHTML = `
      <div class="sayfa-ustu-eylem"><button type="button" data-form-ac="sic-panel">Yeni Ölçüm</button></div>
      <div class="stat-row">
        <div class="stat-tile"><div class="label">Son ölçüm</div><div class="value">${son ? `${son.sicaklik} °C` : '—'}</div>${son ? `<small>${UI.esc(son.dolap)} · ${UI.tarih(son.tarih)}</small>` : ''}</div>
        <div class="stat-tile"><div class="label">Bugünkü Ölçüm</div><div class="value">${o.bugun_olcum}</div></div>
        <div class="stat-tile"><div class="label">Aralık Dışı (14 gün)</div><div class="value">${o.aralik_disi}</div></div>
        <div class="stat-tile"><div class="label">En Düşük / En Yüksek</div><div class="value">${o.en_dusuk ?? '-'}° / ${o.en_yuksek ?? '-'}°</div></div>
      </div>
      ${sapma ? `<p role="status"><span class="badge danger">Aralık dışı</span> ${UI.esc(sapma.dolap)} · ${sapma.sicaklik} °C · ${UI.tarih(sapma.tarih)}</p>` : ''}
      <p class="form-ipucu">İlaç saklama aralığı ${min}–${max} °C. Aralık dışındaki ölçümler kırmızı işaretlenir ve bildirim merkezine düşer.</p>
      <div class="card">
        <div class="toolbar"><h3>Son 200 Ölçüm</h3><div class="spacer"></div>
          <a class="dugme secondary" href="/api/kalite/sicaklik?gun=14&amp;format=csv" download>14 günü CSV indir</a>
        </div>
        <table><thead><tr><th>Tarih</th><th>Dolap</th><th class="num">Sıcaklık</th><th class="num">Nem</th><th>Durum</th><th>Ölçen</th><th>Not</th></tr></thead><tbody>
        ${
          veri.kayitlar.length
            ? veri.kayitlar
                .map(
                  (k) => `<tr><td>${UI.tarih(k.tarih)}</td><td>${UI.esc(k.dolap)}</td><td class="num">${k.sicaklik} °C</td>
                    <td class="num">${k.nem == null ? '—' : '%' + k.nem}</td><td>${k.aralik_disi ? '<span class="badge danger">Aralık dışı</span>' : '<span class="badge ok">Normal</span>'}</td>
                    <td>${UI.esc(k.sensor_id ? 'Sensör #' + k.sensor_id : k.kullanici_adi || '-')}</td><td>${UI.esc(k.notlar || '')}</td></tr>`
                )
                .join('')
            : '<tr><td colspan="7" class="empty-state">Kayıt yok</td></tr>'
        }</tbody></table>
      </div>
      <div class="card"><h3>Son 14 Günün Günlük En Düşük ve En Yüksek Değerleri</h3>${grafik}</div>
      ${yonetici ? '<details class="yardim"><summary>Soğuk zincir sensörleri</summary><section id="sensorler"></section></details>' : ''}
      <section class="form-panel" id="sic-panel" data-baslik="Yeni Ölçüm" hidden>
        <form id="sic-form" class="form-grid">
          <div><label for="sic-dolap">Dolap</label><input id="sic-dolap" name="dolap" value="Buzdolabı" list="sic-dolaplar" /><datalist id="sic-dolaplar">${[...new Set(veri.kayitlar.map((k) => k.dolap))].map((d) => `<option value="${UI.esc(d)}">`).join('')}</datalist></div>
          <div><label for="sic-sicaklik">Sıcaklık (°C)</label><input id="sic-sicaklik" name="sicaklik" type="text" inputmode="decimal" data-sayi-alan="1" step="0.1" required placeholder="örn. 4.5" /></div>
          <div class="span-full"><label for="sic-notlar">Not</label><input id="sic-notlar" name="notlar" placeholder="örn. kapı açık kalmış" /></div>
          <div class="form-actions"><button type="submit">Kaydet</button></div>
        </form>
      </section>`;
    const container = kutu.parentElement;
    if (container) {
      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      const yeni = ustMenu.querySelector('[data-form-ac="sic-panel"]');
      const panel = container.querySelector('#sic-panel');
      if (panel) {
        panel.addEventListener('form-panel:acildi', () => yeni?.classList.add('secondary'));
        panel.addEventListener('form-panel:kapandi', () => yeni?.classList.remove('secondary'));
      }
    }

    kutu.querySelector('#sic-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        const k = await Api.post('/api/kalite/sicaklik', { dolap: f.dolap.value, sicaklik: f.sicaklik.value === '' ? null : Number(f.sicaklik.value), notlar: f.notlar.value || null });
        UI.toast(k.aralik_disi ? `Dikkat: ${k.sicaklik} °C aralık dışında!` : 'Ölçüm kaydedildi', k.aralik_disi ? 'error' : 'success');
        window.FormPanel?.kapat(f);
        await sicaklikCiz(kutu, yonetici);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    if (yonetici) await sensorleriCiz(kutu.querySelector('#sensorler'));
  }

  const GC_DURUM = { acik: ['danger', 'Açık'], kapandi: ['ok', 'Kapandı'], iptal: ['muted', 'İptal edildi'] };

  // Partinin şubelerdeki stoğu ve bu şubede partiden alan müşteriler
  function partiDurumuHtml(r) {
    return `<h3 style="margin-top:16px">${WebDil.t('Parti Durumu')}</h3>
      <div class="tablo-kaydir"><table class="gc-stok"><thead><tr><th>Şube</th><th>SKT</th><th class="num">Giren</th><th class="num">Stokta</th></tr></thead><tbody>
        ${r.partiler.length
    ? r.partiler.map((p) => `<tr><td>${UI.esc(p.sube_adi)}</td><td>${UI.tarih(p.skt)}</td><td class="num">${p.giris_miktari}</td><td class="num">${p.miktar}</td></tr>`).join('')
    : `<tr><td colspan="4" class="empty-state">${WebDil.t('Bu parti hiç stoğa girmemiş')}</td></tr>`}
      </tbody></table></div>
      <h3 style="margin-top:16px">${WebDil.t('Bu Partiden Yapılan Satışlar')} (${r.satislar.length})</h3>
      <div class="tablo-kaydir"><table class="gc-satis"><thead><tr><th>Tarih</th><th>Satış</th><th>Müşteri</th><th>Telefon</th><th class="num">Adet</th><th>${WebDil.t('Dayanak')}</th></tr></thead><tbody>
        ${r.satislar.length
    ? r.satislar.map((s) => `<tr><td>${UI.tarih(s.tarih)}</td><td>#${s.satis_id}</td><td>${UI.esc(s.musteri_adi || 'Perakende (kayıtsız)')}</td><td>${UI.esc(s.telefon || '-')}</td><td class="num">${s.adet}</td>
          <td>${WebDil.t(s.okutuldu ? 'Karekod okutuldu' : 'Stok kaydı')}</td></tr>`).join('')
    : '<tr><td colspan="6" class="empty-state">Bu şubede bu partiden satış yok</td></tr>'}
      </tbody></table></div>`;
  }

  async function geriCagirmaCiz(kutu, subeId, kaydedilen = null) {
    const gecmis = await Api.get('/api/kalite/geri-cagirmalar');
    kutu.innerHTML = `
      <div class="card">
        <h3>Parti Sorgula</h3>
        <form id="gc-form" class="form-grid">
          <div><label>Ürün</label>${window.UrunSecici.html({ name: 'ilac_id' })}</div>
          <div><label for="gc-parti">Parti / Lot No</label><input id="gc-parti" name="parti_no" required placeholder="örn. LOT2026A" /></div>
          <div class="form-actions"><button type="submit">Sorgula</button></div>
        </form>
        <p class="form-ipucu">Bakanlık veya üretici bir partiyi geri çağırdığında: bu partiden kime satış yapıldığını ve stokta ne kaldığını görün, kaydı oluşturup kalan stoğu satıştan çekin. Kayıt açık kaldıkça bu parti bu şubede satılamaz.</p>
        <div id="gc-sonuc"></div>
      </div>
      <div class="card">
        <h3>Geri Çağırma Kayıtları</h3>
        <p class="form-ipucu">${WebDil.t('Açık kaydın partisi bu şubede satılamaz ve onaysız stoğa alınmaz. İade, imha ve depoya iade yapılabilir. Kapatınca ya da iptal edince parti yeniden satılır.')}</p>
        ${gecmis.some((g) => g.gozden_gecirilecek) ? `<div role="status" class="gc-eski"><p><span class="badge warn">${WebDil.t('Kontrol edin')}</span> ${WebDil.t('Eski geri çağırma kayıtları da artık satışı durduruyor. Stokta kutusu olanlar:')}</p>
          <ul>${gecmis.filter((g) => g.gozden_gecirilecek).map((g) => `<li>${UI.esc(g.ilac_adi)} · ${UI.esc(g.parti_no)}</li>`).join('')}</ul>
          <p>${WebDil.t('İşi biten kaydı aşağıdan kapatın. Açık kalacaksa bildirimi kaldırın.')} <button type="button" class="secondary" id="gc-goruldu">${WebDil.t('Gördüm, açık kalsın')}</button></p></div>` : ''}
        <div class="tablo-kaydir"><table class="gc-kayitlar"><thead><tr><th>Tarih</th><th>Ürün</th><th>Parti</th><th class="num">Etkilenen Satış</th><th class="num">Stoktan Çekilen</th><th>Kaydeden</th><th>Açıklama</th><th>Durum</th><th></th></tr></thead><tbody>
        ${
          gecmis.length
            ? gecmis
                .map(
                  (g) => `<tr><td>${UI.tarih(g.tarih)}</td><td>${UI.esc(g.ilac_adi)}</td><td>${UI.esc(g.parti_no)}</td><td class="num">${g.etkilenen_satis}</td>
                    <td class="num">${g.stoktan_cekilen}</td><td>${UI.esc(g.kullanici_adi || '-')}</td><td>${UI.esc(g.aciklama || '')}</td>
                    <td><span class="badge ${GC_DURUM[g.durum][0]}">${WebDil.t(GC_DURUM[g.durum][1])}</span>${g.kapanis_tarihi ? `<br><small>${UI.tarih(g.kapanis_tarihi)} · ${UI.esc(g.kapatan || '-')}: ${UI.esc(g.kapanis_nedeni || '')}</small>` : ''}</td>
                    <td class="actions-col"><button type="button" class="secondary" data-gc-ayrinti="${g.id}">${WebDil.t('Ayrıntı')}</button>
                      ${g.durum === 'acik' ? `<button type="button" class="secondary" data-gc-kapat="${g.id}" data-durum="kapandi">${WebDil.t('Kapat')}</button>
                        <button type="button" class="danger" data-gc-kapat="${g.id}" data-durum="iptal">${WebDil.t('İptal et')}</button>` : ''}</td></tr>`
                )
                .join('')
            : '<tr><td colspan="9" class="empty-state">Kayıt yok</td></tr>'
        }</tbody></table></div>
      </div>`;

    window.UrunSecici.kur(kutu);
    const sonucKutusu = kutu.querySelector('#gc-sonuc');
    if (kaydedilen) {
      sonucKutusu.innerHTML = `<p role="status"><span class="badge danger">${WebDil.t('Açık')}</span> <b>${UI.esc(kaydedilen.ilac_adi)}</b> · ${UI.esc(kaydedilen.parti_no)}</p>${partiDurumuHtml(kaydedilen)}`;
    }
    kutu.querySelector('#gc-goruldu')?.addEventListener('click', UI.kilitli(async () => {
      try {
        await Api.post('/api/kalite/geri-cagirmalar/gozden-gecir', {});
        await geriCagirmaCiz(kutu, subeId);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    kutu.querySelectorAll('[data-gc-ayrinti]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
      const g = gecmis.find((x) => x.id === Number(b.dataset.gcAyrinti));
      try {
        const r = await Api.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${g.ilac_id}&parti_no=${encodeURIComponent(g.parti_no)}`);
        const m = UI.openModal(`<h3 class="modal-genis">${UI.esc(g.ilac_adi)} · ${UI.esc(g.parti_no)}</h3>${partiDurumuHtml(r)}
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button></div>`);
        m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    })));
    kutu.querySelectorAll('[data-gc-kapat]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
      const { durum } = b.dataset;
      const neden = await UI.sor(WebDil.t(durum === 'iptal' ? 'Bu kayıt neden iptal ediliyor? Parti yeniden satılabilir olur.' : 'Geri çağırma nasıl sonuçlandı? Parti yeniden satılabilir olur.'));
      if (neden === null) return;
      try {
        const g = await Api.post(`/api/kalite/geri-cagirmalar/${b.dataset.gcKapat}/kapat`, { durum, neden });
        UI.toast(WebDil.t(g.hala_acik ? 'Kayıt kapatıldı. Aynı parti için başka açık kayıt var; parti hâlâ satılamaz.' : 'Kayıt kapatıldı; parti yeniden satılabilir.'), g.hala_acik ? 'warning' : 'success');
        await geriCagirmaCiz(kutu, subeId);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    })));
    kutu.querySelector('#gc-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const ilacId = Number(e.target.ilac_id.value);
      const partiNo = e.target.parti_no.value.trim();
      const sonucDiv = kutu.querySelector('#gc-sonuc');
      try {
        const r = await Api.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${ilacId}&parti_no=${encodeURIComponent(partiNo)}`);
        const kayitsiz = !r.partiler.length && !r.satislar.length;
        // Satıştan çekme yalnız bu şubenin stoğuna uygulanır
        const stokta = r.partiler.filter((p) => p.sube_id === subeId).reduce((t, p) => t + p.miktar, 0);
        sonucDiv.innerHTML = `
          ${r.acik ? `<p role="status"><span class="badge danger">${WebDil.t('Açık')}</span> ${WebDil.t('Bu parti zaten geri çağrılmış.')}</p>` : ''}
          ${kayitsiz ? `<p role="status"><span class="badge warn">${WebDil.t('Kayıtlı değil')}</span> ${WebDil.t('Bu ürün için bu parti numarası kayıtlı değil. Numarayı kontrol edin; yine de kaydederseniz parti sonradan gelirse uyarılırsınız.')}</p>` : partiDurumuHtml(r)}
          <div class="form-grid" style="margin-top:12px">
            <div><label for="gc-aciklama">Açıklama</label><input id="gc-aciklama" placeholder="örn. TİTCK duyurusu 2026/14" /></div>
            <div class="span-2"><label><input type="checkbox" id="gc-cek" style="width:auto" ${stokta ? 'checked' : ''} /> Stoktaki ${stokta} kutuyu satıştan çek</label></div>
            <div class="form-actions"><button type="button" class="danger" id="gc-kaydet">Geri Çağırmayı Kaydet</button></div>
          </div>`;
        sonucDiv.querySelector('#gc-kaydet').addEventListener('click', UI.kilitli(async () => {
          try {
            const g = await Api.post('/api/kalite/geri-cagirmalar', {
              ilac_id: ilacId,
              parti_no: partiNo,
              aciklama: sonucDiv.querySelector('#gc-aciklama').value || null,
              stoktan_cek: sonucDiv.querySelector('#gc-cek').checked,
              kayitsiz_onay: kayitsiz || undefined
            });
            UI.toast(`Geri çağırma kaydedildi; ${g.stoktan_cekilen} kutu stoktan çekildi`, 'success');
            await geriCagirmaCiz(kutu, subeId, g);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  async function imhaCiz(kutu, offset = 0) {
    const [adaylar, gecmis] = await Promise.all([Api.get('/api/kalite/imha-adaylari?limit=100&offset=' + offset), Api.get('/api/kalite/imhalar')]);
    kutu.innerHTML = `
      <div class="card">
        <h3>İmha Edilecek Ürünler</h3>
        <p class="form-ipucu">Geri çağrılan ve SKT'si geçmiş veya 30 gün içinde geçecek partiler. İmha edilecekleri seçip adet girin; stok düşülür ve tutanak oluşturulur.</p>
        <table><thead><tr><th></th><th>Ürün</th><th>Parti</th><th>SKT</th><th class="num">Stokta</th><th class="num">İmha Adedi</th></tr></thead><tbody>
        ${
          adaylar.length
            ? adaylar
                .map(
                  (a) => `<tr><td><input type="checkbox" class="imha-sec" data-parti="${a.parti_id}" style="width:auto" ${a.skt_gecmis ? 'checked' : ''} aria-label="${UI.esc(a.ilac_adi)} ${WebDil.t('seç')}" /></td>
                    <td>${UI.esc(a.ilac_adi)}</td><td>${UI.esc(a.parti_no || '-')}</td>
                    <td>${UI.tarih(a.skt)} ${a.geri_cagirma ? `<span class="badge danger">${WebDil.t('Geri çağrıldı')}</span>` : a.skt_gecmis ? '<span class="badge danger">Geçti</span>' : '<span class="badge warn">Yaklaşıyor</span>'}</td>
                    <td class="num">${a.miktar}</td>
                    <td class="num"><input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" class="imha-adet" data-parti="${a.parti_id}" min="1" max="${a.miktar}" value="${a.miktar}" style="width:80px" aria-label="${UI.esc(a.ilac_adi)} ${WebDil.t('İmha adedi')}" /></td></tr>`
                )
                .join('')
            : '<tr><td colspan="6" class="empty-state">İmha adayı ürün yok</td></tr>'
        }</tbody></table>
        ${
          adaylar.length
            ? `<form id="imha-form" class="form-grid" style="margin-top:12px">
                <div><label for="imha-yontem">Yöntem</label><select id="imha-yontem" name="yontem">${Object.entries(YONTEMLER).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
                <div><label for="imha-tanik">Tanık</label><input id="imha-tanik" name="tanik" placeholder="Ad soyad" /></div>
                <div><label for="imha-aciklama">Açıklama</label><input id="imha-aciklama" name="aciklama" placeholder="örn. firma tutanak no" /></div>
                <div class="form-actions"><button type="submit" class="danger">İmha Kaydı Oluştur</button></div>
              </form>`
            : ''
        }
      </div>
      <div class="card">
        <h3>İmha Tutanakları</h3>
        <table><thead><tr><th>No</th><th>Tarih</th><th>Yöntem</th><th>Tanık</th><th class="num">Kalem</th><th class="num">Adet</th><th class="num">Maliyet</th><th></th></tr></thead><tbody>
        ${
          gecmis.length
            ? gecmis
                .map(
                  (g) => `<tr><td>#${g.id}</td><td>${UI.tarih(g.tarih)}</td><td>${YONTEMLER[g.yontem] || g.yontem}${StokCikisiGeriAl.bilgi(g)}</td><td>${UI.esc(g.tanik || '-')}</td>
                    <td class="num">${g.kalem_sayisi}</td><td class="num">${g.toplam_adet}</td><td class="num">${UI.tl(g.toplam_maliyet)}</td>
                    <td class="actions-col"><a class="hap-link" href="/api/kalite/imhalar/${g.id}/tutanak?format=pdf" target="_blank" rel="noopener">PDF ${Ikon.svg('ok')}</a> ${StokCikisiGeriAl.dugme('imha', g)}</td></tr>`
                )
                .join('')
            : '<tr><td colspan="8" class="empty-state">Henüz imha kaydı yok</td></tr>'
        }</tbody></table>
      </div>`;

    kutu.insertAdjacentHTML('beforeend', `<div class="toolbar"><button class="secondary" id="imha-once" ${offset ? '' : 'disabled'}>Önceki adaylar</button><button class="secondary" id="imha-sonra" ${adaylar.length === 100 ? '' : 'disabled'}>Sonraki adaylar</button></div>`);
    const ac = (sayfa) => imhaCiz(kutu, sayfa).catch(err => UI.toast(err.message, 'error'));
    kutu.querySelector('#imha-once').onclick = () => ac(offset - 100);
    kutu.querySelector('#imha-sonra').onclick = () => ac(offset + 100);
    kutu.querySelectorAll('[data-geri-al]').forEach((b) => b.addEventListener('click', UI.kilitli(() => StokCikisiGeriAl.ac('imha', Number(b.dataset.kayit), () => imhaCiz(kutu, offset)))));
    const form = kutu.querySelector('#imha-form');
    if (!form) return;
    form.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      if (SayiAlani.engel(kutu)) return;
      const kalemler = [...kutu.querySelectorAll('.imha-sec:checked')].map((c) => ({
        parti_id: Number(c.dataset.parti),
        adet: Number(kutu.querySelector(`.imha-adet[data-parti="${c.dataset.parti}"]`).value)
      }));
      if (!kalemler.length) return UI.toast('İmha edilecek en az bir parti seçin', 'error');
      const mesaj = WebDil.t('{adet} kalem imha edilecek ve stoktan düşülecek. Emin misiniz?', { adet: kalemler.length });
      if (!(await UI.onay(mesaj, { tehlikeli: true }))) return;
      try {
        const im = await Api.post('/api/kalite/imhalar', { kalemler, yontem: form.yontem.value, tanik: form.tanik.value || null, aciklama: form.aciklama.value || null });
        UI.toast(`İmha tutanağı #${im.id} oluşturuldu`, 'success');
        imhaCiz(kutu);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const view = {
    async render(container, { user, sorgu }) {
      const yonetici = user.rol === 'admin' || user.rol === 'eczaci';
      const sekmeler = [{ k: 'sicaklik', ad: 'Soğuk Zincir' }, ...(yonetici ? [{ k: 'geri', ad: 'Geri Çağırma' }, { k: 'imha', ad: 'İmha Tutanağı' }] : [])];
      let aktif = sekmeler.some((s) => s.k === sorgu?.get('sekme')) ? sorgu.get('sekme') : 'sicaklik';
      const ciz = async () => {
        container.innerHTML = sekmeCubugu(sekmeler, aktif) + '<div id="kalite-icerik"><div class="empty-state">Yükleniyor...</div></div>';
        SayfaIsleri.ustEylem?.(container);
        container.querySelectorAll('[data-sekme]').forEach((b) =>
          b.addEventListener('click', () => {
            aktif = b.dataset.sekme;
            ciz();
          })
        );
        const kutu = container.querySelector('#kalite-icerik');
        try {
          if (aktif === 'sicaklik') await sicaklikCiz(kutu, yonetici);
          else if (aktif === 'geri') await geriCagirmaCiz(kutu, user.sube_id);
          else await imhaCiz(kutu);
        } catch (err) {
          kutu.innerHTML = `<div class="empty-state hata">Hata: ${UI.esc(err.message)}</div>`;
        }
      };
      await ciz();
    }
  };

  window.Views = window.Views || {};
  window.Views.kalite = view;
})();
