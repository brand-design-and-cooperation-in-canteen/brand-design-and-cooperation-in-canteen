import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/**
 * Pure Node.js ZIP asset hydrator: ensures public/assets/* from
 * 何世榴顾客端UI与项目交付/heshiliu-customer-app.zip exists even after a clean container restart.
 */
export function ensureCustomerAssetsHydrated(rootDir: string): void {
  const sentinel = path.join(rootDir, 'public', 'assets', 'heshiliu-gold-horizontal.png');
  if (fs.existsSync(sentinel)) return;

  const zipPath = path.join(
    rootDir,
    '何世榴顾客端UI与项目交付',
    'heshiliu-customer-app.zip',
  );
  if (!fs.existsSync(zipPath)) return;

  try {
    const buf = fs.readFileSync(zipPath);
    let eocdOffset = -1;
    const minOffset = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minOffset; i--) {
      if (buf.readUInt32LE(i) === EOCD_SIG) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) return;

    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    let offset = buf.readUInt32LE(eocdOffset + 16);

    for (let i = 0; i < totalEntries; i++) {
      if (buf.readUInt32LE(offset) !== CEN_SIG) break;
      const compression = buf.readUInt16LE(offset + 10);
      const compSize = buf.readUInt32LE(offset + 20);
      const nameLen = buf.readUInt16LE(offset + 28);
      const extraLen = buf.readUInt16LE(offset + 30);
      const commentLen = buf.readUInt16LE(offset + 32);
      const localHeaderOffset = buf.readUInt32LE(offset + 42);

      const rawName = buf
        .subarray(offset + 46, offset + 46 + nameLen)
        .toString('utf8')
        .replace(/\\/g, '/');

      offset += 46 + nameLen + extraLen + commentLen;

      if (!rawName.startsWith('public/assets/') || rawName.endsWith('/')) continue;
      if (rawName.includes('..')) continue;

      if (buf.readUInt32LE(localHeaderOffset) !== LOC_SIG) continue;
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compSize);

      let content: Buffer;
      if (compression === 0) {
        content = compressed;
      } else if (compression === 8) {
        content = zlib.inflateRawSync(compressed);
      } else {
        continue;
      }

      const assetsBaseDir = path.resolve(rootDir, 'public', 'assets');
      const destPath = path.resolve(rootDir, rawName);
      if (!destPath.startsWith(assetsBaseDir + path.sep)) continue;
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, content);
    }
  } catch (err) {
    console.warn('素材自动解压跳过：', err instanceof Error ? err.message : err);
  }
}
