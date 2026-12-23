(function () {
  // Banka mutabakati: ekstre (CSV/TXT) yukle, programdaki kayitlarla eslestir, karsiligi olmayani acikla
  const DURUM = { bekliyor: ['Bekliyor', 'warn'], eslesti: ['Eşleşti', 'ok'], aciklandi: ['Açıklandı', 'muted'] };

  // Bankalar ekstreyi cogunlukla Windows-1254 (Turkce) ile verir; UTF-8 bozuk cikarsa onunla okunur
  async function dosyaMetni(dosya) {
    const tampon = await dosya.arrayBuffer();
    const utf8 = new TextDecoder('utf-8').decode(tampon);
    if (!utf8.includes('�')) return utf8;
    try {
      return new TextDecoder('windows-1254').decode(tampon);
    } catch {
      return utf8;
    }
  }

  const view = {
    async render(container, ctx) {
      const admin = ctx && ctx.user && ctx.user.rol === 'admin';
      let hesaplar = await Api.get('/api/banka/hesaplar');
      let seciliHesap = hesaplar[0] ? hesaplar[0].id : null;
      let durumFiltre = 'bekliyor';

      container.innerHTML = `
        <div class="card">
          <div class="kart-bas"><h3>Banka hesabı</h3><button type="button" class="secondary" id="bm-yeni-hesap">+ Hesap ekle</button></div>
          <div class="form-grid">
            <div><label for="bm-hesap">Hesap</label><select id="bm-hesap"></select></div>
            <div><label for="bm-dosya">Ekstre dosyası (CSV / TXT)</label><input id="bm-dosya" type="file" accept=".csv,.txt,text/csv,text/plain" /></div>
            <div style="align-self:end;display:flex;gap:6px"><button type="button" id="bm-yukle">Yükle</button><button type="button" class="secondary" id="bm-otomatik">Otomatik eşleştir</button></div>
          </div>
          <p class="form-ipucu">İnternet bankacılığından hesap hareketlerini CSV (Excel'de "CSV olarak kaydet") ya da TXT olarak indirin. Dosyada "Tarih" ve "Tutar" (ya da "Borç" ve "Alacak") sütunları olmalı. Aynı dosyayı tekrar yüklemek kayıtları çoğaltmaz. Yüklemeden sonra tutarı ve tarihi tek bir kayıtla tutan hareketler kendiliğinden eşleşir.</p>
          <div id="bm-sonuc" class="form-ipucu" aria-live="polite"></div>
        </div>
        <div class="card">
          <div class="kart-bas"><h3>Hareketler</h3><span class="form-ipucu" id="bm-ozet"></span></div>
          <div id="bm-sekmeler" style="display:flex;gap:6px;margin-bottom:8px">
            <button type="button" class="secondary" data-durum="bekliyor">Bekleyen</button>
            <button type="button" class="secondary" data-durum="eslesti">Eşleşen</button>
            <button type="button" class="secondary" data-durum="aciklandi">Açıklanan</button>
            <button type="button" class="secondary" data-durum="">Tümü</button>
          </div>
          <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Açıklama</th><th class="num">Tutar</th><th>Durum</th><th>Karşılığı</th><th></th></tr></thead><tbody id="bm-liste"></tbody></table></div>
        </div>`;

      const hesapSecimiCiz = () => {
        const sel = container.querySelector('#bm-hesap');
        sel.innerHTML = hesaplar.length
          ? hesaplar.map((h) => `<option value="${h.id}" ${h.id === seciliHesap ? 'selected' : ''}>${UI.esc(h.ad)}${h.bekleyen ? ` (${h.bekleyen} bekleyen)` : ''}</option>`).join('')
          : '<option value="">Önce hesap ekleyin</option>';
      };

      const listeYukle = async () => {
        const tbody = container.querySelector('#bm-liste');
        container.querySelectorAll('#bm-sekmeler [data-durum]').forEach((b) => b.classList.toggle('active', b.dataset.durum === durumFiltre));
        if (!seciliHesap) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Banka hesabı ekleyip ekstre yükleyin</td></tr>';
          container.querySelector('#bm-ozet').textContent = '';
          return;
        }
        const d = await Api.get(`/api/banka/hesaplar/${seciliHesap}/hareketler${durumFiltre ? `?durum=${durumFiltre}` : ''}`);
        const o = d.ozet;
        container.querySelector('#bm-ozet').textContent = `${o.adet} hareket · bekleyen ${o.bekleyen} (giriş ${UI.tl(o.bekleyen_giris)}, çıkış ${UI.tl(o.bekleyen_cikis)})${o.son_bakiye != null ? ` · ekstre bakiyesi ${UI.tl(o.son_bakiye)} (${UI.tarih(o.son_bakiye_tarihi)})` : ''}`;
        tbody.innerHTML = d.hareketler.length
          ? d.hareketler
              .map((h) => {
                const [ad, sinif] = DURUM[h.durum];
                return `<tr>
                  <td>${UI.tarih(h.tarih)}</td><td>${UI.esc(h.aciklama || '-')}${h.referans ? `<div class="form-ipucu">${UI.esc(h.referans)}</div>` : ''}</td>
                  <td class="num" style="color:${h.tutar < 0 ? 'var(--danger)' : 'var(--success)'}">${UI.tl(h.tutar)}</td>
                  <td><span class="badge ${sinif}">${ad}</span></td>
                  <td>${UI.esc(h.eslesme_notu || '')}</td>
                  <td style="white-space:nowrap">${
                    h.durum === 'bekliyor'
                      ? `<button type="button" data-eslestir="${h.id}">Eşleştir</button>${h.tutar > 0 && Views.sgkOdeme ? ` <button type="button" class="secondary" data-sgk="${h.id}">SGK ödemesi</button>` : ''} <button type="button" class="secondary" data-acikla="${h.id}">Açıkla</button>${admin ? ` <button type="button" class="secondary" data-sil="${h.id}">Sil</button>` : ''}`
                      : `<button type="button" class="secondary" data-geri="${h.id}">Geri al</button>`
                  }</td>
                </tr>`;
              })
              .join('')
          : `<tr><td colspan="6" class="empty-state">${durumFiltre === 'bekliyor' ? 'Bekleyen hareket yok' : 'Hareket yok'}</td></tr>`;
      };

      const hesaplariYenile = async () => {
        hesaplar = await Api.get('/api/banka/hesaplar');
        hesapSecimiCiz();
      };

      const eslestirAc = async (id) => {
        const adaylar = await Api.get(`/api/banka/hareketler/${id}/adaylar`);
        const m = UI.openModal(`<h3>Karşılık seç</h3>
          ${
            adaylar.length
              ? `<div class="tablo-kaydir"><table><thead><tr><th>Tür</th><th>Tarih</th><th>Kayıt</th><th class="num">Tutar</th><th class="num">Fark</th><th></th></tr></thead><tbody>
                ${adaylar.map((a, i) => `<tr><td>${UI.esc(a.tip_adi)}</td><td>${UI.tarih(a.tarih)}</td><td>${UI.esc(a.aciklama || '')}</td><td class="num">${UI.tl(a.tutar)}</td><td class="num">${a.kesin ? '—' : UI.tl(a.fark)}</td><td><button type="button" data-aday="${i}">Seç</button></td></tr>`).join('')}
              </tbody></table></div>`
              : '<p class="empty-state">Tutarı ve tarihi (±5 gün) tutan kayıt bulunamadı. Programda kaydı yoksa önce ekleyin (gider, tedarikçi ödemesi…) ya da "Açıkla" ile kapatın.</p>'
          }
          <p class="form-ipucu">POS günü, bankanın komisyon kesip yatırdığı tutarla (%5'e kadar düşük) de önerilir; fark notta yazar.</p>
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button></div>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.onclick = UI.kilitli(async (e) => {
          const b = e.target.closest('[data-aday]');
          if (!b) return;
          const a = adaylar[Number(b.dataset.aday)];
          try {
            await Api.post(`/api/banka/hareketler/${id}/eslestir`, { tip: a.tip, ref: a.ref });
            UI.closeModal(m);
            UI.toast('Eşleştirildi', 'success');
            await hesaplariYenile();
            await listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      const aciklaAc = (id) => {
        const m = UI.openModal(`<h3>Açıklama yaz</h3>
          <form id="bm-acikla-form"><label for="bm-not">Açıklama</label><input id="bm-not" name="not" maxlength="200" required placeholder="Ör. banka masrafı, faiz, ortak çekimi" />
          <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Kaydet</button></div></form>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          try {
            await Api.post(`/api/banka/hareketler/${id}/acikla`, { not: e.target.not.value });
            UI.closeModal(m);
            await hesaplariYenile();
            await listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      };

      container.querySelector('#bm-liste').onclick = UI.kilitli(async (e) => {
        const es = e.target.closest('[data-eslestir]');
        if (es) return eslestirAc(Number(es.dataset.eslestir));
        const ac = e.target.closest('[data-acikla]');
        if (ac) return aciklaAc(Number(ac.dataset.acikla));
        const sgk = e.target.closest('[data-sgk]');
        if (sgk) return Views.sgkOdeme.odemeAc({ hareketId: Number(sgk.dataset.sgk), kaydedildi: async () => { await hesaplariYenile(); await listeYukle(); } });
        const geri = e.target.closest('[data-geri]');
        const sil = e.target.closest('[data-sil]');
        try {
          if (geri) await Api.post(`/api/banka/hareketler/${geri.dataset.geri}/geri-al`, {});
          else if (sil) {
            if (!(await UI.confirmSil('Hareket silinsin mi? Ekstreyi yeniden yüklerseniz geri gelir.'))) return;
            await Api.del(`/api/banka/hareketler/${sil.dataset.sil}`);
          } else return;
          await hesaplariYenile();
          await listeYukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      container.querySelector('#bm-sekmeler').onclick = (e) => {
        const b = e.target.closest('[data-durum]');
        if (!b) return;
        durumFiltre = b.dataset.durum;
        listeYukle();
      };
      container.querySelector('#bm-hesap').onchange = (e) => {
        seciliHesap = Number(e.target.value) || null;
        listeYukle();
      };
      container.querySelector('#bm-yeni-hesap').onclick = UI.kilitli(() => {
        const m = UI.openModal(`<h3>Banka hesabı ekle</h3>
          <form id="bm-hesap-form" class="form-grid">
            <div><label for="bm-h-ad">Hesap adı</label><input id="bm-h-ad" name="ad" maxlength="80" required placeholder="Ör. Ziraat vadesiz" /></div>
            <div><label for="bm-h-iban">IBAN (isteğe bağlı)</label><input id="bm-h-iban" name="iban" maxlength="34" /></div>
            <div class="modal-actions" style="grid-column:1/-1"><button type="button" class="secondary" data-action="kapat">Vazgeç</button><button type="submit">Ekle</button></div>
          </form>`);
        m.querySelector('[data-action=kapat]').onclick = () => UI.closeModal(m);
        m.querySelector('form').onsubmit = UI.kilitli(async (e) => {
          e.preventDefault();
          try {
            const h = await Api.post('/api/banka/hesaplar', { ad: e.target.ad.value, iban: e.target.iban.value });
            seciliHesap = h.id;
            UI.closeModal(m);
            await hesaplariYenile();
            await listeYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        });
      });
      container.querySelector('#bm-yukle').onclick = UI.kilitli(async () => {
        const dosya = container.querySelector('#bm-dosya').files[0];
        if (!seciliHesap) return UI.toast('Önce banka hesabı ekleyin', 'error');
        if (!dosya) return UI.toast('Ekstre dosyası seçin', 'error');
        try {
          const r = await Api.post(`/api/banka/hesaplar/${seciliHesap}/ekstre`, { icerik: await dosyaMetni(dosya) });
          container.querySelector('#bm-sonuc').textContent = `${r.okunan} satır okundu: ${r.eklenen} yeni, ${r.mevcut} zaten vardı${r.atlanan ? `, ${r.atlanan} satır atlandı (tarih ya da tutar okunamadı)` : ''}; ${r.otomatik_eslesen} hareket kendiliğinden eşleşti.`;
          container.querySelector('#bm-dosya').value = '';
          durumFiltre = 'bekliyor';
          await hesaplariYenile();
          await listeYukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });
      container.querySelector('#bm-otomatik').onclick = UI.kilitli(async () => {
        if (!seciliHesap) return;
        try {
          const r = await Api.post(`/api/banka/hesaplar/${seciliHesap}/otomatik`, {});
          UI.toast(`${r.eslesen} hareket eşleşti`, 'success');
          await hesaplariYenile();
          await listeYukle();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      hesapSecimiCiz();
      await listeYukle();
    }
  };
  window.Views = window.Views || {};
  window.Views.bankaMutabakati = view;
})();
