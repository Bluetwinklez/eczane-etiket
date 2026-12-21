// Runs the installed app's own server OCR + text parser on synthetic photos (no AI, no DB writes).
const app=process.cwd();const fs=require('fs');const M=require(app+'/server/faturaKisiselMaske');const {metindenFaturaCoz}=require(app+'/server/faturaMetinCoz');
(async()=>{for(const f of process.argv.slice(2)){const r=await M.gorselleriMaskele([{tur:'image/jpeg',veri:fs.readFileSync(f)}]);const y=metindenFaturaCoz(r.metin||'',null);const b=y.baslik||{};
console.log('###',f.split('/').pop(),JSON.stringify({no:b.fatura_no,vkn:b.tedarikci_vkn,ettn:b.ettn,tarih:b.tarih,vade:b.vade_tarihi,odeme:b.odeme_sekli,kh:b.kdv_haric,kdv:b.kdv,t:b.toplam}));
for(const k of (y.kalemler||[]))console.log('  ',[k.urun_adi,k.miktar,k.mf,k.birim_fiyat,k.iskonto_orani,k.kdv_orani,k.tutar,k.psf].join(' | '));
const mt=r.metin||'';console.log('  maske:',JSON.stringify({tc:/12345678950/.test(mt),tel:/555 ?01 ?02/.test(mt),adres:/Test Sk/.test(mt),kisi:/Ayse Ornek/.test(mt)}));}process.exit(0);})().catch(e=>{console.log('HATA',e.message);process.exit(1)});
