const { test } = require('node:test');
const assert = require('node:assert/strict');
const { etkenAnahtari, etkenleriAyir } = require('../server/etkenMadde');

const AYNI = [
  ['diklofenak sodyum', 'diklofenak'],
  ['diklofenak potasyum', 'diklofenak sodyum'],
  ['DİKLOFENAK SODYUM', 'diklofenak'],
  ['DICLOFENAC SODIUM', 'diklofenak'],
  ['dıclofenac sodıum', 'diklofenak'],
  ['diklofenak (sodyum tuzu)', 'diklofenak'],
  ['sodyum diklofenak', 'diklofenak'],
  ['essitalopram oksalat', 'essitalopram'],
  ['escitalopram oxalate', 'essitalopram'],
  ['ESCITALOPRAM', 'essitalopram'],
  ['varfarin sodyum', 'varfarin'],
  ['warfarin sodium', 'varfarin'],
  ['amoksisilin trihidrat', 'amoksisilin'],
  ['amoxicillin', 'amoksisilin'],
  ['klavulanat potasyum', 'klavulanik asit'],
  ['potasyum klavulanat', 'clavulanic acid'],
  ['ibuprofen 400 mg', 'ibuprofen'],
  ['400 mg ibuprofen', 'ibuprofen'],
  ['İBUPROFEN 2,5 mg', 'ibuprofen'],
  ['ibuprofen 100 mg/5 ml', 'ibuprofen'],
  ['ibuprofen 400', 'ibuprofen'],
  ['ibuprofen lizin film kaplı tablet', 'ibuprofen'],
  ['acetylsalicylic acid 100 mg', 'asetilsalisilik asit'],
  ['aspirin', 'asetilsalisilik asit'],
  ['paracetamol', 'parasetamol'],
  ['siprofloksasin hidroklorür', 'ciprofloxacin'],
  ['tramadol HCl', 'tramadol hydrochloride'],
  ['metoprolol süksinat', 'metoprolol tartrat'],
  ['hydrotalcite', 'hidrotalsit'],
  ['sefuroksim aksetil', 'cefuroxime'],
  ['klopidogrel hidrojen sülfat', 'clopidogrel bisulfate'],
  ['deksametazon sodyum fosfat', 'dexamethasone'],
  ['esomeprazol magnezyum trihidrat', 'esomeprazole'],
  ['ketiapin fumarat', 'quetiapine'],
  ['hidroklorotiyazid', 'hydrochlorothiazide'],
  ['mometazon furoat', 'mometasone'],
  ['alendronat sodyum trihidrat', 'alendronik asit'],
  // Bilerek ayni sayilir: valproatin asidi ve tuzlari ayni maddedir (ATC N03AG01)
  ['sodyum valproat', 'valproik asit'],
  ['valproic acid', 'valproat'],
  ['lityum karbonat', 'lityum'],
  ['potasyum klorür', 'potassium chloride'],
  ['sodyum bikarbonat %8,4', 'sodium bicarbonate'],
  ['çinko sülfat', 'zinc sulfate'],
  ['magnezyum sülfat heptahidrat', 'magnesium sulphate']
];

const FARKLI = [
  ['potasyum klorür', 'sodyum klorür'],
  ['potasyum klorür', 'potasyum sitrat'],
  ['potasyum klorür', 'potasyum'],
  ['sodyum bikarbonat', 'sodyum klorür'],
  ['sodyum bikarbonat', 'sodyum valproat'],
  ['kalsiyum karbonat', 'lityum karbonat'],
  ['kalsiyum karbonat', 'magnezyum karbonat'],
  ['kalsiyum glukonat', 'çinko glukonat'],
  ['magnezyum', 'kalsiyum'],
  ['magnezyum b6', 'vitamin b6'],
  ['çinko sülfat', 'demir sülfat'],
  ['sodyum polistiren sülfonat', 'kalsiyum polistiren sülfonat'],
  ['asetilsalisilik asit', 'salisilik asit'],
  ['asetilsalisilik asit', 'folik asit'],
  ['omeprazol', 'esomeprazol'],
  ['sitalopram', 'essitalopram'],
  ['ketoprofen', 'deksketoprofen'],
  ['prednizolon', 'metilprednizolon'],
  ['klorokin', 'hidroksiklorokin sülfat'],
  ['setirizin', 'levosetirizin'],
  ['flutikazon furoat', 'flutikazon propiyonat'],
  ['tenofovir disoproksil fumarat', 'tenofovir alafenamid fumarat'],
  ['hiyosin butilbromür', 'hiyosin hidrobromür'],
  ['izosorbid mononitrat', 'izosorbid dinitrat'],
  ['dimetil fumarat', 'dimetil sülfoksit'],
  ['gümüş sülfadiazin', 'sülfadiazin'],
  ['glukoz', 'glukoz sodyum klorür'],
  ['omega 3', 'omega 6'],
  ['makrogol 3350', 'makrogol 4000'],
  ['vitamin b1', 'vitamin b12']
];

test(`aynı madde: ${AYNI.length} yazım çifti eşleşir`, () => {
  for (const [a, b] of AYNI) assert.equal(etkenAnahtari(a), etkenAnahtari(b), `${a} = ${b}`);
});

test(`farklı madde: ${FARKLI.length} çift asla eşleşmez`, () => {
  for (const [a, b] of FARKLI) assert.notEqual(etkenAnahtari(a), etkenAnahtari(b), `${a} != ${b}`);
});

test('geniş ilaç listesinde hiçbir iki ad aynı anahtara düşmez, anahtar boş kalmaz', () => {
  const adlar = `parasetamol,ibuprofen,diklofenak,naproksen,ketoprofen,deksketoprofen,meloksikam,tenoksikam,piroksikam,etodolak,flurbiprofen,indometazin,selekoksib,etorikoksib,nimesulid,
    amoksisilin,ampisilin,penisilin,benzilpenisilin,sefaleksin,sefadroksil,sefazolin,sefaklor,sefuroksim,sefprozil,sefiksim,sefdinir,sefditoren,sefpodoksim,seftriakson,sefotaksim,seftazidim,
    siprofloksasin,levofloksasin,moksifloksasin,ofloksasin,norfloksasin,azitromisin,klaritromisin,eritromisin,doksisiklin,tetrasiklin,minosiklin,klindamisin,linkomisin,sülfametoksazol,trimetoprim,
    varfarin,rivaroksaban,apiksaban,edoksaban,dabigatran,klopidogrel,tikagrelor,prasugrel,atorvastatin,rosuvastatin,simvastatin,pravastatin,fluvastatin,pitavastatin,
    ramipril,enalapril,lisinopril,perindopril,kaptopril,kinapril,losartan,valsartan,irbesartan,kandesartan,telmisartan,olmesartan,amlodipin,nifedipin,lerkanidipin,felodipin,
    metoprolol,propranolol,atenolol,nebivolol,bisoprolol,karvedilol,sertralin,fluoksetin,paroksetin,sitalopram,essitalopram,fluvoksamin,venlafaksin,duloksetin,amitriptilin,imipramin,klomipramin,
    alprazolam,diazepam,lorazepam,klonazepam,midazolam,omeprazol,esomeprazol,lansoprazol,pantoprazol,rabeprazol,famotidin,ranitidin,nizatidin,metformin,gliklazid,glimepirid,glibenklamid,
    setirizin,levosetirizin,loratadin,desloratadin,feksofenadin,hidroksizin,tramadol,kodein,morfin,oksikodon,fentanil,valproik asit,karbamazepin,okskarbazepin,fenitoin,lamotrijin,levetirasetam,
    prednizolon,metilprednizolon,deksametazon,betametazon,triamsinolon,hidrokortizon,flukonazol,itrakonazol,ketokonazol,vorikonazol,asiklovir,valasiklovir,gansiklovir,valgansiklovir,
    folik asit,askorbik asit,mefenamik asit,traneksamik asit,fusidik asit,salisilik asit,asetilsalisilik asit,ursodeoksikolik asit,zoledronik asit,ibandronik asit,
    potasyum klorür,sodyum klorür,sodyum bikarbonat,sodyum florür,potasyum sitrat,potasyum iyodür,kalsiyum karbonat,kalsiyum sitrat,kalsiyum glukonat,magnezyum oksit,magnezyum sitrat,
    magnezyum sülfat,magnezyum,demir sülfat,demir glukonat,çinko sülfat,çinko oksit,lityum karbonat,alüminyum hidroksit,magnezyum hidroksit,bizmut subsitrat,amonyum klorür`
    .split(',').map((x) => x.trim());
  const gorulen = new Map();
  for (const ad of adlar) {
    const k = etkenAnahtari(ad);
    assert.ok(k, ad);
    assert.ok(!gorulen.has(k), `${ad} ile ${gorulen.get(k)} aynı anahtara düştü: ${k}`);
    gorulen.set(k, ad);
  }
});

test('birleşik ürün maddelerine ayrılır, gösterilen ad kayıttaki gibi kalır', () => {
  const kokler = (m) => etkenleriAyir(m).map((x) => x.anahtar);
  const beklenen = (...m) => m.map(etkenAnahtari);
  assert.deepEqual(etkenleriAyir('Diklofenak Sodyum 50 mg').map((x) => x.ad), ['diklofenak sodyum 50 mg']);
  assert.deepEqual(kokler('Tramadol HCl 37,5 mg / Parasetamol 325 mg'), beklenen('tramadol', 'parasetamol'));
  assert.deepEqual(kokler('amoksisilin (trihidrat, susuz) 250 mg/5 ml, klavulanik asit'), beklenen('amoksisilin', 'klavulanik asit'));
  // "2,5 mg" kaydedilirken "2, 5 mg" olabiliyor
  assert.deepEqual(kokler('ibuprofen 2, 5 mg'), beklenen('ibuprofen'));
  // TITCK listesindeki ATC adlari
  assert.deepEqual(kokler('codeine and paracetamol'), beklenen('kodein', 'parasetamol'));
  assert.deepEqual(kokler('paracetamol, combinations excl. psycholeptics'), beklenen('parasetamol'));
  assert.deepEqual(kokler('AMOXICILLIN AND BETA-LACTAMASE INHIBITOR'), beklenen('amoksisilin'));
  assert.deepEqual(kokler('parasetamol, film tablet'), beklenen('parasetamol'));
  for (const bos of ['', null, undefined, '500 mg', ' , ']) assert.deepEqual(kokler(bos), []);
});
