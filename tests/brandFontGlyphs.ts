import { brotliDecompressSync } from 'node:zlib';

/** Test helper: reads one glyph's raw outline and advance width from a brand font file. */
export interface FontGlyph {
  id: number;
  advance: number;
  outline: string;
}

type Tables = Map<string, Buffer>;

// Table tags a WOFF2 directory entry can name by index (WOFF2 spec, section 5.1).
const WOFF2_TAGS =
  'cmap,head,hhea,hmtx,maxp,name,OS/2,post,cvt ,fpgm,glyf,loca,prep,CFF ,VORG,EBDT,EBLC,gasp,hdmx,kern,LTSH,PCLT,VDMX,vhea,vmtx,BASE,GDEF,GPOS,GSUB'.split(
    ',',
  );

function woff2Tables(file: Buffer): Tables {
  const count = file.readUInt16BE(12);
  const compressedSize = file.readUInt32BE(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (;;) {
      const byte = file[at++];
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
  };
  const entries: Array<{ tag: string; length: number }> = [];
  for (let i = 0; i < count; i++) {
    const flags = file[at++];
    let tag = WOFF2_TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      tag = file.toString('latin1', at, at + 4);
      at += 4;
    }
    const length = base128();
    // The brand files hold CFF outlines, so no table is stored transformed.
    if (flags >> 6) throw new Error(`transformed table ${tag} is not supported`);
    entries.push({ tag, length });
  }
  const data = brotliDecompressSync(file.subarray(at, at + compressedSize));
  let offset = 0;
  return new Map(
    entries.map(({ tag, length }) => [tag, data.subarray(offset, (offset += length))]),
  );
}

function table(tables: Tables, tag: string): Buffer {
  const found = tables.get(tag);
  if (!found) throw new Error(`font has no ${tag} table`);
  return found;
}

/** Glyph id for a character, from the format 4 cmap every brand file carries. */
function glyphId(cmap: Buffer, code: number): number {
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const start = cmap.readUInt32BE(4 + i * 8 + 4);
    if (cmap.readUInt16BE(start) !== 4) continue;
    const size = cmap.readUInt16BE(start + 6);
    for (let end = start + 14; end < start + 14 + size; end += 2) {
      if (cmap.readUInt16BE(end) < code) continue;
      const first = cmap.readUInt16BE(end + size + 2);
      if (first > code) break;
      const delta = cmap.readUInt16BE(end + size * 2 + 2);
      const rangeAt = end + size * 3 + 2;
      const range = cmap.readUInt16BE(rangeAt);
      if (!range) return (code + delta) & 0xffff;
      return (cmap.readUInt16BE(rangeAt + range + (code - first) * 2) + delta) & 0xffff;
    }
  }
  throw new Error(`no glyph for U+${code.toString(16)}`);
}

/** Reads a CFF INDEX: its items and the position right after it. */
function cffIndex(cff: Buffer, at: number): { items: Buffer[]; end: number } {
  const count = cff.readUInt16BE(at);
  if (!count) return { items: [], end: at + 2 };
  const width = cff[at + 2];
  const base = at + 3 + (count + 1) * width - 1;
  const offset = (i: number) => base + cff.readUIntBE(at + 3 + i * width, width);
  const items = Array.from({ length: count }, (_, i) => cff.subarray(offset(i), offset(i + 1)));
  return { items, end: offset(count) };
}

/** Offset of the CharStrings INDEX (operator 17) in the CFF Top DICT. */
function charStringsOffset(dict: Buffer): number {
  let operand = 0;
  for (let i = 0; i < dict.length;) {
    const byte = dict[i++];
    if (byte === 17) return operand;
    if (byte === 12) i += 1;
    else if (byte === 28) operand = dict.readInt16BE((i += 2) - 2);
    else if (byte === 29) operand = dict.readInt32BE((i += 4) - 4);
    else if (byte === 30) while ((dict[i++] & 0x0f) !== 0x0f);
    else if (byte >= 247 && byte <= 250) operand = (byte - 247) * 256 + dict[i++] + 108;
    else if (byte >= 251 && byte <= 254) operand = -(byte - 251) * 256 - dict[i++] - 108;
    else if (byte >= 32) operand = byte - 139;
  }
  throw new Error('CFF font has no CharStrings');
}

export function readGlyph(woff2: Buffer, character: string): FontGlyph {
  const tables = woff2Tables(woff2);
  const id = glyphId(table(tables, 'cmap'), character.codePointAt(0) ?? 0);
  const cff = table(tables, 'CFF ');
  const topDict = cffIndex(cff, cffIndex(cff, cff[2]).end).items[0];
  const metrics = table(tables, 'hhea').readUInt16BE(34);
  return {
    id,
    advance: table(tables, 'hmtx').readUInt16BE(Math.min(id, metrics - 1) * 4),
    outline: cffIndex(cff, charStringsOffset(topDict)).items[id].toString('hex'),
  };
}
