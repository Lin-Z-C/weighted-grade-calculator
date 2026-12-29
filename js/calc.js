/**
 * 学分秤 · 计算引擎（纯函数，无 DOM 依赖）
 *
 * 口径约定
 * - 成绩、权重、目标分均以 0–100 表示；权重按百分数录入（40 表示 40%）。
 * - 单门课程总评 = Σ(考核项权重% × 成绩) / 100；仅在权重合计为 100% 且所有考核项均已出分时计入整体加权平均。
 * - 整体加权平均 = Σ(课程总评 × 学分) / Σ(已出分课程学分)。计算过程不截断，显示时四舍五入到两位小数。
 * - 未出分的考核项：不计入当前加权平均，但会计入目标规划（已锁定分数 + 未定权重）。
 * - 反推的“至少需要”分数一律向上取整到两位小数，保证达到该分数即可达标。
 */

export const LIMITS = Object.freeze({
  courseName: 30,
  assessmentName: 24,
  semesterName: 24,
  maxCredits: 30,
  minCredits: 0.01,
  maxWeight: 100,
  maxAssessments: 20,
  maxCourses: 60,
  decimals: 2,
});

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const EPS = 1e-9;

/* ------------------------------------------------------------------ */
/* 数值工具                                                             */
/* ------------------------------------------------------------------ */

/**
 * 解析数字输入。
 * @returns {number|null|NaN} 空值返回 null，无法解析返回 NaN。
 */
export function parseNumeric(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const s = String(value).trim();
  if (s === '') return null;
  if (!NUMBER_RE.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function decimalsOf(value) {
  const m = String(value ?? '').trim().match(/\.(\d+)$/);
  return m ? m[1].length : 0;
}

/** 四舍五入到指定小数位（对负数对称处理，并缓解浮点误差）。 */
export function roundTo(n, digits = 2) {
  if (!Number.isFinite(n)) return n;
  const f = 10 ** digits;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(n) * f + 1e-8)) / f;
}

export function round2(n) {
  return roundTo(n, 2);
}

/** 向上取整到两位小数（只用于非负数）。 */
export function ceil2(n) {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(n * 100 - 1e-8) / 100;
}

/** 固定两位小数显示；非数字显示为 “—”。 */
export function fmt2(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return Number(n).toFixed(2);
}

/** 去掉多余的尾随 0，最多保留 digits 位小数。 */
export function fmtTrim(n, digits = 2) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '';
  let s = roundTo(Number(n), digits).toFixed(digits);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** 带正负号的变化值，例如 +1.28 / -0.35。 */
export function fmtSigned(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = round2(Number(n));
  if (v === 0) return '0.00';
  return `${v > 0 ? '+' : '-'}${Math.abs(v).toFixed(2)}`;
}

function sum(list) {
  return list.reduce((acc, v) => acc + v, 0);
}

/* ------------------------------------------------------------------ */
/* 校验                                                                 */
/* ------------------------------------------------------------------ */

/** 校验整体目标分。 */
export function validateOverallTarget(raw) {
  const parsed = parseNumeric(raw);
  if (parsed === null) return { valid: true, empty: true, value: null, error: null };
  if (Number.isNaN(parsed)) return { valid: false, empty: false, value: null, error: '请输入有效数字' };
  if (parsed < 0 || parsed > 100) return { valid: false, empty: false, value: null, error: '目标分需在 0–100 之间' };
  if (decimalsOf(raw) > LIMITS.decimals) {
    return { valid: false, empty: false, value: null, error: `最多保留 ${LIMITS.decimals} 位小数` };
  }
  return { valid: true, empty: false, value: parsed, error: null };
}

/**
 * 校验并解析一门课程。
 * 返回结构同时包含“错误信息”和“可直接用于展示的计算结果”。
 */
export function validateCourse(course) {
  const c = course || {};
  const rawAssessments = Array.isArray(c.assessments) ? c.assessments : [];

  const errors = { name: null, credits: null, target: null, weights: null, assessments: {} };

  /* 课程名称 */
  const name = String(c.name ?? '').trim();
  if (!name) errors.name = '请填写课程名称';
  else if (name.length > LIMITS.courseName) errors.name = `课程名称不超过 ${LIMITS.courseName} 个字`;

  /* 学分 */
  let credits = null;
  const cr = parseNumeric(c.credits);
  if (cr === null) errors.credits = '请填写学分';
  else if (Number.isNaN(cr)) errors.credits = '请输入有效数字';
  else if (cr <= 0) errors.credits = '学分必须大于 0';
  else if (cr > LIMITS.maxCredits) errors.credits = `学分不能超过 ${LIMITS.maxCredits}`;
  else if (decimalsOf(c.credits) > LIMITS.decimals) errors.credits = `最多保留 ${LIMITS.decimals} 位小数`;
  else credits = cr;

  /* 单科目标分（可选） */
  let target = null;
  const tr = parseNumeric(c.target);
  if (Number.isNaN(tr)) errors.target = '请输入有效数字';
  else if (tr !== null && (tr < 0 || tr > 100)) errors.target = '目标分需在 0–100 之间';
  else if (tr !== null && decimalsOf(c.target) > LIMITS.decimals) {
    errors.target = `最多保留 ${LIMITS.decimals} 位小数`;
  } else target = tr;

  /* 各考核项 */
  const assessments = rawAssessments.map((a, idx) => {
    const item = a || {};
    const id = item.id !== undefined && item.id !== null ? String(item.id) : `a${idx + 1}`;
    const ae = { name: null, weight: null, score: null };

    const aName = String(item.name ?? '').trim();
    if (!aName) ae.name = '请填写考核项名称';
    else if (aName.length > LIMITS.assessmentName) ae.name = `考核项名称不超过 ${LIMITS.assessmentName} 个字`;

    let weight = null;
    const wr = parseNumeric(item.weight);
    if (wr === null) ae.weight = '请填写权重';
    else if (Number.isNaN(wr)) ae.weight = '请输入有效数字';
    else if (wr <= 0) ae.weight = '权重需大于 0';
    else if (wr > LIMITS.maxWeight) ae.weight = '权重不能超过 100';
    else if (decimalsOf(item.weight) > LIMITS.decimals) ae.weight = `最多保留 ${LIMITS.decimals} 位小数`;
    else weight = wr;

    let score = null;
    const sr = parseNumeric(item.score);
    if (Number.isNaN(sr)) ae.score = '请输入有效数字';
    else if (sr !== null && (sr < 0 || sr > 100)) ae.score = '成绩需在 0–100 之间';
    else if (sr !== null && decimalsOf(item.score) > LIMITS.decimals) {
      ae.score = `最多保留 ${LIMITS.decimals} 位小数`;
    } else score = sr;

    errors.assessments[id] = ae;

    return {
      id,
      name: aName,
      rawName: String(item.name ?? ''),
      weight,
      rawWeight: item.weight ?? '',
      score,
      rawScore: item.score ?? '',
      errors: ae,
      hasError: Boolean(ae.name || ae.weight || ae.score),
    };
  });

  /* 权重合计 */
  const allWeightsParsed = assessments.every((a) => a.weight !== null);
  const weightSum = allWeightsParsed ? round2(sum(assessments.map((a) => a.weight))) : null;
  const weightsValid = assessments.length > 0 && allWeightsParsed && Math.abs(weightSum - 100) < 1e-9;

  if (assessments.length === 0) {
    errors.weights = '至少需要一项考核';
  } else if (allWeightsParsed && !weightsValid) {
    errors.weights =
      weightSum < 100
        ? `权重合计为 ${fmtTrim(weightSum)}%，还差 ${fmtTrim(round2(100 - weightSum))}%`
        : `权重合计为 ${fmtTrim(weightSum)}%，超出 ${fmtTrim(round2(weightSum - 100))}%`;
  }

  /* 课程内得分（仅当权重合计 100% 时有意义） */
  let lockedRaw = 0;
  let pendingWeight = 0;
  let scoredWeight = 0;
  let scoredCount = 0;
  let pendingCount = 0;

  if (weightsValid) {
    for (const a of assessments) {
      if (a.score !== null) {
        lockedRaw += (a.weight * a.score) / 100;
        scoredWeight += a.weight;
        scoredCount += 1;
      } else {
        pendingWeight += a.weight;
        pendingCount += 1;
      }
    }
  }

  const complete = weightsValid && pendingCount === 0;
  const totalRaw = complete ? lockedRaw : null;

  /* 单科目标反推：固定其余考核项，反推某一项至少需要多少分 */
  const requirements = {};
  if (weightsValid && target !== null) {
    assessments.forEach((targetItem) => {
      let othersContribution = 0;
      let blocked = null;

      for (const other of assessments) {
        if (other.id === targetItem.id) continue;
        if (other.errors.score) {
          blocked = 'invalid';
          break;
        }
        if (other.score === null) {
          blocked = 'waiting';
          break;
        }
        othersContribution += (other.weight * other.score) / 100;
      }

      if (blocked === 'invalid') {
        requirements[targetItem.id] = { status: 'invalid', required: null };
        return;
      }
      if (blocked === 'waiting') {
        requirements[targetItem.id] = { status: 'waiting', required: null };
        return;
      }

      const rawRequired = (target - othersContribution) / (targetItem.weight / 100);
      const maxTotalRounded = round2(othersContribution + targetItem.weight);

      if (rawRequired <= EPS) {
        requirements[targetItem.id] = {
          status: 'secured',
          required: 0,
          rawRequired: 0,
          maxTotal: maxTotalRounded,
          achieved: targetItem.score !== null ? round2(targetItem.score) >= 0 : null,
        };
        return;
      }

      if (maxTotalRounded + EPS < target) {
        requirements[targetItem.id] = {
          status: 'impossible',
          required: null,
          rawRequired,
          maxTotal: maxTotalRounded,
          shortfall: round2(target - maxTotalRounded),
        };
        return;
      }

      const required = Math.min(100, ceil2(rawRequired));
      requirements[targetItem.id] = {
        status: 'possible',
        required,
        rawRequired,
        maxTotal: maxTotalRounded,
        achieved: targetItem.score !== null ? round2(targetItem.score) + EPS >= required : null,
        gap:
          targetItem.score !== null && round2(targetItem.score) + EPS < required
            ? round2(required - round2(targetItem.score))
            : 0,
      };
    });
  }

  /* 错误汇总 */
  const errorList = [];
  if (errors.name) errorList.push(`课程名称：${errors.name}`);
  if (errors.credits) errorList.push(`学分：${errors.credits}`);
  if (errors.target) errorList.push(`目标分：${errors.target}`);
  if (errors.weights) errorList.push(`权重：${errors.weights}`);
  assessments.forEach((a, idx) => {
    const label = a.name || `第 ${idx + 1} 项考核`;
    if (a.errors.name) errorList.push(`第 ${idx + 1} 项考核：${a.errors.name}`);
    if (a.errors.weight) errorList.push(`${label} · 权重：${a.errors.weight}`);
    if (a.errors.score) errorList.push(`${label} · 成绩：${a.errors.score}`);
  });
  const errorCount = errorList.length;
  const valid = errorCount === 0;

  return {
    id: c.id !== undefined && c.id !== null ? String(c.id) : null,
    name,
    credits,
    target,
    simple: Boolean(c.simple),
    assessments,
    weightSum,
    weightsValid,
    errors,
    errorList,
    errorCount,
    valid,
    status: !valid ? 'invalid' : pendingCount > 0 ? 'pending' : 'complete',
    lockedRaw: weightsValid ? lockedRaw : null,
    locked: weightsValid ? round2(lockedRaw) : null,
    totalRaw,
    total: totalRaw !== null ? round2(totalRaw) : null,
    pendingWeight: weightsValid ? round2(pendingWeight) : null,
    scoredWeight: weightsValid ? round2(scoredWeight) : null,
    scoredCount,
    pendingCount,
    requirements,
  };
}

export function evaluateCourses(courses) {
  return (Array.isArray(courses) ? courses : []).map(validateCourse);
}

/* ------------------------------------------------------------------ */
/* 整体目标规划                                                         */
/* ------------------------------------------------------------------ */

/**
 * 根据已解析的课程结果与目标分，计算未定考核需要达到的水平。
 * @param {Array} courseResults validateCourse 的结果数组
 * @param {string|number|null} targetRaw 目标加权平均分
 */
export function planOverall(courseResults, targetRaw) {
  const tv = validateOverallTarget(targetRaw);
  if (!tv.valid) return { status: 'invalid-target', error: tv.error, target: null };
  if (tv.empty) return { status: 'no-target', target: null };

  const target = tv.value;
  const valid = (courseResults || []).filter((c) => c.valid);
  if (valid.length === 0) return { status: 'no-courses', target };

  const totalCredits = round2(sum(valid.map((c) => c.credits)));
  const lockedPoints = sum(
    valid.flatMap((c) =>
      c.assessments
        .filter((a) => a.score !== null)
        .map((a) => c.credits * (a.weight / 100) * a.score)
    )
  );
  const remainingWeight = sum(
    valid.flatMap((c) =>
      c.assessments.filter((a) => a.score === null).map((a) => c.credits * (a.weight / 100))
    )
  );

  const maxPossibleAvgRaw = (lockedPoints + 100 * remainingWeight) / totalCredits;
  const maxPossibleAvg = round2(maxPossibleAvgRaw);
  const lockedAvgAll = round2(lockedPoints / totalCredits);
  const remainingShare = round2((remainingWeight / totalCredits) * 100);

  const pendingItems = [];
  for (const c of valid) {
    for (const a of c.assessments) {
      if (a.score === null) {
        const weightCredit = c.credits * (a.weight / 100);
        pendingItems.push({
          key: `${c.id ?? c.name}::${a.id}`,
          courseId: c.id,
          courseName: c.name,
          assessmentId: a.id,
          assessmentName: a.name,
          weight: a.weight,
          credits: c.credits,
          weightCredit,
        });
      }
    }
  }

  const base = {
    target,
    totalCredits,
    lockedPoints,
    remainingWeight,
    remainingShare,
    maxPossibleAvgRaw,
    maxPossibleAvg,
    lockedAvgAll,
    pendingItems,
    pendingCount: pendingItems.length,
    required: null,
    requiredRaw: null,
    shortfall: 0,
    surplus: 0,
    gap: 0,
    pendingCourses: [],
  };

  /* 没有未定考核：所有成绩已确定 */
  if (remainingWeight <= EPS) {
    const achieved = maxPossibleAvg + EPS >= target;
    return {
      ...base,
      status: achieved ? 'achieved' : 'complete-unmet',
      finalAvg: maxPossibleAvg,
      gap: achieved
        ? round2(maxPossibleAvg - target)
        : round2(target - maxPossibleAvg),
    };
  }

  const rawRequired = (target * totalCredits - lockedPoints) / remainingWeight;
  const maxReached = maxPossibleAvg + EPS >= target;

  if (rawRequired <= EPS) {
    // 已锁定分数本身已足够达标
    const pendingCourses = valid
      .filter((c) => c.status === 'pending')
      .map((c) => ({
        courseId: c.id,
        courseName: c.name,
        credits: c.credits,
        pendingCount: c.pendingCount,
        projectedTotal: round2(c.lockedRaw + ((c.pendingWeight ?? 0) * 0) / 100),
      }));
    return {
      ...base,
      status: 'secured',
      required: 0,
      requiredRaw: 0,
      pendingCourses,
      gap: 0,
    };
  }

  if (!maxReached) {
    return {
      ...base,
      status: 'impossible',
      shortfall: round2(target - maxPossibleAvg),
    };
  }

  const required = Math.min(100, ceil2(rawRequired));
  const pendingCourses = valid
    .filter((c) => c.status === 'pending')
    .map((c) => ({
      courseId: c.id,
      courseName: c.name,
      credits: c.credits,
      pendingCount: c.pendingCount,
      projectedTotal: round2(c.lockedRaw + ((c.pendingWeight ?? 0) * required) / 100),
    }));

  /* 每项未定考核的理论保底线：假设其余未定考核全部满分 */
  const itemsWithFloor = pendingItems.map((it) => {
    const othersWeight = remainingWeight - it.weightCredit;
    const rawFloor = (target * totalCredits - lockedPoints - 100 * othersWeight) / it.weightCredit;
    return {
      ...it,
      floorRaw: rawFloor,
      floor: rawFloor <= EPS ? 0 : ceil2(rawFloor),
    };
  });

  return {
    ...base,
    status: 'possible',
    required,
    requiredRaw: rawRequired,
    pendingCourses,
    pendingItems: itemsWithFloor,
  };
}

/* ------------------------------------------------------------------ */
/* 整体汇总                                                             */
/* ------------------------------------------------------------------ */

/**
 * 汇总所有课程，得到当前加权平均、基准变化、目标规划等。
 * @param {Array} courses 原始课程数组（字段可为字符串）
 * @param {{overallTarget?: any, baseline?: number|null}} [options]
 */
export function computeSummary(courses, options = {}) {
  const courseResults = evaluateCourses(courses);
  const validCourses = courseResults.filter((c) => c.valid);
  const invalidCourses = courseResults.filter((c) => !c.valid);
  const completeCourses = validCourses.filter((c) => c.status === 'complete');
  const pendingCourses = validCourses.filter((c) => c.status === 'pending');

  const totalCredits = round2(sum(validCourses.map((c) => c.credits)));
  const completedCredits = round2(sum(completeCourses.map((c) => c.credits)));
  const gradedPointsRaw = sum(completeCourses.map((c) => c.totalRaw * c.credits));

  const currentAverageRaw = completedCredits > 0 ? gradedPointsRaw / completedCredits : null;
  const currentAverage = currentAverageRaw !== null ? round2(currentAverageRaw) : null;

  const baselineValue =
    typeof options.baseline === 'number' && Number.isFinite(options.baseline)
      ? round2(options.baseline)
      : null;
  const delta =
    currentAverage !== null && baselineValue !== null ? round2(currentAverage - baselineValue) : null;

  const plan = planOverall(courseResults, options.overallTarget ?? '');
  const targetValidation = validateOverallTarget(options.overallTarget ?? '');

  /* 提分杠杆：仅在已出分课程里分析 */
  const levers = completeCourses
    .map((c) => {
      const potential = completedCredits > 0 ? (c.credits * (100 - c.total)) / completedCredits : 0;
      const perPoint = completedCredits > 0 ? c.credits / completedCredits : 0;
      return {
        courseId: c.id,
        courseName: c.name,
        credits: c.credits,
        total: c.total,
        perPoint,
        potentialRaw: potential,
        potential: round2(potential),
        share: completedCredits > 0 ? round2((c.credits / completedCredits) * 100) : 0,
      };
    })
    .sort((a, b) => b.potentialRaw - a.potentialRaw);

  return {
    courses: courseResults,
    validCourses,
    invalidCourses,
    completeCourses,
    pendingCourses,
    invalidCount: invalidCourses.length,
    errorCount: sum(courseResults.map((c) => c.errorCount)),
    totalCredits,
    completedCredits,
    currentAverageRaw,
    currentAverage,
    baseline: baselineValue,
    delta,
    plan,
    targetValidation,
    levers,
  };
}

/* ------------------------------------------------------------------ */
/* 全部学期总体加权平均                                                 */
/* ------------------------------------------------------------------ */

/**
 * 汇总多个学期的已出分课程，得到“全部学期”的总体加权平均。
 * 口径与单学期一致：只统计完整且有效的课程，待出分课程不计入。
 * @param {Array<{name?: string, courses?: Array}>} semesterList
 */
export function computeOverall(semesterList) {
  const list = Array.isArray(semesterList) ? semesterList : [];
  let credits = 0;
  let points = 0;
  let completedCount = 0;
  let pendingCount = 0;
  let courseCount = 0;
  let invalidCount = 0;

  for (const sem of list) {
    const courses = sem && Array.isArray(sem.courses) ? sem.courses : [];
    for (const c of evaluateCourses(courses)) {
      if (!c.valid) {
        invalidCount += 1;
        continue;
      }
      courseCount += 1;
      if (c.status === 'complete') {
        credits += c.credits;
        points += c.totalRaw * c.credits;
        completedCount += 1;
      } else if (c.status === 'pending') {
        pendingCount += 1;
      }
    }
  }

  return {
    average: credits > 0 ? round2(points / credits) : null,
    averageRaw: credits > 0 ? points / credits : null,
    credits: round2(credits),
    completedCount,
    pendingCount,
    invalidCount,
    courseCount,
    semesterCount: list.length,
  };
}

/* ------------------------------------------------------------------ */
/* 整体目标下的“单科倒推”                                               */
/* ------------------------------------------------------------------ */

/**
 * 在整体目标下，假设其余未定考核都考 assumptionRaw 分，某一项至少需要多少分。
 * @param {object} summary computeSummary 的结果
 * @param {string} key 形如 `courseId::assessmentId`
 * @param {string|number|null} assumptionRaw 其余未定考核的预期分
 */
export function solveFocus(summary, key, assumptionRaw) {
  const plan = summary?.plan;
  if (!plan || !['possible', 'secured', 'impossible'].includes(plan.status)) {
    return { status: 'unavailable' };
  }

  const item = plan.pendingItems.find((it) => it.key === key);
  if (!item) return { status: 'missing-item' };

  const b = parseNumeric(assumptionRaw);
  if (b === null) return { status: 'invalid-assumption', error: '请填写预期分' };
  if (Number.isNaN(b)) return { status: 'invalid-assumption', error: '请输入有效数字' };
  if (b < 0 || b > 100) return { status: 'invalid-assumption', error: '预期分需在 0–100 之间' };
  if (decimalsOf(assumptionRaw) > LIMITS.decimals) {
    return { status: 'invalid-assumption', error: `最多保留 ${LIMITS.decimals} 位小数` };
  }

  const { target, totalCredits: C, lockedPoints, remainingWeight } = plan;
  const wi = item.weightCredit;
  const othersWeight = Math.max(0, remainingWeight - wi);

  const rawNeed = (target * C - lockedPoints - b * othersWeight) / wi;
  const maxFinalAvgRaw = (lockedPoints + 100 * wi + b * othersWeight) / C;
  const maxFinalAvg = round2(maxFinalAvgRaw);

  const rawFloor = (target * C - lockedPoints - 100 * othersWeight) / wi;
  const floor = rawFloor <= EPS ? 0 : ceil2(rawFloor);

  const base = {
    key,
    item,
    assumption: b,
    othersCount: Math.max(0, plan.pendingItems.length - 1),
    rawNeed,
    maxFinalAvg,
    floor,
    floorRaw: rawFloor,
  };

  if (rawNeed <= EPS) {
    return { ...base, status: 'free', required: 0 };
  }

  if (maxFinalAvg + EPS < target) {
    return {
      ...base,
      status: 'impossible',
      required: null,
      requiredRaw: ceil2(rawNeed),
      shortfall: round2(target - maxFinalAvg),
    };
  }

  return {
    ...base,
    status: 'possible',
    required: Math.min(100, ceil2(rawNeed)),
  };
}

/* ------------------------------------------------------------------ */
/* 权重配平                                                             */
/* ------------------------------------------------------------------ */

/**
 * 将一组权重按比例配平到合计 100（保留两位小数）。
 * 若原权重存在无效值，则平均分配。
 * @param {Array<string|number>} rawWeights
 * @returns {string[]} 配平后的权重（字符串，去掉多余 0）
 */
export function balanceWeights(rawWeights) {
  const list = Array.from(rawWeights || []);
  const n = list.length;
  if (n === 0) return [];

  const parsed = list.map(parseNumeric);
  const allUsable = parsed.every((v) => v !== null && !Number.isNaN(v) && v > 0);

  let base;
  if (allUsable) {
    const total = sum(parsed);
    base = parsed.map((v) => (v / total) * 100);
  } else {
    base = new Array(n).fill(100 / n);
  }

  let rounded = base.map((v) => Math.max(0.01, round2(v)));
  const diff = round2(100 - sum(rounded));
  const maxIdx = base.indexOf(Math.max(...base));
  rounded[maxIdx] = round2(rounded[maxIdx] + diff);

  const ok =
    rounded.length === n &&
    rounded.every((v) => v > 0) &&
    Math.abs(round2(sum(rounded)) - 100) < 1e-9;

  if (!ok) {
    // 兜底：按 0.01 为单位平均分配
    const cents = 10000;
    const baseCents = Math.floor(cents / n);
    let rest = cents - baseCents * n;
    rounded = Array.from({ length: n }, () => {
      const c = baseCents + (rest > 0 ? 1 : 0);
      if (rest > 0) rest -= 1;
      return c / 100;
    });
  }

  return rounded.map((v) => String(round2(v)));
}

/**
 * 新增一项考核时的默认权重：
 * - 若现有权重都有效且合计不足 100，则新项补足差额；
 * - 否则给新项 10%，并把全部权重按比例配平到 100。
 * @returns {{weight: string, rebalanced: boolean, weights: Array<string|number>|null}}
 */
export function planNewAssessmentWeight(rawWeights, defaultNewWeight = 10) {
  const list = Array.from(rawWeights || []);
  const parsed = list.map(parseNumeric);
  const allUsable = parsed.every((v) => v !== null && !Number.isNaN(v) && v > 0);
  const total = allUsable ? round2(sum(parsed)) : null;

  if (allUsable && total < 100 - 1e-9) {
    return { weight: String(round2(100 - total)), rebalanced: false, weights: null };
  }

  const balanced = balanceWeights([...list, defaultNewWeight]);
  return { weight: balanced[balanced.length - 1], rebalanced: true, weights: balanced };
}

/* ------------------------------------------------------------------ */
/* 导入 / 导出                                                          */
/* ------------------------------------------------------------------ */

const FINAL_KEYS = ['score', 'finalScore', 'final', 'total', 'overall', 'grade', '总评', '最终成绩', '总成绩'];

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 从课程对象里找出“只有最终总评”的原始值；没有则返回 undefined。 */
function pickFinalValue(raw) {
  for (const key of FINAL_KEYS) {
    if (hasOwn(raw, key)) {
      const v = raw[key];
      if (v !== undefined && v !== null && v !== '') return v;
    }
  }
  return undefined;
}

function numToField(value, label) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} 不是有效数字`);
    return String(value);
  }
  if (typeof value === 'string') return value.trim();
  throw new Error(`${label} 必须是数字或字符串`);
}

function textToField(value, label) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') throw new Error(`${label} 必须是字符串`);
  return value.trim();
}

function parseBaselineValue(raw, prefix = '') {
  if (raw === null || raw === undefined || raw === '') return null;
  const b = parseNumeric(raw);
  if (b === null || Number.isNaN(b) || b < 0 || b > 100) {
    throw new Error(`${prefix}baseline 基线分需为 0–100 的数字`);
  }
  return round2(b);
}

function parseRawCourse(rawCourse, where) {
  if (!rawCourse || typeof rawCourse !== 'object' || Array.isArray(rawCourse)) {
    throw new Error(`${where} 格式不正确`);
  }

  const hasAssessments = Array.isArray(rawCourse.assessments);
  let simple = rawCourse.simple === true || rawCourse.finalOnly === true;
  let assessments;

  if (hasAssessments) {
    if (rawCourse.assessments.length > 50) {
      throw new Error(`${where} 的考核项不能超过 50 项`);
    }
    assessments = rawCourse.assessments.map((rawA, ai) => {
      const aw = `${where}的第 ${ai + 1} 项考核`;
      if (!rawA || typeof rawA !== 'object' || Array.isArray(rawA)) {
        throw new Error(`${aw}格式不正确`);
      }
      return {
        name: textToField(rawA.name, `${aw}的 name`),
        weight: numToField(rawA.weight, `${aw}权重`),
        score: numToField(rawA.score, `${aw}成绩`),
      };
    });
    if (assessments.length === 0) {
      const fin = pickFinalValue(rawCourse);
      if (fin !== undefined) {
        simple = true;
        assessments = [{ name: '总评', weight: '100', score: numToField(fin, `${where}总评成绩`) }];
      }
    }
  } else {
    const fin = pickFinalValue(rawCourse);
    if (fin === undefined) throw new Error(`${where} 缺少 assessments 考核项列表`);
    simple = true;
    assessments = [{ name: '总评', weight: '100', score: numToField(fin, `${where}总评成绩`) }];
  }

  if (simple) {
    if (assessments.length > 1) {
      simple = false; // 有多项考核时按分项考核处理
    } else if (assessments.length === 1) {
      if (!assessments[0].name) assessments[0].name = '总评';
      if (!assessments[0].weight) assessments[0].weight = '100';
    } else {
      const fin = pickFinalValue(rawCourse);
      assessments = [
        { name: '总评', weight: '100', score: fin !== undefined ? numToField(fin, `${where}总评成绩`) : '' },
      ];
    }
  }

  return {
    name: textToField(rawCourse.name, `${where} 的 name`),
    credits: numToField(rawCourse.credits, `${where}学分`),
    target: numToField(rawCourse.target, `${where}目标分`),
    simple,
    assessments,
  };
}

function parseSemesterPayload(rawSem, where) {
  const prefix = where ? `${where}的` : '';
  if (!rawSem || typeof rawSem !== 'object' || Array.isArray(rawSem)) {
    throw new Error(`${where || '学期'}格式不正确`);
  }
  if (!Array.isArray(rawSem.courses)) {
    throw new Error(`${where ? `${where}缺少` : '缺少'} courses 课程列表`);
  }
  if (rawSem.courses.length > 100) {
    throw new Error(`${where ? `${where}的` : ''}课程数量不能超过 100 门`);
  }

  const courses = rawSem.courses.map((rawCourse, ci) => parseRawCourse(rawCourse, `${prefix}第 ${ci + 1} 门课程`));

  const semRaw =
    typeof rawSem.semester === 'string' ? rawSem.semester.trim() : typeof rawSem.name === 'string' ? rawSem.name.trim() : '';

  return {
    semester: (semRaw || '我的学期').slice(0, LIMITS.semesterName),
    overallTarget: numToField(rawSem.overallTarget, 'overallTarget'),
    baseline: parseBaselineValue(rawSem.baseline),
    courses,
  };
}

function looksLikeJson(text) {
  const first = text.trim().charAt(0);
  return first === '{' || first === '[' || first === '"' || first === '-' || (first >= '0' && first <= '9') || /^(null|true|false)/.test(text.trim());
}

/* ---------------- CSV / TSV 导入 ---------------- */

function normalizeHeader(cell) {
  return String(cell ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s\u3000_\-—:：/／%*]/g, '');
}

const CSV_ROLE_ALIASES = {
  semester: ['学期', '学期名称', '学年学期', 'semester', 'term'],
  course: ['课程', '课程名称', '课程名', '科目', '科目名称', 'subject', 'course', 'coursename', 'name', '课程全称'],
  credits: ['学分', '学分值', 'credits', 'credit'],
  assessment: [
    '考核项',
    '考核',
    '考核项名称',
    '考核名称',
    '考核项目',
    '项目',
    'assessment',
    'assessmentname',
    'item',
    'component',
  ],
  weight: ['权重', '占比', '比例', '权重占比', 'weight', 'weightpercent', 'proportion', 'percent'],
  score: ['成绩', '分数', '得分', '分值', 'score', 'mark', 'grade', 'points'],
  total: [
    '总评',
    '总成绩',
    '最终成绩',
    '最终分数',
    '总评分',
    '综合成绩',
    '总评成绩',
    'final',
    'finalscore',
    'finalgrade',
    'total',
    'totalscore',
    'overall',
  ],
  target: ['单科目标', '目标分', '目标', '目标成绩', 'target', 'goal'],
};

const CSV_ALIAS_LOOKUP = (() => {
  const map = new Map();
  for (const [role, aliases] of Object.entries(CSV_ROLE_ALIASES)) {
    for (const alias of aliases) {
      const key = normalizeHeader(alias);
      if (!map.has(key)) map.set(key, role);
    }
  }
  return map;
})();

function detectCsvDelimiter(text) {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '') || '';
  const counts = { ',': 0, '\t': 0, ';': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && hasOwn(counts, ch)) counts[ch] += 1;
  }
  let best = ',';
  let bestCount = 0;
  for (const [delim, count] of Object.entries(counts)) {
    if (count > bestCount) {
      best = delim;
      bestCount = count;
    }
  }
  return best;
}

/** 解析带引号、转义引号、单元格内换行的 CSV/TSV 文本。 */
function parseCsvRows(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** 规整权重单元格：去掉百分号（Excel 另存 CSV 时百分比会写成 “40%”）。 */
function cleanWeightCell(value) {
  const text = String(value ?? '').trim();
  if (!text.endsWith('%')) return text;
  const num = parseNumeric(text.slice(0, -1));
  if (num === null || Number.isNaN(num)) return text;
  return String(roundTo(num, 6));
}

/**
 * 权重全在 0–1 且合计约等于 1 时（Excel 百分比格式被读成小数），换算成百分数。
 */
function convertFractionWeights(assessments) {
  if (assessments.length === 0) return;
  const nums = assessments.map((a) => parseNumeric(a.weight));
  if (nums.some((n) => n === null || Number.isNaN(n) || n < 0 || n > 1)) return;
  const total = nums.reduce((s, n) => s + n, 0);
  if (total <= 0 || total > 1.0001) return;
  assessments.forEach((a, i) => {
    a.weight = String(roundTo(nums[i] * 100, 6));
  });
}

/**
 * 把二维表格（CSV 行 / Excel 工作表行）解析成学期列表，供 CSV 与 Excel 导入共用。
 * - 总评版：每行一门课，列为 学期/课程名称/学分/总评（或 成绩）……
 * - 分项版：每行一个考核项，列为 学期/课程名称/学分/考核项/权重/成绩……
 * 列名支持中英文常见别名，列顺序任意，多余的列会被忽略；表头上方允许有标题行。
 *
 * @param {Array<Array<unknown>>} rowInput 二维表格
 * @param {{ label?: string, defaultSemester?: string, fixFractionWeights?: boolean }} [options]
 * @returns {Array<{ semester: string, overallTarget: string, baseline: null, courses: Array<object> }>}
 */
export function parseTableRows(rowInput, options = {}) {
  const label = options.label || 'CSV';
  const defaultSemester = String(options.defaultSemester || '我的学期').slice(0, LIMITS.semesterName);
  const fixFractionWeights = Boolean(options.fixFractionWeights);
  const rawRows = (Array.isArray(rowInput) ? rowInput : [])
    .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
    .filter((r) => r.some((c) => c !== ''));

  if (rawRows.length === 0) throw new Error(`${label} 中没有找到表头`);

  // 表头不一定在第一行：允许上方有标题行（最多向下找 12 行）
  let headerIdx = -1;
  let columnMap = null;
  let sawCourseColumn = false;
  for (let i = 0; i < Math.min(rawRows.length, 12); i += 1) {
    const map = {};
    rawRows[i].forEach((cell, idx) => {
      const role = CSV_ALIAS_LOOKUP.get(normalizeHeader(cell));
      if (role && map[role] === undefined) map[role] = idx;
    });
    if (map.course !== undefined) {
      sawCourseColumn = true;
      if (
        map.assessment !== undefined ||
        map.weight !== undefined ||
        map.total !== undefined ||
        map.score !== undefined
      ) {
        headerIdx = i;
        columnMap = map;
        break;
      }
    }
  }
  if (headerIdx === -1) {
    if (sawCourseColumn) throw new Error(`无法识别 ${label} 表头：缺少“成绩”或“总评”列`);
    throw new Error(`无法识别 ${label} 表头：需要“课程名称”列，以及“考核项/权重/成绩”或“总评”列`);
  }

  const header = rawRows[headerIdx];
  const hasDetailCols = columnMap.assessment !== undefined || columnMap.weight !== undefined;
  const normalizedHeader = header.map(normalizeHeader);
  const groups = new Map();
  const semesters = new Map();
  const semesterOrder = [];

  for (let ri = headerIdx + 1; ri < rawRows.length; ri += 1) {
    const row = rawRows[ri];
    if (row.length === 0) continue;
    if (row.length === normalizedHeader.length && row.every((c, i) => normalizeHeader(c) === normalizedHeader[i])) continue; // 重复表头

    const get = (role) => {
      const idx = columnMap[role];
      if (idx === undefined) return '';
      return String(row[idx] ?? '').trim();
    };

    const courseName = get('course');
    if (!courseName) continue;

    const semName = (get('semester') || defaultSemester).slice(0, LIMITS.semesterName);
    const credits = get('credits');
    const target = get('target');
    const aName = get('assessment');
    const aWeight = cleanWeightCell(get('weight'));
    const aScore = get('score');
    const aTotal = get('total');

    const key = `${semName}\u0001${courseName}\u0001${credits}`;
    let group = groups.get(key);
    if (!group) {
      group = { semester: semName, name: courseName, credits, target: '', assessments: [], finalScore: '' };
      groups.set(key, group);
      if (!semesters.has(semName)) {
        semesters.set(semName, { semester: semName, overallTarget: '', baseline: null, courses: [] });
        semesterOrder.push(semName);
      }
    }
    if (!group.target && target) group.target = target;

    if (hasDetailCols) {
      if (aName || aWeight) {
        group.assessments.push({ name: aName, weight: aWeight, score: aScore });
      } else if (aTotal !== '' || aScore !== '') {
        group.finalScore = aTotal !== '' ? aTotal : aScore;
      }
    } else {
      const finalVal = aTotal !== '' ? aTotal : aScore;
      if (finalVal !== '') group.finalScore = finalVal;
    }
  }

  if (groups.size === 0) throw new Error(`${label} 中没有找到有效的课程数据`);

  for (const group of groups.values()) {
    const sem = semesters.get(group.semester);
    let course;
    if (group.assessments.length > 0) {
      const assessments = group.assessments.map((a, i) => ({
        name: a.name || `考核 ${i + 1}`,
        weight: a.weight,
        score: a.score,
      }));
      if (assessments.length === 1 && assessments[0].weight === '') assessments[0].weight = '100';
      if (fixFractionWeights) convertFractionWeights(assessments);
      course = { name: group.name, credits: group.credits, target: group.target, simple: false, assessments };
    } else {
      course = {
        name: group.name,
        credits: group.credits,
        target: group.target,
        simple: true,
        assessments: [{ name: '总评', weight: '100', score: group.finalScore }],
      };
    }
    sem.courses.push(course);
  }

  const list = semesterOrder.map((name) => semesters.get(name));
  for (const sem of list) {
    if (sem.courses.length > 100) throw new Error(`${sem.semester}的课程数量不能超过 100 门`);
  }
  return list;
}

/**
 * 从 CSV / TSV 文本解析成绩（总评版或分项版，可混用；自动识别分隔符）。
 */
function parseCsvImport(text) {
  const clean = String(text ?? '').replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);
  const list = parseTableRows(parseCsvRows(clean, delimiter), { label: 'CSV' });
  const first = list[0];

  return {
    semester: first.semester,
    overallTarget: '',
    baseline: null,
    courses: first.courses,
    semesters: list,
  };
}

/**
 * 解析并校验导入数据。支持：
 * - JSON 备份（单学期旧版或含 semesters 的多学期新版）
 * - 课程数组 / `{ courses: [...] }` 对象
 * - 课程可以只有总评成绩（不带 assessments，使用 score/final/total/总评 等字段）
 * - CSV / TSV 成绩表（总评版或分项版，中英文列名，可含“学期”列）
 * 数字字段统一规整为字符串，语义错误保留原样由界面校验提示。
 */
export function parseImportPayload(input) {
  let data = input;
  if (typeof data === 'string') {
    const trimmed = data.replace(/^\uFEFF/, '').trim();
    if (!trimmed) throw new Error('文件内容为空');
    if (looksLikeJson(trimmed)) {
      try {
        data = JSON.parse(trimmed);
      } catch {
        throw new Error('文件不是有效的 JSON');
      }
    } else {
      return parseCsvImport(trimmed);
    }
  }
  if (Array.isArray(data)) data = { courses: data };
  if (!data || typeof data !== 'object') throw new Error('导入内容格式不正确');

  let semestersParsed;
  if (Array.isArray(data.semesters)) {
    if (data.semesters.length === 0) throw new Error('缺少课程列表');
    if (data.semesters.length > 20) throw new Error('学期数量不能超过 20 个');
    semestersParsed = data.semesters.map((rawSem, si) =>
      parseSemesterPayload(rawSem, `第 ${si + 1} 个学期`)
    );
  } else {
    if (!Array.isArray(data.courses)) throw new Error('缺少 courses 课程列表');
    semestersParsed = [parseSemesterPayload(data, '')];
  }

  const first = semestersParsed[0];
  return {
    semester: first.semester,
    overallTarget: first.overallTarget,
    baseline: first.baseline,
    courses: first.courses,
    semesters: semestersParsed,
    // 全部学期的目标（目标规划范围选“全部学期”时使用）与当前规划范围
    allTarget: numToField(data.allTarget, 'allTarget'),
    targetScope: data.targetScope === 'all' ? 'all' : 'term',
  };
}

/** 把状态整理为学期数组（兼容单学期旧结构）。 */
function collectSemesters(state) {
  if (state && Array.isArray(state.semesters) && state.semesters.length > 0) {
    return state.semesters.map((s) => ({
      semester: String(s.semester ?? s.name ?? '').trim(),
      overallTarget: s.overallTarget ?? '',
      baseline: s.baseline ?? null,
      courses: Array.isArray(s.courses) ? s.courses : [],
    }));
  }
  return [
    {
      semester: String(state?.semester ?? '').trim(),
      overallTarget: state?.overallTarget ?? '',
      baseline: state?.baseline ?? null,
      courses: Array.isArray(state?.courses) ? state.courses : [],
    },
  ];
}

/** 将当前状态整理为适合导出/保存的干净 JSON 结构（含全部学期）。 */
export function buildExportPayload(state) {
  const toNumber = (raw) => {
    const parsed = parseNumeric(raw);
    if (parsed === null) return null;
    if (Number.isNaN(parsed)) return String(raw); // 保留非法输入，避免丢数据
    return parsed;
  };

  const exportCourse = (c) => {
    const out = {
      name: String(c.name ?? '').trim(),
      credits: toNumber(c.credits),
      target: toNumber(c.target),
      assessments: (c.assessments || []).map((a) => ({
        name: String(a.name ?? '').trim(),
        weight: toNumber(a.weight),
        score: toNumber(a.score),
      })),
    };
    if (c.simple) out.simple = true;
    return out;
  };

  const semesters = collectSemesters(state).map((sem) => ({
    semester: sem.semester || '我的学期',
    overallTarget: toNumber(sem.overallTarget),
    baseline: typeof sem.baseline === 'number' && Number.isFinite(sem.baseline) ? round2(sem.baseline) : null,
    courses: (sem.courses || []).map(exportCourse),
  }));

  const first = semesters[0];
  return {
    app: 'CreditScale',
    version: 2,
    exportedAt: new Date().toISOString(),
    semester: first.semester,
    overallTarget: first.overallTarget,
    baseline: first.baseline,
    allTarget: toNumber(state.allTarget),
    targetScope: state.targetScope === 'all' ? 'all' : 'term',
    courses: first.courses,
    semesters,
  };
}

/**
 * 生成可直接再次导入的“成绩清单 CSV”：每行一个考核项（总评直录的课程则每行一门课，写出总评）。
 * 列：学期、课程名称、学分、考核项、权重(%)、成绩、总评、单科目标
 */
export function buildDataCsv(state) {
  const rows = [['学期', '课程名称', '学分', '考核项', '权重(%)', '成绩', '总评', '单科目标']];
  for (const sem of collectSemesters(state)) {
    const semName = sem.semester || '我的学期';
    for (const c of sem.courses || []) {
      const name = String(c.name ?? '').trim();
      const credits = String(c.credits ?? '').trim();
      const target = String(c.target ?? '').trim();
      const assessments = Array.isArray(c.assessments) ? c.assessments : [];
      if (c.simple) {
        const score = assessments[0] ? String(assessments[0].score ?? '').trim() : '';
        rows.push([semName, name, credits, '', '', '', score, target]);
      } else if (assessments.length === 0) {
        rows.push([semName, name, credits, '', '', '', '', target]);
      } else {
        for (const a of assessments) {
          rows.push([
            semName,
            name,
            credits,
            String(a.name ?? '').trim(),
            String(a.weight ?? '').trim(),
            String(a.score ?? '').trim(),
            '',
            target,
          ]);
        }
      }
    }
  }
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

const CSV_STATUS = { complete: '已完成', pending: '待出分', invalid: '待完善' };

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 生成课程成绩表 CSV（带 BOM，便于 Excel 正确显示中文）。 */
export function buildCsv(state, summary) {
  const semester = String(state.semester ?? '').trim() || '我的学期';
  const rows = [];
  rows.push(['学分秤 · 学期成绩表']);
  rows.push(['学期', semester]);
  rows.push(['当前加权平均分', summary.currentAverage !== null ? fmt2(summary.currentAverage) : '暂无（尚无完整成绩）']);
  rows.push(['总学分', fmtTrim(summary.totalCredits)]);
  rows.push(['已出分课程', `${summary.completeCourses.length} / ${summary.courses.length}`]);
  rows.push(['整体目标分', summary.plan.target !== null ? fmt2(summary.plan.target) : '未设置']);
  rows.push([]);
  rows.push(['序号', '课程名称', '学分', '状态', '权重合计', '总评', '已锁定分数', '单科目标', '考核明细', '校验提示']);

  summary.courses.forEach((c, idx) => {
    const details = c.assessments
      .map((a) => {
        const name = a.name || '未命名';
        const w = a.weight !== null ? `${fmtTrim(a.weight)}%` : '权重无效';
        const s = a.score !== null ? `${fmtTrim(a.score)}分` : '待出分';
        return `${name} ${w} / ${s}`;
      })
      .join('；');

    rows.push([
      idx + 1,
      c.name || '未命名课程',
      c.credits !== null ? fmtTrim(c.credits) : '',
      CSV_STATUS[c.status] || c.status,
      c.weightSum !== null ? `${fmtTrim(c.weightSum)}%` : '',
      c.status === 'complete' ? fmt2(c.total) : '',
      c.weightsValid ? fmt2(c.locked) : '',
      c.target !== null ? fmt2(c.target) : '',
      details,
      c.errorList.join('；'),
    ]);
  });

  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`;
}
