import { describe, expect, it } from 'vitest';
import { AppleHealthError, AppleHealthParser, APPLE_MAX_TAG, decodeXmlText, parseAppleHealthXml } from './appleHealth';

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [
<!ELEMENT HealthData (ExportDate,Me,(Record|Workout)*)>
<!ATTLIST HealthData locale CDATA #REQUIRED>
<!ATTLIST Record type CDATA #REQUIRED unit CDATA #IMPLIED value CDATA #IMPLIED>
]>
<HealthData locale="fr_CH">
 <ExportDate value="2026-12-01 20:00:00 +0100"/>
 <Me HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexNotSet"/>
`;
const rec = (type: string, start: string, end: string, value: string, extra = '') =>
  ` <Record type="${type}" sourceName="${extra || 'iPhone de Léa'}" unit="count" creationDate="${end}" startDate="${start}" endDate="${end}" value="${value}"/>\n`;

const SAMPLE =
  HEAD +
  rec('HKQuantityTypeIdentifierBodyMass', '2026-11-30 07:00:00 +0100', '2026-11-30 07:00:00 +0100', '70.4').replace('unit="count"', 'unit="kg"') +
  rec('HKQuantityTypeIdentifierBodyMass', '2026-11-30 19:00:00 +0100', '2026-11-30 19:00:00 +0100', '154').replace('unit="count"', 'unit="lb"') +
  rec('HKQuantityTypeIdentifierStepCount', '2026-11-30 08:00:00 +0100', '2026-11-30 09:00:00 +0100', '3000') +
  rec('HKQuantityTypeIdentifierStepCount', '2026-11-30 12:00:00 +0100', '2026-11-30 13:00:00 +0100', '2500') +
  rec('HKQuantityTypeIdentifierStepCount', '2026-11-30 08:00:00 +0100', '2026-11-30 09:00:00 +0100', '6000', 'Apple Watch') +
  rec('HKQuantityTypeIdentifierRestingHeartRate', '2026-11-30 06:00:00 +0100', '2026-11-30 06:00:00 +0100', '58') +
  rec('HKQuantityTypeIdentifierRestingHeartRate', '2026-11-30 22:00:00 +0100', '2026-11-30 22:00:00 +0100', '61') +
  rec('HKQuantityTypeIdentifierBloodPressureSystolic', '2026-11-30 07:10:12 +0100', '2026-11-30 07:10:12 +0100', '128') +
  rec('HKQuantityTypeIdentifierBloodPressureDiastolic', '2026-11-30 07:10:40 +0100', '2026-11-30 07:10:40 +0100', '82') +
  rec('HKQuantityTypeIdentifierBloodPressureSystolic', '2026-11-30 21:00:00 +0100', '2026-11-30 21:00:00 +0100', '140') +
  rec('HKCategoryTypeIdentifierSleepAnalysis', '2026-11-29 23:00:00 +0100', '2026-11-30 03:00:00 +0100', 'HKCategoryValueSleepAnalysisAsleepCore') +
  rec('HKCategoryTypeIdentifierSleepAnalysis', '2026-11-30 03:00:00 +0100', '2026-11-30 06:30:00 +0100', 'HKCategoryValueSleepAnalysisAsleepREM') +
  rec('HKCategoryTypeIdentifierSleepAnalysis', '2026-11-29 22:30:00 +0100', '2026-11-30 07:00:00 +0100', 'HKCategoryValueSleepAnalysisInBed') +
  rec('HKQuantityTypeIdentifierHeartRate', '2026-11-30 10:00:00 +0100', '2026-11-30 10:00:00 +0100', '95') +
  rec('HKQuantityTypeIdentifierStepCount', '2025-01-01 10:00:00 +0100', '2025-01-01 11:00:00 +0100', '999') +
  ' <!-- commentaire <Record type="HKQuantityTypeIdentifierStepCount"/> -->\n' +
  '</HealthData>\n';

describe('parseAppleHealthXml', () => {
  it('garde poids, pas, FC au repos, tension et sommeil ; ignore le reste', () => {
    const d = parseAppleHealthXml(SAMPLE);
    expect(d.records).toBe(15);
    // Dernière pesée du jour, convertie de lb en kg.
    expect(d.weights).toEqual([{ date: '2026-11-30', weight_kg: 69.85 }]);
    const day = d.wellbeing.find((w) => w.date === '2026-11-30')!;
    // iPhone 5500 vs Watch 6000 : la source la plus élevée, pas la somme.
    expect(day.steps).toBe(6000);
    // 4 h + 3 h 30 endormi ; « au lit » ignoré ; attribué au jour du réveil.
    expect(day.sleep_min).toBe(450);
    expect(day.resting_hr).toBe(60);
    // Systolique et diastolique appariées à la minute ; la systolique seule est ignorée.
    expect(d.blood_pressure).toEqual([{ measured_at: '2026-11-30T06:10:00.000Z', systolic: 128, diastolic: 82 }]);
    expect(d.wellbeing.map((w) => w.date)).toEqual(['2025-01-01', '2026-11-30']);
  });

  it('filtre « à partir du »', () => {
    const d = parseAppleHealthXml(SAMPLE, { from: '2026-01-01' });
    expect(d.wellbeing.map((w) => w.date)).toEqual(['2026-11-30']);
  });

  it('lecture en flux : résultat identique quel que soit le découpage', () => {
    const whole = parseAppleHealthXml(SAMPLE);
    for (const size of [1, 7, 64, 1000]) {
      const p = new AppleHealthParser();
      for (let i = 0; i < SAMPLE.length; i += size) p.push(SAMPLE.slice(i, i + size));
      expect(p.finish()).toEqual(whole);
    }
  });
});

describe('sécurité du lecteur XML', () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof AppleHealthError ? e.code : 'other';
    }
    return null;
  };

  it('refuse les entités externes (XXE) et internes', () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE HealthData [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><HealthData><Record type="x" value="&xxe;"/></HealthData>`;
    expect(code(() => parseAppleHealthXml(xxe))).toBe('entities');
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><HealthData/>`;
    expect(code(() => parseAppleHealthXml(bomb))).toBe('entities');
    const outside = `<HealthData><!ENTITY a "b"><Record/></HealthData>`;
    expect(code(() => parseAppleHealthXml(outside))).toBe('entities');
    const ref = `<HealthData><Record type="HKQuantityTypeIdentifierStepCount" sourceName="&ext;" startDate="2026-11-30 08:00:00 +0100" endDate="2026-11-30 08:00:00 +0100" value="1"/></HealthData>`;
    expect(code(() => parseAppleHealthXml(ref))).toBe('entities');
  });

  it('décode seulement les entités prédéfinies et numériques', () => {
    expect(decodeXmlText('Léa &amp; Tom &lt;3 &#233;&#x41;')).toBe('Léa & Tom <3 éA');
    expect(code(() => decodeXmlText('&#0;'))).toBe('malformed');
    expect(code(() => decodeXmlText('&amp'))).toBe('malformed');
  });

  it('refuse un fichier qui n’est pas un export Apple Santé', () => {
    expect(code(() => parseAppleHealthXml('<?xml version="1.0"?><svg></svg>'))).toBe('not_health');
    expect(code(() => parseAppleHealthXml(''))).toBe('not_health');
  });

  it('refuse une balise géante sans fin', () => {
    const p = new AppleHealthParser();
    p.push('<HealthData>');
    expect(code(() => p.push(`<Record value="${'x'.repeat(APPLE_MAX_TAG + 10)}`))).toBe('malformed');
  });
});
