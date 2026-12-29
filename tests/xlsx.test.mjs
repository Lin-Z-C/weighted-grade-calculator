import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import { parseXlsxImport, decodeTextBuffer } from '../js/xlsx.js';
import { parseImportPayload, computeOverall, computeSummary } from '../js/calc.js';

/* -------------------------------------------------------------------------- */
/* 测试用：最小 ZIP 打包器（无需第三方依赖）                                     */
/* -------------------------------------------------------------------------- */

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    let c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(files, { compress = true } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const method = compress ? 8 : 0;
    const data = compress ? zlib.deflateRawSync(raw) : raw;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

/** 生成一个最小可用的 xlsx（缓冲区）。sheets: [{ name, xml }] */
function buildXlsx(sheets, { shared = [], styles = null, compress = true, workbookOverride = null } = {}) {
  const files = {};
  const sheetTags = sheets
    .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  files['xl/workbook.xml'] =
    workbookOverride ||
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`;
  files['xl/_rels/workbook.xml.rels'] =
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets
      .map(
        (s, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('') +
    '</Relationships>';
  if (shared.length > 0) {
    const sis = shared
      .map((s) => (typeof s === 'string' && !s.includes('<') ? `<si><t xml:space="preserve">${s}</t></si>` : `<si>${s}</si>`))
      .join('');
    files['xl/sharedStrings.xml'] =
      `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${sis}</sst>`;
  }
  if (styles) files['xl/styles.xml'] = styles;
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] =
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${s.xml}</sheetData></worksheet>`;
  });
  return buildZip(files, { compress });
}

const PERCENT_STYLES =
  '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>' +
  '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="9" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>' +
  '</styleSheet>';

const sharedCell = (ref, idx) => `<c r="${ref}" t="s"><v>${idx}</v></c>`;
const numCell = (ref, val, extra = '') => `<c r="${ref}"${extra}><v>${val}</v></c>`;

/* -------------------------------------------------------------------------- */
/* 测试                                                                        */
/* -------------------------------------------------------------------------- */

test('xlsx：只有总评的表格直录（共享字符串 / 富文本 / 内联字符串 / BOM / 空单元格）', async () => {
  const shared = [
    '\uFEFF课程名称', // 带 BOM 的表头也要识别
    '学分',
    '最终成绩',
    '<r><rPr><b/></rPr><t>大学</t></r><r><t>英语</t></r>', // 富文本：合并为“大学英语”
  ];
  const xml =
    `<row r="1">${[0, 1, 2].map((i) => sharedCell(`${'ABC'[i]}1`, i)).join('')}</row>` +
    `<row r="2">${sharedCell('A2', 4)}${numCell('B2', '5')}${numCell('C2', '88.50')}</row>` +
    `<row r="3">${sharedCell('A3', 3)}${numCell('B3', '3')}${numCell('C3', '92')}</row>` +
    `<row r="4"><c r="A4" t="inlineStr"><is><t>大学体育</t></is></c>${numCell('B4', '1')}${numCell('C4', '95')}</row>`;

  // shared 下标 4 不存在 → 退化为空；实际数据在第 5 项
  shared.push('高等数学');

  const buf = buildXlsx([{ name: 'Sheet1', xml }], { shared });
  const parsed = await parseXlsxImport(buf);
  assert.equal(parsed.semesters.length, 1);
  assert.equal(parsed.semester, '我的学期');
  assert.equal(parsed.courses.length, 3);
  assert.equal(parsed.courses[0].name, '高等数学');
  assert.equal(parsed.courses[0].simple, true);
  assert.equal(parsed.courses[0].credits, '5');
  assert.equal(parsed.courses[0].assessments[0].weight, '100');
  assert.equal(parsed.courses[0].assessments[0].score, '88.5');
  assert.equal(parsed.courses[1].name, '大学英语');
  assert.equal(parsed.courses[1].assessments[0].score, '92');
  assert.equal(parsed.courses[2].name, '大学体育');

  const s = computeSummary(parsed.courses, { overallTarget: '' });
  assert.equal(s.currentAverage, 90.39); // (88.5*5 + 92*3 + 95*1) / 9 = 813.5/9
  assert.equal(computeOverall(parsed.semesters).average, 90.39);
});

test('xlsx：分项考核 + 百分比格式权重（0.4 → 40%）+ 公式缓存值 + 待出分', async () => {
  const shared = ['课程名称', '学分', '考核项', '权重', '成绩', '高等数学', '平时', '期末'];
  const xml =
    `<row r="1">${[0, 1, 2, 3, 4].map((i) => sharedCell(`${'ABCDE'[i]}1`, i)).join('')}</row>` +
    // 权重单元格是百分比格式（样式 1 内置 0%，样式 2 自定义 0.0%）
    `<row r="2">${sharedCell('A2', 5)}${numCell('B2', '5')}${sharedCell('C2', 6)}<c r="D2" s="1"><v>0.4</v></c><c r="E2" t="str"><f>90*1</f><v>90</v></c></row>` +
    `<row r="3">${sharedCell('A3', 5)}${numCell('B3', '5')}${sharedCell('C3', 7)}<c r="D3" s="2"><v>0.6000000000000001</v></c><c r="E3"/></row>` +
    `<row r="4">${sharedCell('A4', 8)}${numCell('B4', '2')}${numCell('D4', '1')}${numCell('E4', '95')}</row>`;
  shared.push('大学体育');

  const buf = buildXlsx([{ name: 'Sheet1', xml }], { shared, styles: PERCENT_STYLES });
  const parsed = await parseXlsxImport(buf);
  assert.equal(parsed.courses.length, 2);
  const [math, pe] = parsed.courses;
  assert.equal(math.simple, false);
  assert.deepEqual(
    math.assessments.map((a) => [a.name, a.weight, a.score]),
    [
      ['平时', '40', '90'],
      ['期末', '60', ''],
    ]
  );
  // 单项考核权重为 1（百分比格式 = 100%）→ 100
  assert.equal(pe.simple, false);
  assert.equal(pe.assessments[0].weight, '100');
  assert.equal(pe.assessments[0].score, '95');

  const s = computeSummary(parsed.courses, { overallTarget: '' });
  assert.equal(s.pendingCourses.length, 1);
  assert.equal(s.completeCourses.length, 1);
  assert.equal(s.currentAverage, 95);
});

test('xlsx：General 里直接写 0.4 / 0.6 也能按比例换算（不依赖百分比格式）', async () => {
  const shared = ['课程名称', '学分', '考核项', '权重', '成绩', '高数', '平时', '期末'];
  const xml =
    `<row r="1">${[0, 1, 2, 3, 4].map((i) => sharedCell(`${'ABCDE'[i]}1`, i)).join('')}</row>` +
    `<row r="2">${sharedCell('A2', 5)}${numCell('B2', '4')}${sharedCell('C2', 6)}${numCell('D2', '0.4')}${numCell('E2', '80')}</row>` +
    `<row r="3">${sharedCell('A3', 5)}${numCell('B3', '4')}${sharedCell('C3', 7)}${numCell('D3', '0.6')}${numCell('E3', '90')}</row>`;
  const buf = buildXlsx([{ name: 'Sheet1', xml }], { shared });
  const parsed = await parseXlsxImport(buf);
  assert.equal(parsed.courses[0].assessments[0].weight, '40');
  assert.equal(parsed.courses[0].assessments[1].weight, '60');
  assert.equal(computeSummary(parsed.courses, {}).currentAverage, 86);
});

test('xlsx：多工作表按学期合并；标题行在表头上方可自动跳过；“说明”页被忽略并给出提示', async () => {
  // 共享字符串：0 学期 / 1 课程名称 / 2 学分 / 3 总评 / 4 高等数学 / 5 2025 春 / 6 最终成绩 / 7 线性代数
  const shared = ['学期', '课程名称', '学分', '总评', '高等数学', '2025 春', '最终成绩', '线性代数'];
  const sheet1 =
    // 第 1 行是标题（“2025 春 成绩单”），表头在第 2 行
    '<row r="1"><c r="A1" t="inlineStr"><is><t>2025 春 成绩单</t></is></c><c r="B1" t="inlineStr"><is><t>姓名：张三</t></is></c></row>' +
    `<row r="2">${[0, 1, 2, 3].map((i) => sharedCell(`${'ABCD'[i]}2`, i)).join('')}</row>` +
    `<row r="3">${sharedCell('A3', 5)}${sharedCell('B3', 4)}${numCell('C3', '5')}${numCell('D3', '88')}</row>`;
  const sheet2 =
    `<row r="1">${[1, 2, 6].map((i, k) => sharedCell(`${'ABC'[k]}1`, i)).join('')}</row>` +
    `<row r="2">${sharedCell('A2', 7)}${numCell('B2', '2')}${numCell('C2', '76')}</row>`;
  const sheet3 = '<row r="1"><c r="A1" t="inlineStr"><is><t>填写说明：这里不是成绩表</t></is></c></row>';

  const buf = buildXlsx(
    [
      { name: '2025 春', xml: sheet1 },
      { name: '2025 秋', xml: sheet2 },
      { name: '说明', xml: sheet3 },
    ],
    { shared }
  );
  const parsed = await parseXlsxImport(buf);
  assert.deepEqual(
    parsed.semesters.map((s) => s.semester),
    ['2025 春', '2025 秋']
  );
  assert.equal(parsed.semesters[0].courses[0].name, '高等数学');
  assert.equal(parsed.semesters[0].courses[0].assessments[0].score, '88');
  assert.equal(parsed.semesters[1].courses[0].name, '线性代数');
  assert.equal(parsed.semesters[1].courses[0].assessments[0].score, '76');
  assert.equal(parsed.warnings.length, 1);
  assert.match(parsed.warnings[0], /说明/);

  const overall = computeOverall(parsed.semesters);
  assert.equal(overall.average, 84.57); // (88*5+76*2)/7 = 84.5714
  assert.equal(overall.credits, 7);
  assert.equal(overall.semesterCount, 2);
});

test('xlsx：无压缩(stored) ZIP、稀疏单元格列、错误值与负数原样保留', async () => {
  // 0 课程名称 / 1 学分 / 2 考核项 / 3 成绩 / 4 大学物理 / 5 实验 / 6 高数
  const shared = ['课程名称', '学分', '考核项', '成绩', '大学物理', '实验', '高数'];
  const xml =
    `<row r="1">${[0, 1, 2, 3].map((i) => sharedCell(`${'ABCD'[i]}1`, i)).join('')}</row>` +
    // 第 2 行跳过 C 列：成绩在 D 列（#N/A 错误值）
    `<row r="2">${sharedCell('A2', 4)}${numCell('B2', '4')}<c r="D2" t="e"><v>#N/A</v></c></row>` +
    `<row r="3">${sharedCell('A3', 6)}${numCell('B3', '1.5')}${sharedCell('C3', 5)}${numCell('D3', '-3')}</row>`;

  const buf = buildXlsx([{ name: 'Sheet1', xml }], { shared, compress: false });
  const parsed = await parseXlsxImport(buf);
  assert.equal(parsed.courses.length, 2);
  assert.equal(parsed.courses[0].name, '大学物理');
  assert.equal(parsed.courses[0].simple, true);
  assert.equal(parsed.courses[0].assessments[0].score, '#N/A');
  // 第二门是分项考核：考核项“实验”，成绩 -3（负数原样保留，交由校验提示）
  assert.equal(parsed.courses[1].name, '高数');
  assert.equal(parsed.courses[1].simple, false);
  assert.equal(parsed.courses[1].assessments[0].name, '实验');
  assert.equal(parsed.courses[1].assessments[0].score, '-3');
  assert.equal(parsed.courses[1].credits, '1.5');
});

test('xlsx：旧版 .xls、伪装文件、损坏 ZIP、无课程工作表等给出可读报错', async () => {
  await assert.rejects(
    () => parseXlsxImport(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
    /旧版 \.xls 文件/
  );
  await assert.rejects(() => parseXlsxImport(Buffer.from('课程名称,学分,成绩\n高数,5,88', 'utf8')), /不是有效的 xlsx 文件/);
  await assert.rejects(() => parseXlsxImport(Buffer.alloc(0)), /不是有效的 xlsx 文件/);
  // 是合法 ZIP，但不是 xlsx
  await assert.rejects(() => parseXlsxImport(buildZip({ 'readme.txt': 'hello' })), /缺少 workbook\.xml/);

  // 只有空工作表 / 只有说明文字
  const emptyBuf = buildXlsx([{ name: 'Sheet1', xml: '<row r="1"/>' }]);
  await assert.rejects(() => parseXlsxImport(emptyBuf), /没有找到课程工作表/);
  const noteBuf = buildXlsx([{ name: '表格1', xml: '<row r="1"><c r="A1" t="inlineStr"><is><t>随便写点</t></is></c></row>' }]);
  await assert.rejects(() => parseXlsxImport(noteBuf), /工作表《表格1》/);
});

test('xlsx：多工作表里部分无法识别时，其余工作表照常导入并提示跳过项', async () => {
  const shared = ['课程名称', '学分', '总评', '高数', '5', '88'];
  const buf = buildXlsx(
    [
      { name: '说明', xml: '<row r="1"><c r="A1" t="inlineStr"><is><t>填表说明</t></is></c></row>' },
      { name: '成绩', xml: `<row r="1">${[0, 1, 2].map((i) => sharedCell(`${'ABC'[i]}1`, i)).join('')}</row><row r="2">${sharedCell('A2', 3)}${numCell('B2', '5')}${numCell('C2', '88')}</row>` },
    ],
    { shared }
  );
  const parsed = await parseXlsxImport(buf);
  assert.equal(parsed.courses.length, 1);
  assert.equal(parsed.semester, '成绩'); // 多工作表时，没有学期列的工作表用工作表名作为学期名
  assert.equal(parsed.warnings.length, 1);
});

test('decodeTextBuffer：UTF-8（带或不带 BOM）与 GBK 都能正确解码', () => {
  const utf8 = Buffer.from('\uFEFF课程名称,学分,成绩\n高数,5,88\n', 'utf8');
  // TextDecoder 会自动去掉 UTF-8 BOM
  assert.equal(decodeTextBuffer(utf8), '课程名称,学分,成绩\n高数,5,88\n');
  assert.equal(parseImportPayload(decodeTextBuffer(utf8)).courses[0].name, '高数');
  // GBK 编码的“课程名称,学分,成绩\n高等数学,5,88\n”
  const gbk = new Uint8Array([
    191, 206, 179, 204, 195, 251, 179, 198, 44, 209, 167, 183, 214, 44, 179, 201, 188, 168, 10, 184, 223, 181, 200,
    202, 253, 209, 167, 44, 53, 44, 56, 56, 10,
  ]);
  const text = decodeTextBuffer(gbk);
  assert.equal(text, '课程名称,学分,成绩\n高等数学,5,88\n');
  const parsed = parseImportPayload(text);
  assert.equal(parsed.courses[0].name, '高等数学');
  assert.equal(parsed.courses[0].assessments[0].score, '88');
});
