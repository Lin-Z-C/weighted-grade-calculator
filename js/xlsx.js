/**
 * 学分秤 · Excel（.xlsx）导入
 *
 * 纯原生实现、零第三方依赖：
 * 1. 直接读取 ZIP 中央目录定位各部件（xlsx 本质是一个 ZIP 包）；
 * 2. 用浏览器 / Node 内置的 DecompressionStream('deflate-raw') 解压；
 * 3. 轻量解析 workbook.xml、sharedStrings.xml、styles.xml 与工作表 XML，还原为二维表格；
 * 4. 交给 calc.js 的 parseTableRows，与 CSV 共用同一套列识别、合并与校验逻辑。
 *
 * 支持：共享字符串（含富文本）、内联字符串、公式缓存值、错误值原样保留、
 * 百分比格式权重（40% 在 XML 中是 0.4，会自动换算回 40）、自定义日期/数字格式不影响。
 */

import { parseTableRows, LIMITS } from './calc.js';

const MAX_SHEETS = 30;
const MAX_XLSX_BYTES = 8 * 1024 * 1024;

/* -------------------------------------------------------------------------- */
/* 文本与 XML 小工具                                                           */
/* -------------------------------------------------------------------------- */

/**
 * 文本文件解码：优先 UTF-8；出现替换字符时回退 GBK
 * （中文 Windows 下 Excel “另存为 CSV” 默认是 GBK 编码）。
 */
export function decodeTextBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.includes('\uFFFD')) {
    try {
      const gbk = new TextDecoder('gbk').decode(bytes);
      if (!gbk.includes('\uFFFD')) text = gbk;
    } catch {
      // 环境不支持 GBK 时保留 UTF-8 结果
    }
  }
  return text;
}

const NAMED_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeXml(text) {
  return String(text ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : match;
  });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 读取标签属性，支持命名空间前缀（如 r:id）。找不到返回 null。 */
function attrOf(tag, name) {
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = re.exec(tag);
  return m ? decodeXml(m[1] !== undefined ? m[1] : m[2]) : null;
}

/** 提取一段 XML 里所有 <t> 文本（富文本会拆成多个 <r><t>，注音 <rPh> 会被忽略）。 */
function extractTextRuns(xml) {
  const cleaned = String(xml ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(cleaned))) out += decodeXml(m[1] || '');
  return out;
}

/* -------------------------------------------------------------------------- */
/* ZIP 读取                                                                    */
/* -------------------------------------------------------------------------- */

function findEocd(view, length) {
  const min = Math.max(0, length - 22 - 0xffff);
  for (let i = length - 22; i >= min; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

function readZipDirectory(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const eocd = findEocd(view, bytes.length);
  if (eocd < 0) throw new Error('不是有效的 xlsx 文件（ZIP 目录损坏）');

  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('xlsx 文件过大，暂不支持 ZIP64 格式');

  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 读取 ZIP 内某个部件的文本内容；不存在返回 null。 */
async function readZipText(buffer, entries, name) {
  const entry = entries.get(name);
  if (!entry) return null;
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (entry.localOffset + 30 > bytes.length || view.getUint32(entry.localOffset, true) !== 0x04034b50) {
    throw new Error('xlsx 文件结构损坏');
  }
  const nameLen = view.getUint16(entry.localOffset + 26, true);
  const extraLen = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const data = bytes.subarray(start, start + entry.compSize);

  if (entry.method === 0) return new TextDecoder('utf-8').decode(data);
  if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持直接读取 xlsx，请在 Excel / WPS 中另存为 CSV 后再导入');
    }
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out = await new Response(stream).arrayBuffer();
    return new TextDecoder('utf-8').decode(out);
  }
  throw new Error('xlsx 使用了不支持的压缩方式');
}

/* -------------------------------------------------------------------------- */
/* 工作簿 / 共享字符串 / 样式                                                   */
/* -------------------------------------------------------------------------- */

function resolveTarget(target) {
  let t = String(target || '').replace(/\\/g, '/');
  if (t.startsWith('/')) return t.slice(1);
  t = `xl/${t}`;
  const parts = [];
  for (const seg of t.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function parseSheetList(workbookXml, relsXml, entries) {
  const targets = new Map();
  if (relsXml) {
    const re = /<Relationship\b[^>]*?\/?>/g;
    let m;
    while ((m = re.exec(relsXml))) {
      const id = attrOf(m[0], 'Id');
      const target = attrOf(m[0], 'Target');
      const type = attrOf(m[0], 'Type') || '';
      if (id && target && (type === '' || type.endsWith('/worksheet'))) {
        targets.set(id, resolveTarget(target));
      }
    }
  }

  const sheets = [];
  const sheetRe = /<sheet\b[^>]*?\/?>/g;
  let m;
  while ((m = sheetRe.exec(workbookXml || ''))) {
    const name = attrOf(m[0], 'name') || `工作表 ${sheets.length + 1}`;
    const rid = attrOf(m[0], 'r:id');
    const path = rid ? targets.get(rid) : null;
    if (path && entries.has(path)) sheets.push({ name, path });
  }

  if (sheets.length === 0) {
    // 兜底：没有 rels 时按文件名顺序读取 xl/worksheets/*.xml
    const names = [...entries.keys()]
      .filter((k) => /^xl\/worksheets\/[^/]+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    names.forEach((path, idx) => sheets.push({ name: `工作表 ${idx + 1}`, path }));
  }
  return sheets.slice(0, MAX_SHEETS);
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const list = [];
  const re = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>|<si(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(xml))) list.push(extractTextRuns(m[1] || ''));
  return list;
}

/** 返回“按样式下标标记是否为百分比格式”的集合。 */
function parsePercentStyles(xml) {
  const percentStyles = new Set();
  if (!xml) return percentStyles;

  const percentFmtIds = new Set([9, 10]); // Excel 内置百分比格式
  const nfRe = /<(?:[\w.-]+:)?numFmt\b[^>]*\/?>/g;
  let m;
  while ((m = nfRe.exec(xml))) {
    const id = Number(attrOf(m[0], 'numFmtId'));
    const code = attrOf(m[0], 'formatCode') || '';
    if (Number.isFinite(id) && code.includes('%')) percentFmtIds.add(id);
  }

  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (!block) return percentStyles;
  const xfRe = /<(?:[\w.-]+:)?xf\b[^>]*\/>|<(?:[\w.-]+:)?xf\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?xf>/g;
  let idx = 0;
  while ((m = xfRe.exec(block[1]))) {
    if (percentFmtIds.has(Number(attrOf(m[0], 'numFmtId')))) percentStyles.add(idx);
    idx += 1;
  }
  return percentStyles;
}

/* -------------------------------------------------------------------------- */
/* 工作表 -> 二维表格                                                           */
/* -------------------------------------------------------------------------- */

function columnIndexFromRef(ref) {
  const letters = /^([A-Za-z]+)/.exec(String(ref || ''));
  if (!letters) return -1;
  let n = 0;
  for (const ch of letters[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 把数值规整成干净的十进制文本，去掉二进制浮点噪声。 */
function cleanNumberText(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  return String(Number(num.toFixed(10)));
}

function parseWorksheetRows(xml, sharedStrings, percentStyles) {
  const rows = [];
  const rowRe = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const inner = rm[1] || '';
    const cells = [];
    let nextCol = 0;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(inner))) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const ref = attrOf(attrs, 'r');
      let col = ref ? columnIndexFromRef(ref) : nextCol;
      if (col < 0 || col > 1000) col = nextCol;
      nextCol = col + 1;
      const type = attrOf(attrs, 't') || 'n';
      const style = attrOf(attrs, 's');
      let text = '';

      if (type === 'inlineStr') {
        const is = /<(?:[\w.-]+:)?is\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?is>/.exec(body);
        text = is ? extractTextRuns(is[1]) : '';
      } else {
        const vMatch = /<(?:[\w.-]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?v>/.exec(body);
        const raw = vMatch ? decodeXml(vMatch[1]) : '';
        if (type === 's') {
          const idx = Number(raw);
          text = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
        } else if (type === 'str') {
          text = raw;
        } else if (type === 'b') {
          text = raw === '1' ? 'TRUE' : 'FALSE';
        } else if (type === 'e') {
          text = raw; // 错误值（#N/A 等）原样保留，交由后续校验提示
        } else if (raw !== '') {
          const num = Number(raw);
          if (Number.isFinite(num)) {
            const st = style === null ? -1 : Number(style);
            text = percentStyles.has(st) ? cleanNumberText(num * 100) : cleanNumberText(raw);
          } else {
            text = raw;
          }
        }
      }

      while (cells.length < col) cells.push('');
      cells[col] = text;
    }
    rows.push(cells);
  }
  return rows;
}

function isGenericSheetName(name) {
  return /^(?:sheet|工作表|table)\s*\d*$/i.test(String(name ?? '').trim());
}

function isSpreadsheetZip(bytes) {
  return bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function isLegacyXls(bytes) {
  return bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
}

/**
 * 解析 .xlsx 文件内容。
 * @param {ArrayBuffer|ArrayBufferView} input
 * @returns {Promise<{ semester: string, overallTarget: string, baseline: null, courses: object[], semesters: object[], warnings: string[] }>}
 */
export async function parseXlsxImport(input) {
  let buffer;
  if (input instanceof ArrayBuffer) buffer = input;
  else if (ArrayBuffer.isView(input)) buffer = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  else throw new Error('xlsx 文件内容格式不正确');

  const bytes = new Uint8Array(buffer);
  if (isLegacyXls(bytes)) {
    throw new Error('这是旧版 .xls 文件，请在 Excel / WPS 中另存为 .xlsx 或 CSV 后再导入');
  }
  if (!isSpreadsheetZip(bytes)) throw new Error('不是有效的 xlsx 文件（文件头不是 ZIP 格式）');
  if (bytes.length > MAX_XLSX_BYTES) throw new Error('xlsx 文件不能超过 8 MB');

  const entries = readZipDirectory(buffer);
  if (!entries.has('xl/workbook.xml')) throw new Error('不是有效的 xlsx 文件（缺少 workbook.xml）');

  const workbookXml = (await readZipText(buffer, entries, 'xl/workbook.xml')) || '';
  const relsXml = await readZipText(buffer, entries, 'xl/_rels/workbook.xml.rels');
  const sharedStrings = parseSharedStrings(await readZipText(buffer, entries, 'xl/sharedStrings.xml'));
  const percentStyles = parsePercentStyles(await readZipText(buffer, entries, 'xl/styles.xml'));

  const sheets = parseSheetList(workbookXml, relsXml, entries);
  if (sheets.length === 0) throw new Error('xlsx 中没有找到工作表');

  const sheetResults = [];
  const sheetErrors = [];
  for (const sheet of sheets) {
    const xml = await readZipText(buffer, entries, sheet.path);
    if (!xml) continue;
    const rows = parseWorksheetRows(xml, sharedStrings, percentStyles);
    if (!rows.some((r) => r.some((c) => String(c).trim() !== ''))) continue;
    try {
      const list = parseTableRows(rows, {
        label: 'Excel',
        defaultSemester: sheet.name.slice(0, LIMITS.semesterName),
        fixFractionWeights: true,
      });
      sheetResults.push({ name: sheet.name, list });
    } catch (err) {
      sheetErrors.push({ name: sheet.name, message: err.message });
    }
  }

  if (sheetResults.length === 0) {
    if (sheetErrors.length > 0) throw new Error(`工作表《${sheetErrors[0].name}》：${sheetErrors[0].message}`);
    throw new Error('xlsx 中没有找到课程工作表');
  }

  const warnings = [];
  if (sheetErrors.length > 0) {
    warnings.push(`已跳过工作表《${sheetErrors[0].name}》：${sheetErrors[0].message}`);
  }

  // 只有一个有效工作表且名字是默认的 Sheet1 之类：没有“学期”列时归入“我的学期”
  if (sheetResults.length === 1 && isGenericSheetName(sheetResults[0].name)) {
    const only = sheetResults[0];
    for (const sem of only.list) {
      if (sem.semester === only.name.slice(0, LIMITS.semesterName)) sem.semester = '我的学期';
    }
  }

  const semesters = new Map();
  const order = [];
  for (const { list } of sheetResults) {
    for (const sem of list) {
      let target = semesters.get(sem.semester);
      if (!target) {
        target = { semester: sem.semester, overallTarget: '', baseline: null, courses: [] };
        semesters.set(sem.semester, target);
        order.push(sem.semester);
      }
      target.courses.push(...sem.courses);
    }
  }
  const mergedList = order.map((key) => semesters.get(key));
  for (const sem of mergedList) {
    if (sem.courses.length > 100) throw new Error(`${sem.semester}的课程数量不能超过 100 门`);
  }

  const first = mergedList[0];
  return {
    semester: first.semester,
    overallTarget: '',
    baseline: null,
    courses: first.courses,
    semesters: mergedList,
    warnings,
  };
}
