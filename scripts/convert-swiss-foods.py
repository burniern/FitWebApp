"""Convertit la Base de données suisse des valeurs nutritives (xlsx OSAV) en JSON embarqué.

Usage :
  python3 scripts/convert-swiss-foods.py <fr.xlsx> server/src/seed/swiss-foods.json [--de de.xlsx] [--it it.xlsx] [--en en.xlsx]

Source : https://naehrwertdaten.ch (page « Downloads », un fichier par langue : Base_de_donnees_suisse_des_valeurs_nutritives,
Schweizer_Nahrwertdatenbank, Banca_dati_svizzera_dei_valori_nutritivi, Swiss_food_composition_database) — usage libre sous
réserve de mentionner la source. Le fichier français fournit les valeurs nutritives ; les fichiers DE/IT/EN, de même version,
fournissent seulement le nom, les synonymes et la catégorie traduits (rapprochés par l'identifiant OSAV).
Le script est lancé à la main par un développeur : l'application ne télécharge jamais la base."""
import json, sys, openpyxl

COLS = {
    'kcal': 11, 'fat_g': 14, 'sat_fat_g': 17, 'cholesterol_mg': 38, 'carbs_g': 41, 'sugars_g': 44,
    'fiber_g': 50, 'protein_g': 53, 'salt_g': 56, 'alcohol_g': 59, 'water_g': 62, 'vit_a_ug': 68,
    'vit_b1_mg': 80, 'vit_b2_mg': 83, 'vit_b6_mg': 86, 'vit_b12_ug': 89, 'niacin_mg': 95,
    'folate_ug': 98, 'pantothenic_mg': 101, 'vit_c_mg': 104, 'vit_d_ug': 107, 'vit_e_mg': 110,
    'potassium_mg': 113, 'sodium_mg': 116, 'calcium_mg': 122, 'magnesium_mg': 125,
    'phosphorus_mg': 128, 'iron_mg': 131, 'iodine_ug': 134, 'zinc_mg': 137,
}
MAIN = {'kcal', 'fat_g', 'sat_fat_g', 'carbs_g', 'sugars_g', 'fiber_g', 'protein_g', 'salt_g'}
PREFIXES = ('g', 'b')  # feuille 1 : aliments génériques ; feuille 2 : produits de marque


def num(v):
    if isinstance(v, (int, float)):
        return round(float(v), 3)
    if isinstance(v, str):
        s = v.strip().replace(',', '.').lstrip('<')
        try:
            return round(float(s), 3)
        except ValueError:
            return None
    return None


def text(v):
    return str(v).strip() if v else None


def category(v):
    return str(v).split(';')[0].strip() if v else None


def rows(path):
    wb = openpyxl.load_workbook(path, read_only=True)
    for sheet, prefix in zip(wb.worksheets[:2], PREFIXES):
        for row in sheet.iter_rows(min_row=4, values_only=True):
            if not row or row[0] is None or not row[3]:
                continue
            yield f'{prefix}{row[0]}', row


def titles(path):
    wb = openpyxl.load_workbook(path, read_only=True)
    return [str(next(ws.iter_rows(min_row=1, max_row=1, values_only=True))[0]) for ws in wb.worksheets[:2]]


args = sys.argv[1:]
src, dst = args[0], args[1]
extra = {}
for i in range(2, len(args), 2):
    extra[args[i].lstrip('-')] = args[i + 1]

translations = {}
for lang, path in extra.items():
    translations[lang] = {fid: {'name': text(row[3]), 'synonyms': text(row[4]), 'category': category(row[5])}
                          for fid, row in rows(path)}

out = []
for fid, row in rows(src):
    food = {'id': fid, 'name': str(row[3]).strip(), 'synonyms': text(row[4]), 'category': category(row[5])}
    micros = {}
    for key, idx in COLS.items():
        v = num(row[idx]) if idx < len(row) else None
        if key in MAIN:
            food[key] = v if v is not None else (0 if key in ('kcal', 'fat_g', 'carbs_g', 'protein_g') else None)
        elif v is not None:
            micros[key] = v
    food['micros'] = micros
    names = {}
    for lang in ('de', 'it', 'en'):
        t = translations.get(lang, {}).get(fid)
        if t and t['name']:
            names[lang] = {k: v for k, v in t.items() if v}
    if names:
        food['i18n'] = names
    out.append(food)

json.dump({'source': 'Base de données suisse des valeurs nutritives V 7.1 (OSAV), naehrwertdaten.ch',
           'languages': ['fr'] + [l for l in ('de', 'it', 'en') if l in translations],
           'foods': out}, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'aliments')
for lang in ('de', 'it', 'en'):
    if lang in translations:
        print(lang, sum(1 for f in out if lang in f.get('i18n', {})), 'noms traduits', '—', ' | '.join(titles(extra[lang])))
