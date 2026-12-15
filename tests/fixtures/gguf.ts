/** Builds a minimal synthetic GGUF v3 binary header padded to `totalBytes`. */
export function buildSyntheticGguf(options: {
  magic?: string;
  version?: number;
  tensorCount?: number;
  kv?: Array<{ key: string; value: string | string[] }>;
  totalBytes?: number;
} = {}): Buffer {
  const parts: Buffer[] = [];
  const header = Buffer.alloc(24);
  header.write(options.magic ?? 'GGUF', 0, 4, 'ascii');
  header.writeUInt32LE(options.version ?? 3, 4);
  header.writeBigUInt64LE(BigInt(options.tensorCount ?? 10), 8);
  const kv = options.kv ?? [
    { key: 'general.architecture', value: 'parakeet' },
    { key: 'general.name', value: 'Parakeet Test' },
    { key: 'general.languages', value: ['de', 'en'] },
  ];
  header.writeBigUInt64LE(BigInt(kv.length), 16);
  parts.push(header);

  const writeString = (value: string) => {
    const raw = Buffer.from(value, 'utf8');
    const len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(raw.byteLength), 0);
    parts.push(len, raw);
  };

  for (const entry of kv) {
    writeString(entry.key);
    const typeBuf = Buffer.alloc(4);
    if (typeof entry.value === 'string') {
      typeBuf.writeUInt32LE(8, 0);
      parts.push(typeBuf);
      writeString(entry.value);
    } else {
      typeBuf.writeUInt32LE(9, 0);
      parts.push(typeBuf);
      const arrMeta = Buffer.alloc(12);
      arrMeta.writeUInt32LE(8, 0);
      arrMeta.writeBigUInt64LE(BigInt(entry.value.length), 4);
      parts.push(arrMeta);
      for (const item of entry.value) {
        writeString(item);
      }
    }
  }

  const body = Buffer.concat(parts);
  const targetBytes = Math.max(body.byteLength, options.totalBytes ?? 2048);
  if (targetBytes === body.byteLength) return body;
  return Buffer.concat([body, Buffer.alloc(targetBytes - body.byteLength)]);
}
