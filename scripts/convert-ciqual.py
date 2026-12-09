"""Convertit la table Ciqual 2025 (ANSES, fichiers XML officiels) en JSON embarqué : plats composés et pâtisseries.

Usage :
  python3 -I scripts/convert-ciqual.py <dossier_xml> server/src/seed/swiss-foods.json server/src/seed/ciqual-foods.json

Source : « Table de composition nutritionnelle des aliments Ciqual 2025 », ANSES, version du 2025-11-03 publiée le
2025-11-19, https://doi.org/10.57745/RDMHWY (Recherche Data Gouv). Licence Ouverte / Open Licence 2.0 (Etalab) :
réutilisation libre, y compris commerciale, sous réserve de mentionner la source et la date de mise à jour.
Fichiers utilisés : alim_2025_11_03.xml, alim_grp_2025_11_03.xml, compo_2025_11_03.xml (const_2025_11_03.xml
documente les codes de constituants repris ci-dessous).

Le script est lancé à la main par un développeur (comme scripts/convert-swiss-foods.py) : l'application ne
télécharge jamais la table. Sélection : groupe 01 « entrées et plats composés » (salades composées, soupes, plats
composés, pizzas / tartes / crêpes salées, sandwichs, feuilletés), sous-groupes 0705 « viennoiseries » et 0709
« gâteaux et pâtisseries ». Les aliments dont le nom français (sans accents ni casse) existe déjà dans la base
suisse sont écartés (déduplication : la base suisse reste la référence).

Valeurs : « traces » → 0 ; « < x » → x (borne supérieure, même règle que la base suisse) ; « - » → inconnue.
Noms : français et anglais officiels ; aucune traduction allemande ni italienne n'est publiée par l'ANSES."""
import json
import sys
import unicodedata
import xml.etree.ElementTree as ET

KEEP_SSGRP = {'0101', '0102', '0103', '0104', '0105', '0106', '0705', '0709'}

MAIN = {
    '328': 'kcal',        # Energie, Règlement UE N° 1169/2011 (kcal/100 g)
    '25000': 'protein_g',  # Protéines, N x facteur de Jones (g/100 g)
    '31000': 'carbs_g',    # Glucides (g/100 g)
    '40000': 'fat_g',      # Lipides (g/100 g)
    '34100': 'fiber_g',    # Fibres alimentaires (g/100 g)
    '32000': 'sugars_g',   # Sucres (g/100 g)
    '40302': 'sat_fat_g',  # AG saturés (g/100 g)
    '10004': 'salt_g',     # Sel chlorure de sodium (g/100 g)
}
MICROS = {
    '75100': 'cholesterol_mg', '10110': 'sodium_mg', '10190': 'potassium_mg', '10200': 'calcium_mg',
    '10120': 'magnesium_mg', '10150': 'phosphorus_mg', '10260': 'iron_mg', '10300': 'zinc_mg', '10530': 'iodine_ug',
    '51104': 'vit_a_ug', '56100': 'vit_b1_mg', '56200': 'vit_b2_mg', '56500': 'vit_b6_mg', '56600': 'vit_b12_ug',
    '56310': 'niacin_mg', '56700': 'folate_ug', '56400': 'pantothenic_mg', '55100': 'vit_c_mg', '52100': 'vit_d_ug',
    '53100': 'vit_e_mg', '60000': 'alcohol_g', '400': 'water_g',
}
REQUIRED = ('kcal', 'protein_g', 'carbs_g', 'fat_g')


def txt(el, tag):
    v = el.findtext(tag)
    return v.strip() if v else ''


def num(raw):
    s = raw.strip()
    if not s or s == '-':
        return None
    if s.lower() == 'traces':
        return 0.0
    s = s.lstrip('<').strip().replace(',', '.')
    try:
        return round(float(s), 3)
    except ValueError:
        return None


def fold(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn').lower().strip()


def main():
    src, swiss_path, dst = sys.argv[1], sys.argv[2], sys.argv[3]
    groups = {}
    for g in ET.parse(f'{src}/alim_grp_2025_11_03.xml').getroot():
        groups[txt(g, 'alim_ssgrp_code')] = {'fr': txt(g, 'alim_ssgrp_nom_fr'), 'en': txt(g, 'alim_ssgrp_nom_eng')}

    swiss = json.load(open(swiss_path, encoding='utf-8'))
    swiss_names = {fold(f['name']) for f in swiss['foods']}

    foods, skipped_dupes = {}, []
    for a in ET.parse(f'{src}/alim_2025_11_03.xml').getroot():
        ss = txt(a, 'alim_ssgrp_code')
        if ss not in KEEP_SSGRP:
            continue
        code, fr, en = txt(a, 'alim_code'), txt(a, 'alim_nom_fr'), txt(a, 'alim_nom_eng')
        if fold(fr) in swiss_names:
            skipped_dupes.append(fr)
            continue
        cat = groups.get(ss, {'fr': '', 'en': ''})
        foods[code] = {'id': code, 'name': fr, 'category': cat['fr'], 'ssgrp': ss,
                       'i18n': {'en': {'name': en, 'category': cat['en']}} if en else {}, 'micros': {}}

    for c in ET.parse(f'{src}/compo_2025_11_03.xml').getroot():
        code = txt(c, 'alim_code')
        f = foods.get(code)
        if f is None:
            continue
        const = txt(c, 'const_code')
        v = num(c.findtext('teneur') or '')
        if v is None:
            continue
        if const in MAIN:
            f[MAIN[const]] = v
        elif const in MICROS:
            f['micros'][MICROS[const]] = v

    out, incomplete = [], []
    for f in sorted(foods.values(), key=lambda x: int(x['id'])):
        if any(f.get(k) is None for k in REQUIRED):
            incomplete.append(f['name'])
            continue
        for k in MAIN.values():
            f.setdefault(k, None)
        if not f['i18n']:
            del f['i18n']
        out.append(f)

    json.dump({
        'source': 'Table de composition nutritionnelle des aliments Ciqual 2025 (ANSES), https://doi.org/10.57745/RDMHWY',
        'license': 'Licence Ouverte / Open Licence 2.0 (Etalab)',
        'version': 'ciqual-2025-11-03',
        'languages': ['fr', 'en'],
        'subgroups': sorted(KEEP_SSGRP),
        'foods': out,
    }, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(len(out), 'aliments retenus ;', len(skipped_dupes), 'doublons de la base suisse écartés ;',
          len(incomplete), 'écartés faute de valeurs (énergie, protéines, glucides, lipides)')
    for n in skipped_dupes:
        print('  doublon :', n)
    for n in incomplete:
        print('  incomplet :', n)


main()
