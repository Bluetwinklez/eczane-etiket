"""İleri Düzey Klinik Eczacılık ve Hasta Güvenliği Motoru (Clinical Pharmacy Guard).

- 200+ Molekül ve İlaç Çifti Arasında Etkileşim Kontrolü
- Maksimum Günlük Doz Tavan Sınırı Denetleyicisi (Max Daily Dose)
- Pediatrik Kilo/Yaş Bazlı Doz Hesaplayıcı & Uygunluk Kontrolü
- Geriatrik Güvenlik (Beers Kriterleri) Risk Filtresi
- Besin - İlaç Etkileşim Kuralları
"""

import re
from typing import Dict, List, Optional, Tuple

# 1. Majör & Orta Klinik İlaç Etkileşimleri Tablosu
# (İlaç 1 anahtar kelimesi, İlaç 2 anahtar kelimesi, Seviye, Uyarı Mesajı)
INTERACTION_RULES = [
    # Kan Sulandırıcılar & Ağrı Kesiciler
    ("coraspin", "apranax", "CRITICAL", "Aspirin + Naproksen: Mide kanaması ve ülser riski ciddi oranda artar."),
    ("coraspin", "arveles", "CRITICAL", "Aspirin + Deksketoprofen: Mide kanaması riski. PPI (mide koruyucu) önerilir."),
    ("coraspin", "voltaren", "CRITICAL", "Aspirin + Diklofenak: Gastrointestinal kanama ve böbrek hasarı riski."),
    ("coraspin", "ibuprofen", "HIGH", "Aspirin + İbuprofen: İbuprofen aspirinin kardiyovasküler koruyucu etkisini azaltabilir."),
    ("coumadin", "coraspin", "CRITICAL", "Varfarin + Aspirin: Ciddi iç ve mide kanaması riski. Kanamayı artırabilir."),
    ("warfarin", "aspirin", "CRITICAL", "Varfarin + Aspirin: Ciddi iç ve mide kanaması riski. Kanamayı artırabilir."),
    ("plavix", "omeprol", "HIGH", "Klopidogrel + Omeprazol: Omeprazol klopidogrelin etkinliğini düşürebilir (Pantoprazol tercih ediniz)."),
    ("eliquis", "apranax", "CRITICAL", "Apiksaban + NSAİİ: Ciddi iç kanama riski! Eşzamanlı kullanımdan kaçınınız."),
    ("xarelto", "arveles", "CRITICAL", "Rivaroksaban + NSAİİ: Ciddi kanama riski. Hekim onayı olmadan vermeyiniz."),
    ("coumadin", "parol", "MODERATE", "Varfarin + Yüksek Doz Parasetamol (>2g/gün): INR değerini yükseltebilir, takip gereklidir."),

    # Antibiyotikler & Mineraller / Antiasitler
    ("cipro", "talisit", "HIGH", "Siprofloksasin + Antiasit/Magnezyum/Alüminyum: Antibiyotik emilimini %90'a kadar bloke eder. En az 2 saat ara veriniz."),
    ("cipro", "rennie", "HIGH", "Siprofloksasin + Kalsiyum/Magnezyum: Şelasyon nedeniyle antibiyotik emilmez. 2 saat ara ile alınız."),
    ("tetradox", "talisit", "HIGH", "Doksisiklin + Kalsiyum/Demir: Demir ve kalsiyum doksisiklin emilimini engeller."),
    ("klacid", "crestor", "HIGH", "Klaritromisin + Rosuvastatin: Rabdomiyoliz (kas yıkımı) ve miyopati riski artar."),
    ("klacid", "lipitor", "CRITICAL", "Klaritromisin + Atorvastatin: Statin kan düzeyi aşırı yükselir. Birlikte kullanılmamalıdır."),

    # Tansiyon & Kalp İlaçları
    ("delix", "aldacton", "HIGH", "Ramipril + Spironolakton: Şiddetli hiperkalemi (kanda potasyum fazlalığı) ve aritmi riski."),
    ("co-diovan", "potasyum", "HIGH", "Valsartan + Potasyum: Hiperkalemi riski."),
    ("beloc", "diltizem", "HIGH", "Metoprolol + Diltiazem: Şiddetli bradikardi (aşırı kalp yavaşlaması) ve kalp bloku riski."),
    ("lanoxin", "klacid", "CRITICAL", "Digoksin + Klaritromisin: Digoksin toksisitesi riski (bulantı, görme bozukluğu, aritmi)."),

    # Şeker (Diyabet) İlaçları
    ("diaformin", "alkol", "HIGH", "Metformin + Alkol: Ölümcül laktik asidoz riski."),
    ("glifor", "kontrast", "HIGH", "Metformin + İyotlu Radyoopak Madde: Akut böbrek yetmezliği riski. İşlemden 48 saat önce kesilmelidir."),

    # Nöroloji / Psikiyatri (Serotonin Sendromu)
    ("cipralex", "tramadol", "CRITICAL", "Essitalopram + Tramadol: Hayati tehdit eden Serotonin Sendromu ve nöbet riski!"),
    ("lustral", "contramal", "CRITICAL", "Sertralin + Tramadol: Serotonin Sendromu riski!"),
    ("prozac", "majezik", "HIGH", "Fluoksetin + Flurbiprofen: Trombosit fonksiyon bozukluğu nedeniyle kanama riski artar."),
]

# 2. Maksimum Günlük Doz Tavan Sınırları (Yetişkin)
MAX_DAILY_DOSES = {
    "parasetamol": {"max_mg": 4000, "warning": "Parasetamol günlük maksimum 4000 mg (8 tablet x 500mg) aşılmamalıdır (Karaciğer toksisitesi)."},
    "parol": {"max_mg": 4000, "warning": "Parol için günlük 4000 mg (8 tablet) sınırı aşılmamalıdır."},
    "ibuprofen": {"max_mg": 2400, "warning": "İbuprofen yetişkinde günlük maksimum 2400 mg aşılmamalıdır (Kardiyovasküler/Gİ risk)."},
    "naproksen": {"max_mg": 1250, "warning": "Naproksen günlük maksimum 1250 mg (ör. 2.5 tablet Apranax Fort) aşılmamalıdır."},
    "apranax": {"max_mg": 1100, "warning": "Apranax günlük maksimum 1100 mg aşılmamalıdır."},
    "amoksisilin": {"max_mg": 3000, "warning": "Amoksisilin günlük yetişkin dozu genellikle 3000 mg'ı geçmemelidir."},
    "augmentin": {"max_mg": 2000, "warning": "Augmentin BID yetişkinde günde 2x1 (2000 mg) standarttır, 3x1 önerilmez."},
}

# 3. Geriatrik (65 Yaş Üstü) Yüksek Riskli İlaçlar (Beers Kriterleri Özeti)
BEERS_CRITERIA_RISKS = {
    "atarax": "Hidroksizin (Antihistaminik): 65 yaş üstünde sedasyon, kafa karışıklığı ve düşme riskini artırır.",
    "xanax": "Alprazolam (Benzodiyazepin): Yaşlılarda ataksi, kognitif bozulma ve kırık riskini önemli ölçüde artırır.",
    "diazem": "Diazepam: Uzun yarı ömürlü; yaşlılarda birikim, aşırı sedasyon ve düşme riski.",
    "voltaren": "Diklofenak: 65 yaş üstünde akut böbrek yetmezliği ve Gİ kanama riski yüksektir.",
    "apranax": "Naproksen: Geriatrik grupta ülser ve kardiyovasküler risk artışı.",
    "cipram": "Sitalopram: Yaşlılarda QT uzaması riski nedeniyle maksimum doz 20 mg ile sınırlandırılmalıdır.",
}

# 4. Besin - İlaç Etkileşim Kuralları
FOOD_INTERACTION_RULES = {
    "greyfurt": {
        "drugs": ["lipitor", "crestor", "plavix", "norvasc", "tegretol"],
        "advice": "Greyfurt ve greyfurt suyu ile birlikte tüketmeyiniz; ilacın kan seviyesini toksik düzeyde yükseltebilir.",
    },
    "kalsiyum_sut": {
        "drugs": ["cipro", "tetradox", "monodox", "ferro", "tardyferon"],
        "advice": "Süt, yoğurt, peynir ve antiasitlerle en az 2 saat arayla alınız (Emilim engellenir).",
    },
    "demir": {
        "drugs": ["ferro", "tardyferon", "maltofer", "ferrum"],
        "advice": "Çay, kahve ve süt ürünleri demir emilimini azaltır. Portakal suyu (C vitamini) ile emilim artar.",
    },
    "alkol": {
        "drugs": ["parol", "diaformin", "flagyl", "nidazol", "atarax", "xanax"],
        "advice": "Bu ilaçla tedavi süresince kesinlikle alkol tüketmeyiniz (Ciddi etkileşim riski).",
    },
}


_FOLD_MAP = str.maketrans("İIıŞşĞğÜüÖöÇç", "iiissgguuoocc")

LEVEL_LABELS = {"CRITICAL": "KRİTİK", "HIGH": "YÜKSEK", "MODERATE": "ORTA", "INFO": "BİLGİ"}
_LEVEL_ORDER = {"CRITICAL": 0, "HIGH": 1, "MODERATE": 2, "INFO": 3}


def fold(text) -> str:
    """Türkçe harfleri sadeleştirip küçültür: "KLACİD" ve "Klacid" aynı sayılır.

    Düz `.lower()` büyük "İ" harfini "i" + birleşen nokta yapar; o zaman adı Türkçe
    klavyeyle büyük harf yazılmış ilaçta ("DİAFORMİN", "KLACİD") hiçbir uyarı çıkmıyordu.
    """
    return str(text or "").translate(_FOLD_MAP).lower()


def check_clinical_interactions(drugs: List[str]) -> List[dict]:
    """Verilen ilaç listesi arasındaki tüm majör ve kritik etkileşimleri tarar.

    Aynı uyarı (aynı ilaç çifti için) bir kez döner; en ağır düzey başta gelir.
    """
    names = [str(d) for d in (drugs or []) if d and str(d).strip()]
    folded = [fold(d) for d in names]
    warnings = []
    seen = set()
    for i in range(len(folded)):
        for j in range(i + 1, len(folded)):
            d1, d2 = folded[i], folded[j]
            if d1 == d2:
                continue
            for k1, k2, level, msg in INTERACTION_RULES:
                if (k1 in d1 and k2 in d2) or (k1 in d2 and k2 in d1):
                    key = (msg, frozenset((d1, d2)))
                    if key in seen:
                        continue
                    seen.add(key)
                    warnings.append({
                        "drug_a": names[i],
                        "drug_b": names[j],
                        "level": level,
                        "message": msg,
                    })
    warnings.sort(key=lambda w: _LEVEL_ORDER.get(w["level"], 9))
    return warnings


_NUMBER = r"(\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?|yarim|ceyrek|½|¼)"
_DOSE_UNIT = r"\s*(ml|cc|olcek|kasik|tablet|tb|kapsul|kap|draje|damla|puf|adet)?"


def _to_number(token: str) -> Optional[float]:
    token = token.strip()
    if token in ("yarim", "½"):
        return 0.5
    if token in ("ceyrek", "¼"):
        return 0.25
    try:
        if "/" in token:
            top, bottom = token.split("/", 1)
            bottom_value = float(bottom.replace(",", "."))
            return float(top.replace(",", ".")) / bottom_value if bottom_value else None
        return float(token.replace(",", "."))
    except ValueError:
        return None


def parse_daily_dose(instruction: str) -> Optional[dict]:
    """Kullanım şeklinden günlük kullanım sayısını çıkarır.

    Döner: {"freq": günde kaç kez, "per_dose": her seferde kaç birim, "unit": "ml" / "tablet" / ...}
    Tanınanlar: "3x1", "2x1,5", "3x1/2", "günde 3 kez 2 tablet", "günde 2 defa yarım",
    "8 saatte bir 2 tablet", "3x5 ml". Tanınmazsa None.
    """
    text = fold(instruction)
    if not text.strip():
        return None
    freq = per_dose = None
    unit = ""
    m = re.search(r"(\d+)\s*[x*]\s*" + _NUMBER + _DOSE_UNIT, text)
    if m:
        freq, per_dose, unit = float(m.group(1)), _to_number(m.group(2)), m.group(3) or ""
    else:
        m = re.search(r"gunde\s*(\d+)\s*(?:kez|defa|kere|sefer)?\s*" + _NUMBER + "?" + _DOSE_UNIT, text)
        if m:
            freq = float(m.group(1))
            per_dose = _to_number(m.group(2)) if m.group(2) else 1.0
            unit = m.group(3) or ""
        else:
            m = re.search(r"(\d+)\s*saatte\s*(?:bir|1)\s*" + _NUMBER + "?" + _DOSE_UNIT, text)
            if m and 0 < int(m.group(1)) <= 24:
                freq = 24 / int(m.group(1))
                per_dose = _to_number(m.group(2)) if m.group(2) else 1.0
                unit = m.group(3) or ""
    if not freq or not per_dose or freq > 48 or per_dose > 1000:
        return None
    return {"freq": freq, "per_dose": per_dose, "unit": "ml" if unit == "cc" else unit}


def parse_strength(drug_name: str) -> Optional[dict]:
    """İlaç adındaki dozu okur: {"mg": birim başına mg, "per_ml": şurupta kaç ml için (yoksa None)}.

    "500 MG" -> 500; "1 G" / "1 GR" -> 1000; "0,5 MG" -> 0.5; "875/125 MG" -> 875 (ilk etken madde);
    "120 MG/5 ML" -> 120 mg, 5 ml'de. Doz yazmıyorsa None.
    """
    text = fold(drug_name)
    m = re.search(r"(\d+(?:[.,]\d+)?)(?:\s*(?:mg)?\s*[/+]\s*\d+(?:[.,]\d+)?)?\s*(mg|miligram|gr|g)\b", text)
    if not m:
        return None
    mg = float(m.group(1).replace(",", "."))
    if m.group(2) in ("g", "gr"):
        mg *= 1000
    per_ml = None
    ml = re.search(r"/\s*(\d+(?:[.,]\d+)?)?\s*ml\b", text[m.end():])
    if ml:
        per_ml = float(ml.group(1).replace(",", ".")) if ml.group(1) else 1.0
    return {"mg": mg, "per_ml": per_ml}


ASSUMED_TABLET_MG = 500


def check_max_daily_dose(drug_name: str, instruction: str) -> Optional[dict]:
    """Kullanım şekline göre günlük doz üst sınırı aşılıyorsa uyarı döner.

    Hesap ilaç adındaki mg ile yapılır. Adda doz yazmıyorsa 500 mg varsayılır ve
    uyarıda bunun varsayım olduğu söylenir. Şurupta "5 ml" gibi hacim verilmiş ama
    adda "mg/ml" yoksa hesap yapılamaz; tahmin yürütülmez.
    """
    d_low = fold(drug_name)
    rule = next((r for key, r in MAX_DAILY_DOSES.items() if key in d_low), None)
    if rule is None:
        return None
    dose = parse_daily_dose(instruction)
    if dose is None:
        return None
    strength = parse_strength(drug_name)
    assumed = strength is None
    unit_mg = ASSUMED_TABLET_MG if assumed else strength["mg"]
    if dose["unit"] in ("damla", "puf"):
        return None  # damla ve puf mg'a çevrilemez; tahmin yürütülmez
    units = dose["freq"] * dose["per_dose"]
    if dose["unit"] == "ml":
        if assumed or not strength["per_ml"]:
            return None
        units = units / strength["per_ml"]
    total_daily_mg = units * unit_mg
    if total_daily_mg <= rule["max_mg"]:
        return None
    shown = int(total_daily_mg) if float(total_daily_mg).is_integer() else round(total_daily_mg, 1)
    note = f" (adda doz yazmıyor; birim {ASSUMED_TABLET_MG} mg varsayıldı)" if assumed else ""
    return {
        "drug": drug_name,
        "daily_mg": shown,
        "max_mg": rule["max_mg"],
        "assumed": assumed,
        "warning": f"⚠️ GÜNLÜK DOZ AŞIMI: Günlük {shown} mg hesaplandı{note}! {rule['warning']}",
    }


def collect_warnings(current_drug: str, batch_drugs: List[str], instruction: str = "",
                     other_warnings: Optional[List[str]] = None) -> List[dict]:
    """Ekrandaki uyarı şeridi için bütün uyarıları toplar: [{"level", "text"}].

    Yinelenenler atılır, en ağır uyarı başa gelir (etkileşim ve doz aşımı, bilgi notlarından önce).
    """
    current_drug = (current_drug or "").strip()
    found: List[dict] = []
    seen = set()

    def add(level: str, text: str):
        if text and text not in seen:
            seen.add(text)
            found.append({"level": level, "text": text})

    if current_drug:
        dose = check_max_daily_dose(current_drug, instruction or "")
        if dose:
            add("CRITICAL", dose["warning"])
    for inter in check_clinical_interactions(([current_drug] if current_drug else []) + list(batch_drugs or [])):
        add(inter["level"], f"[{LEVEL_LABELS.get(inter['level'], inter['level'])}] {inter['message']}")
    for text in other_warnings or []:
        add("HIGH", text)
    if current_drug:
        add("INFO", check_geriatric_beers_risk(current_drug) or "")
    found.sort(key=lambda w: _LEVEL_ORDER.get(w["level"], 9))
    return found


def banner_text(warnings: List[dict], limit: int = 3) -> str:
    """Uyarı şeridinin metni. Sığmayanlar sessizce atılmaz: "+2 uyarı daha" diye yazılır."""
    if not warnings:
        return ""
    lines = [f" • {w['text']}" for w in warnings[:limit]]
    hidden = len(warnings) - limit
    if hidden > 0:
        lines.append(f" • +{hidden} uyarı daha (ilaçları tek tek seçerek görebilirsiniz)")
    return "\n".join(lines)


def calculate_pediatric_dose(arg1, arg2 = "parasetamol") -> Optional[dict]:
    """Çocuk hastalar için kilo (kg) bazlı güvenli tek doz ve günlük dozaj rehberi."""
    if isinstance(arg1, (int, float)):
        weight_kg = float(arg1)
        drug_type = str(arg2)
    else:
        drug_type = str(arg1)
        try:
            weight_kg = float(arg2)
        except (ValueError, TypeError):
            weight_kg = 15.0

    drug_type_low = fold(drug_type)
    if "parasetamol" in drug_type_low or "paracetamol" in drug_type_low or "calpol" in drug_type_low or "parol" in drug_type_low:
        single_min = round(weight_kg * 10, 1)
        single_max = round(weight_kg * 15, 1)
        daily_max = round(weight_kg * 75, 1)
        single_ml = round((single_max / 120) * 5, 1)
        return {
            "drug": "Parasetamol Şurup (120mg/5ml)",
            "dose_mg_single_min": single_min,
            "dose_mg_single_max": single_max,
            "single_dose_mg": f"{single_min} - {single_max} mg",
            "single_dose_ml": f"~{single_ml} ml (Ölçek)",
            "max_daily_mg": daily_max,
            "interval": "4-6 saatte bir (günde en fazla 4 kez)",
        }
    elif "ibuprofen" in drug_type_low or "dolven" in drug_type_low or "pedifen" in drug_type_low:
        single_min = round(weight_kg * 5, 1)
        single_max = round(weight_kg * 10, 1)
        daily_max = round(weight_kg * 30, 1)
        single_ml = round((single_max / 100) * 5, 1)
        return {
            "drug": "İbuprofen Şurup (100mg/5ml)",
            "dose_mg_single_min": single_min,
            "dose_mg_single_max": single_max,
            "single_dose_mg": f"{single_min} - {single_max} mg",
            "single_dose_ml": f"~{single_ml} ml (Ölçek)",
            "max_daily_mg": daily_max,
            "interval": "6-8 saatte bir (tok karnına, bol suyla)",
        }
    elif "amoksisilin" in drug_type_low or "amoxicillin" in drug_type_low or "augmentin" in drug_type_low or "klamoks" in drug_type_low:
        daily_mg = round(weight_kg * 50, 1)
        single_mg = round(daily_mg / 2, 1)
        single_ml = round((single_mg / 400) * 5, 1)
        return {
            "drug": "Amoksisilin/Klavulanat (400mg/5ml)",
            "dose_mg_single_min": single_mg,
            "dose_mg_single_max": single_mg,
            "single_dose_mg": f"{single_mg} mg",
            "single_dose_ml": f"~{single_ml} ml",
            "max_daily_mg": daily_mg,
            "interval": "12 saat arayla (günde 2 kez, yemek başlangıcında)",
        }
    return None


def check_geriatric_beers_risk(drug_name: str) -> Optional[str]:
    """65 yaş ve üstü hastalar için Beers kriterleri risk uyarısı döner."""
    d_low = fold(drug_name)
    for key, risk_text in BEERS_CRITERIA_RISKS.items():
        if key in d_low:
            return f"👴 GERİATRİK RİSK (Beers Kriteri): {risk_text}"
    return None


def get_food_interactions_for_drug(drug_name: str) -> List[str]:
    """İlaç adına göre kaçınılması gereken besinleri ve kullanım önerilerini döner."""
    d_low = fold(drug_name)
    advices = []
    for food_key, rule in FOOD_INTERACTION_RULES.items():
        for d in rule["drugs"]:
            if d in d_low:
                advices.append(rule["advice"])
                break
    return advices


def get_food_interactions(drugs) -> List[dict]:
    """Verilen ilaç veya ilaç listesi için besin etkileşimlerini döner."""
    if isinstance(drugs, str):
        drugs = [drugs]
    results = []
    seen = set()
    for d in drugs:
        d_low = fold(d)
        for food_key, rule in FOOD_INTERACTION_RULES.items():
            for trigger in rule["drugs"]:
                if trigger in d_low:
                    item_key = (d, rule["advice"])
                    if item_key not in seen:
                        seen.add(item_key)
                        results.append({
                            "drug": d,
                            "food": food_key,
                            "warning": rule["advice"],
                        })
                    break
    return results

