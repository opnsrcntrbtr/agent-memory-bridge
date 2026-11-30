import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import type { Readable } from "node:stream";
import { createInflateRaw, deflateRawSync } from "node:zlib";

export interface ZipEntryInfo {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

/** List entries in a standard ZIP archive without extracting it to disk or RAM. */
export async function listZipEntries(zipPath: string): Promise<ZipEntryInfo[]> {
  const handle = await open(zipPath, "r");
  try {
    const stat = await handle.stat();
    const tailLen = Math.min(stat.size, 65_557);
    const tailBuf = Buffer.alloc(tailLen);
    await handle.read(tailBuf, 0, tailLen, stat.size - tailLen);

    let eocdOffset = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === EOCD_SIGNATURE) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error(`Invalid ZIP archive (EOCD not found): ${zipPath}`);
    }

    const totalEntries = tailBuf.readUInt16LE(eocdOffset + 10);
    const cdSize = tailBuf.readUInt32LE(eocdOffset + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdOffset + 16);

    const cdBuf = Buffer.alloc(cdSize);
    await handle.read(cdBuf, 0, cdSize, cdOffset);

    const entries: ZipEntryInfo[] = [];
    let cursor = 0;
    for (let idx = 0; idx < totalEntries && cursor + 46 <= cdBuf.length; idx++) {
      if (cdBuf.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
        throw new Error("Invalid Central Directory header signature");
      }
      const compressionMethod = cdBuf.readUInt16LE(cursor + 10);
      const compressedSize = cdBuf.readUInt32LE(cursor + 20);
      const uncompressedSize = cdBuf.readUInt32LE(cursor + 24);
      const fileNameLen = cdBuf.readUInt16LE(cursor + 28);
      const extraLen = cdBuf.readUInt16LE(cursor + 30);
      const commentLen = cdBuf.readUInt16LE(cursor + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(cursor + 42);

      const fileName = cdBuf.toString("utf8", cursor + 46, cursor + 46 + fileNameLen);
      entries.push({
        fileName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });

      cursor += 46 + fileNameLen + extraLen + commentLen;
    }

    return entries;
  } finally {
    await handle.close();
  }
}

/** Open a streaming `Readable` for a single ZIP entry (constant memory). */
export async function openZipEntryStream(
  zipPath: string,
  entryName: string,
): Promise<Readable | null> {
  const entries = await listZipEntries(zipPath);
  const entry = entries.find(
    (e) => e.fileName === entryName || e.fileName.endsWith(`/${entryName}`),
  );
  if (!entry) return null;

  const handle = await open(zipPath, "r");
  let dataStart: number;
  try {
    const lfh = Buffer.alloc(30);
    await handle.read(lfh, 0, 30, entry.localHeaderOffset);
    if (lfh.readUInt32LE(0) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`Invalid local file header for ${entry.fileName}`);
    }
    const nameLen = lfh.readUInt16LE(26);
    const extraLen = lfh.readUInt16LE(28);
    dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  } finally {
    await handle.close();
  }

  if (entry.compressedSize === 0) {
    const empty = createReadStream(zipPath, { start: dataStart, end: dataStart - 1 });
    return empty;
  }

  const rawStream = createReadStream(zipPath, {
    start: dataStart,
    end: dataStart + entry.compressedSize - 1,
  });

  if (entry.compressionMethod === 0) {
    return rawStream;
  }
  if (entry.compressionMethod === 8) {
    const inflater = createInflateRaw();
    rawStream.on("error", (err) => inflater.destroy(err));
    rawStream.pipe(inflater);
    return inflater;
  }

  rawStream.destroy();
  throw new Error(
    `Unsupported ZIP compression method ${entry.compressionMethod} for ${entry.fileName}`,
  );
}

/** Read a small ZIP entry (e.g. `projects.json` or `memories.json`) as UTF-8 text. */
export async function readZipEntryText(zipPath: string, entryName: string): Promise<string | null> {
  const stream = await openZipEntryStream(zipPath, entryName);
  if (!stream) return null;

  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a valid deflated ZIP archive in memory (used in tests and fixtures). */
export function createDeflatedZip(
  entries: Array<{ name: string; content: string | Buffer }>,
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const item of entries) {
    const nameBuf = Buffer.from(item.name, "utf8");
    const rawBuf =
      typeof item.content === "string" ? Buffer.from(item.content, "utf8") : item.content;
    const deflated = deflateRawSync(rawBuf);
    const sum = crc32(rawBuf);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // flags
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(sum, 14);
    lfh.writeUInt32LE(deflated.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(sum, 16);
    cdh.writeUInt32LE(deflated.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, deflated);
    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + deflated.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}
