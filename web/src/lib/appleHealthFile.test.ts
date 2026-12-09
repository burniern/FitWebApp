import { Blob as NodeBlob } from 'node:buffer';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  AppleFileError,
  appleHealthImportContent,
  findExportEntry,
  readAppleHealthFile,
  readZipDirectory,
} from './appleHealthFile';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [
<!ATTLIST HealthData locale CDATA #REQUIRED>
]>
<HealthData locale="de_CH">
 <Record type="HKQuantityTypeIdentifierBodyMass" sourceName="Waage" unit="kg" startDate="2026-12-01 07:00:00 +0100" endDate="2026-12-01 07:00:00 +0100" value="71.2"/>
 <Record type="HKQuantityTypeIdentifierStepCount" sourceName="iPhone" unit="count" startDate="2026-12-01 09:00:00 +0100" endDate="2026-12-01 10:00:00 +0100" value="4200"/>
 <Record type="HKQuantityTypeIdentifierStepCount" sourceName="Léa’s Watch" unit="count" startDate="2026-12-01 09:00:00 +0100" endDate="2026-12-01 10:00:00 +0100" value="4500"/>
 <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Watch" unit="count/min" startDate="2026-12-01 09:00:00 +0100" endDate="2026-12-01 09:00:00 +0100" value="88"/>
</HealthData>
`;

interface ZipFile {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
}

/** Petite archive ZIP (méthodes 0 ou 8), éventuellement au format ZIP64 (tailles et positions sur 64 bits). */
function makeZip(files: ZipFile[], zip64 = false): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const body = f.deflate ? new Uint8Array(deflateRawSync(f.data)) : f.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, f.deflate ? 8 : 0, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, body);
    const extra = zip64 ? new DataView(new ArrayBuffer(28)) : null;
    if (extra) {
      extra.setUint16(0, 0x0001, true);
      extra.setUint16(2, 24, true);
      extra.setBigUint64(4, BigInt(f.data.length), true);
      extra.setBigUint64(12, BigInt(body.length), true);
      extra.setBigUint64(20, BigInt(offset), true);
    }
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(10, f.deflate ? 8 : 0, true);
    cd.setUint32(20, zip64 ? 0xffffffff : body.length, true);
    cd.setUint32(24, zip64 ? 0xffffffff : f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint16(30, extra ? 28 : 0, true);
    cd.setUint32(42, zip64 ? 0xffffffff : offset, true);
    central.push(new Uint8Array(cd.buffer), name, ...(extra ? [new Uint8Array(extra.buffer)] : []));
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const tail: Uint8Array[] = [];
  if (zip64) {
    const e64 = new DataView(new ArrayBuffer(56));
    e64.setUint32(0, 0x06064b50, true);
    e64.setBigUint64(32, BigInt(files.length), true);
    e64.setBigUint64(40, BigInt(cdSize), true);
    e64.setBigUint64(48, BigInt(offset), true);
    const loc = new DataView(new ArrayBuffer(20));
    loc.setUint32(0, 0x07064b50, true);
    loc.setBigUint64(8, BigInt(offset + cdSize), true);
    tail.push(new Uint8Array(e64.buffer), new Uint8Array(loc.buffer));
  }
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, zip64 ? 0xffff : files.length, true);
  eocd.setUint16(10, zip64 ? 0xffff : files.length, true);
  eocd.setUint32(12, zip64 ? 0xffffffff : cdSize, true);
  eocd.setUint32(16, zip64 ? 0xffffffff : offset, true);
  const all = [...chunks, ...central, ...tail, new Uint8Array(eocd.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const blobOf = (data: Uint8Array | string) => new NodeBlob([data]) as unknown as Blob;
const xmlBytes = new TextEncoder().encode(XML);

describe('lecture d’un export Apple Santé (navigateur)', () => {
  it('export.zip compressé (deflate) : agrégats retenus seulement', async () => {
    const zip = makeZip([
      { name: 'apple_health_export/export_cda.xml', data: new TextEncoder().encode('<ClinicalDocument/>') },
      { name: 'apple_health_export/export.xml', data: xmlBytes, deflate: true },
    ]);
    const progress: number[] = [];
    const d = await readAppleHealthFile(blobOf(zip), { onProgress: (r) => progress.push(r) });
    expect(d.weights).toEqual([{ date: '2026-12-01', weight_kg: 71.2 }]);
    expect(d.wellbeing).toEqual([{ date: '2026-12-01', steps: 4500, sleep_min: null, resting_hr: null }]);
    expect(progress.at(-1)).toBe(1);
    const doc = JSON.parse(appleHealthImportContent(d)) as Record<string, unknown>;
    expect(doc.format).toBe('fitwebapp-import');
    expect(Object.keys(doc).sort()).toEqual(['blood_pressure', 'format', 'version', 'weights', 'wellbeing']);
  });

  it('ZIP64 non compressé et export.xml seul', async () => {
    const zip = makeZip([{ name: 'apple_health_export/export.xml', data: xmlBytes }], true);
    const entries = await readZipDirectory(blobOf(zip));
    expect(findExportEntry(entries)?.uncompressedSize).toBe(xmlBytes.length);
    expect((await readAppleHealthFile(blobOf(zip))).weights).toHaveLength(1);
    expect((await readAppleHealthFile(blobOf(XML))).wellbeing[0]!.steps).toBe(4500);
  });

  it('filtre « à partir du »', async () => {
    const d = await readAppleHealthFile(blobOf(XML), { from: '2026-12-02' });
    expect(d.weights).toEqual([]);
  });

  it('refuse entités XML, archive sans export.xml et fichiers étrangers', async () => {
    const code = async (b: Blob) => {
      try {
        await readAppleHealthFile(b);
      } catch (e) {
        return e instanceof AppleFileError ? e.code : String(e);
      }
      return null;
    };
    const xxe = `<?xml version="1.0"?><!DOCTYPE HealthData [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><HealthData>&xxe;</HealthData>`;
    expect(await code(blobOf(xxe))).toBe('entities');
    expect(await code(blobOf(makeZip([{ name: 'photo.jpg', data: new Uint8Array([1, 2, 3]) }])))).toBe('noExport');
    expect(await code(blobOf('<svg/>'))).toBe('not_health');
    expect(await code(blobOf(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])))).toBe('notZip');
  });
});
