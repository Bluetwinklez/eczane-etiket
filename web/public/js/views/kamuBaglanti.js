// Medula & ITS baglantisi: ayarlar, gunun Medula recetelerini alma, ITS bildirim kuyrugu
(function () {
  const MOD_ADI = { kapali: 'Kapalı', deneme: 'Deneme (bağlanmadan)', test: 'SGK test sunucusu', canli: 'Canlı' };
  const DURUM = {
    bekliyor: '<span class="badge muted">Bekliyor</span>', gonderildi: '<span class="badge ok">Gönderildi</span>',
    hata: '<span class="badge warn">Hata</span>', reddedildi: '<span class="badge danger">Reddedildi</span>'
  };

  const view = {
    async render(container, ctx) {
      const admin = ctx && ctx.user.rol === 'admin';
      const d = await Api.get('/api/kamu/durum');
      const m = d.medula;
      const i = d.its;
      const secenek = (liste, secili) => liste.map((k) => `<option value="${k}" ${k === secili ? 'selected' : ''}>${MOD_ADI[k]}</option>`).join('');
      // En eski bekleyen bildirim bir gunden eskiyse uyar (ITS bildirimi gecikmemeli)
      const gecikme = i.en_eski_bekleyen ? Math.floor((Date.now() - new Date(i.en_eski_bekleyen.replace(' ', 'T') + 'Z').getTime()) / 86400000) : 0;
      const kimlikNotu = (var_, adlar) => var_
        ? '<span class="badge ok">Kullanıcı adı/şifre ayarlı</span>'
        : `<span class="badge muted">Kullanıcı adı/şifre yok</span> <small>Eczam'ın kurulu olduğu bilgisayarda <b>web</b> klasöründeki <b>.env</b> dosyasına ${adlar} yazın, sonra Eczam'ı yeniden başlatın (örnek dosya: .env.example). Şifre programa ve yedeklere yazılmaz.</small>`;
      container.innerHTML = `
        <div class="card">
          <h3>Medula (SGK) — günün reçeteleri</h3>
          <p class="form-ipucu">Medula'ya girdiğiniz reçeteler (ilaç, adet, tutar, karekod) SGK'nın resmi "Eczane Stok Bilgileri" servisinden alınır. Yalnızca <b>Canlı</b> bağlantıda her reçete satış olarak kaydedilir ve stoktan düşer; deneme ve test sunucusunda yalnızca önizleme gösterilir. Aynı reçete iki kez alınmaz; kasada aynı numarayla satılmış reçete yeni satış açmadan o satışa bağlanır.</p>
          <p>Durum: <b>${MOD_ADI[m.mod]}</b> · Eczane kodu: <b>${UI.esc(m.eczane_kodu || '-')}</b> · ${kimlikNotu(m.kimlik_var, 'MEDULA_KULLANICI ve MEDULA_SIFRE')}</p>
          ${admin ? `<form id="md-ayar" class="form-grid">
            <div><label for="md-mod">Bağlantı</label><select id="md-mod" name="mod">${secenek(['kapali', 'deneme', 'test', 'canli'], m.mod)}</select></div>
            <div><label for="md-eczane-kodu">Medula eczane kodu</label><input id="md-eczane-kodu" name="eczane_kodu" value="${UI.esc(m.eczane_kodu)}" maxlength="8" inputmode="numeric" /></div>
            <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" name="otomatik" style="width:auto" ${m.otomatik ? 'checked' : ''} /> Gün içinde yarım saatte bir kendiliğinden al</label></div>
            <div style="align-self:end"><button type="submit">Kaydet</button></div>
          </form>` : ''}
          <div class="toolbar" style="margin-top:8px"><input type="date" id="md-tarih" aria-label="${WebDil.t('Reçete tarihi')}" value="${UI.bugun()}" style="width:auto" />
            <button type="button" class="secondary" id="md-onizle" ${m.hazir ? '' : 'disabled'}>Önizle (kaydetmez)</button>
            <button id="md-al" ${m.hazir ? '' : 'disabled'}>Reçeteleri al</button>
            <span class="form-ipucu" id="md-son">${m.son ? `Son: ${new Date(m.son.zaman).toLocaleString('tr-TR')} · ${m.son.aktarilan} yeni reçete` : ''}</span></div>
          ${m.son_hata ? `<p><span class="badge danger">Kendiliğinden alma başarısız</span> <small>${new Date(m.son_hata.zaman).toLocaleString('tr-TR')} · ${UI.esc(m.son_hata.mesaj)}</small></p>` : ''}
          <div id="md-durum"></div>
          <div id="md-karar"></div>
          <div id="md-sonuc"></div>
          <div class="tablo-kaydir"><table><thead><tr><th>Reçete No</th><th>Tarih</th><th>Tür</th><th>İlaçlar</th><th class="num">Tutar</th><th class="num">Katılım payı</th><th>Satış</th></tr></thead><tbody id="md-liste"></tbody></table></div>
        </div>

        <div class="card">
          <h3>İTS (İlaç Takip Sistemi) bildirimleri</h3>
          <p class="form-ipucu">Karekod okutarak yaptığınız mal kabul (alım), elden satış ve satış iadesi (satış iptali) kendiliğinden İTS'ye bildirilir. SGK reçeteli satışların bildirimini Medula yapar. Hatalılar artan aralıkla tekrar denenir; reddedilenler aşağıda listelenir.</p>
          <p>Durum: <b>${MOD_ADI[i.mod]}</b> · GLN: <b>${UI.esc(i.gln || '-')}</b> · ${kimlikNotu(i.kimlik_var, 'ITS_KULLANICI ve ITS_SIFRE')}
            ${i.mod === 'canli' && i.eksik_adres.length ? `<br><span class="badge warn">Servis adresi eksik: ${i.eksik_adres.map((t) => UI.esc(d.its_servisleri[t])).join(', ')}</span>` : ''}</p>
          ${i.takilan ? `<p><span class="badge danger">${i.takilan} bildirim gönderilemedi</span> <small>5 kez denendi. Hatayı aşağıdaki listeden okuyun, düzeltin ve yeniden deneyin.</small> <button type="button" class="secondary" id="its-takilan">Hepsini tekrar dene</button></p>` : ''}
          ${gecikme ? `<p><span class="badge warn">En eski bekleyen bildirim ${gecikme} gündür gönderilemedi</span></p>` : ''}
          <p>Kuyruk: ${['bekliyor', 'gonderildi', 'hata', 'reddedildi'].map((k) => `${DURUM[k]} ${i.kuyruk[k] || 0}`).join(' · ')}
            ${i.son_basarili ? ` · <small>Son başarılı gönderim: ${new Date(i.son_basarili.replace(' ', 'T') + 'Z').toLocaleString('tr-TR')}</small>` : ''}
            ${i.deneme_kaydi ? `<br><span class="badge muted">Deneme kaydı: ${i.deneme_kaydi}</span> <small>Deneme modunda oluştu, İTS'ye gerçekte gitmedi.</small>${admin ? ' <button type="button" class="secondary" id="its-deneme-sil">Deneme kayıtlarını temizle</button>' : ''}` : ''}</p>
          ${admin ? `<details><summary>İTS ayarları</summary>
            <form id="its-ayar" class="form-grid" style="margin-top:8px">
              <div><label for="its-ayar-mod">Bağlantı</label><select id="its-ayar-mod" name="mod">${secenek(['kapali', 'deneme', 'canli'], i.mod)}</select></div>
              <div><label for="its-ayar-gln">Eczane GLN</label><input id="its-ayar-gln" name="gln" value="${UI.esc(i.gln)}" maxlength="13" inputmode="numeric" /></div>
              <div><label for="its-ayar-elden-gln">Elden satış GLN (İTS'nin verdiği)</label><input id="its-ayar-elden-gln" name="elden_gln" value="${UI.esc(i.elden_gln)}" maxlength="13" inputmode="numeric" /></div>
              ${Object.entries(d.its_servisleri).map(([t, ad]) => `<div><label for="its-ayar-adres-${t}">${UI.esc(ad)} servis adresi</label><input id="its-ayar-adres-${t}" name="adres_${t}" value="${UI.esc(i.adresler[t] || '')}" placeholder="https://..." /></div>`).join('')}
              <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" name="b_alim" style="width:auto" ${i.bildirimler.alim ? 'checked' : ''} /> Mal kabulü bildir</label></div>
              <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" name="b_satis" style="width:auto" ${i.bildirimler.satis ? 'checked' : ''} /> Elden satışı bildir</label></div>
              <div style="align-self:end"><label style="font-weight:400"><input type="checkbox" name="b_satis_iptal" style="width:auto" ${i.bildirimler.satis_iptal ? 'checked' : ''} /> Satış iadesini bildir</label></div>
              <div style="align-self:end"><button type="submit">Kaydet</button></div>
            </form>
            <p class="form-ipucu">Servis adresleri, İTS'nin eczanenize verdiği web servis (WSDL) adresleridir; kullandığınız diğer eczane programının ayarlarında da aynı adresler bulunur.</p>
          </details>` : ''}
          <details style="margin-top:8px"><summary>Elle bildirim (depoya iade, eczaneye devir, deaktivasyon)</summary>
            <form id="its-elle" class="form-grid" style="margin-top:8px">
              <div><label for="its-elle-tip">Tür</label><select id="its-elle-tip" name="tip"><option value="iade">Depoya iade</option><option value="devir">Başka eczaneye devir</option><option value="deaktivasyon">Deaktivasyon (imha/kayıp)</option></select></div>
              <div><label for="its-elle-togln">Karşı GLN</label><input id="its-elle-togln" name="togln" maxlength="13" inputmode="numeric" /></div>
              <div><label for="its-elle-ds">Sebep kodu (deaktivasyon)</label><input id="its-elle-ds" name="ds" maxlength="2" inputmode="numeric" /></div>
              <div><label for="its-elle-aciklama">Açıklama</label><input id="its-elle-aciklama" name="aciklama" maxlength="100" /></div>
              <div style="grid-column:1/-1"><label for="its-elle-karekodlar">Karekodlar (her satıra bir kutu)</label><textarea id="its-elle-karekodlar" name="karekodlar" rows="4"></textarea></div>
              <div><button type="submit">Kuyruğa ekle</button></div>
            </form>
          </details>
          <div class="toolbar" style="margin-top:8px"><select id="its-filtre" aria-label="${WebDil.t('Bildirim durumu filtresi')}"><option value="">Tümü</option><option value="hata">Hatalı</option><option value="reddedildi">Reddedilen</option><option value="bekliyor">Bekleyen</option></select>
            <div class="spacer"></div><button class="secondary" id="its-gonder" ${i.mod === 'kapali' ? 'disabled' : ''}>Şimdi gönder</button></div>
          <div class="tablo-kaydir"><table><thead><tr><th>Zaman</th><th>Tür</th><th>Ürün</th><th>Seri no</th><th>Durum</th><th>Açıklama</th><th></th></tr></thead><tbody id="its-liste"></tbody></table></div>
        </div>`;

      const satisSatiri = (s) => `Satış #${s.satis_id} · ${UI.tarih(s.tarih)} · ${UI.tl(s.toplam)}${s.sgk_recete ? '' : ' · SGK satışı değil'}<br><small>${UI.esc(s.ilaclar)}${s.farklar.length ? '<br>Fark: ' + s.farklar.map(UI.esc).join('; ') : ' (ürün ve adet aynı)'}</small>`;
      const kararCiz = (liste) => {
        const hedef = container.querySelector('#md-karar');
        if (!hedef) return;
        hedef.innerHTML = liste.length ? `<h4 style="margin:8px 0 4px">Elle karar verin (${liste.length})</h4>
          <p class="form-ipucu">Bu reçeteler henüz yazılmadı, stok değişmedi. Reçete kasada zaten satıldıysa o satışa bağlayın.</p>
          ${liste.map((x, sira) => `<div style="border-top:1px solid var(--border, #ddd);padding:8px 0;overflow-wrap:anywhere">
            <p style="margin:0 0 6px"><b>${UI.esc(x.recete_no)}</b> · ${x.alim_tarihi ? UI.esc(UI.tarih(x.alim_tarihi)) : ''} · ${UI.tl(x.toplam)}<br><small>${UI.esc(x.ilaclar)}<br>${UI.esc(x.neden)}</small></p>
            ${x.satislar.map((s) => `<div style="margin-bottom:6px">${satisSatiri(s)}<br><button type="button" class="secondary" data-md-bagla="${sira}" data-satis="${s.satis_id}">Satış #${s.satis_id} kaydına bağla</button></div>`).join('')}
            <button type="button" class="secondary" data-md-yeni="${sira}">Yeni satış yaz</button></div>`).join('')}` : '';
        const gonder = async (btn, govde, mesaj) => {
          btn.disabled = true;
          try {
            await Api.post('/api/kamu/medula/karar', govde);
            UI.toast(mesaj, 'success');
          } catch (err) {
            UI.toast(err.message, 'error');
          }
          kararCiz((await Api.get('/api/kamu/durum')).medula.karar_bekleyen);
          await receteleriCiz();
        };
        const dinle = (btn, is) => btn.addEventListener('click', () => is(btn).catch((err) => UI.toast(err.message, 'error')));
        hedef.querySelectorAll('[data-md-bagla]').forEach((b) => dinle(b, async (btn) => {
          const x = liste[btn.dataset.mdBagla];
          const s = x.satislar.find((y) => y.satis_id === Number(btn.dataset.satis));
          if (s.farklar.length && !(await UI.onay(`Ürün ya da adet farklı: ${s.farklar.join('; ')}. Bağlanınca satış ve stok değişmez. Yine de bağlansın mı?`))) return;
          await gonder(btn, { recete_no: x.recete_no, karar: 'bagla', satis_id: s.satis_id }, 'Reçete satışa bağlandı');
        }));
        hedef.querySelectorAll('[data-md-yeni]').forEach((b) => dinle(b, async (btn) => {
          const x = liste[btn.dataset.mdYeni];
          if (!(await UI.onay(`${x.recete_no} için yeni satış yazılacak ve ilaçlar stoktan düşecek.${x.satislar.length ? ' Bu reçete kasada zaten satıldıysa ciro ve stok çıkışı iki kez sayılır.' : ''} Devam edilsin mi?`, { tehlikeli: true, onayMetni: 'Yeni satış yaz' }))) return;
          await gonder(btn, { recete_no: x.recete_no, karar: 'yeni', onay: true }, 'Reçete yeni satış olarak yazıldı');
        }));
      };

      const receteleriCiz = async () => {
        const liste = await Api.get('/api/kamu/medula/receteler');
        const hedef = container.querySelector('#md-liste');
        if (!hedef) return;
        hedef.innerHTML = liste.length
          ? liste.map((r) => `<tr${r.silindi ? ' style="opacity:.6"' : ''}><td>${UI.esc(r.recete_no)}${r.silindi ? ' <span class="badge danger">Medula\'da silindi — satışı iade edin</span>' : ''}</td>
              <td>${r.alim_tarihi ? UI.esc(UI.tarih(r.alim_tarihi)) : ''}</td><td>${UI.esc(UI.RECETE_TURLERI?.[r.recete_turu] || r.recete_turu || '')}</td><td>${UI.esc(r.ilaclar || '')}</td>
              <td class="num">${UI.tl(r.toplam)}</td><td class="num">${UI.tl(r.katilim_payi)}</td><td>${r.satis_id ? '#' + r.satis_id : '-'}</td></tr>`).join('')
          : '<tr><td colspan="7" class="empty-state">Henüz Medula reçetesi alınmadı</td></tr>';
      };
      const kuyrukCiz = async () => {
        const f = container.querySelector('#its-filtre');
        if (!f) return;
        const liste = await Api.get('/api/kamu/its/kuyruk' + (f.value ? '?durum=' + f.value : ''));
        const hedef = container.querySelector('#its-liste');
        if (!hedef) return;
        hedef.innerHTML = liste.length
          ? liste.map((b) => `<tr><td>${UI.esc(String(b.olusturma).slice(0, 16))}</td><td>${UI.esc(b.tip_adi)}</td><td>${UI.esc(b.ilac_adi || b.gtin)}</td><td>${UI.esc(b.seri_no)}</td>
              <td>${DURUM[b.durum]}${b.deneme_kaydi ? ' <span class="badge muted">Deneme</span>' : ''}</td><td><small>${UI.esc(b.son_hata || (b.bildirim_no ? 'Bildirim no ' + b.bildirim_no : ''))}</small></td>
              <td class="actions-col">${['hata', 'reddedildi'].includes(b.durum) ? `<button type="button" class="secondary" data-its-tekrar="${b.id}">Tekrar dene</button>` : ''}</td></tr>`).join('')
          : '<tr><td colspan="7" class="empty-state">Kayıt yok</td></tr>';
        hedef.querySelectorAll('[data-its-tekrar]').forEach((btn) => btn.addEventListener('click', UI.kilitli(async () => {
          try {
            await Api.post(`/api/kamu/its/${btn.dataset.itsTekrar}/tekrar`);
            await kuyrukCiz();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        })));
      };

      kararCiz(m.karar_bekleyen);
      const durumYenile = Views.medulaDurum.bagla(container.querySelector('#md-durum'), m, receteleriCiz);
      const yenidenCiz = () => view.render(container, ctx).catch((err) => UI.toast(err.message, 'error'));
      container.querySelector('#md-ayar')?.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          await Api.put('/api/kamu/medula/ayar', { mod: f.mod.value, eczane_kodu: f.eczane_kodu.value, otomatik: f.otomatik.checked });
          UI.toast('Medula ayarı kaydedildi', 'success');
          yenidenCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      container.querySelector('#its-ayar')?.addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const f = e.target;
        const adresler = Object.fromEntries(Object.keys(d.its_servisleri).map((t) => [t, f['adres_' + t].value]));
        try {
          await Api.put('/api/kamu/its/ayar', {
            mod: f.mod.value, gln: f.gln.value, elden_gln: f.elden_gln.value, adresler,
            bildirimler: { alim: f.b_alim.checked, satis: f.b_satis.checked, satis_iptal: f.b_satis_iptal.checked }
          });
          UI.toast('İTS ayarı kaydedildi', 'success');
          yenidenCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      const al = async (btn, onizle) => {
        const yazi = btn.textContent;
        const dugmeler = container.querySelectorAll('#md-al, #md-onizle');
        dugmeler.forEach((b) => { b.disabled = true; });
        btn.textContent = 'Alınıyor…';
        try {
          const r = await Api.post('/api/kamu/medula/esitle', { tarih: container.querySelector('#md-tarih').value, onizle });
          const kutu = container.querySelector('#md-sonuc');
          if (kutu && r.onizleme) {
            kutu.innerHTML = `<p class="form-ipucu"><span class="badge warn">Önizleme (${UI.esc(MOD_ADI[r.mod])})</span> ${r.recete_sayisi} reçete okundu, toplam <b>${UI.tl(r.toplam)}</b>. Satış, stok ve karekod kaydı <b>yapılmadı</b>. ${r.mod === 'canli' ? 'Medula ekranıyla karşılaştırın; doğruysa "Reçeteleri al" düğmesine basın.' : 'Gerçek aktarım için bağlantıyı "Canlı" yapın.'}${r.numarasiz ? ` <span class="badge danger">${r.numarasiz} satırın reçete numarası okunamadı</span>` : ''}</p>
              <div class="tablo-kaydir"><table><thead><tr><th>Reçete No</th><th>Tarih</th><th>İlaçlar</th><th class="num">Tutar</th><th>Karekod</th><th></th></tr></thead><tbody>
              ${r.receteler.map((x) => `<tr><td>${UI.esc(x.recete_no)}</td><td>${x.alim_tarihi ? UI.esc(UI.tarih(x.alim_tarihi)) : ''}</td><td>${UI.esc(x.ilaclar)}</td><td class="num">${UI.tl(x.toplam)}</td><td>${x.karekod_sayisi}</td><td>${x.sorunlar.length ? `<span class="badge danger">Yazılmaz</span> <small>${x.sorunlar.map(UI.esc).join(', ')}</small>` : x.zaten_alindi ? '<span class="badge muted">Zaten alındı</span>'
                : x.baglanacak_satis ? `<span class="badge ok">Satış #${x.baglanacak_satis} kaydına bağlanır</span>`
                  : x.karar ? `<span class="badge warn">Elle karar verin</span><br><small>${UI.esc(x.karar.neden)}</small><br>${x.karar.satislar.map(satisSatiri).join('<br>')}` : ''}</td></tr>`).join('')}
              </tbody></table></div>`;
            return;
          }
          if (kutu) kutu.innerHTML = `<p class="form-ipucu"><b>${r.recete_sayisi}</b> reçete okundu: <b>${r.aktarilan}</b> yeni satış, ${r.baglanan.length} kasadaki satışa bağlandı, ${r.atlanan} zaten alınmıştı${r.yeni_kart ? `, ${r.yeni_kart} yeni ilaç kartı açıldı` : ''}.
            ${r.baglanan.length ? `<br>Bağlanan: ${r.baglanan.map((b) => `${UI.esc(b.recete_no)} → satış #${b.satis_id}`).join(', ')}` : ''}
            ${r.karar_bekleyen.length ? `<br><span class="badge warn">${r.karar_bekleyen.length} reçete yazılmadı, elle karar verin: ${r.karar_bekleyen.map((k) => UI.esc(k.recete_no)).join(', ')}</span>` : ''}
            ${r.hatali && r.hatali.length ? `<br><span class="badge danger">Aktarılamayan reçete: ${r.hatali.map((h) => UI.esc(h.recete_no)).join(', ')}</span> <small>Nedenleri "Yazılamayan reçeteler" satırında.</small>` : ''}
            ${r.stok_yetersiz.length ? `<br><span class="badge warn">Stokta görünmeyen: ${r.stok_yetersiz.map((s) => UI.esc(`${s.ilac} (${s.eksik})`)).join(', ')} — sayım önerilir</span>` : ''}
            ${r.geri_cagirma?.length ? `<br><span class="badge danger">${WebDil.t('Geri çağrılan parti')}</span> ${r.geri_cagirma.map((u) => UI.esc(`${u.mesaj} (satış #${u.satis_id})`)).join('<br>')}` : ''}
            ${r.silinen.length ? `<br><span class="badge danger">Medula'da silinen reçete: ${r.silinen.map((s) => UI.esc(s.recete_no)).join(', ')}</span>` : ''}
            ${r.uyari ? `<br>${UI.esc(r.uyari)}` : ''}</p>`;
          kararCiz((await Api.get('/api/kamu/durum')).medula.karar_bekleyen);
          await receteleriCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          dugmeler.forEach((b) => { b.disabled = false; });
          btn.textContent = yazi;
          durumYenile().catch(() => {});
        }
      };
      container.querySelector('#md-al').addEventListener('click', UI.kilitli((e) => al(e.target, false)));
      container.querySelector('#md-onizle').addEventListener('click', UI.kilitli((e) => al(e.target, true)));
      let elleAc = false;
      try {
        elleAc = sessionStorage.getItem('eczam:its-elle') === '1';
        sessionStorage.removeItem('eczam:its-elle');
      } catch { /* Depolama kapali olabilir. */ }
      if (elleAc) {
        const elle = container.querySelector('#its-elle');
        elle.closest('details').open = true;
        elle.querySelector('textarea').focus();
      }
      container.querySelector('#its-elle').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          const r = await Api.post('/api/kamu/its/bildirim', {
            tip: f.tip.value, togln: f.togln.value, ds: f.ds.value, aciklama: f.aciklama.value,
            karekodlar: f.karekodlar.value.split('\n').map((s) => s.trim()).filter(Boolean)
          });
          UI.toast(`${r.eklenen} kutu kuyruğa eklendi`, 'success');
          f.reset();
          await kuyrukCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      container.querySelector('#its-deneme-sil')?.addEventListener('click', UI.kilitli(async () => {
        if (!(await UI.confirmSil('Deneme modunda oluşan İTS kayıtları silinsin mi? (Gerçek bildirimlere dokunulmaz)'))) return;
        try {
          await Api.del('/api/kamu/its/deneme-kayitlari');
          yenidenCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      const takilanBtn = container.querySelector('#its-takilan');
      if (takilanBtn) {
        takilanBtn.addEventListener('click', UI.kilitli(async () => {
          try {
            const r = await Api.post('/api/kamu/its/tekrar-hepsi');
            UI.toast(`${r.alinan} bildirim yeniden kuyruğa alındı`, 'success');
            yenidenCiz();
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      }
      container.querySelector('#its-filtre').addEventListener('change', () => kuyrukCiz().catch((err) => UI.toast(err.message, 'error')));
      container.querySelector('#its-gonder').addEventListener('click', UI.kilitli(async () => {
        try {
          const r = await Api.post('/api/kamu/its/gonder');
          const neden = r.durduruldu === 'baglanti' ? ' · İTS\'ye ulaşılamadı, sonra tekrar denenecek' : r.durduruldu === 'yetki' ? ' · Kullanıcı adı/şifre kabul edilmedi' : '';
          UI.toast(r.atlandi ? 'Gönderim zaten sürüyor' : `${r.basarili} başarılı, ${r.hatali} hatalı${neden}`, r.hatali ? 'error' : 'success');
          await kuyrukCiz();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      await Promise.all([receteleriCiz(), kuyrukCiz()]);
    }
  };

  Views.kamuBaglanti = view;
})();
