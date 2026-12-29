import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseNumeric,
  roundTo,
  round2,
  ceil2,
  fmt2,
  fmtTrim,
  fmtSigned,
  validateOverallTarget,
  validateCourse,
  evaluateCourses,
  planOverall,
  computeSummary,
  computeOverall,
  solveFocus,
  balanceWeights,
  planNewAssessmentWeight,
  parseImportPayload,
  buildExportPayload,
  buildCsv,
  buildDataCsv,
} from '../js/calc.js';
import { createSampleState, createBlankCourse } from '../js/sample.js';

/* ---------- 辅助构造 ---------- */

function course(overrides = {}) {
  return {
    id: 'x',
    name: '测试课程',
    credits: '2',
    target: '',
    assessments: [
      { id: 'a1', name: '平时', weight: '40', score: '80' },
      { id: 'a2', name: '期末', weight: '60', score: '90' },
    ],
    ...overrides,
  };
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/* ---------- 数值工具 ---------- */

test('parseNumeric 严格解析数字', () => {
  assert.equal(parseNumeric(''), null);
  assert.equal(parseNumeric('   '), null);
  assert.equal(parseNumeric(null), null);
  assert.equal(parseNumeric(undefined), null);
  assert.equal(parseNumeric('85'), 85);
  assert.equal(parseNumeric(' 85.5 '), 85.5);
  assert.equal(parseNumeric('.5'), 0.5);
  assert.equal(parseNumeric('85.'), 85);
  assert.equal(parseNumeric('-1'), -1);
  assert.equal(parseNumeric(0), 0);
  assert.ok(Number.isNaN(parseNumeric('abc')));
  assert.ok(Number.isNaN(parseNumeric('1e2')));
  assert.ok(Number.isNaN(parseNumeric('1,5')));
  assert.ok(Number.isNaN(parseNumeric('8 5')));
  assert.ok(Number.isNaN(parseNumeric(Infinity)));
  assert.ok(Number.isNaN(parseNumeric({})));
});

test('舍入与格式化函数', () => {
  assert.equal(round2(86.71818), 86.72);
  assert.equal(round2(62.835), 62.84);
  assert.equal(round2(-1.005), -1.01);
  assert.equal(roundTo(1.005, 2), 1.01);
  assert.equal(ceil2(85.7700000001), 85.77);
  assert.equal(ceil2(85.771), 85.78);
  assert.equal(ceil2(0.0001), 0.01);
  assert.equal(ceil2(-3), 0);
  assert.equal(fmt2(86.7), '86.70');
  assert.equal(fmt2(null), '—');
  assert.equal(fmtTrim(100), '100');
  assert.equal(fmtTrim(33.3), '33.3');
  assert.equal(fmtTrim(0.1), '0.1');
  assert.equal(fmtTrim(0), '0');
  assert.equal(fmtSigned(1.282), '+1.28');
  assert.equal(fmtSigned(-1.282), '-1.28');
  assert.equal(fmtSigned(0.001), '0.00');
  assert.equal(fmtSigned(null), '—');
});

/* ---------- 课程校验与总评 ---------- */

test('已完成课程：总评与学分无关，按权重计算', () => {
  const c = course({
    assessments: [
      { id: 'a1', name: '平时', weight: '30', score: '92' },
      { id: 'a2', name: '口语', weight: '20', score: '88' },
      { id: 'a3', name: '期末', weight: '50', score: '85' },
    ],
  });
  const r = validateCourse(c);
  assert.equal(r.valid, true);
  assert.equal(r.status, 'complete');
  assert.equal(r.weightSum, 100);
  assert.equal(r.total, 87.7);
  assert.equal(r.locked, 87.7);
  assert.equal(r.pendingCount, 0);
  assert.equal(r.errorCount, 0);
});

test('待出分课程：不计总评，但计算已锁定分数与待定权重', () => {
  const r = validateCourse({
    id: 'c1',
    name: '高等数学（上）',
    credits: '5',
    target: '90',
    assessments: [
      { id: 'a1', name: '平时作业', weight: '20', score: '88' },
      { id: 'a2', name: '期中考试', weight: '20', score: '82' },
      { id: 'a3', name: '期末考试', weight: '60', score: '' },
    ],
  });
  assert.equal(r.valid, true);
  assert.equal(r.status, 'pending');
  assert.equal(r.total, null);
  assert.equal(r.locked, 34);
  assert.equal(r.pendingWeight, 60);
  assert.equal(r.scoredCount, 2);
  assert.equal(r.pendingCount, 1);
  assert.equal(r.requirements.a3.status, 'possible');
  assert.equal(r.requirements.a3.required, 93.34); // (90 - 34) / 0.6 = 93.333... 向上取整
  assert.equal(r.requirements.a1.status, 'waiting'); // 期末未出分，无法反推平时
  assert.equal(r.requirements.a2.status, 'waiting');
});

test('所有考核项均未出分时仍为合法待出分课程', () => {
  const r = validateCourse({
    name: '新课程',
    credits: '3',
    assessments: [
      { id: 'a1', name: '平时', weight: '40', score: '' },
      { id: 'a2', name: '期末', weight: '60', score: '' },
    ],
  });
  assert.equal(r.valid, true);
  assert.equal(r.status, 'pending');
  assert.equal(r.locked, 0);
  assert.equal(r.pendingWeight, 100);
});

test('课程名称校验', () => {
  assert.equal(validateCourse(course({ name: '' })).errors.name, '请填写课程名称');
  assert.equal(validateCourse(course({ name: '   ' })).errors.name, '请填写课程名称');
  assert.equal(
    validateCourse(course({ name: '一'.repeat(31) })).errors.name,
    '课程名称不超过 30 个字'
  );
  assert.equal(validateCourse(course({ name: '一'.repeat(30) })).valid, true);
});

test('学分校验：空、非法、范围与小数位', () => {
  assert.equal(validateCourse(course({ credits: '' })).errors.credits, '请填写学分');
  assert.equal(validateCourse(course({ credits: 'abc' })).errors.credits, '请输入有效数字');
  assert.equal(validateCourse(course({ credits: '0' })).errors.credits, '学分必须大于 0');
  assert.equal(validateCourse(course({ credits: '-2' })).errors.credits, '学分必须大于 0');
  assert.equal(validateCourse(course({ credits: '31' })).errors.credits, '学分不能超过 30');
  assert.equal(validateCourse(course({ credits: '1.234' })).errors.credits, '最多保留 2 位小数');
  assert.equal(validateCourse(course({ credits: '0.5' })).errors.credits, null);
  assert.equal(validateCourse(course({ credits: '30' })).errors.credits, null);
  assert.equal(validateCourse(course({ credits: '1.25' })).valid, true);
});

test('考核项：名称、权重、成绩校验', () => {
  const noName = course({
    assessments: [
      { id: 'a1', name: '', weight: '40', score: '80' },
      { id: 'a2', name: '期末', weight: '60', score: '90' },
    ],
  });
  assert.equal(validateCourse(noName).errors.assessments.a1.name, '请填写考核项名称');
  assert.equal(validateCourse(noName).valid, false);

  const badWeights = [
    ['', '请填写权重'],
    ['abc', '请输入有效数字'],
    ['0', '权重需大于 0'],
    ['-5', '权重需大于 0'],
    ['101', '权重不能超过 100'],
    ['1.234', '最多保留 2 位小数'],
  ];
  for (const [w, msg] of badWeights) {
    const r = validateCourse(
      course({
        assessments: [
          { id: 'a1', name: '平时', weight: w, score: '80' },
          { id: 'a2', name: '期末', weight: '60', score: '90' },
        ],
      })
    );
    assert.equal(r.errors.assessments.a1.weight, msg, `weight=${w}`);
    assert.equal(r.valid, false);
    assert.equal(r.errors.weights, null); // 行内错误已说明，不再重复汇总
  }

  const badScores = [
    ['abc', '请输入有效数字'],
    ['101', '成绩需在 0–100 之间'],
    ['-1', '成绩需在 0–100 之间'],
    ['90.123', '最多保留 2 位小数'],
  ];
  for (const [s, msg] of badScores) {
    const r = validateCourse(
      course({
        assessments: [
          { id: 'a1', name: '平时', weight: '40', score: s },
          { id: 'a2', name: '期末', weight: '60', score: '90' },
        ],
      })
    );
    assert.equal(r.errors.assessments.a1.score, msg, `score=${s}`);
    assert.equal(r.valid, false);
  }

  // 0 分和 100 分是合法成绩
  const zero = validateCourse(
    course({
      assessments: [
        { id: 'a1', name: '平时', weight: '40', score: '0' },
        { id: 'a2', name: '期末', weight: '60', score: '100' },
      ],
    })
  );
  assert.equal(zero.valid, true);
  assert.equal(zero.total, 60);
});

test('权重合计校验：不足、超出、空考核列表', () => {
  const under = validateCourse(
    course({
      assessments: [
        { id: 'a1', name: '平时', weight: '30', score: '80' },
        { id: 'a2', name: '期末', weight: '60', score: '90' },
      ],
    })
  );
  assert.equal(under.valid, false);
  assert.equal(under.errors.weights, '权重合计为 90%，还差 10%');
  assert.equal(under.weightsValid, false);
  assert.equal(under.total, null);

  const over = validateCourse(
    course({
      assessments: [
        { id: 'a1', name: '平时', weight: '50', score: '80' },
        { id: 'a2', name: '期末', weight: '60', score: '90' },
      ],
    })
  );
  assert.equal(over.errors.weights, '权重合计为 110%，超出 10%');

  const decimals = validateCourse(
    course({
      assessments: [
        { id: 'a1', name: '平时', weight: '33.33', score: '80' },
        { id: 'a2', name: '期中', weight: '33.33', score: '80' },
        { id: 'a3', name: '期末', weight: '33.34', score: '90' },
      ],
    })
  );
  assert.equal(decimals.valid, true);
  assert.equal(decimals.weightSum, 100);

  const empty = validateCourse(course({ assessments: [] }));
  assert.equal(empty.errors.weights, '至少需要一项考核');
  assert.equal(empty.weightsValid, false);
  assert.equal(empty.valid, false);
});

test('单科目标分校验与单科反推：可达、已稳达、不可达', () => {
  assert.equal(validateCourse(course({ target: '101' })).errors.target, '目标分需在 0–100 之间');
  assert.equal(validateCourse(course({ target: 'abc' })).errors.target, '请输入有效数字');
  assert.equal(validateCourse(course({ target: '90.123' })).errors.target, '最多保留 2 位小数');
  assert.equal(validateCourse(course({ target: '90' })).errors.target, null);

  // 线性代数示例：40% 84 + 60% 78，目标 85
  const c = course({
    target: '85',
    assessments: [
      { id: 'a1', name: '平时作业', weight: '40', score: '84' },
      { id: 'a2', name: '期末', weight: '60', score: '78' },
    ],
  });
  const r = validateCourse(c);
  // 提高期末： (85 - 33.6) / 0.6 = 85.666...
  assert.equal(r.requirements.a2.status, 'possible');
  assert.equal(r.requirements.a2.required, 85.67);
  assert.equal(r.requirements.a2.achieved, false);
  assert.equal(r.requirements.a2.gap, 7.67);
  // 提高平时： (85 - 46.8) / 0.4 = 95.5
  assert.equal(r.requirements.a1.required, 95.5);
  assert.equal(r.requirements.a1.achieved, false);

  // 填入反推分数后总评应 >= 目标
  const filled = course({
    target: '85',
    assessments: [
      { id: 'a1', name: '平时作业', weight: '40', score: '84' },
      { id: 'a2', name: '期末', weight: '60', score: '85.67' },
    ],
  });
  const fr = validateCourse(filled);
  assert.ok(fr.total >= 85);
  assert.equal(fr.requirements.a2.achieved, true);

  // 已稳达：平时 95 => 38 分，目标 35
  const secured = validateCourse(
    course({
      target: '35',
      assessments: [
        { id: 'a1', name: '平时', weight: '40', score: '95' },
        { id: 'a2', name: '期末', weight: '60', score: '' },
      ],
    })
  );
  assert.equal(secured.requirements.a2.status, 'secured');
  assert.equal(secured.requirements.a2.required, 0);

  // 不可达：平时 50 => 20 分，即使期末 100 总评也只有 80，目标 95
  const impossible = validateCourse(
    course({
      target: '95',
      assessments: [
        { id: 'a1', name: '平时', weight: '40', score: '50' },
        { id: 'a2', name: '期末', weight: '60', score: '' },
      ],
    })
  );
  assert.equal(impossible.requirements.a2.status, 'impossible');
  assert.equal(impossible.requirements.a2.maxTotal, 80);
  assert.equal(impossible.requirements.a2.shortfall, 15);

  // 目标恰为 100，需要期末 100
  const perfect = validateCourse(
    course({
      target: '100',
      assessments: [
        { id: 'a1', name: '平时', weight: '40', score: '100' },
        { id: 'a2', name: '期末', weight: '60', score: '' },
      ],
    })
  );
  assert.equal(perfect.requirements.a2.status, 'possible');
  assert.equal(perfect.requirements.a2.required, 100);
});

test('单科反推的舍入边界：原始需分略高于 100，但四舍五入后最高总评可达目标', () => {
  // 平时 30% 得 89.99 => 26.997；期末 70%。平时+期末满分 = 96.997，显示为 97.00。
  const r = validateCourse(
    course({
      target: '97',
      assessments: [
        { id: 'a1', name: '平时', weight: '30', score: '89.99' },
        { id: 'a2', name: '期末', weight: '70', score: '' },
      ],
    })
  );
  const req = r.requirements.a2;
  assert.ok(req.rawRequired > 100);
  assert.equal(req.status, 'possible');
  assert.equal(req.required, 100);

  // 如果最高总评显示低于目标，则确实不可达
  const r2 = validateCourse(
    course({
      target: '97.01',
      assessments: [
        { id: 'a1', name: '平时', weight: '30', score: '89.99' },
        { id: 'a2', name: '期末', weight: '70', score: '' },
      ],
    })
  );
  assert.equal(r2.requirements.a2.status, 'impossible');
  assert.equal(r2.requirements.a2.maxTotal, 97);
  assert.equal(r2.requirements.a2.shortfall, 0.01);
});

test('单科反推：其余考核项成绩非法或缺失时给出对应状态', () => {
  const r = validateCourse(
    course({
      target: '90',
      assessments: [
        { id: 'a1', name: '平时', weight: '40', score: 'abc' },
        { id: 'a2', name: '期中', weight: '20', score: '' },
        { id: 'a3', name: '期末', weight: '40', score: '90' },
      ],
    })
  );
  assert.equal(r.requirements.a3.status, 'invalid');
  assert.equal(r.requirements.a2.status, 'invalid');
  // 对平时自身而言，期中未出分 => waiting；其自身成绩非法不影响反推结果
  assert.equal(r.requirements.a1.status, 'waiting');
});

/* ---------- 权重配平 ---------- */

test('balanceWeights：按比例配平到 100，且每项为正', () => {
  const cases = [
    [['40', '60'], [40, 60]],
    [['1', '1', '1'], [33.34, 33.33, 33.33]],
    [[40, 20], [66.67, 33.33]],
    [['1', '2', '3'], [16.67, 33.33, 50]],
    [['40', '60', '10'], [36.36, 54.55, 9.09]],
  ];
  for (const [input, expected] of cases) {
    const out = balanceWeights(input);
    assert.deepEqual(out.map(Number), expected, JSON.stringify(input));
    assert.equal(round2(out.reduce((s, v) => s + Number(v), 0)), 100);
    assert.ok(out.every((v) => Number(v) > 0));
  }
  assert.deepEqual(balanceWeights([]), []);
});

test('balanceWeights：存在无效权重时平均分配', () => {
  assert.deepEqual(balanceWeights(['', '30']).map(Number), [50, 50]);
  assert.deepEqual(balanceWeights(['0', '0']).map(Number), [50, 50]);
  assert.deepEqual(balanceWeights(['abc', '20', '30']).map(Number), [33.34, 33.33, 33.33]);
  const ten = balanceWeights(new Array(10).fill('1'));
  assert.equal(round2(ten.reduce((s, v) => s + Number(v), 0)), 100);
  assert.ok(ten.every((v) => Number(v) === 10));
});

test('planNewAssessmentWeight：不足 100 时补差，否则按比例配平', () => {
  const fill = planNewAssessmentWeight(['40', '30']);
  assert.equal(fill.weight, '30');
  assert.equal(fill.rebalanced, false);

  const rebalance = planNewAssessmentWeight(['40', '60']);
  assert.equal(rebalance.rebalanced, true);
  assert.equal(rebalance.weight, '9.09');
  assert.deepEqual(rebalance.weights.map(Number), [36.36, 54.55, 9.09]);

  const invalid = planNewAssessmentWeight(['abc', '60']);
  assert.equal(invalid.rebalanced, true);
  assert.deepEqual(invalid.weights.map(Number), [33.34, 33.33, 33.33]);
  assert.equal(rebalance.weights.reduce((s, v) => s + Number(v), 0), 100);
});

/* ---------- 整体汇总与目标规划 ---------- */

test('示例数据：当前加权平均、完成情况与目标规划', () => {
  const state = createSampleState();
  const s = computeSummary(state.courses, {
    overallTarget: state.overallTarget,
    baseline: state.baseline,
  });

  assert.equal(s.courses.length, 6);
  assert.equal(s.invalidCount, 0);
  assert.equal(s.completeCourses.length, 4);
  assert.equal(s.pendingCourses.length, 2);
  assert.equal(s.totalCredits, 20);
  assert.equal(s.completedCredits, 11);
  assert.equal(s.currentAverage, 86.72);
  assert.equal(s.baseline, 86.72);
  assert.equal(s.delta, 0);

  // 各课程总评
  const byName = Object.fromEntries(s.courses.map((c) => [c.id, c]));
  assert.equal(byName.c2.total, 87.7);
  assert.equal(byName.c3.total, 80.4);
  assert.equal(byName.c4.total, 90.7);
  assert.equal(byName.c6.total, 86.8);
  assert.equal(byName.c1.status, 'pending');
  assert.equal(byName.c1.locked, 34);
  assert.equal(byName.c5.locked, 33.2);

  // 整体目标 88
  const p = s.plan;
  assert.equal(p.status, 'possible');
  assert.equal(p.target, 88);
  assert.equal(p.required, 93.21); // (88*20 - 1256.7) / 5.4 = 93.2037...
  assert.equal(p.maxPossibleAvg, 89.84); // (1256.7 + 540) / 20 = 89.835
  assert.equal(p.lockedAvgAll, 62.84); // 1256.7 / 20 = 62.835
  assert.equal(p.remainingShare, 27);
  assert.equal(p.pendingCount, 2);
  assert.equal(p.requiredRaw, (88 * 20 - 1256.7) / 5.4);

  // 未定考核清单
  assert.deepEqual(
    p.pendingItems.map((i) => `${i.courseName}/${i.assessmentName}`),
    ['高等数学（上）/期末考试', '大学物理/期末考试']
  );
  assert.equal(p.pendingItems[0].weightCredit, 3);
  assert.equal(p.pendingItems[1].weightCredit, 2.4);

  // 均衡方案下的课程总评
  const pc = Object.fromEntries(p.pendingCourses.map((c) => [c.courseId, c]));
  assert.equal(pc.c1.projectedTotal, 89.93); // 34 + 0.6*93.21 = 89.926
  assert.equal(pc.c5.projectedTotal, 89.13); // 33.2 + 0.6*93.21 = 89.126
});

test('示例数据：实时调分后的整体加权平均与基准提升幅度', () => {
  const state = createSampleState();
  // 线性代数期末 78 -> 88
  state.courses[2].assessments[1].score = '88';
  const s = computeSummary(state.courses, {
    overallTarget: state.overallTarget,
    baseline: state.baseline,
  });
  assert.equal(s.courses[2].total, 86.4); // 33.6 + 52.8
  assert.equal(s.currentAverage, 88.35); // (953.9 + 3*6) / 11 = 971.9 / 11
  assert.equal(s.delta, 1.63); // 88.35 - 86.72

  // 再把高数期末填为 93.33：高数变为已完成，未定项只剩大物
  state.courses[0].assessments[2].score = '93.33';
  const s2 = computeSummary(state.courses, {
    overallTarget: state.overallTarget,
    baseline: state.baseline,
  });
  assert.equal(s2.pendingCourses.length, 1);
  assert.equal(s2.completeCourses.length, 5);
  assert.equal(s2.plan.status, 'possible');
  // 高数总评 34 + 55.998 = 89.998；已出分总学分 16
  // 加权平均 = (971.9 + 89.998*5) / 16 = 1421.89 / 16 = 88.868125
  assert.equal(s2.currentAverage, 88.87);
  assert.equal(s2.delta, 2.15);
  // 目标 88 只剩大物 60%：需 (88*20 - (1554.69)) / 2.4 = 85.5458...
  assert.equal(s2.plan.required, 85.55); // (88*20 - (971.9 + 449.99 + 132.8)) / 2.4
  const need = (88 * 20 - (971.9 + 449.99 + 132.8)) / 2.4;
  assert.equal(s2.plan.required, Math.ceil(need * 100 - 1e-8) / 100);
});

test('整体规划：不可实现、已稳达、已完成达标、已完成未达标', () => {
  // 不可实现：平时 60% 得 60，大作业 40% 未定，目标 95
  const impossibleCourses = [
    course({
      id: 'i1',
      credits: '4',
      assessments: [
        { id: 'a1', name: '平时', weight: '60', score: '60' },
        { id: 'a2', name: '大作业', weight: '40', score: '' },
      ],
    }),
  ];
  const imp = computeSummary(impossibleCourses, { overallTarget: '95' }).plan;
  assert.equal(imp.status, 'impossible');
  assert.equal(imp.maxPossibleAvg, 76); // (144 + 160) / 4 = 76
  assert.equal(imp.shortfall, 19);
  assert.equal(imp.required, null);

  // 已稳达：3 学分课程 95 分 + 1 学分进行中课程（40% 得 90，60% 未定），目标 75
  const securedCourses = [
    course({
      id: 's1',
      name: '已出分课程',
      credits: '3',
      assessments: [
        { id: 'a1', name: '平时', weight: '50', score: '95' },
        { id: 'a2', name: '期末', weight: '50', score: '95' },
      ],
    }),
    course({
      id: 's2',
      name: '进行中课程',
      credits: '1',
      assessments: [
        { id: 'b1', name: '平时', weight: '40', score: '90' },
        { id: 'b2', name: '期末', weight: '60', score: '' },
      ],
    }),
  ];
  const sec = computeSummary(securedCourses, { overallTarget: '75' }).plan;
  assert.equal(sec.status, 'secured');
  assert.equal(sec.required, 0);
  assert.equal(sec.lockedAvgAll, 80.25); // (285 + 36) / 4 = 80.25
  assert.equal(sec.pendingCourses[0].projectedTotal, 36); // 未定项按 0 分
  assert.equal(sec.maxPossibleAvg, 95.25);

  // 全部完成且达标
  const achieved = computeSummary([course({ id: 'd1', credits: '3' })], {
    overallTarget: '80',
  }).plan;
  // 总评 = 40%*80 + 60%*90 = 86
  assert.equal(achieved.status, 'achieved');
  assert.equal(achieved.finalAvg, 86);
  assert.equal(achieved.gap, 6);

  // 全部完成且未达标
  const unmet = computeSummary([course({ id: 'd2', credits: '3' })], {
    overallTarget: '90',
  }).plan;
  assert.equal(unmet.status, 'complete-unmet');
  assert.equal(unmet.finalAvg, 86);
  assert.equal(unmet.gap, 4);
});

test('整体规划：边界与异常输入', () => {
  const cs = [course({ id: 'z1' })];

  assert.equal(computeSummary(cs, { overallTarget: '' }).plan.status, 'no-target');
  assert.equal(computeSummary(cs, { overallTarget: 'abc' }).plan.status, 'invalid-target');
  assert.equal(computeSummary(cs, { overallTarget: '101' }).plan.status, 'invalid-target');
  assert.equal(computeSummary(cs, { overallTarget: '90.123' }).plan.status, 'invalid-target');
  assert.equal(computeSummary([], { overallTarget: '90' }).plan.status, 'no-courses');
  // 无效课程被排除
  assert.equal(
    computeSummary([course({ id: 'bad', credits: '-1' })], { overallTarget: '90' }).plan.status,
    'no-courses'
  );
});

test('整体规划舍入边界：最高均分四舍五入后达到目标即可实现', () => {
  const c = course({
    id: 'edge',
    credits: '1',
    assessments: [
      { id: 'a1', name: '平时', weight: '30', score: '89.99' },
      { id: 'a2', name: '期末', weight: '70', score: '' },
    ],
  });
  // 满分时最终均分 96.997 -> 97.00
  const ok = computeSummary([c], { overallTarget: '97' }).plan;
  assert.equal(ok.status, 'possible');
  assert.equal(ok.required, 100);
  assert.equal(ok.maxPossibleAvg, 97);

  const bad = computeSummary([c], { overallTarget: '97.01' }).plan;
  assert.equal(bad.status, 'impossible');
  assert.equal(bad.maxPossibleAvg, 97);
  assert.equal(bad.shortfall, 0.01);
});

test('已完成课程：均分四舍五入后达到目标即视作达成', () => {
  // 40% 得 84.99，60% 得 85 => 总评 84.996，显示 85.00
  const c = course({
    id: 'r1',
    credits: '2',
    assessments: [
      { id: 'a1', name: '平时', weight: '40', score: '84.99' },
      { id: 'a2', name: '期末', weight: '60', score: '85' },
    ],
  });
  const s = computeSummary([c], { overallTarget: '85' });
  assert.equal(s.currentAverage, 85);
  assert.equal(s.plan.status, 'achieved');
  assert.equal(s.plan.gap, 0);

  const s2 = computeSummary([c], { overallTarget: '85.01' });
  assert.equal(s2.plan.status, 'complete-unmet');
  assert.equal(s2.plan.gap, 0.01);
});

test('多门课程学分不同：加权平均按学分加权，未完成课程不计入当前均分', () => {
  const courses = [
    course({
      id: 'm1',
      name: '4 学分课',
      credits: '4',
      assessments: [
        { id: 'a1', name: '平时', weight: '50', score: '80' },
        { id: 'a2', name: '期末', weight: '50', score: '80' },
      ],
    }),
    course({
      id: 'm2',
      name: '1 学分课',
      credits: '1',
      assessments: [
        { id: 'a1', name: '平时', weight: '50', score: '100' },
        { id: 'a2', name: '期末', weight: '50', score: '100' },
      ],
    }),
    course({
      id: 'm3',
      name: '2 学分进行中',
      credits: '2',
      assessments: [
        { id: 'a1', name: '平时', weight: '50', score: '70' },
        { id: 'a2', name: '期末', weight: '50', score: '' },
      ],
    }),
  ];
  const s = computeSummary(courses, { overallTarget: '', baseline: null });
  assert.equal(s.totalCredits, 7);
  assert.equal(s.completedCredits, 5);
  assert.equal(s.currentAverage, 84); // (80*4 + 100*1) / 5
  assert.equal(s.baseline, null);
  assert.equal(s.delta, null);
});

test('提分杠杆：按满分提升空间排序，并给出每 +1 分影响', () => {
  const state = createSampleState();
  const s = computeSummary(state.courses, { overallTarget: '88', baseline: 86.72 });
  assert.equal(s.levers.length, 4);
  assert.deepEqual(
    s.levers.map((l) => l.courseId),
    ['c3', 'c4', 'c2', 'c6']
  );
  const byId = Object.fromEntries(s.levers.map((l) => [l.courseId, l]));
  assert.equal(byId.c3.potential, 5.35); // 3 * (100-80.4) / 11 = 5.3454...
  assert.equal(byId.c4.potential, 3.38); // 4 * 9.3 / 11 = 3.3818...
  assert.equal(byId.c2.potential, 3.35); // 3 * 12.3 / 11 = 3.3545...
  assert.equal(byId.c6.potential, 1.2); // 1 * 13.2 / 11 = 1.2
  assert.equal(roundTo(byId.c3.perPoint, 3), 0.273);
  assert.equal(byId.c3.share, 27.27);
});

test('基准分与变化幅度：可正可负，基准缺失时为 null', () => {
  const state = createSampleState();
  state.courses[2].assessments[1].score = '70'; // 线代总评 75.6，下降 4.8*3/11 = 1.309
  const s = computeSummary(state.courses, { overallTarget: '88', baseline: 86.72 });
  assert.equal(s.currentAverage, 85.41); // 86.71818 - 1.30909 = 85.40909
  assert.equal(s.delta, -1.31);
});

/* ---------- 整体目标下的单科倒推 ---------- */

test('整体目标单科倒推：示例数据主攻高数/大物期末', () => {
  const state = createSampleState();
  const s = computeSummary(state.courses, { overallTarget: '88', baseline: 86.72 });

  const math = solveFocus(s, 'c1::c1a3', '90');
  assert.equal(math.status, 'possible');
  assert.equal(math.required, 95.77); // (1760 - 1256.7 - 90*2.4) / 3
  assert.equal(math.floor, 87.77); // 其余满分：(1760 - 1256.7 - 240) / 3
  assert.equal(math.maxFinalAvg, 88.64);
  assert.equal(math.assumption, 90);
  assert.equal(math.othersCount, 1);

  const physics = solveFocus(s, 'c5::c5a3', '90');
  assert.equal(physics.status, 'possible');
  assert.equal(physics.required, 97.21);
  assert.equal(physics.floor, 84.71);
  assert.equal(physics.maxFinalAvg, 88.34);

  // 其余未定项按满分算 -> 结果等于理论保底线
  const mathFull = solveFocus(s, 'c1::c1a3', '100');
  assert.equal(mathFull.required, 87.77);
  assert.equal(mathFull.status, 'possible');
  assert.equal(mathFull.maxFinalAvg, 89.84);
});

test('整体目标单科倒推：按低预期估算时可能无法实现、也可能无需分数', () => {
  const state = createSampleState();
  const s = computeSummary(state.courses, { overallTarget: '88', baseline: 86.72 });
  const low = solveFocus(s, 'c1::c1a3', '0');
  assert.equal(low.status, 'impossible');
  assert.equal(low.required, null);
  assert.equal(low.requiredRaw, 167.77);
  assert.equal(low.maxFinalAvg, 77.84);
  assert.equal(low.shortfall, 10.16);

  // 已稳达场景：整体目标已锁定，单项无需分数
  const securedCourses = [
    course({
      id: 's1',
      name: '已出分课程',
      credits: '3',
      assessments: [
        { id: 'a1', name: '平时', weight: '50', score: '95' },
        { id: 'a2', name: '期末', weight: '50', score: '95' },
      ],
    }),
    course({
      id: 's2',
      name: '进行中课程',
      credits: '1',
      assessments: [
        { id: 'b1', name: '平时', weight: '40', score: '90' },
        { id: 'b2', name: '期末', weight: '60', score: '' },
      ],
    }),
  ];
  const ss = computeSummary(securedCourses, { overallTarget: '75' });
  const free = solveFocus(ss, 's2::b2', '0');
  assert.equal(free.status, 'free');
  assert.equal(free.required, 0);
  assert.ok(free.rawNeed < 0);
});

test('整体目标单科倒推：只有一项未定考核时与预期分无关', () => {
  const state = createSampleState();
  state.courses[0].assessments[2].score = '93.33'; // 高数出分，只剩大物期末
  const s = computeSummary(state.courses, { overallTarget: '88', baseline: 86.72 });
  assert.equal(s.plan.pendingCount, 1);
  const required = s.plan.required;
  const a = solveFocus(s, 'c5::c5a3', '0');
  const b = solveFocus(s, 'c5::c5a3', '100');
  assert.equal(a.othersCount, 0);
  assert.equal(a.required, required);
  assert.equal(b.required, required);
  assert.equal(a.status, 'possible');
});

test('整体目标单科倒推：异常输入处理', () => {
  const state = createSampleState();
  const s = computeSummary(state.courses, { overallTarget: '88', baseline: 86.72 });

  assert.equal(solveFocus(s, 'c1::c1a3', 'abc').status, 'invalid-assumption');
  assert.equal(solveFocus(s, 'c1::c1a3', '').status, 'invalid-assumption');
  assert.equal(solveFocus(s, 'c1::c1a3', '101').status, 'invalid-assumption');
  assert.equal(solveFocus(s, 'c1::c1a3', '-1').status, 'invalid-assumption');
  assert.equal(solveFocus(s, 'c1::c1a3', '90.123').status, 'invalid-assumption');
  assert.equal(solveFocus(s, 'c2::c2a1', '90').status, 'missing-item'); // 已完成课程不在未定列表
  assert.equal(solveFocus(s, 'nope', '90').status, 'missing-item');

  const noTarget = computeSummary(state.courses, { overallTarget: '' });
  assert.equal(solveFocus(noTarget, 'c1::c1a3', '90').status, 'unavailable');
});

/* ---------- 导入 / 导出 ---------- */

test('导出与导入往返：保留课程、目标、基准与待出分状态', () => {
  const state = createSampleState();
  const payload = buildExportPayload(state);
  assert.equal(payload.app, 'CreditScale');
  assert.equal(payload.semester, '2026 秋季学期');
  assert.equal(payload.overallTarget, 88);
  assert.equal(payload.baseline, 86.72);
  assert.equal(payload.courses.length, 6);
  assert.equal(payload.courses[0].assessments[2].score, null);
  assert.equal(payload.courses[1].assessments[0].score, 92);

  const parsed = parseImportPayload(JSON.stringify(payload));
  assert.equal(parsed.overallTarget, '88');
  assert.equal(parsed.baseline, 86.72);
  assert.equal(parsed.courses.length, 6);
  assert.equal(parsed.courses[0].name, '高等数学（上）');
  assert.equal(parsed.courses[0].assessments[2].score, '');
  assert.equal(parsed.courses[1].assessments[0].weight, '30');
});

test('导入：支持课程数组与缺失可选字段，并保留语义错误交由界面校验', () => {
  const parsed = parseImportPayload([
    {
      name: '仅有的课程',
      credits: 2,
      assessments: [{ name: '期末', weight: 100, score: null }],
    },
  ]);
  assert.equal(parsed.semester, '我的学期');
  assert.equal(parsed.overallTarget, '');
  assert.equal(parsed.baseline, null);
  assert.equal(parsed.courses[0].credits, '2');
  assert.equal(parsed.courses[0].target, '');
  assert.equal(parsed.courses[0].assessments[0].score, '');

  // 语义非法的数值以字符串保留，由界面显示校验错误
  const raw = parseImportPayload({
    courses: [{ name: '坏数据', credits: '-1', assessments: [{ name: '期末', weight: 'abc', score: 120 }] }],
  });
  const v = validateCourse({
    name: raw.courses[0].name,
    credits: raw.courses[0].credits,
    target: raw.courses[0].target,
    assessments: raw.courses[0].assessments,
  });
  assert.equal(v.valid, false);
  assert.equal(v.errors.credits, '学分必须大于 0');
  assert.equal(v.errors.assessments.a1.weight, '请输入有效数字');
  assert.equal(v.errors.assessments.a1.score, '成绩需在 0–100 之间');
});

test('导入：结构错误给出可读报错', () => {
  assert.throws(() => parseImportPayload('{not json'), /文件不是有效的 JSON/);
  assert.throws(() => parseImportPayload('null'), /导入内容格式不正确/);
  assert.throws(() => parseImportPayload('{}'), /缺少 courses 课程列表/);
  assert.throws(() => parseImportPayload({ courses: 'x' }), /缺少 courses 课程列表/);
  assert.throws(() => parseImportPayload({ courses: [1] }), /第 1 门课程 格式不正确/);
  assert.throws(() => parseImportPayload({ courses: [{ name: 'x', credits: 1 }] }), /缺少 assessments/);
  assert.throws(
    () => parseImportPayload({ courses: [{ name: 'x', credits: 1, assessments: ['bad'] }] }),
    /第 1 项考核格式不正确/
  );
  assert.throws(
    () => parseImportPayload({ courses: [{ name: 123, credits: 1, assessments: [] }] }),
    /第 1 门课程 格式不正确|name/
  );
  assert.throws(
    () => parseImportPayload({ baseline: 'abc', courses: [] }),
    /baseline/
  );
  assert.throws(
    () => parseImportPayload({ courses: Array.from({ length: 101 }, () => ({})) }),
    /不能超过 100 门/
  );
});

test('导出非法输入时保留原始值，不丢数据', () => {
  const state = createSampleState();
  state.courses[0].assessments[0].score = 'abc';
  const payload = buildExportPayload(state);
  assert.equal(payload.courses[0].assessments[0].score, 'abc');
});

test('CSV 导出：包含汇总、课程明细、待出分状态，并正确转义', () => {
  const state = createSampleState();
  state.courses[1].name = '英语, "进阶"';
  const s = computeSummary(state.courses, { overallTarget: state.overallTarget, baseline: state.baseline });
  const csv = buildCsv(state, s);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('学分秤 · 学期成绩表'));
  assert.ok(csv.includes('当前加权平均分,86.72'));
  assert.ok(csv.includes('"英语, ""进阶"""'));
  assert.ok(csv.includes('高等数学（上）,5,待出分,100%,,34.00,90.00'));
  assert.ok(csv.includes('期末考试 60% / 待出分'));
  assert.ok(csv.includes('线性代数,3,已完成,100%,80.40,80.40,,'));
});

test('CSV 导出：空状态与非法课程', () => {
  const empty = { semester: '', courses: [], overallTarget: '', baseline: null };
  const s0 = computeSummary(empty.courses, { overallTarget: empty.overallTarget });
  const csv0 = buildCsv(empty, s0);
  assert.ok(csv0.includes('暂无（尚无完整成绩）'));
  assert.ok(csv0.includes('我的学期'));

  const bad = {
    semester: '测试',
    courses: [
      {
        id: 'b1',
        name: '',
        credits: '0',
        target: '',
        assessments: [{ id: 'x', name: '', weight: '0', score: '' }],
      },
    ],
    overallTarget: '',
    baseline: null,
  };
  const s1 = computeSummary(bad.courses, {});
  const csv1 = buildCsv(bad, s1);
  assert.ok(csv1.includes('待完善'));
  assert.ok(csv1.includes('课程名称：请填写课程名称'));
});

/* ---------- 其他 ---------- */

test('evaluateCourses 与 computeSummary 使用一致', () => {
  const state = createSampleState();
  const evals = evaluateCourses(state.courses);
  assert.equal(evals.length, 6);
  assert.equal(evals[0].requirements.c1a3.required, 93.34);
  assert.equal(evals.filter((c) => c.valid).length, 6);
});

test('blank course factory is valid pending course', () => {
  const c = createBlankCourse('n1', 'n1a1', 'n1a2');
  const s = computeSummary([c], { overallTarget: '', baseline: null });
  assert.equal(s.invalidCount, 0);
  assert.equal(s.pendingCourses.length, 1);
  assert.equal(s.currentAverage, null);
  assert.equal(c.name, '新课程');
});

/* ---------- 总评直录 / 多学期 / 灵活导入 ---------- */

test('总评直录：没有考核拆分的课程直接按总评计入', () => {
  const parsed = parseImportPayload({
    courses: [
      { name: '高等数学', credits: 5, score: 88, target: 90 },
      { name: '大学英语', credits: 3, final: '92' },
    ],
  });
  assert.equal(parsed.courses[0].simple, true);
  assert.deepEqual(parsed.courses[0].assessments, [{ name: '总评', weight: '100', score: '88' }]);
  assert.equal(parsed.courses[1].assessments[0].score, '92');

  const s = computeSummary(parsed.courses, { overallTarget: '' });
  assert.equal(s.currentAverage, 89.5); // (88*5 + 92*3) / 8
  assert.equal(s.completeCourses.length, 2);
  const v = s.courses[0];
  assert.equal(v.simple, true);
  assert.equal(v.total, 88);
  // 只有总评时，目标所需分数就是目标分
  assert.equal(v.requirements[v.assessments[0].id].required, 90);

  // 带 simple 标记的课程导出后再导入仍保持直录
  const payload = buildExportPayload({ courses: parsed.courses });
  assert.equal(payload.courses[0].simple, true);
  const again = parseImportPayload(JSON.stringify(payload));
  assert.equal(again.courses[0].simple, true);
  assert.equal(again.courses[0].assessments[0].score, '88');
});

test('导入 JSON：多学期 + 总评直录 + 导出往返', () => {
  const parsed = parseImportPayload({
    semesters: [
      { semester: '2025 春', overallTarget: 85, baseline: 80, courses: [{ name: '高数', credits: 5, score: 88 }] },
      { name: '2025 秋', courses: [{ name: '线代', credits: 2, assessments: [{ name: '期末', weight: 100, score: 76 }] }] },
    ],
  });
  assert.equal(parsed.semesters.length, 2);
  assert.equal(parsed.semester, '2025 春');
  assert.equal(parsed.overallTarget, '85');
  assert.equal(parsed.baseline, 80);
  assert.equal(parsed.semesters[1].semester, '2025 秋');
  assert.equal(parsed.semesters[1].courses[0].assessments[0].score, '76');

  const exported = buildExportPayload({
    semesters: [
      { name: '2025 春', overallTarget: '85', baseline: 80, courses: parsed.semesters[0].courses },
      { name: '2025 秋', overallTarget: '', baseline: null, courses: parsed.semesters[1].courses },
    ],
  });
  assert.equal(exported.semesters.length, 2);
  assert.equal(exported.courses.length, 1); // 顶层兼容字段 = 第一学期
  const again = parseImportPayload(JSON.stringify(exported));
  assert.equal(again.semesters.length, 2);
  assert.equal(again.semesters[0].courses[0].simple, true);
  assert.equal(again.semesters[1].semester, '2025 秋');

  const overall = computeOverall(again.semesters);
  assert.equal(overall.average, 84.57); // (88*5 + 76*2) / 7 = 592/7
  assert.equal(overall.credits, 7);
  assert.equal(overall.completedCount, 2);
});

test('CSV 导入：只有最终成绩的表格自动总评直录（支持多学期、BOM、任意列顺序）', () => {
  const csv = '\uFEFF学期,学分,课程名称,成绩\r\n2025 春,5,高等数学,88\r\n2025 春,3,"大学英语, 三",92\r\n2025 秋,2,线性代数,76\r\n';
  const p = parseImportPayload(csv);
  assert.equal(p.semesters.length, 2);
  assert.equal(p.courses.length, 2);
  assert.equal(p.courses[0].simple, true);
  assert.equal(p.courses[0].assessments[0].weight, '100');
  assert.equal(p.courses[1].name, '大学英语, 三');
  assert.equal(p.courses[1].assessments[0].score, '92');
  assert.equal(p.semesters[1].courses[0].name, '线性代数');

  const overall = computeOverall(p.semesters);
  assert.equal(overall.average, 86.8); // (440 + 276 + 152) / 10
  assert.equal(overall.credits, 10);
  assert.equal(overall.semesterCount, 2);
});

test('CSV 导入：分项考核长表（TSV、英文表头、待出分留空）', () => {
  const tsv =
    'Course\tCredits\tAssessment\tWeight\tScore\n高数\t5\t平时\t40\t90\n高数\t5\t期末\t60\t\n大英\t3\t总评\t\t85\n';
  const p = parseImportPayload(tsv);
  assert.equal(p.courses.length, 2);
  assert.equal(p.courses[0].simple, false);
  assert.equal(p.courses[0].assessments.length, 2);
  assert.equal(p.courses[0].assessments[0].score, '90');
  assert.equal(p.courses[0].assessments[1].weight, '60');
  assert.equal(p.courses[0].assessments[1].score, '');
  assert.equal(p.courses[1].assessments[0].weight, '100'); // 单项未给权重 → 默认 100%

  const s = computeSummary(p.courses, { overallTarget: '' });
  assert.equal(s.pendingCourses.length, 1); // 高数待出分
  assert.equal(s.completeCourses.length, 1); // 大英已完成
  assert.equal(s.currentAverage, 85);
  assert.equal(computeOverall([{ courses: p.courses }]).credits, 3);
});

test('CSV 导入：分号分隔、总评/目标列别名、空行与重复表头忽略', () => {
  const csv = '课程;学分;总评;目标分\n高数;5;88;90\n\n课程;学分;总评;目标分\n英语;3;92;\n';
  const p = parseImportPayload(csv);
  assert.equal(p.courses.length, 2);
  assert.equal(p.courses[0].name, '高数');
  assert.equal(p.courses[0].target, '90');
  assert.equal(p.courses[1].name, '英语');
  assert.equal(p.courses[1].assessments[0].score, '92');
});

test('CSV 导入：无法识别或为空时给出可读报错', () => {
  assert.throws(() => parseImportPayload('foo,bar\n1,2\n'), /无法识别 CSV 表头/);
  assert.throws(() => parseImportPayload('课程名称,学分\n高数,5\n'), /缺少“成绩”或“总评”列/);
  assert.throws(() => parseImportPayload(''), /文件内容为空/);
  assert.throws(() => parseImportPayload('课程名称,学分,成绩\n'), /没有找到有效的课程数据/);
  assert.throws(() => parseImportPayload('课程名称,成绩\n,90\n'), /没有找到有效的课程数据/);
});

test('成绩清单 CSV 可再次导入：保留分项 / 总评直录 / 多学期 / 目标', () => {
  const state = {
    semesters: [
      {
        name: '2025 春',
        overallTarget: '85',
        baseline: null,
        courses: [
          {
            name: '高数',
            credits: '5',
            target: '90',
            simple: false,
            assessments: [
              { name: '平时', weight: '40', score: '90' },
              { name: '期末', weight: '60', score: '' },
            ],
          },
          { name: '体育', credits: '1', target: '', simple: true, assessments: [{ name: '总评', weight: '100', score: '95' }] },
        ],
      },
      {
        name: '2025 秋',
        overallTarget: '',
        baseline: null,
        courses: [{ name: '线代', credits: '3', target: '', simple: true, assessments: [{ name: '总评', weight: '100', score: '76' }] }],
      },
    ],
  };
  const csv = buildDataCsv(state);
  assert.ok(csv.startsWith('\uFEFF'));
  const p = parseImportPayload(csv);
  assert.equal(p.semesters.length, 2);
  assert.equal(p.semesters[0].courses.length, 2);
  assert.equal(p.semesters[0].courses[0].assessments.length, 2);
  assert.equal(p.semesters[0].courses[0].assessments[1].score, '');
  assert.equal(p.semesters[0].courses[0].target, '90');
  assert.equal(p.semesters[0].courses[1].simple, true);
  assert.equal(p.semesters[0].courses[1].assessments[0].score, '95');
  assert.equal(p.semesters[1].courses[0].simple, true);

  const overall = computeOverall(p.semesters);
  assert.equal(overall.average, 80.75); // (95 + 76*3) / 4，高数待出分不计入
  assert.equal(overall.credits, 4);
});

test('computeOverall：空学期、待出分与非法课程的处理', () => {
  const empty = computeOverall([]);
  assert.equal(empty.average, null);
  assert.equal(empty.credits, 0);
  assert.equal(empty.semesterCount, 0);

  const overall = computeOverall([
    { courses: [{ name: 'A', credits: 4, simple: true, assessments: [{ name: '总评', weight: 100, score: 80 }] }] },
    { courses: [{ name: 'B', credits: 2, simple: true, assessments: [{ name: '总评', weight: 100, score: 95 }] }] },
    { courses: [{ name: '待出分', credits: 3, assessments: [{ name: '期末', weight: 100, score: '' }] }] },
    { courses: [{ name: '', credits: '-1', assessments: [] }] },
  ]);
  assert.equal(overall.average, 85); // (320 + 190) / 6
  assert.equal(overall.credits, 6);
  assert.equal(overall.completedCount, 2);
  assert.equal(overall.pendingCount, 1);
  assert.equal(overall.invalidCount, 1);
});

test('全部学期目标：allTarget / targetScope 随 JSON 导出导入往返，按合并课程规划', () => {
  const state = {
    targetScope: 'all',
    allTarget: '85',
    semesters: [
      {
        name: '2025 春',
        overallTarget: '80',
        baseline: null,
        courses: [
          { name: '高数', credits: '4', simple: true, assessments: [{ name: '总评', weight: '100', score: '80' }] },
        ],
      },
      {
        name: '2025 秋',
        overallTarget: '',
        baseline: null,
        courses: [{ name: '线代', credits: '4', simple: true, assessments: [{ name: '总评', weight: '100', score: '' }] }],
      },
    ],
  };
  const exported = buildExportPayload(state);
  assert.equal(exported.allTarget, 85);
  assert.equal(exported.targetScope, 'all');
  // 每学期的独立目标仍各自保留
  assert.equal(exported.semesters[0].overallTarget, 80);

  const again = parseImportPayload(JSON.parse(JSON.stringify(exported)));
  assert.equal(again.allTarget, '85');
  assert.equal(again.targetScope, 'all');
  assert.equal(again.semesters.length, 2);

  // 合并全部学期课程后，用同一 computeSummary 口径按全部学期目标规划
  const flat = again.semesters.flatMap((s) => s.courses);
  const s = computeSummary(flat, { overallTarget: again.allTarget });
  assert.equal(s.currentAverage, 80);
  // 已锁定 80×4=320；目标 85×8=680；剩余 4 学分 → (680-320)/4 = 90
  assert.equal(s.plan.status, 'possible');
  assert.equal(s.plan.required, 90);
  assert.equal(s.plan.pendingCount, 1);
  assert.equal(s.plan.totalCredits, 8);
  // 与全部学期总体均分一致
  assert.equal(computeOverall(again.semesters).average, s.currentAverage);

  // 数字形式的 allTarget 以及旧结构 / 非法 scope 的回退
  const p2 = parseImportPayload({
    semesters: [{ semester: 'S1', courses: [{ name: 'A', credits: 2, score: 90 }] }],
    allTarget: 88.5,
    targetScope: 'all',
  });
  assert.equal(p2.allTarget, '88.5');
  assert.equal(p2.targetScope, 'all');
  const legacy = parseImportPayload({ courses: [{ name: 'A', credits: 2, score: 90 }], targetScope: 'weird' });
  assert.equal(legacy.targetScope, 'term');
  assert.equal(legacy.allTarget, '');
});
