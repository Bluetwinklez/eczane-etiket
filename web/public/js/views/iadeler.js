(function () {
  const ODEME_ETIKETI = { nakit: 'Nakit', kredi_karti: 'Kredi Kartı', sgk: 'SGK', veresiye: 'Veresiye', karma: 'Nakit + Kart' };

  // Iptal yalnizca bugunku satista gorunur; kesin denetim sunucudadir
  const bugunMu = (t) => UI.bugun(new Date(String(t).replace(' ', 'T') + 'Z')) === UI.bugun();

  function iadeYontemiMetni(odemeTipi) {
    if (odemeTipi === 'veresiye') return WebDil.t('Tutar önce müşterinin kalan veresiye borcundan düşülür; borcu aşan kısım kasadan nakit geri verilir.');
    if (odemeTipi === 'kredi_karti') return 'Tutar karta iade edilecek (POS üzerinden iade yapın).';
    if (odemeTipi === 'karma') return 'Bölünmüş ödeme: tutar satıştaki nakit/kart oranıyla iade edilir.';
    if (odemeTipi === 'sgk') return 'SGK satışı: iade tutarı SGK toplamından düşülür.';
    return 'Tutar kasadan nakit olarak ödenecek.';
  }

  // Veresiye iadesi: borçtan düşen ve müşteriye verilecek nakit
  const dagilimMetni = (borctan, nakit) => [
    borctan > 0 && WebDil.t('Müşterinin veresiye borcundan {tutar} düşülür.', { tutar: UI.tl(borctan) }),
    nakit > 0 && WebDil.t('Müşteriye nakit {tutar} geri verin.', { tutar: UI.tl(nakit) })
  ].filter(Boolean).join(' ');

  // Bu iadede çeke (ya da sigortaya) dönecek pay: sunucudaki iadePayi ile aynı birikimli hesap
  function cekPayi(satis, toplam, alan = 'hediye_ceki_tutari') {
    if (!(satis[alan] > 0) || !(satis.toplam_tutar > 0)) return 0;
    const y2 = (n) => Math.round(n * 100) / 100;
    const onceki = (a) => satis.iadeler.reduce((t, i) => t + (i[a] || 0), 0);
    const hedef = Math.min(satis[alan], y2((onceki('toplam_tutar') + toplam) * (satis[alan] / satis.toplam_tutar)));
    return Math.max(0, y2(hedef - onceki(alan)));
  }

  // Bölünmüş ödemede bu iadenin nakit ve kart payı: sunucudaki iadeOdemePaylari ile aynı hesap (toplamı kuruşu kuruşuna eşit)
  function karmaPayi(satis, toplam) {
    const k = (n) => Math.round(n * 100);
    const { nakit, toplam: odenen, onceki_iade: onceki } = satis.karma;
    const cek = cekPayi(satis, toplam);
    const tutar = k(toplam) - k(cek) - Math.min(k(cekPayi(satis, toplam, 'sigorta_tutari')), k(toplam) - k(cek));
    const payi = (kurus) => (odenen ? Math.round(kurus * k(nakit) / k(odenen)) : 0);
    const nakitPay = payi(k(onceki) + tutar) - payi(k(onceki));
    return { nakit: nakitPay / 100, kart: (tutar - nakitPay) / 100 };
  }
  const karmaMetni = ({ nakit, kart }) => [
    nakit > 0 && WebDil.t('Müşteriye nakit {tutar} geri verin.', { tutar: UI.tl(nakit) }),
    kart > 0 && WebDil.t('Karta {tutar} iade edin (POS üzerinden).', { tutar: UI.tl(kart) })
  ].filter(Boolean).join(' ');

  // Hediye çekiyle ödenen pay yeniden hediye çeki ya da nakit verilir. Kullanılamayan çekte hazır seçim yoktur.
  function cekSecimiHtml(cek) {
    const secenek = (deger, metin, secili) => `<label><input type="radio" name="cek_yolu" value="${deger}" style="width:auto"${secili ? ' checked' : ''} required /> ${metin}</label>`;
    const neden = cek.neden && UI.esc(cek.neden === 'iptal'
      ? WebDil.t('{kod} hediye çeki iptal edilmiş.', { kod: cek.kod })
      : WebDil.t('{kod} hediye çekinin süresi {tarih} tarihinde doldu.', { kod: cek.kod, tarih: UI.tarih(cek.son_kullanma) }));
    return `<fieldset id="cek-secimi" hidden style="margin:12px 0">
      <legend>${WebDil.t('Hediye çekiyle ödenen pay nasıl verilsin?')} <b data-cek-tutari></b></legend>
      ${neden ? `<p role="note" style="margin:0 0 6px;color:var(--danger);font-weight:600">${neden}</p>` : ''}
      ${secenek('cek', neden ? WebDil.t('Yeni hediye çeki (son kullanma tarihi olmaz)') : WebDil.t('Hediye çeki ({kod} çekine geri yüklenir)', { kod: UI.esc(cek.kod) }), !neden)}
      ${secenek('nakit', WebDil.t('Nakit (kasadan ödenir)'), false)}
    </fieldset>`;
  }
  function cekTutariYaz(modal, pay) {
    const alan = modal.querySelector('#cek-secimi');
    alan.hidden = !(pay > 0);
    alan.querySelector('[data-cek-tutari]').textContent = UI.tl(pay);
  }
  const cekSonucu = (r) => (r.hediye_ceki_nakit > 0
    ? WebDil.t('Hediye çeki payı olarak müşteriye nakit {tutar} verin.', { tutar: UI.tl(r.hediye_ceki_nakit) })
    : r.yeni_cek
      ? WebDil.t('{tutar} tutarında yeni hediye çeki açıldı: {kod}.', { tutar: UI.tl(r.yeni_cek.tutar), kod: r.yeni_cek.kod }) + ' ' + WebDil.t('Bu çekin son kullanma tarihi yoktur.')
      : `${UI.tl(r.hediye_ceki_tutari)} hediye çekine geri yüklendi.`);

  async function iadeFormuAc(satisId, onTamamlandi) {
    let satis;
    try {
      satis = await Api.get(`/api/iadeler/satis/${satisId}`);
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const iadeEdilebilir = satis.kalemler.filter((k) => k.iade_edilebilir_adet > 0);
    // Karekodu okutularak satilmis kutu stoga donerken karekodu yeniden okutulur
    const karekodlu = iadeEdilebilir.some((k) => k.karekod_adet > 0);
    const yonetici = ['admin', 'eczaci'].includes(CURRENT_USER.rol);
    const satirlar = satis.kalemler
      .map(
        (k) => `<tr>
          <td>${UI.esc(k.ilac_adi)}${k.kampanya_adi ? `<br /><small>${UI.esc(k.kampanya_adi)}</small>` : ''}${k.karekod_adet > 0 && k.iade_edilebilir_adet > 0 ? `<br /><span class="badge warn">Karekodlu: ${k.karekod_adet} kutu</span>` : ''}</td>
          <td class="num">${k.adet}${k.iade_edilen_adet ? ` <small>(${k.iade_edilen_adet} iade)</small>` : ''}</td>
          <td class="num">${UI.tl(Math.max(0, k.satir_iade_tutari - k.iade_edilen_tutar))}</td>
          <td class="num">${
            k.iade_edilebilir_adet > 0
              ? `<input type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" class="iade-adet" data-kalem="${k.id}" min="0" max="${k.iade_edilebilir_adet}" value="0" style="width:80px" />`
              : '<span class="badge muted">Tamamı iade</span>'
          }</td>
        </tr>`
      )
      .join('');

    const modal = UI.openModal(`
      <h3 class="modal-genis">İade — Satış #${satis.id}</h3><p><button type="button" class="secondary" data-satis-belgeleri>${WebDil.t('Belgeler')}</button>${satis.iptal_tarihi || satis.iadeler.length ? '' : ` <button type="button" class="secondary" data-satis-iptal>${WebDil.t('Satışı iptal et')}</button>`}</p>
      ${satis.iptal_tarihi ? `<p role="status"><span class="badge danger">${WebDil.t('İptal')}</span> ${UI.tarih(satis.iptal_tarihi)} · ${UI.esc(satis.iptal_nedeni || '')}</p>` : ''}
      <p class="form-ipucu">${UI.tarih(satis.tarih)} · ${ODEME_ETIKETI[satis.odeme_tipi] || satis.odeme_tipi}${satis.musteri_adi ? ' · ' + UI.esc(satis.musteri_adi) : ''} · Toplam ${UI.tl(satis.toplam_tutar)}</p>
      <div class="tablo-kaydir">
        <table>
          <thead><tr><th>Ürün</th><th class="num">Satılan</th><th class="num">Kalan İade Tutarı</th><th class="num">İade Adedi</th></tr></thead>
          <tbody>${satirlar}</tbody>
        </table>
      </div>
      ${
        iadeEdilebilir.length
          ? `<div class="form-grid" style="margin-top:12px">
              <div><label>İade Nedeni</label><input id="iade-neden" placeholder="örn. Yanlış ürün, hekim değişikliği" /></div>
            </div>
            <label><input type="checkbox" id="iade-stoga" style="width:auto" checked /> Ürün sağlam ve ambalajı açılmamış — stoğa geri al</label>
            ${
              karekodlu
                ? `<div id="iade-karekod-alani" style="margin-top:10px">
                    <label for="iade-karekodlar">Karekodlar (stoğa dönen her karekodlu kutu için bir satır)</label>
                    <textarea id="iade-karekodlar" rows="3" placeholder="Kutunun karekodunu okutun" autocomplete="off" spellcheck="false"></textarea>
                    <p class="form-ipucu">Karekod okutulmazsa kutu sistemde "satılmış" kalır ve yeniden satılamaz.</p>
                    ${yonetici ? '<label><input type="checkbox" id="iade-karekodsuz" style="width:auto" /> Karekod okunmuyor (yırtık / silik) — okutmadan iade et; iade nedenini yazın</label>' : ''}
                  </div>`
                : ''
            }
            <p class="form-ipucu">${iadeYontemiMetni(satis.odeme_tipi)}</p>
            <div class="cart-total"><span>İade Tutarı</span><span id="iade-toplam">0,00 TL</span></div>
            <p id="iade-dagilim" role="status"></p>
            ${satis.hediye_ceki ? cekSecimiHtml(satis.hediye_ceki) : ''}`
          : '<div class="empty-state">Bu satışın iade edilebilir kalemi kalmadı.</div>'
      }
      <div class="modal-actions">
        <button class="secondary" data-action="kapat">Vazgeç</button>
        ${iadeEdilebilir.length ? '<button class="danger" data-action="iade">İadeyi Onayla</button>' : ''}
      </div>
    `);
    modal.querySelector('[data-satis-belgeleri]').addEventListener('click', () => {
      UI.closeModal(modal);
      window.EczamBelgeler.ac('recete', Number(satisId));
    });
    modal.querySelector('[data-satis-iptal]')?.addEventListener('click', () => {
      UI.closeModal(modal);
      satisIptalAc(satis.id, onTamamlandi);
    });

    const kalemler = new Map(satis.kalemler.map((k) => [k.id, k]));
    const kalanKurus = Math.max(0, Math.round(satis.toplam_tutar * 100) -
      satis.kalemler.reduce((toplam, k) => toplam + Math.round(k.iade_edilen_tutar * 100), 0));
    const toplamGuncelle = () => {
      let kurus = 0;
      modal.querySelectorAll('.iade-adet').forEach((inp) => {
        const adet = Number(inp.value);
        const k = kalemler.get(Number(inp.dataset.kalem));
        if (!Number.isInteger(adet) || adet <= 0 || adet > k.iade_edilebilir_adet) return;
        const hedef = Math.round(Math.round(k.satir_iade_tutari * 100) * (adet + k.iade_edilen_adet) / k.adet);
        kurus += Math.max(0, hedef - Math.round(k.iade_edilen_tutar * 100));
      });
      const el = modal.querySelector('#iade-toplam');
      const toplam = Math.min(kalanKurus, kurus);
      if (el) el.textContent = UI.tl(toplam / 100);
      if (el && satis.hediye_ceki) cekTutariYaz(modal, cekPayi(satis, toplam / 100));
      if (el && satis.karma) modal.querySelector('#iade-dagilim').textContent = karmaMetni(karmaPayi(satis, toplam / 100));
      if (el && satis.veresiye_borcu !== undefined) {
        const borctan = Math.min(toplam, Math.round(satis.veresiye_borcu * 100));
        modal.querySelector('#iade-dagilim').textContent = dagilimMetni(borctan / 100, (toplam - borctan) / 100);
      }
    };
    modal.querySelectorAll('.iade-adet').forEach((inp) => inp.addEventListener('input', toplamGuncelle));
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const iadeBtn = modal.querySelector('[data-action="iade"]');
    if (iadeBtn) {
      iadeBtn.addEventListener('click', UI.kilitli(async () => {
        if (SayiAlani.engel(modal)) return;
        const kalemler = [];
        modal.querySelectorAll('.iade-adet').forEach((inp) => {
          const adet = Number(inp.value) || 0;
          if (adet > 0) kalemler.push({ satis_kalem_id: Number(inp.dataset.kalem), adet });
        });
        if (!kalemler.length) {
          UI.toast('İade adedi girin', 'error');
          return;
        }
        const cekAlani = modal.querySelector('#cek-secimi:not([hidden])');
        const cekYolu = cekAlani?.querySelector('input:checked')?.value;
        if (cekAlani && !cekYolu) {
          UI.toast(WebDil.t('Hediye çeki payının nasıl verileceğini seçin'), 'error');
          cekAlani.querySelector('input').focus();
          return;
        }
        try {
          const iade = await Api.post('/api/iadeler', {
            satis_id: satis.id,
            kalemler,
            neden: modal.querySelector('#iade-neden').value || null,
            stoga_geri_al: modal.querySelector('#iade-stoga').checked,
            hediye_ceki_iade: cekYolu,
            ...(karekodlu
              ? {
                  karekodlar: modal.querySelector('#iade-karekodlar').value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
                  karekod_okunmuyor: Boolean(modal.querySelector('#iade-karekodsuz')?.checked) || undefined
                }
              : {})
          });
          const cekP = iade.hediye_ceki_tutari || 0;
          const sigP = iade.sigorta_tutari || 0;
          const kalan = Math.round((iade.toplam_tutar - cekP - sigP) * 100) / 100;
          UI.toast(
            cekP > 0 || sigP > 0
              ? `İade #${iade.id} kaydedildi: ${UI.tl(iade.toplam_tutar)}.${cekP > 0 ? ` ${cekSonucu(iade)}` : ''}${sigP > 0 ? ` ${UI.tl(sigP)} özel sigorta kurum payından düşüldü.` : ''}${kalan > 0 ? (satis.karma ? ` ${karmaMetni({ nakit: iade.nakit_pay, kart: iade.kart_pay })}` : ` Müşteriye ${UI.tl(kalan)} ödeyin.`) : ''}`
              : `İade #${iade.id} kaydedildi: ${UI.tl(iade.toplam_tutar)}${satis.karma ? `. ${karmaMetni({ nakit: iade.nakit_pay, kart: iade.kart_pay })}` : satis.veresiye_borcu === undefined ? '' : `. ${dagilimMetni(Math.round((iade.toplam_tutar - iade.nakit_iade) * 100) / 100, iade.nakit_iade)}`}`,
            'success'
          );
          UI.closeModal(modal);
          UI.kasaUyarisi?.(document.getElementById('iade-kasa-uyari'), iade.kasa_kapali);
          await onTamamlandi();
          await iadeFisiAc(iade.id);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    }
  }

  // Iade fisi: eczane basligiyla yazdirilan bilgi fisi (mali belge degildir)
  async function iadeFisiAc(iadeId) {
    let f;
    try {
      f = await Api.get('/api/iadeler/fis/' + iadeId);
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const satir = (ad, deger) => `<tr><td>${ad}</td><td class="num">${deger}</td></tr>`;
    const modal = UI.openModal(`
      <div class="yazdirilabilir" id="iade-fisi">
        <p style="margin:0"><b>${UI.esc(f.sube_adi || '')}</b><br><small>${UI.esc(f.sube_adres || '')} ${UI.esc(f.sube_telefon || '')}</small></p>
        <h3 style="margin:10px 0 4px">${f.satis_iptali ? 'SATIŞ İPTAL FİŞİ' : 'İADE FİŞİ'}</h3>
        <p style="margin:0 0 8px"><b>Mali belge değildir</b> — bilgi amaçlıdır.</p>
        <p style="margin:0 0 8px">İade no: <b>#${f.id}</b> · ${UI.tarih(f.tarih)}<br>Satış no: <b>#${f.satis_id}</b> · ${UI.tarih(f.satis_tarihi)}${f.musteri_adi ? `<br>Müşteri: ${UI.esc(f.musteri_adi)}` : ''}</p>
        <table>
          <thead><tr><th>Ürün</th><th class="num">Adet</th><th class="num">Tutar</th></tr></thead>
          <tbody>${f.kalemler.map((k) => `<tr><td>${UI.esc(k.ilac_adi)}</td><td class="num">${k.adet}</td><td class="num">${UI.tl(k.tutar)}</td></tr>`).join('')}</tbody>
        </table>
        <div class="cart-total"><span>İade toplamı</span><span>${UI.tl(f.toplam_tutar)}</span></div>
        <table><tbody>
          ${f.hediye_ceki_tutari > 0 ? satir(f.hediye_ceki_nakit > 0 ? WebDil.t('Hediye çeki payı, nakit verilen') : f.yeni_cek ? `${WebDil.t('Yeni hediye çeki')}: <b>${UI.esc(f.yeni_cek.kod)}</b> · ${WebDil.t('Süresiz')}` : 'Hediye çekine geri yüklenen', UI.tl(f.hediye_ceki_tutari)) : ''}
          ${f.sigorta_tutari > 0 ? satir('Özel sigorta kurum payından düşülen', UI.tl(f.sigorta_tutari)) : ''}
          ${f.odeme_tipi === 'veresiye' ? satir(WebDil.t('Veresiye borcundan düşülen'), UI.tl(f.borctan_dusulen)) + (f.nakit_iade > 0 ? satir(WebDil.t('Nakit geri verilen'), UI.tl(f.nakit_iade)) : '') : f.odeme_tipi === 'karma' ? satir(WebDil.t('Nakit geri verilen'), UI.tl(f.nakit_pay)) + satir(WebDil.t('Karta iade edilen'), UI.tl(f.kart_pay)) : satir(`Geri verilen (${UI.esc(ODEME_ETIKETI[f.odeme_tipi] || f.odeme_tipi)})`, UI.tl(f.musteriye_odenen))}
        </tbody></table>
        ${f.neden ? `<p>Neden: ${UI.esc(f.neden)}</p>` : ''}
        <p>İşlemi yapan: ${UI.esc(f.kullanici_adi || '-')}</p>
        <p style="margin-top:28px">Müşteri imzası: ______________________</p>
      </div>
      <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button>${f.yeni_cek ? `<button type="button" class="secondary" data-action="cek-yazdir">${WebDil.t('Yeni hediye çekini yazdır')}</button>` : ''}<button type="button" data-action="yazdir">${WebDil.t('Yazdır')}</button></div>`);
    modal.querySelector('[data-action="cek-yazdir"]')?.addEventListener('click', () => {
      UI.closeModal(modal);
      Views.hediyeCekleri.yazdir({ ...f.yeni_cek, iadeden: 1 });
    });
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
  }

  // Iptalde parayla ilgili yapilacaklar; sunucunun dondurdugu odeme dokumunun tersi
  function geriVerilecekSatirlari(g) {
    const s = [];
    if (g.nakit > 0) s.push(WebDil.t('Müşteriye nakit {tutar} geri verin.', { tutar: UI.tl(g.nakit) }));
    if (g.doviz) {
      s.push(WebDil.t('Müşteriye {doviz} geri verin.', { doviz: `${g.doviz.tutar} ${g.doviz.cins}` }));
      if (g.doviz.para_ustu > 0) s.push(WebDil.t('Para üstü olarak verdiğiniz {tutar} tutarını geri alın.', { tutar: UI.tl(g.doviz.para_ustu) }));
    }
    if (g.kart > 0) s.push(WebDil.t('Karttan çekilen {tutar} için POS cihazında ayrıca iptal ya da iade yapın.', { tutar: UI.tl(g.kart) }));
    if (g.veresiye > 0) s.push(WebDil.t('Müşterinin veresiye borcundan {tutar} düşülür.', { tutar: UI.tl(g.veresiye) }));
    if (g.hediye_ceki > 0) s.push(WebDil.t('Hediye çekine {tutar} geri yüklenir.', { tutar: UI.tl(g.hediye_ceki) }));
    if (g.ozel_sigorta > 0) s.push(WebDil.t('Özel sigorta alacağından {tutar} düşülür.', { tutar: UI.tl(g.ozel_sigorta) }));
    if (g.kazanilan_puan > 0) s.push(WebDil.t('Kazanılan {puan} puan geri alınır.', { puan: g.kazanilan_puan }));
    if (g.kullanilan_puan > 0) s.push(WebDil.t('Kullanılan {puan} puan geri yüklenir.', { puan: g.kullanilan_puan }));
    return s;
  }

  async function satisIptalAc(satisId, onTamamlandi) {
    let d;
    try {
      d = await Api.get('/api/iadeler/iptal/' + satisId);
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const s = d.satis;
    const baslik = `<h3>${WebDil.t('Satışı iptal et')} — #${s.id}</h3>
      <p class="form-ipucu">${UI.tarih(s.tarih)} · ${UI.esc(ODEME_ETIKETI[s.odeme_tipi] || s.odeme_tipi)}${s.musteri_adi ? ' · ' + UI.esc(s.musteri_adi) : ''} · ${UI.tl(s.toplam_tutar)}</p>`;
    if (d.engel) {
      const iadeAlinir = !['iptal_edilmis', 'okc'].includes(d.engel.kod);
      const m = UI.openModal(`${baslik}<p role="alert">${UI.esc(d.engel.mesaj)}</p>
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Kapat')}</button>${iadeAlinir ? `<button type="button" data-action="iadeye">${WebDil.t('İade al')}</button>` : ''}</div>`);
      m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
      m.querySelector('[data-action="iadeye"]')?.addEventListener('click', () => {
        UI.closeModal(m);
        iadeFormuAc(s.id, onTamamlandi);
      });
      return;
    }
    const cekPay = d.hediye_ceki ? d.geri.hediye_ceki : 0;
    const yapilacak = geriVerilecekSatirlari(cekPay > 0 ? { ...d.geri, hediye_ceki: 0 } : d.geri);
    const modal = UI.openModal(`${baslik}
      <p>${d.kalemler.map((k) => `${UI.esc(k.ilac_adi)} x${k.adet}`).join(', ')}</p>
      <p>${WebDil.t('Satışın tamamı geri alınır: ürünler stoğa döner, ödeme ve puan kayıtları tersine çevrilir. Kutuların elinizde olduğunu kontrol edin.')}${d.karekod_adet > 0 ? ' ' + WebDil.t('Satışta okutulan {adet} karekod yeniden satılabilir olur.', { adet: d.karekod_adet }) : ''}</p>
      ${yapilacak.length ? `<ul>${yapilacak.map((x) => `<li>${UI.esc(x)}</li>`).join('')}</ul>` : ''}
      <p id="iptal-uyari"><b>${WebDil.t('Dikkat:')}</b> ${WebDil.t('Bu işlem yalnızca programdaki kaydı iptal eder. Yazarkasadan çıkmış mali fişi, POS çekimini ya da Medula, İTS veya ÜTS’ye gönderilmiş reçete ve bildirimi iptal etmez; bunları kendi cihazında ve ekranında ayrıca yapın.')}${s.okc_fis_no ? ' ' + WebDil.t('Bu satışın yazarkasa fiş no: {no}', { no: UI.esc(s.okc_fis_no) }) : ''}</p>
      <form id="iptal-form">
        ${cekPay > 0 ? cekSecimiHtml(d.hediye_ceki) : ''}
        <label for="iptal-neden">${WebDil.t('İptal nedeni (zorunlu)')}</label>
        <input id="iptal-neden" name="neden" minlength="3" maxlength="500" required aria-describedby="iptal-uyari" autocomplete="off" />
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">${WebDil.t('Vazgeç')}</button>
          <button type="submit" class="danger">${WebDil.t('Satışı iptal et')}</button>
        </div>
      </form>`, { ilkOdak: '#iptal-neden' });
    if (cekPay > 0) cekTutariYaz(modal, cekPay);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('#iptal-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dugme = e.target.querySelector('[type="submit"]');
      if (dugme.disabled) return;
      dugme.disabled = true;
      try {
        const r = await Api.post('/api/iadeler/iptal/' + s.id, { neden: modal.querySelector('#iptal-neden').value.trim(), hediye_ceki_iade: modal.querySelector('#cek-secimi input:checked')?.value });
        UI.closeModal(modal);
        UI.toast(WebDil.t('Satış #{no} iptal edildi', { no: s.id }) + (cekPay > 0 ? `. ${cekSonucu({ hediye_ceki_tutari: cekPay, ...r })}` : ''), 'success');
        await onTamamlandi();
        await iadeFisiAc(r.iade_id);
      } catch (err) {
        dugme.disabled = false;
        UI.toast(err.message, 'error');
      }
    }));
  }

  const view = {
    async render(container) {
      container.innerHTML = `
        <div id="iade-kasa-uyari" hidden></div>
        <div class="card">
          <h3>Fiş Numarası ile İade</h3>
          <form id="iade-ara-form" class="toolbar" style="margin:0">
            <input id="iade-satis-no" type="number" min="1" placeholder="Satış / fiş no" style="max-width:220px" required />
            <button type="submit">İade Başlat</button>
          </form>
        </div>
        <div class="card">
          <h3>Son Satışlar</h3>
          <table>
            <thead><tr><th>No</th><th>Tarih</th><th>Müşteri</th><th>Ödeme</th><th class="num">Tutar</th><th></th></tr></thead>
            <tbody id="son-satislar"></tbody>
          </table>
        </div>
        <div class="card">
          <h3>İade Geçmişi</h3>
          <table>
            <thead><tr><th>İade No</th><th>Tarih</th><th>Satış</th><th>Ürünler</th><th class="num">Tutar</th><th>Stok</th><th>Neden</th><th>Kullanıcı</th><th></th></tr></thead>
            <tbody id="iade-gecmisi"></tbody>
          </table>
        </div>
      `;

      UI.kasaUyarisiYukle?.(container.querySelector('#iade-kasa-uyari'));
      const yenile = async () => {
        const [satislar, iadeler] = await Promise.all([Api.get('/api/satislar'), Api.get('/api/iadeler')]);
        document.getElementById('son-satislar').innerHTML = satislar.length
          ? satislar
              .slice(0, 15)
              .map(
                (s) => `<tr>
                  <td>#${s.id}</td>
                  <td>${UI.tarih(s.tarih)}</td>
                  <td>${UI.esc(s.musteri_adi || '-')}</td>
                  <td>${ODEME_ETIKETI[s.odeme_tipi] || s.odeme_tipi}</td>
                  <td class="num">${UI.tl(s.toplam_tutar)}</td>
                  <td class="actions-col"><button type="button" class="secondary" data-fis-goster="${s.id}">${WebDil.t('Fiş')}</button> ${s.iptal_tarihi
                    ? `<span class="badge danger">${WebDil.t('İptal')}</span> <small>${UI.tarih(s.iptal_tarihi)} · ${UI.esc(s.iptal_eden || '-')} · ${UI.esc(s.iptal_nedeni || '')}</small>`
                    : `<button class="secondary" data-iade-satis="${s.id}">İade</button> ${bugunMu(s.tarih) ? `<button class="secondary" data-iptal-satis="${s.id}">${WebDil.t('İptal et')}</button>` : ''}`}</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="6" class="empty-state">Satış yok</td></tr>';
        document.getElementById('iade-gecmisi').innerHTML = iadeler.length
          ? iadeler
              .map(
                (i) => `<tr>
                  <td>#${i.id}</td>
                  <td>${UI.tarih(i.tarih)}</td>
                  <td>#${i.satis_id}${i.satis_iptali ? ` <span class="badge danger">${WebDil.t('İptal')}</span>` : ''}</td>
                  <td>${UI.esc(i.urunler || '-')}</td>
                  <td class="num">${UI.tl(i.toplam_tutar)}${i.nakit_iade > 0 ? `<br /><small>${WebDil.t('Nakit geri verilen')}: ${UI.tl(i.nakit_iade)}</small>` : ''}${i.hediye_ceki_nakit > 0 ? `<br /><small>${WebDil.t('Hediye çeki payı, nakit verilen')}: ${UI.tl(i.hediye_ceki_nakit)}</small>` : ''}</td>
                  <td>${i.stoga_alindi ? '<span class="badge ok">Stoğa alındı</span>' : '<span class="badge warn">Stoğa alınmadı</span>'}</td>
                  <td>${UI.esc(i.neden || '-')}</td>
                  <td>${UI.esc(i.kullanici_adi || '-')}</td>
                  <td class="actions-col"><button class="secondary" data-iade-fisi="${i.id}">${WebDil.t('Fiş')}</button></td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="9" class="empty-state">Henüz iade yok</td></tr>';
      };

      document.getElementById('iade-ara-form').addEventListener('submit', (e) => {
        e.preventDefault();
        iadeFormuAc(Number(document.getElementById('iade-satis-no').value), yenile);
      });
      container.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-iade-satis]');
        if (btn) return iadeFormuAc(Number(btn.dataset.iadeSatis), yenile);
        const iptal = e.target.closest('button[data-iptal-satis]');
        if (iptal) return satisIptalAc(Number(iptal.dataset.iptalSatis), yenile);
        const fis = e.target.closest('button[data-iade-fisi]');
        if (fis) return iadeFisiAc(Number(fis.dataset.iadeFisi));
      });

      await yenile();
    }
  };

  Views.iadeler = view;
})();
