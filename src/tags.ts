import { decodeUnicodeEscapes } from "./text.js";

export type DxfValue = string | number;

type DxfTag = readonly [code: number, value: DxfValue];

export interface DxfRecord {
  type: string;
  codes: number[];
  values: DxfValue[];
}

type TagKind = "double" | "int16" | "int32" | "int64" | "byte" | "chunk" | "text";

const TAG_RANGES: readonly (readonly [first: number, last: number, kind: TagKind])[] = [
  [10, 59, "double"],
  [60, 79, "int16"],
  [90, 99, "int32"],
  [110, 149, "double"],
  [160, 169, "int64"],
  [170, 179, "int16"],
  [210, 239, "double"],
  [270, 289, "int16"],
  [290, 299, "byte"],
  [310, 319, "chunk"],
  [370, 389, "int16"],
  [400, 409, "int16"],
  [420, 459, "int32"],
  [460, 469, "double"],
  [1004, 1004, "chunk"],
  [1010, 1059, "double"],
  [1060, 1070, "int16"],
  [1071, 1071, "int32"],
];
const TAG_KINDS = TAG_RANGES.reduce<TagKind[]>((kinds, [first, last, kind]) => {
  for (let code = first; code <= last; code++) kinds[code] = kind;
  return kinds;
}, []);
const BINARY_VALUES: Readonly<
  Record<
    Exclude<TagKind, "chunk" | "text">,
    readonly [bytes: number, read: (view: DataView, at: number) => number]
  >
> = {
  double: [8, (view, at) => view.getFloat64(at, true)],
  int16: [2, (view, at) => view.getInt16(at, true)],
  int32: [4, (view, at) => view.getInt32(at, true)],
  int64: [8, (view, at) => Number(view.getBigInt64(at, true))],
  byte: [1, (view, at) => view.getUint8(at)],
};
const BINARY_SENTINEL = [..."AutoCAD Binary DXF\r\n\x1a\0"].map((char) => char.charCodeAt(0));
const UNICODE_VERSION = "AC1021";
const DEFAULT_ENCODING = "windows-1252";
const CODEPAGE_ENCODINGS: Readonly<Record<string, string>> = {
  "874": "windows-874",
  "932": "shift_jis",
  "936": "gbk",
  "949": "euc-kr",
  "950": "big5",
  "1250": "windows-1250",
  "1251": "windows-1251",
  "1252": DEFAULT_ENCODING,
  "1253": "windows-1253",
  "1254": "windows-1254",
  "1255": "windows-1255",
  "1256": "windows-1256",
  "1257": "windows-1257",
  "1258": "windows-1258",
};

function* asciiTags(text: string): Generator<DxfTag> {
  const newline = text.includes("\n") ? "\n" : "\r";
  const lineEnd = (from: number) => {
    const end = text.indexOf(newline, from);
    return end < 0 ? text.length : end;
  };
  let position = 0;
  while (position < text.length) {
    const codeEnd = lineEnd(position);
    const valueEnd = lineEnd(codeEnd + 1);
    const code = Number.parseInt(text.slice(position, codeEnd), 10);
    if (Number.isNaN(code)) {
      throw new Error(`Invalid DXF group code "${text.slice(position, codeEnd).trim()}"`);
    }
    const raw = text.slice(codeEnd + 1, text[valueEnd - 1] === "\r" ? valueEnd - 1 : valueEnd);
    const kind = TAG_KINDS[code] ?? "text";
    if (kind === "text" || kind === "chunk") {
      yield [code, decodeUnicodeEscapes(raw)];
    } else {
      const value = kind === "double" ? Number.parseFloat(raw) : Number.parseInt(raw, 10);
      if (Number.isNaN(value)) {
        throw new Error(`Invalid DXF value "${raw.trim()}" for group code ${code}`);
      }
      yield [code, value];
    }
    position = valueEnd + 1;
  }
}

function* binaryTags(data: Uint8Array, decoder: TextDecoder): Generator<DxfTag> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const wideCodes = data[BINARY_SENTINEL.length + 1] === 0;
  let position = BINARY_SENTINEL.length;
  const take = (bytes: number) => {
    position += bytes;
    if (position > data.length) throw new Error("Truncated binary DXF");
    return position - bytes;
  };
  while (position < data.length) {
    const short = wideCodes ? 0 : data[take(1)];
    const code = wideCodes || short === 255 ? view.getUint16(take(2), true) : short;
    const kind = TAG_KINDS[code] ?? "text";
    if (kind === "chunk") {
      take(data[take(1)]);
      yield [code, ""];
    } else if (kind === "text") {
      const terminator = data.indexOf(0, position);
      const end = terminator < 0 ? data.length : terminator;
      yield [code, decodeUnicodeEscapes(decoder.decode(data.subarray(position, end)))];
      position = end + 1;
    } else {
      const [bytes, read] = BINARY_VALUES[kind];
      yield [code, read(view, take(bytes))];
    }
  }
}

function textDecoder(encoding: string): TextDecoder {
  try {
    return new TextDecoder(encoding);
  } catch {
    return new TextDecoder();
  }
}

function tagSource(data: Uint8Array, encoding: string): () => Generator<DxfTag> {
  const decoder = textDecoder(encoding);
  if (BINARY_SENTINEL.every((byte, i) => data[i] === byte)) {
    return () => binaryTags(data, decoder);
  }
  const text = decoder.decode(data);
  return () => asciiTags(text);
}

function headerEncoding(tags: Iterable<DxfTag>): string {
  let variable: DxfValue = "";
  let version = "";
  let codepage = "";
  for (const [code, value] of tags) {
    if (code === 0 && value === "ENDSEC") break;
    if (code === 9) variable = value;
    else if (variable === "$ACADVER" && code === 1) version = `${value}`;
    else if (variable === "$DWGCODEPAGE" && code === 3) codepage = `${value}`;
  }
  if (version >= UNICODE_VERSION) return "utf-8";
  return CODEPAGE_ENCODINGS[/\d+$/.exec(codepage)?.[0] ?? ""] ?? DEFAULT_ENCODING;
}

export function* dxfRecords(data: Uint8Array): Generator<DxfRecord> {
  let tags = tagSource(data, "utf-8");
  const encoding = headerEncoding(tags());
  if (encoding !== "utf-8") tags = tagSource(data, encoding);
  let record: DxfRecord | undefined;
  for (const [code, value] of tags()) {
    if (code !== 0) {
      record?.codes.push(code);
      record?.values.push(value);
      continue;
    }
    if (record) yield record;
    record = { type: `${value}`.trim(), codes: [], values: [] };
    if (record.type === "EOF") break;
  }
  if (record) yield record;
}

export function tagValue(record: DxfRecord, code: number): DxfValue | undefined {
  const index = record.codes.indexOf(code);
  return index < 0 ? undefined : record.values[index];
}

export function tagNumber(record: DxfRecord, code: number, fallback = 0): number {
  const value = tagValue(record, code);
  return typeof value === "number" ? value : fallback;
}

export function tagText(record: DxfRecord, code: number): string {
  const value = tagValue(record, code);
  return value === undefined ? "" : `${value}`;
}
