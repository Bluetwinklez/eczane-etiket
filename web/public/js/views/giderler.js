/* global SayfaIsleri, module */
(function () {
  let liste = [];
  let ayrintiliKategoriler = [
    { kod: 'elektrik', ad: 'Elektrik', kategori: 'fatura', onerilen_tip: 'degisken' },
    { kod: 'su', ad: 'Su', kategori: 'fatura', onerilen_tip: 'degisken' },
    { kod: 'dogalgaz', ad: 'Doğalgaz', kategori: 'fatura', onerilen_tip: 'degisken' },
    { kod: 'internet', ad: 'İnternet', kategori: 'fatura', onerilen_tip: 'sabit' },
    { kod: 'telefon', ad: 'Telefon', kategori: 'fatura', onerilen_tip: 'sabit' },
    { kod: 'kira', ad: 'Kira', kategori: 'kira', onerilen_tip: 'sabit' },
    { kod: 'kirtasiye', ad: 'Kırtasiye', kategori: 'diger', onerilen_tip: 'degisken' },
    { kod: 'temizlik', ad: 'Temizlik', kategori: 'diger', onerilen_tip: 'degisken' },
    { kod: 'yazilim', ad: 'Yazılım', kategori: 'diger', onerilen_tip: 'sabit' },
    { kod: 'teknik_servis', ad: 'Teknik servis', kategori: 'diger', onerilen_tip: 'degisken' },
    { kod: 'kargo', ad: 'Kargo', kategori: 'diger', onerilen_tip: 'degisken' },
    { kod: 'sarf_malzemeleri', ad: 'Sarf malzemeleri', kategori: 'diger', onerilen_tip: 'degisken' },
    { kod: 'bakim_onarim', ad: 'Bakım ve onarım', kategori: 'diger', onerilen_tip: 'degisken' },
    { kod: 'diger', ad: 'Diğer', kategori: 'diger', onerilen_tip: null }
  ];

  const KATEGORI_ETIKET = {
    kira: 'Kira',
    fatura: 'Fatura',
    maas: 'Maaş',
    vergi: 'Vergi',
    tedarik: 'Tedarik',
    diger: 'Diğer'
  };

  const GIDER_TIP_ETIKET = {
    sabit: 'Sabit',
    degisken: 'Değişken'
  };

  function altKategoriAdi(kod) {
    if (!kod) return '';
    return ayrintiliKategoriler.find((k) => k.kod === kod)?.ad || KATEGORI_ETIKET[kod] || kod;
  }

  function kaynakRozeti(g) {
    if (g.kaynak_fatura_id) {
      return `<a class="badge ok" href="#faturalar?fatura=${Number(g.kaynak_fatura_id)}" title="Kaynak faturayı aç">Fatura #${Number(g.kaynak_fatura_id)}</a>`;
    }
    if (g.kaynak_ref?.startsWith('banka:')) {
      return '<span class="badge muted" title="Banka mutabakatında hareketten oluşturuldu">Banka hareketi</span>';
    }
    if (g.kaynak_ref) {
      return '<span class="badge muted" title="Belge numarasıyla tekil kayıt">Belge bağlı</span>';
    }
    return '<span class="form-ipucu">Elle</span>';
  }

  function formHtml(g) {
    const x = g || {};
    const faturayaBagli = Boolean(x.kaynak_fatura_id);
    // Faturanın ödemesi faturadan, banka hareketinden gelen gider bankadan izlenir
    const kasadanSorulur = !faturayaBagli && !x.kaynak_ref?.startsWith('banka:');
    return `
      <h3>${g ? 'Gider Düzenle' : 'Yeni Gider'}</h3>
      ${faturayaBagli ? `<p class="form-ipucu">Bu gider <b>Fatura #${Number(x.kaynak_fatura_id)}</b> kaydına bağlıdır; tutar ve tarih yalnızca faturadan değiştirilebilir.</p>` : ''}
      <form id="gider-form">
        <div class="form-grid">
          <div>
            <label for="gider-alt-kat">Ayrıntılı kategori</label>
            <select id="gider-alt-kat" name="alt_kategori">
              <option value="">Seçin…</option>
              ${ayrintiliKategoriler.map((k) => `<option value="${k.kod}" ${x.alt_kategori === k.kod ? 'selected' : ''}>${UI.esc(k.ad)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label for="gider-ana-kat">Ana kategori</label>
            <select id="gider-ana-kat" name="kategori" required>
              ${Object.entries(KATEGORI_ETIKET).map(([v, l]) => `<option value="${v}" ${x.kategori === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          <div>
            <label for="gider-tip">Gider tipi</label>
            <select id="gider-tip" name="gider_tipi">
              <option value="" ${!x.gider_tipi ? 'selected' : ''}>Belirlenmemiş</option>
              <option value="sabit" ${x.gider_tipi === 'sabit' ? 'selected' : ''}>Sabit gider</option>
              <option value="degisken" ${x.gider_tipi === 'degisken' ? 'selected' : ''}>Değişken gider</option>
            </select>
          </div>
          <div><label for="gider-tutar">Tutar (TL)</label><input id="gider-tutar" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0.01" required value="${x.tutar ?? ''}" ${faturayaBagli ? 'disabled' : ''} /></div>
          <div><label for="gider-tarih">Tarih</label><input id="gider-tarih" name="tarih" type="date" required value="${UI.esc(x.tarih || UI.bugun())}" ${faturayaBagli ? 'disabled' : ''} /></div>
        </div>
        ${faturayaBagli ? '' : `
          <div class="form-grid" style="margin-top:8px">
            <div><label for="gider-vkn">Belge VKN (isteğe bağlı)</label><input id="gider-vkn" name="belge_vkn" inputmode="numeric" maxlength="11" placeholder="10-11 haneli VKN" /></div>
            <div><label for="gider-belge-no">Belge no (isteğe bağlı)</label><input id="gider-belge-no" name="belge_no" maxlength="60" placeholder="Tekrar kaydı önlemek için" /></div>
          </div>`}
        <div><label for="gider-aciklama">Açıklama</label><input id="gider-aciklama" name="aciklama" maxlength="500" value="${UI.esc(x.aciklama || '')}" /></div>
        ${kasadanSorulur ? `<div style="margin-top:8px">
          <label><input type="checkbox" name="kasadan" style="width:auto" aria-describedby="gider-kasadan-not" ${x.kasadan ? 'checked' : ''} /> Kasadan ödendi</label>
          <p class="form-ipucu" id="gider-kasadan-not">İşaretliyse aynı tutarda kasa çıkışı da yazılır. Bu ödemeyi Kasa Kapanışı sayfasında elle çıkış olarak girdiyseniz işaretlemeyin; yoksa para kasadan iki kez düşer. Tarihi bugün olmayan gider kasaya yazılmaz.</p>
        </div>` : ''}
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Kaydet</button>
        </div>
      </form>
    `;
  }

  function formuBagla(modal, gider, onKaydedildi) {
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const altSel = modal.querySelector('#gider-alt-kat');
    const anaSel = modal.querySelector('#gider-ana-kat');
    const tipSel = modal.querySelector('#gider-tip');
    altSel?.addEventListener('change', () => {
      const sec = ayrintiliKategoriler.find((k) => k.kod === altSel.value);
      if (sec) {
        if (anaSel) anaSel.value = sec.kategori;
        if (tipSel && !tipSel.value && sec.onerilen_tip) tipSel.value = sec.onerilen_tip;
      }
    });
    const kutu = modal.querySelector('input[name="kasadan"]');
    const tarihAlani = modal.querySelector('#gider-tarih');
    // Yazılmış çıkış varken kutu kapanmaz: tarih değişirse sunucu nedenini söyler
    const kasadanAyarla = () => {
      if (!kutu || gider?.kasadan) return;
      kutu.disabled = tarihAlani.value !== UI.bugun();
      if (kutu.disabled) kutu.checked = false;
    };
    tarihAlani.addEventListener('change', kasadanAyarla);
    kasadanAyarla();
    modal.querySelector('#gider-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const faturayaBagli = Boolean(gider && gider.kaynak_fatura_id);
      const veri = {
        kategori: fd.get('kategori'),
        alt_kategori: fd.get('alt_kategori') || null,
        gider_tipi: fd.get('gider_tipi') || null,
        aciklama: fd.get('aciklama') || null,
        tutar: faturayaBagli ? gider.tutar : Number(fd.get('tutar')),
        tarih: faturayaBagli ? gider.tarih : fd.get('tarih')
      };
      if (kutu) veri.kasadan = kutu.checked;
      if (!faturayaBagli) {
        const vkn = String(fd.get('belge_vkn') || '').trim();
        const belgeNo = String(fd.get('belge_no') || '').trim();
        if (vkn || belgeNo) {
          veri.belge_vkn = vkn;
          veri.belge_no = belgeNo;
        }
      }
      try {
        if (gider) {
          await Api.put(`/api/giderler/${gider.id}`, veri);
          UI.toast('Gider güncellendi', 'success');
        } else {
          await Api.post('/api/giderler', veri);
          UI.toast('Gider eklendi', 'success');
        }
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  function karsilastirmaHtml(ozet) {
    if (!ozet) return '';
    const riskler = ozet.cifte_sayim_riski || [];
    const riskHtml = riskler.length
      ? `<div class="card" id="gider-cifte-risk" style="margin-bottom:12px;border-left:4px solid var(--danger)">
          <b>Çifte sayım riski (${riskler.length})</b>
          <p class="form-ipucu" style="margin:4px 0 0">Aşağıdaki gider kayıtlarına bağlı faturalar mal alışı türünde görünüyor; hem alışta hem giderde sayılmaması için kontrol edin:
          ${riskler.map((r) => `<a href="#faturalar?fatura=${Number(r.fatura_id)}">Fatura ${UI.esc(r.fatura_no || '#' + r.fatura_id)}</a>`).join(', ')}</p>
        </div>`
      : '';
    const katlar = ozet.kategoriler || [];
    if (!katlar.length) return riskHtml;
    const artisSayisi = katlar.filter((k) => k.olagan_disi).length;
    return `${riskHtml}<details class="card" id="gider-kiyas-kart" style="margin-bottom:12px" ${artisSayisi ? 'open' : ''}>
      <summary><b>Aylık kategori karşılaştırması (${UI.esc(ozet.ay)})</b>${artisSayisi ? ` · <span class="badge danger">${artisSayisi} olağan dışı artış</span>` : ''}</summary>
      <div class="table-wrap" style="margin-top:8px">
        <table class="ek-tablo">
          <thead><tr><th>Kategori</th><th class="num">Bu ay</th><th class="num">Önceki 3 ay ort.</th><th class="num">Değişim</th><th>Durum</th></tr></thead>
          <tbody>${katlar.map((k) => `<tr>
            <td data-et="Kategori">${UI.esc(k.ad)}</td>
            <td class="num" data-et="Bu ay">${UI.tl(k.tutar)}</td>
            <td class="num" data-et="Önceki 3 ay ort.">${k.onceki_ortalama == null ? '—' : UI.tl(k.onceki_ortalama)}</td>
            <td class="num" data-et="Değişim">${k.degisim_orani == null ? '—' : `${k.degisim_orani > 0 ? '+' : ''}${UI.yuzde(k.degisim_orani)}`}</td>
            <td data-et="Durum">${k.olagan_disi ? '<span class="badge danger">Olağan dışı artış</span>' : k.karsilastirma ? `<small class="form-ipucu">${UI.esc(k.karsilastirma)}</small>` : '<span class="badge ok">Normal</span>'}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
    </details>`;
  }

  const view = {
    async render(container, ctx) {
      try {
        const kat = await Api.get('/api/giderler/kategoriler');
        if (Array.isArray(kat?.ayrintili) && kat.ayrintili.length) ayrintiliKategoriler = kat.ayrintili;
      } catch {
        /* varsayilan kategori listesi kullanilir */
      }
      container.innerHTML = `
        <div class="toolbar" id="gider-suzgec" style="align-items:flex-end">
          <div><label for="gider-baslangic">Başlangıç</label><input id="gider-baslangic" type="date" value="${UI.bugun().slice(0, 8)}01" /></div>
          <div><label for="gider-bitis">Bitiş</label><input id="gider-bitis" type="date" value="${UI.bugun()}" /></div>
          <button id="gider-filtrele" class="secondary">Filtrele</button>
          <div class="sayfa-ustu-eylem"><button id="yeni-gider-btn">Yeni gider</button></div>
        </div>
        <div class="stat-row" id="gider-ozet"></div>
        <div id="gider-kiyas"></div>
        <div class="card">
          <div class="table-wrap">
            <table class="ek-tablo">
              <thead><tr><th>Tarih</th><th>Kategori</th><th>Tip</th><th>Kaynak</th><th>Açıklama</th><th class="num">Tutar</th><th></th></tr></thead>
              <tbody id="gider-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      const yenile = async () => {
        const baslangic = document.getElementById('gider-baslangic').value;
        const bitis = document.getElementById('gider-bitis').value;
        const params = new URLSearchParams();
        if (baslangic) params.set('baslangic', baslangic);
        if (bitis) params.set('bitis', bitis);
        const ay = (baslangic || bitis || UI.bugun()).slice(0, 7);

        const [yeniListe, ozet] = await Promise.all([
          Api.get('/api/giderler?' + params.toString()),
          Api.get(`/api/giderler/ozet?ay=${encodeURIComponent(ay)}`).catch(() => null)
        ]);
        liste = yeniListe;
        const toplam = liste.reduce((sum, g) => sum + g.tutar, 0);

        document.getElementById('gider-ozet').innerHTML = `
          <div class="stat-tile c-rose"><div class="label">Toplam Gider</div><div class="value">${UI.tl(toplam)}</div></div>
          ${ozet ? `<div class="stat-tile"><div class="label">Sabit (${UI.esc(ozet.ay)})</div><div class="value">${UI.tl(ozet.sabit)}</div></div>
          <div class="stat-tile c-amber"><div class="label">Değişken (${UI.esc(ozet.ay)})</div><div class="value">${UI.tl(ozet.degisken)}</div></div>` : ''}
          <div class="stat-tile"><div class="label">Kayıt Sayısı</div><div class="value">${liste.length}</div></div>
        `;
        document.getElementById('gider-kiyas').innerHTML = karsilastirmaHtml(ozet);

        document.getElementById('gider-tbody').innerHTML = liste.length
          ? liste
              .map(
                (g) => `<tr>
                  <td data-et="Tarih">${UI.tarih(g.tarih)}</td>
                  <td data-et="Kategori"><span class="badge muted">${UI.esc(altKategoriAdi(g.alt_kategori) || KATEGORI_ETIKET[g.kategori] || g.kategori)}</span></td>
                  <td data-et="Tip">${g.gider_tipi ? `<span class="badge ${g.gider_tipi === 'sabit' ? 'ok' : 'warn'}">${GIDER_TIP_ETIKET[g.gider_tipi] || g.gider_tipi}</span>` : '—'}</td>
                  <td data-et="Kaynak">${kaynakRozeti(g)}${g.kasadan ? ' <span class="badge warn">Kasadan ödendi</span>' : ''}</td>
                  <td data-et="Açıklama">${UI.esc(g.aciklama || '-')}</td>
                  <td class="num" data-et="Tutar">${UI.tl(g.tutar)}</td>
                  <td class="actions-col" data-et="">
                    <button class="secondary" data-action="duzenle" data-id="${g.id}">Düzenle</button>
                    <button class="danger" data-action="sil" data-id="${g.id}">Sil</button>
                  </td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="7" class="empty-state">Kayıt bulunamadı</td></tr>';
      };

      document.getElementById('gider-filtrele').addEventListener('click', yenile);
      // Tarih degisince liste kendiliginden yenilenir (Filtrele dugmesi de durur)
      for (const id of ['gider-baslangic', 'gider-bitis']) document.getElementById(id).addEventListener('change', yenile);
      const ustMenu = SayfaIsleri.ustEylem?.(container) || container;
      ustMenu.querySelector('#yeni-gider-btn').addEventListener('click', () => {
        const modal = UI.openModal(formHtml(null));
        formuBagla(modal, null, yenile);
      });

      container.addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const g = liste.find((x) => x.id === id);

        if (btn.dataset.action === 'duzenle') {
          const modal = UI.openModal(formHtml(g));
          formuBagla(modal, g, yenile);
        } else if (btn.dataset.action === 'sil') {
          if (!(await UI.confirmSil(g.kasadan ? 'Bu gider kasadan ödendi. Gider silinince kasa çıkışı da silinir. Silinsin mi?' : 'Bu gider kaydı silinsin mi?'))) return;
          try {
            await Api.del(`/api/giderler/${id}`);
            UI.toast('Gider silindi', 'success');
            yenile();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));

      await yenile();
      // Ana sayfadaki "Gider ekle" kısayolu formu doğrudan açar; adres temizlenir (geri dönünce yeniden açılmaz)
      if (ctx?.sorgu?.get('yeni') && location.hash.startsWith('#giderler')) {
        history.replaceState(null, '', '#giderler');
        document.getElementById('yeni-gider-btn')?.click();
      }
    }
  };

  if (typeof Views !== 'undefined') Views.giderler = Object.assign(view, { KATEGORI_ETIKET });
  if (typeof module === 'object' && module.exports) {
    module.exports = { KATEGORI_ETIKET, GIDER_TIP_ETIKET, altKategoriAdi, kaynakRozeti, karsilastirmaHtml };
  }
})();
