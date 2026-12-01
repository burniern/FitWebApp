"""Convertit la Base de données suisse des valeurs nutritives (xlsx OSAV) en JSON embarqué.
Usage : python3 scripts/convert-swiss-foods.py <fichier.xlsx> server/src/seed/swiss-foods.json
Source : https://naehrwertdaten.ch — usage libre sous réserve de mentionner la source."""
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

src, dst = sys.argv[1], sys.argv[2]
wb = openpyxl.load_workbook(src, read_only=True)
out = []
for sheet, prefix in ((wb.worksheets[0], 'g'), (wb.worksheets[1], 'b')):
    for row in sheet.iter_rows(min_row=4, values_only=True):
        if not row or row[0] is None or not row[3]:
            continue
        food = {'id': f'{prefix}{row[0]}', 'name': str(row[3]).strip(),
                'synonyms': (str(row[4]).strip() if row[4] else None),
                'category': (str(row[5]).split(';')[0].strip() if row[5] else None)}
        micros = {}
        for key, idx in COLS.items():
            v = num(row[idx]) if idx < len(row) else None
            if key in MAIN:
                food[key] = v if v is not None else (0 if key in ('kcal', 'fat_g', 'carbs_g', 'protein_g') else None)
            elif v is not None:
                micros[key] = v
        food['micros'] = micros
        out.append(food)
json.dump({'source': 'Base de données suisse des valeurs nutritives V 7.1 (OSAV), naehrwertdaten.ch',
           'foods': out}, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'aliments')
