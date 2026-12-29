/**
 * 学分秤 · 交互层
 * 纯原生 ES Module，无框架、无构建步骤。
 */

import {
  LIMITS,
  fmt2,
  fmtTrim,
  computeSummary,
  computeOverall,
  solveFocus,
  balanceWeights,
  planNewAssessmentWeight,
  parseImportPayload,
  buildExportPayload,
  buildCsv,
  buildDataCsv,
} from './calc.js';
import { parseXlsxImport, decodeTextBuffer } from './xlsx.js';
import { createSampleState, createEmptyState, createBlankCourse } from './sample.js';

/* -------------------------------------------------------------------------- */
/* 常量与 DOM                                                                  */
/* -------------------------------------------------------------------------- */

const STORAGE_KEY = 'creditscale:v1';
const MAX_COURSES = LIMITS.maxCourses;
const MAX_ASSESSMENTS = LIMITS.maxAssessments;
const BAR_FLOOR = 50; // 对比条刻度下限（50–100）

const $ = (id) => document.getElementById(id);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const els = {
  saveStatus: $('saveStatus'),
  saveText: $('saveText'),
  importBtn: $('importBtn'),
  importFile: $('importFile'),
  exportBtn: $('exportBtn'),
  exportMenu: $('exportMenu'),
  exportJsonBtn: $('exportJsonBtn'),
  exportCsvBtn: $('exportCsvBtn'),
  exportDataCsvBtn: $('exportDataCsvBtn'),
  printBtn: $('printBtn'),
  sampleBtn: $('sampleBtn'),
  clearBtn: $('clearBtn'),
  importHelpBtn: $('importHelpBtn'),
  importHelpDialog: $('importHelpDialog'),
  importHelpCloseBtn: $('importHelpCloseBtn'),
  downloadTemplateBtn: $('downloadTemplateBtn'),

  semesterTabs: $('semesterTabs'),
  semesterInput: $('semesterInput'),
  avgValue: $('avgValue'),
  overallAvgValue: $('overallAvgValue'),
  overallAvgNote: $('overallAvgNote'),
  heroDelta: $('heroDelta'),
  baselineValue: $('baselineValue'),
  setBaselineBtn: $('setBaselineBtn'),
  heroBarsHeadLabel: $('heroBarsHeadLabel'),
  barBaseRow: $('barBaseRow'),
  barBaseFill: $('barBaseFill'),
  barBaseValue: $('barBaseValue'),
  barBaseLabel: $('barBaseLabel'),
  barCurRow: $('barCurRow'),
  barCurFill: $('barCurFill'),
  barCurValue: $('barCurValue'),
  barCurLabel: $('barCurLabel'),
  barTargetRow: $('barTargetRow'),
  barTargetFill: $('barTargetFill'),
  barTargetValue: $('barTargetValue'),
  barTargetLabel: $('barTargetLabel'),
  heroBarsNote: $('heroBarsNote'),
  statCompleted: $('statCompleted'),
  statCompletedSub: $('statCompletedSub'),
  statCredits: $('statCredits'),
  statCreditsSub: $('statCreditsSub'),
  statPending: $('statPending'),
  statPendingSub: $('statPendingSub'),
  statTarget: $('statTarget'),
  statTargetSub: $('statTargetSub'),
  globalAlert: $('globalAlert'),

  courseCount: $('courseCount'),
  filterChips: $('filterChips'),
  searchInput: $('searchInput'),
  addCourseBtn: $('addCourseBtn'),
  courseList: $('courseList'),

  overallTargetInput: $('overallTargetInput'),
  overallTargetError: $('overallTargetError'),
  targetScopeSwitch: $('targetScopeSwitch'),
  targetFieldLabel: $('targetFieldLabel'),
  plannerScopeHint: $('plannerScopeHint'),
  targetQuick: $('targetQuick'),
  plannerResult: $('plannerResult'),
  focusTool: $('focusTool'),
  focusHeading: $('focusHeading'),
  focusControls: $('focusControls'),
  focusAssumptionField: $('focusAssumptionField'),
  focusSelect: $('focusSelect'),
  assumptionInput: $('assumptionInput'),
  assumptionError: $('assumptionError'),
  focusResult: $('focusResult'),
  leversList: $('leversList'),

  toastRegion: $('toastRegion'),
  confirmDialog: $('confirmDialog'),
  confirmIcon: $('confirmIcon'),
  confirmTitle: $('confirmTitle'),
  confirmMessage: $('confirmMessage'),
  confirmCancelBtn: $('confirmCancelBtn'),
  confirmOkBtn: $('confirmOkBtn'),
};

/* -------------------------------------------------------------------------- */
/* 通用工具                                                                    */
/* -------------------------------------------------------------------------- */

let idSeq = 0;
function nextId(prefix) {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}`;
}

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

function icon(name, className = 'icon') {
  return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function scrollToEl(el, block = 'center') {
  if (!el) return;
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block });
}

function hydrateCourses(rawCourses) {
  return rawCourses.map((c) => {
    const simple = Boolean(c.simple);
    let assessments = (c.assessments || []).map((a) => ({
      id: nextId('a'),
      name: a.name ?? '',
      weight: String(a.weight ?? ''),
      score: String(a.score ?? ''),
    }));
    if (simple) {
      if (assessments.length > 1) assessments = [assessments[0]];
      if (assessments.length === 0) {
        assessments = [{ id: nextId('a'), name: '总评', weight: '100', score: '' }];
      }
      const only = assessments[0];
      if (!only.name) only.name = '总评';
      if (!only.weight) only.weight = '100';
    }
    return {
      id: nextId('c'),
      name: c.name ?? '',
      credits: String(c.credits ?? ''),
      target: String(c.target ?? ''),
      simple,
      assessments,
    };
  });
}

function createSemesterRecord(raw = {}) {
  const name = String(raw.semester ?? raw.name ?? '').trim() || '我的学期';
  return {
    id: nextId('s'),
    name: name.slice(0, LIMITS.semesterName),
    overallTarget: raw.overallTarget ?? '',
    baseline: raw.baseline ?? null,
    courses: hydrateCourses(raw.courses || []),
  };
}

function activeSemester(st = state) {
  if (!st || !Array.isArray(st.semesters) || st.semesters.length === 0) return null;
  return st.semesters.find((s) => s.id === st.activeId) || st.semesters[0];
}

/** 给状态对象挂上当前学期的快捷访问器：state.courses / state.semester 等读写都作用于当前学期。 */
function attachActiveAccessors(st) {
  const links = [
    ['semester', 'name'],
    ['courses', 'courses'],
    ['overallTarget', 'overallTarget'],
    ['baseline', 'baseline'],
  ];
  for (const [pub, key] of links) {
    Object.defineProperty(st, pub, {
      configurable: true,
      enumerable: false,
      get() {
        return activeSemester(st)[key];
      },
      set(value) {
        activeSemester(st)[key] = value;
      },
    });
  }
  return st;
}

function createState(parsed, isSample = false) {
  const semRaw =
    Array.isArray(parsed.semesters) && parsed.semesters.length > 0
      ? parsed.semesters
      : [
          {
            semester: parsed.semester,
            overallTarget: parsed.overallTarget,
            baseline: parsed.baseline,
            courses: parsed.courses,
          },
        ];
  const semesters = semRaw.map((raw) => createSemesterRecord(raw || {}));
  if (semesters.length === 0) {
    semesters.push({ id: nextId('s'), name: '我的学期', overallTarget: '', baseline: null, courses: [] });
  }
  return attachActiveAccessors({
    version: 2,
    isSample,
    activeId: semesters[0].id,
    semesters,
    // 整体目标规划范围：term = 当前学期，all = 全部学期合并；allTarget 仅用于 all
    targetScope: parsed.targetScope === 'all' ? 'all' : 'term',
    allTarget: String(parsed.allTarget ?? ''),
  });
}

function stateFromParsed(parsed, isSample = false) {
  return createState(parsed, isSample);
}

function getSummary() {
  return computeSummary(state.courses, {
    overallTarget: state.overallTarget,
    baseline: state.baseline,
  });
}

/** 全部学期合并后的汇总：把各学期课程摊平后按同一口径计算，目标取 allTarget。 */
function getAllSummary() {
  const allCourses = state.semesters.flatMap((s) => s.courses);
  return computeSummary(allCourses, {
    overallTarget: state.allTarget,
    baseline: null,
  });
}

/** 当前正在规划的目标对应的汇总（当前学期 / 全部学期）。 */
function getPlanSummary() {
  return state.targetScope === 'all' ? getAllSummary() : getSummary();
}

/** 某门课程所属的学期名（用于全部学期规划时区分同名课程）。 */
function semesterNameOfCourse(courseId) {
  const sem = state.semesters.find((s) => s.courses.some((c) => c.id === courseId));
  if (!sem) return '';
  return (sem.name || '').trim() || '未命名学期';
}

/* -------------------------------------------------------------------------- */
/* 初始状态                                                                    */
/* -------------------------------------------------------------------------- */

function restoreStoredState(stateRaw) {
  const isMulti = Array.isArray(stateRaw.semesters) && stateRaw.semesters.length > 0;
  const rawSemesters = isMulti
    ? stateRaw.semesters
    : [
        {
          name: stateRaw.semester,
          overallTarget: stateRaw.overallTarget,
          baseline: stateRaw.baseline,
          courses: stateRaw.courses,
        },
      ];
  const parsed = parseImportPayload(
    isMulti
      ? { semesters: rawSemesters, allTarget: stateRaw.allTarget, targetScope: stateRaw.targetScope }
      : stateRaw
  );
  const next = createState(parsed, Boolean(stateRaw.isSample));

  let activeIndex = 0;
  if (isMulti) {
    const found = rawSemesters.findIndex((s) => s && s.id === stateRaw.activeId);
    if (found >= 0) activeIndex = found;
  }

  const usedCourseIds = new Set();
  const usedAssessmentIds = new Set();
  const usedSemesterIds = new Set();

  next.semesters.forEach((sem, si) => {
    const rawSem = rawSemesters[si] || {};
    const storedSemId = typeof rawSem.id === 'string' ? rawSem.id : '';
    if (storedSemId && !usedSemesterIds.has(storedSemId)) {
      sem.id = storedSemId;
      usedSemesterIds.add(storedSemId);
    } else {
      usedSemesterIds.add(sem.id);
    }

    const rawCourses = Array.isArray(rawSem.courses) ? rawSem.courses : [];
    sem.courses.forEach((c, ci) => {
      const rawC = rawCourses[ci] || null;
      const storedCourseId = rawC && typeof rawC.id === 'string' ? rawC.id : '';
      if (storedCourseId && !usedCourseIds.has(storedCourseId)) {
        c.id = storedCourseId;
        usedCourseIds.add(storedCourseId);
      } else {
        usedCourseIds.add(c.id);
      }
      c.assessments.forEach((a, ai) => {
        const rawA = rawC && Array.isArray(rawC.assessments) ? rawC.assessments[ai] : null;
        const storedId = rawA && typeof rawA.id === 'string' ? rawA.id : '';
        if (storedId && !usedAssessmentIds.has(storedId)) {
          a.id = storedId;
          usedAssessmentIds.add(storedId);
        } else {
          usedAssessmentIds.add(a.id);
        }
      });
    });
  });

  next.activeId = next.semesters[activeIndex].id;
  return next;
}

function loadInitial() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw);
      const wrapped = stored && typeof stored === 'object' && stored.state ? stored : null;
      const stateRaw = wrapped ? wrapped.state : stored;
      if (stateRaw && (Array.isArray(stateRaw.courses) || Array.isArray(stateRaw.semesters))) {
        const next = restoreStoredState(stateRaw);
        let openIds = [];
        if (wrapped && Array.isArray(wrapped.open)) {
          const ids = new Set(next.semesters.flatMap((s) => s.courses.map((c) => c.id)));
          openIds = wrapped.open.filter((id) => ids.has(id));
        }
        return { state: next, openIds };
      }
    }
  } catch (err) {
    // 本地存储损坏或不可用时静默回退到示例数据
  }
  return { state: createState(createSampleState()), openIds: ['c1'] };
}

const initial = loadInitial();
let state = initial.state;
let ui = {
  filter: 'all',
  search: '',
  open: new Set(initial.openIds),
  focusKey: null,
  assumption: '90',
};
let lastSummary = null;

function persist() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, open: Array.from(ui.open) }));
    els.saveStatus.classList.remove('is-error');
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    els.saveText.textContent = `已自动保存 · ${hh}:${mm}`;
  } catch (err) {
    els.saveStatus.classList.add('is-error');
    els.saveText.textContent = '本地保存不可用';
  }
}

/* -------------------------------------------------------------------------- */
/* Toast 与确认弹窗                                                             */
/* -------------------------------------------------------------------------- */

function toast(message, type = 'info', duration = 3200) {
  const region = els.toastRegion;
  while (region.children.length >= 3) region.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const ic = type === 'success' ? 'check' : type === 'error' || type === 'warning' ? 'alert' : 'info';
  el.innerHTML = `<span class="toast-icon">${icon(ic)}</span><span class="toast-msg"></span>`;
  el.querySelector('.toast-msg').textContent = message;
  region.appendChild(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  window.setTimeout(() => {
    el.classList.remove('is-visible');
    window.setTimeout(() => el.remove(), 260);
  }, duration);
}

let confirmCallback = null;

function openConfirm({ title, message, confirmText = '确定', cancelText = '取消', tone = 'danger', onConfirm }) {
  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.confirmOkBtn.textContent = confirmText;
  els.confirmCancelBtn.textContent = cancelText;
  els.confirmOkBtn.className = `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`;
  els.confirmIcon.classList.toggle('is-primary', tone !== 'danger');
  confirmCallback = typeof onConfirm === 'function' ? onConfirm : null;

  if (typeof els.confirmDialog.showModal === 'function') {
    els.confirmDialog.returnValue = 'cancel';
    els.confirmDialog.showModal();
    els.confirmOkBtn.focus();
  } else if (window.confirm(`${title}\n\n${message}`)) {
    const cb = confirmCallback;
    confirmCallback = null;
    cb?.();
  }
}

function wireConfirmDialog() {
  els.confirmOkBtn.addEventListener('click', () => {
    if (els.confirmDialog.open) els.confirmDialog.close('confirm');
    else {
      const cb = confirmCallback;
      confirmCallback = null;
      cb?.();
    }
  });
  els.confirmDialog.addEventListener('close', () => {
    const cb = confirmCallback;
    confirmCallback = null;
    if (els.confirmDialog.returnValue === 'confirm' && cb) cb();
  });
  els.confirmCancelBtn.addEventListener('click', () => {
    confirmCallback = null; // 取消时立即丢弃回调
  });
}

/* -------------------------------------------------------------------------- */
/* 课程卡片：HTML 构建                                                          */
/* -------------------------------------------------------------------------- */

function badgeInfo(c) {
  if (c.status === 'complete') {
    if (c.total < 60) return { cls: 'badge-danger', ic: 'alert', text: '不及格' };
    return { cls: 'badge-success', ic: 'check', text: '已完成' };
  }
  if (c.status === 'pending') {
    const text = c.scoredCount === 0 ? '待录入' : `待出分 ${c.pendingCount} 项`;
    return { cls: 'badge-warning', ic: 'clock', text };
  }
  return {
    cls: 'badge-danger',
    ic: 'alert',
    text: c.errorCount > 1 ? `待完善 ${c.errorCount} 处` : '待完善',
  };
}

function courseMetaText(c) {
  const parts = [];
  parts.push(c.credits !== null ? `${fmtTrim(c.credits)} 学分` : '学分待完善');
  if (c.simple) {
    parts.push('总评直录');
    return parts.join(' · ');
  }
  parts.push(`${c.assessments.length} 项考核`);
  if (c.weightsValid) parts.push('权重 100%');
  else if (c.assessments.length > 0) {
    parts.push(c.errors.weights ? `权重 ${fmtTrim(c.weightSum)}%（待配平）` : '权重待完善');
  } else {
    parts.push('暂无考核');
  }
  return parts.join(' · ');
}

function courseScoreSub(c, summary) {
  if (c.status === 'complete') {
    const contrib = summary.completedCredits > 0 ? (c.total * c.credits) / summary.completedCredits : 0;
    return { text: `贡献 ${fmt2(contrib)} 分`, warn: false };
  }
  if (c.status === 'pending') {
    if (c.simple) return { text: '总评待录入', warn: false };
    return { text: c.scoredCount === 0 ? '尚未出分' : `已锁定 ${fmt2(c.locked)} 分`, warn: false };
  }
  if (!c.weightsValid && c.assessments.length > 0) return { text: '权重待配平', warn: true };
  if (c.assessments.length === 0) return { text: '暂无考核项', warn: true };
  return { text: '待完善', warn: true };
}

function courseImpactHtml(c, summary) {
  if (c.status === 'complete') {
    const diff = c.total - summary.currentAverage;
    if (Math.abs(diff) < 0.005) return `<span class="impact-pill is-flat">与均分持平</span>`;
    return diff > 0
      ? `<span class="impact-pill is-up">高于均分 +${diff.toFixed(2)}</span>`
      : `<span class="impact-pill is-down">低于均分 -${Math.abs(diff).toFixed(2)}</span>`;
  }
  if (c.status === 'pending' && c.weightsValid) {
    return `<span class="impact-pill is-pending">待定 ${fmtTrim(c.pendingWeight)}%</span>`;
  }
  return '';
}

function weightBarHtml(c) {
  return c.assessments
    .map((a, i) => {
      const tip = `${a.name || `第 ${i + 1} 项`}：权重 ${fmtTrim(a.weight)}%，${
        a.score !== null ? `${fmtTrim(a.score)} 分` : '待出分'
      }`;
      return `<span class="wseg wseg-${i % 5}${a.score === null ? ' is-pending' : ''}" style="flex:${a.weight} 1 0" title="${esc(tip)}"></span>`;
    })
    .join('');
}

function requirementHtml(c, a) {
  if (!c.weightsValid || c.target === null || c.errors.target) {
    return '<span class="req-empty">—</span>';
  }
  if (a.errors.score) {
    return '<span class="req-main req-muted">—</span><span class="req-sub">先修正成绩</span>';
  }
  const req = c.requirements[a.id];
  if (!req) return '<span class="req-empty">—</span>';

  switch (req.status) {
    case 'possible': {
      const mainCls = req.achieved === false ? 'req-warn' : 'req-ok';
      let sub = '';
      if (a.score === null) {
        sub = `<button type="button" class="fill-btn" data-action="fill-requirement" title="将 ${fmt2(req.required)} 分填入成绩栏">填入成绩</button>`;
      } else if (req.achieved) {
        sub = `<span class="req-achieved">已考 ${fmtTrim(a.score)} · 已达标</span>`;
      } else {
        sub = `<span class="req-short">已考 ${fmtTrim(a.score)} · 差 ${fmt2(req.gap)}</span>`;
      }
      return `<span class="req-main ${mainCls}">≥ ${fmt2(req.required)} 分</span><span class="req-sub">${sub}</span>`;
    }
    case 'secured':
      return '<span class="req-main req-ok">已稳达</span><span class="req-sub req-achieved">其余项已够目标</span>';
    case 'impossible':
      return `<span class="req-main req-bad">无法达成</span><span class="req-sub req-bad">最高 ${fmt2(req.maxTotal)} · 差 ${fmt2(req.shortfall)}</span>`;
    case 'waiting':
      return '<span class="req-main req-muted">—</span><span class="req-sub">其余项出分后反推</span>';
    case 'invalid':
      return '<span class="req-main req-muted">—</span><span class="req-sub">其余项成绩有误</span>';
    default:
      return '<span class="req-empty">—</span>';
  }
}

function weightStatusHtml(c) {
  if (c.weightsValid) return `<span class="ws-ok">${icon('check')}权重合计 100%</span>`;
  if (c.assessments.length === 0) return `<span class="ws-warn">${icon('alert')}至少需要一项考核</span>`;
  if (c.assessments.some((a) => a.errors.weight)) {
    return `<span class="ws-warn">${icon('alert')}权重输入有误，请先修正标红项</span>`;
  }
  if (c.errors.weights) return `<span class="ws-warn">${icon('alert')}${esc(c.errors.weights)}</span>`;
  return `<span class="ws-warn">${icon('alert')}权重待完善</span>`;
}

function targetTipText(c) {
  if (c.simple) {
    if (c.errors.target) return '修正目标分后，即可显示目标分与当前总评的差距。';
    if (c.target === null) return '总评直录模式：直接填写最终总评即可计算；设置单科目标分会显示与目标的差距。';
    return '总评直录模式：目标分即所需总评，未录入总评前会提示需要达到的分数。';
  }
  if (!c.weightsValid) {
    return c.assessments.length
      ? '权重合计恢复为 100% 后，才会显示总评与目标反推。'
      : '添加考核项并配平权重后，即可计算总评与目标反推。';
  }
  if (c.errors.target) return '修正目标分后，即可反推各项至少需要考多少。';
  if (c.target === null) return '设一个单科目标分，可反推每一项至少需要考多少；其余项出分后自动更新。';
  return '固定其余项成绩反推该项；若其余项尚未出分，会先提示“其余项出分后反推”。';
}

function formulaText(c) {
  if (c.simple) {
    if (c.assessments.some((a) => a.errors.score)) return '请先修正标红的成绩，再显示总评。';
    if (c.status === 'complete') return `总评 = ${fmt2(c.total)}（直接录入的最终总评，不拆分考核项）`;
    return '总评 = 待录入（总评直录：直接使用填写的最终总评）';
  }
  if (!c.weightsValid) {
    if (c.assessments.length === 0) return '添加考核项并配平权重后，这里会显示总评计算式。';
    if (c.assessments.some((a) => a.errors.weight)) return '权重输入有误；全部修正为合计 100% 后显示总评计算式。';
    return `权重合计为 ${fmtTrim(c.weightSum)}%，配平到 100% 后显示总评计算式。`;
  }
  if (c.assessments.some((a) => a.errors.score)) return '权重已配平 100%；请先修正标红的成绩，再显示总评。';
  const terms = c.assessments.map(
    (a) => `${fmtTrim(a.weight)}%×${a.score !== null ? fmtTrim(a.score) : '待定'}`
  );
  if (c.pendingCount > 0) {
    return `总评 = ${terms.join(' + ')} = 已锁定 ${fmt2(c.locked)} 分，待定权重 ${fmtTrim(c.pendingWeight)}%`;
  }
  return `总评 = ${terms.join(' + ')} = ${fmt2(c.total)}`;
}

function assessmentRowHtml(a, index, course) {
  const single = course.assessments.length <= 1;
  return `<div class="assess-row" data-assessment-id="${esc(a.id)}">
    <div class="cell cell-name">
      <input class="text-input" type="text" maxlength="${LIMITS.assessmentName}" data-a="name" value="${esc(a.rawName)}" placeholder="考核项名称" aria-label="第 ${index + 1} 项考核名称" autocomplete="off">
    </div>
    <div class="cell cell-weight">
      <span class="mini-affix"><input class="text-input" type="text" inputmode="decimal" maxlength="10" data-a="weight" value="${esc(a.rawWeight)}" placeholder="0" aria-label="第 ${index + 1} 项权重（百分比）" autocomplete="off"><span>%</span></span>
    </div>
    <div class="cell cell-score">
      <span class="mobile-label">成绩（0–100）</span>
      <input class="text-input score-input" type="text" inputmode="decimal" maxlength="10" data-a="score" value="${esc(a.rawScore)}" placeholder="待出分" aria-label="第 ${index + 1} 项成绩" autocomplete="off">
    </div>
    <div class="cell cell-req" data-req></div>
    <button type="button" class="icon-btn icon-btn-sm assess-del" data-action="delete-assessment" title="删除该考核项" aria-label="删除第 ${index + 1} 项考核" ${single ? 'disabled' : ''}>${icon('x')}</button>
    <p class="row-error" data-row-error></p>
  </div>`;
}

function simpleAssessHtml(c) {
  const a = c.assessments[0] || { id: '', rawScore: '' };
  return `<p class="simple-note">总评直录：不拆分平时 / 期末，直接按最终总评计入加权平均。</p>
        <div class="assess-table is-simple">
          <div class="assess-head simple-head" aria-hidden="true"><span>总评成绩（0–100）</span><span>目标反推</span></div>
          <div class="assess-list" data-role="assess-list">
            <div class="assess-row is-simple" data-assessment-id="${esc(a.id)}">
              <div class="cell cell-score">
                <input class="text-input score-input" type="text" inputmode="decimal" maxlength="10" data-a="score" value="${esc(a.rawScore)}" placeholder="如 88" aria-label="总评成绩" autocomplete="off">
              </div>
              <div class="cell cell-req" data-req></div>
              <p class="row-error" data-row-error></p>
            </div>
          </div>
        </div>`;
}

function detailedAssessHtml(c) {
  const rows = c.assessments.length
    ? c.assessments.map((a, i) => assessmentRowHtml(a, i, c)).join('')
    : '<p class="assess-empty-hint">还没有考核项，点击下方“添加考核项”开始录入。</p>';
  return `<div class="assess-table">
          <div class="assess-head" aria-hidden="true"><span>考核项</span><span>权重</span><span>成绩（0–100）</span><span>目标反推</span><span></span></div>
          <div class="assess-list" data-role="assess-list">${rows}</div>
        </div>
        <div class="assess-foot">
          <div class="weight-status" data-role="weight-status" aria-live="polite"></div>
          <div class="assess-actions">
            <button type="button" class="btn btn-tiny btn-warn" data-action="balance-weights" hidden>${icon('wand')}<span>自动配平</span></button>
            <button type="button" class="btn btn-tiny" data-action="add-assessment"${c.assessments.length >= MAX_ASSESSMENTS ? ' disabled' : ''}>${icon('plus')}<span>添加考核项</span></button>
          </div>
        </div>`;
}

function courseCardHtml(c, raw, index) {
  const open = ui.open.has(c.id);
  const isSimple = Boolean(raw.simple);
  const bodyId = `course-body-${esc(c.id)}`;

  return `<article class="course-card status-${c.status}${open ? ' is-open' : ''}" data-course-id="${esc(c.id)}">
    <button type="button" class="course-head" aria-expanded="${open}" aria-controls="${bodyId}">
      <span class="course-index">${String(index + 1).padStart(2, '0')}</span>
      <span class="course-title-wrap">
        <span class="course-title-row">
          <span class="course-title" data-role="title"></span>
          <span class="badge" data-role="badge"></span>
        </span>
        <span class="course-meta" data-role="meta"></span>
      </span>
      <span class="course-score">
        <span class="course-score-label">总评</span>
        <span class="course-score-num" data-role="score-num">—</span>
        <span class="course-score-sub" data-role="score-sub"></span>
      </span>
      <span class="course-side"><span data-role="impact"></span></span>
      <span class="course-chevron">${icon('chevron')}</span>
    </button>
    <div class="weight-bar" data-role="weight-bar" aria-hidden="true" hidden></div>
    <div class="course-body" id="${bodyId}"${open ? '' : ' hidden'}>
      <div class="course-body-inner">
        <div class="course-form">
          <label class="field field-name">
            <span class="field-label">课程名称</span>
            <input class="text-input" type="text" maxlength="${LIMITS.courseName}" data-field="name" value="${esc(raw.name)}" placeholder="如：高等数学（上）" autocomplete="off">
            <span class="field-error" data-error="name"></span>
          </label>
          <label class="field field-credits">
            <span class="field-label">学分</span>
            <span class="input-affix"><input class="text-input" type="text" inputmode="decimal" maxlength="10" data-field="credits" value="${esc(raw.credits)}" placeholder="0" autocomplete="off"><span class="affix">学分</span></span>
            <span class="field-error" data-error="credits"></span>
          </label>
          <label class="field field-target">
            <span class="field-label">单科目标分 <span class="optional">可选</span></span>
            <span class="input-affix"><input class="text-input" type="text" inputmode="decimal" maxlength="10" data-field="target" value="${esc(raw.target)}" placeholder="如 90" autocomplete="off"><span class="affix">分</span></span>
            <span class="field-error" data-error="target"></span>
          </label>
        </div>
        <p class="target-tip" data-role="target-tip"></p>
        ${isSimple ? simpleAssessHtml(c) : detailedAssessHtml(c)}
        <div class="formula-line" data-role="formula"></div>
        <div class="course-foot">
          ${
            isSimple
              ? `<button type="button" class="text-btn" data-action="to-detailed">${icon('edit')}<span>改为分项考核</span></button>`
              : `<button type="button" class="text-btn" data-action="to-simple">${icon('edit')}<span>改为总评直录</span></button>`
          }
          <button type="button" class="text-btn text-btn-danger" data-action="delete-course">${icon('trash')}<span>删除课程</span></button>
        </div>
      </div>
    </div>
  </article>`;
}

const EMPTY_ILLUSTRATION = `<svg class="empty-illustration" viewBox="0 0 160 110" fill="none" aria-hidden="true">
  <rect x="18" y="22" width="124" height="72" rx="13" fill="#F4EFE4" stroke="#D8D0C1" stroke-width="1.5"/>
  <path d="M18 42h124" stroke="#E2DBCE" stroke-width="1.5"/>
  <circle cx="29" cy="32" r="2.2" fill="#D98B6A"/><circle cx="37" cy="32" r="2.2" fill="#D8B25C"/><circle cx="45" cy="32" r="2.2" fill="#8FA998"/>
  <rect x="32" y="54" width="38" height="7" rx="3.5" fill="#DCD4C6"/>
  <rect x="32" y="67" width="56" height="6" rx="3" fill="#EBE5DA"/>
  <rect x="32" y="78" width="44" height="6" rx="3" fill="#EBE5DA"/>
  <rect x="99" y="54" width="30" height="30" rx="9" fill="#1B2824"/>
  <path d="M114 61v16M107 77h14M108 65l-3 6.5a3.6 3.6 0 007 0L108 65zM120 65l-3 6.5a3.6 3.6 0 007 0L120 65z" stroke="#F4EFE3" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="114" cy="61" r="1.9" fill="#E4B65B"/>
</svg>`;

function emptyStateHtml() {
  return `<div class="empty-state">
    ${EMPTY_ILLUSTRATION}
    <h3>还没有课程</h3>
    <p>添加第一门课程，或者先载入示例数据，看看学分加权与目标倒推是怎么算的。</p>
    <div class="empty-actions">
      <button type="button" class="btn btn-primary" data-empty-action="add">${icon('plus')}<span>添加第一门课程</span></button>
      <button type="button" class="btn" data-empty-action="sample">${icon('refresh')}<span>载入示例数据</span></button>
    </div>
  </div>`;
}

function noMatchHtml() {
  return `<div class="empty-state empty-state-small">
    <h3>没有符合条件的课程</h3>
    <p>试试更换筛选条件，或清空搜索关键词。</p>
    <div class="empty-actions">
      <button type="button" class="btn" data-empty-action="reset-filters">清除筛选</button>
    </div>
  </div>`;
}

/* -------------------------------------------------------------------------- */
/* 课程卡片：DOM 同步                                                           */
/* -------------------------------------------------------------------------- */

function markInvalid(input, invalid) {
  if (!input) return;
  input.classList.toggle('is-invalid', Boolean(invalid));
  if (invalid) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function getCard(courseId) {
  return $$('.course-card', els.courseList).find((card) => card.dataset.courseId === courseId) || null;
}

function findRow(card, assessmentId) {
  if (!card) return null;
  return $$('.assess-row', card).find((row) => row.dataset.assessmentId === assessmentId) || null;
}

function syncCourseCards(summary) {
  const byId = new Map(summary.courses.map((c) => [c.id, c]));

  $$('.course-card', els.courseList).forEach((card) => {
    const c = byId.get(card.dataset.courseId);
    if (!c) return;

    card.classList.toggle('status-complete', c.status === 'complete');
    card.classList.toggle('status-pending', c.status === 'pending');
    card.classList.toggle('status-invalid', c.status === 'invalid');

    const titleEl = card.querySelector('[data-role="title"]');
    if (titleEl) {
      titleEl.textContent = c.name || '未命名课程';
      titleEl.classList.toggle('is-empty', !c.name);
    }

    const badge = badgeInfo(c);
    const badgeEl = card.querySelector('[data-role="badge"]');
    if (badgeEl) {
      badgeEl.className = `badge ${badge.cls}`;
      badgeEl.innerHTML = `${icon(badge.ic)}<span>${badge.text}</span>`;
    }

    const metaEl = card.querySelector('[data-role="meta"]');
    if (metaEl) metaEl.textContent = courseMetaText(c);

    const scoreNum = card.querySelector('[data-role="score-num"]');
    if (scoreNum) {
      const failed = c.status === 'complete' && c.total < 60;
      scoreNum.textContent = c.status === 'complete' ? fmt2(c.total) : '—';
      scoreNum.classList.toggle('is-muted', c.status !== 'complete');
      scoreNum.classList.toggle('is-fail', failed);
    }

    const scoreSub = card.querySelector('[data-role="score-sub"]');
    if (scoreSub) {
      const sub = courseScoreSub(c, summary);
      scoreSub.textContent = sub.text;
      scoreSub.classList.toggle('is-warn', sub.warn);
    }

    const impactEl = card.querySelector('[data-role="impact"]');
    if (impactEl) impactEl.innerHTML = courseImpactHtml(c, summary);

    const weightBar = card.querySelector('[data-role="weight-bar"]');
    if (weightBar) {
      if (c.weightsValid && c.assessments.length > 0 && !c.simple) {
        weightBar.hidden = false;
        weightBar.innerHTML = weightBarHtml(c);
      } else {
        weightBar.hidden = true;
        weightBar.innerHTML = '';
      }
    }

    /* 课程名称 / 学分 / 单科目标 */
    const fieldMap = [
      ['name', c.errors.name],
      ['credits', c.errors.credits],
      ['target', c.errors.target],
    ];
    fieldMap.forEach(([field, error]) => {
      const input = card.querySelector(`[data-field="${field}"]`);
      const errorEl = card.querySelector(`[data-error="${field}"]`);
      markInvalid(input, error);
      if (errorEl) errorEl.textContent = error || '';
    });

    const tipEl = card.querySelector('[data-role="target-tip"]');
    if (tipEl) tipEl.textContent = targetTipText(c);

    /* 考核项行 */
    const aById = new Map(c.assessments.map((a) => [a.id, a]));
    $$('.assess-row', card).forEach((row) => {
      const a = aById.get(row.dataset.assessmentId);
      if (!a) return;

      const inputs = {
        name: row.querySelector('[data-a="name"]'),
        weight: row.querySelector('[data-a="weight"]'),
        score: row.querySelector('[data-a="score"]'),
      };
      markInvalid(inputs.name, a.errors.name);
      markInvalid(inputs.weight, a.errors.weight);
      markInvalid(inputs.score, a.errors.score);

      const rowError = row.querySelector('[data-row-error]');
      if (rowError) {
        const msgs = [];
        if (a.errors.name) msgs.push(`名称：${a.errors.name}`);
        if (a.errors.weight) msgs.push(`权重：${a.errors.weight}`);
        if (a.errors.score) msgs.push(`成绩：${a.errors.score}`);
        rowError.textContent = msgs.join('；');
      }

      const reqEl = row.querySelector('[data-req]');
      if (reqEl) reqEl.innerHTML = requirementHtml(c, a);
    });

    /* 权重状态与按钮 */
    const weightStatus = card.querySelector('[data-role="weight-status"]');
    if (weightStatus) weightStatus.innerHTML = weightStatusHtml(c);

    const balanceBtn = card.querySelector('[data-action="balance-weights"]');
    if (balanceBtn) balanceBtn.hidden = c.weightsValid;

    const addAssessBtn = card.querySelector('[data-action="add-assessment"]');
    if (addAssessBtn) {
      const maxed = c.assessments.length >= MAX_ASSESSMENTS;
      addAssessBtn.disabled = maxed;
      addAssessBtn.title = maxed ? `每门课程最多 ${MAX_ASSESSMENTS} 项考核` : '';
    }

    const formulaEl = card.querySelector('[data-role="formula"]');
    if (formulaEl) formulaEl.textContent = formulaText(c);
  });
}

/* -------------------------------------------------------------------------- */
/* 课程列表与筛选                                                               */
/* -------------------------------------------------------------------------- */

function visibleCourses(summary) {
  const q = ui.search.trim().toLowerCase();
  return summary.courses.filter((c) => {
    if (ui.filter === 'complete' && c.status !== 'complete') return false;
    if (ui.filter === 'pending' && c.status !== 'pending') return false;
    if (ui.filter === 'invalid' && c.status !== 'invalid') return false;
    if (!q) return true;
    const haystack = `${c.name} ${c.assessments.map((a) => a.name).join(' ')}`.toLowerCase();
    return haystack.includes(q);
  });
}

function renderCourseList(summary) {
  if (summary.courses.length === 0) {
    els.courseList.innerHTML = emptyStateHtml();
    return;
  }
  const list = visibleCourses(summary);
  if (list.length === 0) {
    els.courseList.innerHTML = noMatchHtml();
    return;
  }
  const rawById = new Map(state.courses.map((c) => [c.id, c]));
  const indexById = new Map(summary.courses.map((c, i) => [c.id, i]));
  els.courseList.innerHTML = list
    .map((c) => {
      const raw = rawById.get(c.id) || { name: '', credits: '', target: '' };
      return courseCardHtml(c, raw, indexById.get(c.id) ?? 0);
    })
    .join('');
}

function renderFilterChips(summary) {
  const defs = [
    { id: 'all', label: '全部', count: summary.courses.length },
    { id: 'complete', label: '已完成', count: summary.completeCourses.length },
    { id: 'pending', label: '待出分', count: summary.pendingCourses.length },
  ];
  if (summary.invalidCount > 0 || ui.filter === 'invalid') {
    defs.push({ id: 'invalid', label: '待完善', count: summary.invalidCount });
  }
  els.filterChips.innerHTML = defs
    .map(
      (d) =>
        `<button type="button" class="filter-chip${ui.filter === d.id ? ' is-active' : ''}" data-filter="${d.id}" aria-pressed="${ui.filter === d.id}">${d.label}<span>${d.count}</span></button>`
    )
    .join('');
}

function updateCourseCount(summary) {
  els.courseCount.textContent = `${summary.courses.length} 门`;
  const maxed = state.courses.length >= MAX_COURSES;
  els.addCourseBtn.disabled = maxed;
  els.addCourseBtn.title = maxed ? `最多 ${MAX_COURSES} 门课程` : '';
}

/* -------------------------------------------------------------------------- */
/* 学期总览                                                                     */
/* -------------------------------------------------------------------------- */

function pendingStats(summary) {
  let count = 0;
  let weightCredit = 0;
  for (const c of summary.validCourses) {
    for (const a of c.assessments) {
      if (a.score === null) {
        count += 1;
        weightCredit += c.credits * (a.weight / 100);
      }
    }
  }
  const share = summary.totalCredits > 0 ? (weightCredit / summary.totalCredits) * 100 : 0;
  return { count, share };
}

function setHeroBar(row, fill, valueEl, value, emptyLabel = '—') {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    row.classList.remove('has-value');
    row.classList.add('is-unset');
    fill.style.width = '0%';
    valueEl.textContent = emptyLabel;
    return;
  }
  row.classList.add('has-value');
  row.classList.remove('is-unset');
  const pct = Math.max(0, Math.min(100, ((value - BAR_FLOOR) / (100 - BAR_FLOOR)) * 100));
  fill.style.width = `${pct.toFixed(2)}%`;
  valueEl.textContent = fmt2(value);
}

function heroBarsNote(summary, scopeAll = false) {
  const { plan } = summary;
  const avg = summary.currentAverage;
  const lead = scopeAll ? '全部学期：' : '';
  switch (plan.status) {
    case 'possible':
      return `${lead}未定考核占最终成绩 <b>${fmt2(plan.remainingShare)}%</b>；若要达到目标 <b>${fmt2(plan.target)}</b>，未定考核整体需达 <b>${fmt2(plan.required)}</b> 分。`;
    case 'impossible':
      return `${lead}即使未定考核全部满分，最终加权平均最高也只有 <b>${fmt2(plan.maxPossibleAvg)}</b>，低于目标 <b>${fmt2(plan.target)}</b>。`;
    case 'secured':
      return `${lead}已出分部分锁定分数已足够：未定考核即使全是 0 分，最终加权平均也不低于目标 <b>${fmt2(plan.target)}</b>。`;
    case 'achieved':
      return `${lead}所有成绩均已出分，${scopeAll ? '全部学期加权平均' : '当前加权平均'}高于目标 <b>${fmt2(plan.gap)}</b> 分，目标已达成。`;
    case 'complete-unmet':
      return `${lead}所有成绩均已出分，距离目标 <b>${fmt2(plan.target)}</b> 还差 <b>${fmt2(plan.gap)}</b> 分。`;
    case 'invalid-target':
      return `${lead}目标分格式有误，修正后即可查看目标是否可以实现。`;
    case 'no-courses':
      return '添加并完善至少一门课程后，这里会显示目标规划。';
    case 'no-target':
    default:
      if (avg === null) return '还没有完整成绩。完成至少一门课程后，这里会显示均分变化与目标规划。';
      return scopeAll
        ? '还没有设定全部学期目标。在右侧“整体目标倒推”输入目标分，即可查看未定考核需要达到的分数。'
        : '还没有设定整体目标。在右侧“整体目标倒推”输入目标分，即可查看未定考核需要达到的分数。';
  }
}

function renderSemesterTabs() {
  if (!els.semesterTabs) return;
  const multi = state.semesters.length > 1;
  const tabs = state.semesters
    .map((s) => {
      const active = s.id === state.activeId;
      const label = (s.name || '').trim() || '未命名学期';
      return `<span class="sem-tab-wrap${active ? ' is-active' : ''}">
        <button type="button" class="sem-tab${active ? ' is-active' : ''}" data-semester-switch="${esc(s.id)}" aria-pressed="${active}" title="切换到 ${esc(label)}">${esc(label)}</button>
        ${
          multi
            ? `<button type="button" class="sem-tab-del" data-semester-delete="${esc(s.id)}" title="删除学期" aria-label="删除学期 ${esc(label)}">${icon('x')}</button>`
            : ''
        }
      </span>`;
    })
    .join('');
  els.semesterTabs.innerHTML = `${tabs}<button type="button" class="sem-tab sem-tab-add" id="addSemesterBtn" title="新增一个学期并切换过去">${icon('plus')}<span>新增学期</span></button>`;
}

function updateHero(summary, viewSummary = summary, overall = computeOverall(state.semesters)) {
  const avg = summary.currentAverage;
  const scopeAll = state.targetScope === 'all';

  /* 全部学期总体加权平均 */
  if (els.overallAvgValue) els.overallAvgValue.textContent = overall.average !== null ? fmt2(overall.average) : '—';
  if (els.overallAvgNote) {
    const overallTv = viewSummary.targetValidation;
    const allTargetText =
      scopeAll && overallTv.valid && !overallTv.empty ? ` · 目标 ${fmtTrim(overallTv.value)}` : '';
    els.overallAvgNote.textContent =
      (state.semesters.length > 1
        ? `共 ${state.semesters.length} 个学期 · 已出分 ${overall.completedCount} 门 · ${fmtTrim(overall.credits)} 学分`
        : `仅当前学期 · 已出分 ${overall.completedCount} 门 · ${fmtTrim(overall.credits)} 学分`) + allTargetText;
  }

  /* 大数字 */
  els.avgValue.textContent = avg !== null ? fmt2(avg) : '—';
  els.avgValue.classList.toggle('is-empty', avg === null);

  /* 相对基准的变化 */
  const delta = summary.delta;
  if (avg === null) {
    els.heroDelta.innerHTML =
      '<span class="delta-note">完成至少一门课程（全部考核出分）后，这里会显示加权平均与提升幅度。</span>';
  } else if (summary.baseline === null || delta === null) {
    els.heroDelta.innerHTML = '<span class="delta-note">调整任意成绩，实时查看加权平均的变化。</span>';
  } else if (delta === 0) {
    els.heroDelta.innerHTML =
      '<span class="delta-chip is-neutral"><span>较基准</span><strong>0.00</strong></span><span class="delta-note">调整任意成绩，实时查看提升或下降幅度</span>';
  } else if (delta > 0) {
    els.heroDelta.innerHTML = `<span class="delta-chip is-up">${icon('arrow-up')}<span>较基准</span><strong>+${delta.toFixed(2)}</strong></span><span class="delta-note">提升 ${delta.toFixed(2)} 分</span>`;
  } else {
    els.heroDelta.innerHTML = `<span class="delta-chip is-down">${icon('arrow-down')}<span>较基准</span><strong>-${Math.abs(delta).toFixed(2)}</strong></span><span class="delta-note">下降 ${Math.abs(delta).toFixed(2)} 分</span>`;
  }

  els.baselineValue.textContent = summary.baseline !== null ? fmt2(summary.baseline) : '—';
  els.setBaselineBtn.disabled = avg === null;

  /* 对比条：目标范围选「全部学期」时，当前分改用全部学期总体均分；学期内基准条隐藏 */
  const tv = viewSummary.targetValidation;
  const targetVal = tv.valid && !tv.empty ? tv.value : null;
  if (scopeAll) {
    if (els.barBaseRow) els.barBaseRow.hidden = true;
    setHeroBar(els.barCurRow, els.barCurFill, els.barCurValue, viewSummary.currentAverage, '—');
  } else {
    if (els.barBaseRow) els.barBaseRow.hidden = false;
    setHeroBar(els.barBaseRow, els.barBaseFill, els.barBaseValue, summary.baseline, '—');
    setHeroBar(els.barCurRow, els.barCurFill, els.barCurValue, avg, '—');
  }
  setHeroBar(els.barTargetRow, els.barTargetFill, els.barTargetValue, targetVal, tv.valid ? '未设置' : '格式有误');
  if (els.heroBarsHeadLabel) {
    els.heroBarsHeadLabel.textContent = scopeAll ? '全部学期：当前 → 目标' : '基准 → 当前 → 目标';
  }
  if (els.barCurLabel) els.barCurLabel.textContent = scopeAll ? '全部学期均分' : '当前分';
  if (els.barTargetLabel) els.barTargetLabel.textContent = scopeAll ? '总体目标' : '目标分';

  const note = heroBarsNote(viewSummary, scopeAll);
  els.heroBarsNote.innerHTML = note;

  /* 关键数据：目标范围为「全部学期」时，右侧四项数据也按全部学期口径展示 */
  const { plan } = viewSummary;
  const statsSource = scopeAll ? viewSummary : summary;
  const statLead = scopeAll ? '全部学期 · ' : '';
  const pend = pendingStats(statsSource);

  if (statsSource.courses.length === 0) {
    els.statCompleted.textContent = '—';
    els.statCompletedSub.textContent = statLead ? `${statLead}暂无课程` : '暂无课程';
  } else {
    els.statCompleted.textContent = `${statsSource.completeCourses.length} / ${statsSource.validCourses.length}`;
    els.statCompletedSub.textContent =
      statLead +
      (statsSource.invalidCount > 0
        ? `${statsSource.invalidCount} 门待完善`
        : statsSource.pendingCourses.length > 0
          ? `${statsSource.pendingCourses.length} 门待出分`
          : '全部已出分');
  }

  els.statCredits.textContent = statsSource.totalCredits > 0 ? fmtTrim(statsSource.totalCredits) : '0';
  els.statCreditsSub.textContent =
    statLead +
    (statsSource.totalCredits === 0
      ? statsSource.invalidCount > 0 && statsSource.courses.length > 0
        ? `${statsSource.invalidCount} 门待完善`
        : '暂无有效学分'
      : statsSource.completedCredits > 0
        ? `已出分 ${fmtTrim(statsSource.completedCredits)} 学分`
        : '尚无完整成绩');

  els.statPending.textContent = String(pend.count);
  els.statPendingSub.textContent =
    statLead +
    (statsSource.courses.length === 0
      ? '暂无课程'
      : pend.count === 0
        ? '全部已出分'
        : `占最终成绩 ${pend.share.toFixed(1)}%`);

  els.statTarget.textContent = targetVal !== null ? fmtTrim(targetVal) : '—';
  let targetSub = '未设置';
  if (!tv.valid) targetSub = '格式有误';
  else {
    switch (plan.status) {
      case 'possible':
        targetSub = '待规划';
        break;
      case 'achieved':
        targetSub = '已达成';
        break;
      case 'impossible':
        targetSub = '有差距';
        break;
      case 'complete-unmet':
        targetSub = '未达成';
        break;
      case 'secured':
        targetSub = '已锁定';
        break;
      case 'no-courses':
        targetSub = '暂无课程';
        break;
      default:
        targetSub = '未设置';
    }
  }
  els.statTargetSub.textContent = `${statLead}${targetSub}`;
}

/* -------------------------------------------------------------------------- */
/* 待完善提示                                                                   */
/* -------------------------------------------------------------------------- */

function updateGlobalAlert(summary) {
  if (summary.invalidCount === 0) {
    els.globalAlert.hidden = true;
    els.globalAlert.innerHTML = '';
    return;
  }
  const first = summary.invalidCourses[0];
  els.globalAlert.hidden = false;
  els.globalAlert.innerHTML = `<div class="alert-banner" role="alert">
    ${icon('alert')}
    <span>有 <b>${summary.invalidCount}</b> 门课程存在 <b>${summary.errorCount}</b> 处待完善，暂未计入加权平均与目标规划。</span>
    <button type="button" class="alert-action" data-alert-action="locate" data-course-id="${esc(first.id)}">去完善</button>
  </div>`;
}

/* -------------------------------------------------------------------------- */
/* 整体目标倒推                                                                 */
/* -------------------------------------------------------------------------- */

function plannerMetrics(summary) {
  const avgText = summary.currentAverage !== null ? fmt2(summary.currentAverage) : '—';
  return `<div class="plan-metrics">
    <div><span>已出分课程均分</span><strong>${avgText}</strong></div>
    <div><span>未定项满分上限</span><strong>${fmt2(summary.plan.maxPossibleAvg)}</strong></div>
  </div>`;
}

function renderPlannerResult(summary) {
  const { plan } = summary;

  switch (plan.status) {
    case 'no-target':
      return `<div class="planner-placeholder">
        <div class="ph-icon">${icon('target')}</div>
        <p>输入目标分，开始倒推</p>
        <span>比如 85 分：看看未定考核至少要考多少，以及目标是否够得着。</span>
      </div>`;

    case 'invalid-target':
      return `<div class="planner-placeholder">
        <div class="ph-icon">${icon('alert')}</div>
        <p>目标分格式有误</p>
        <span>请输入 0–100 之间的数字，最多保留两位小数。</span>
      </div>`;

    case 'no-courses':
      return `<div class="planner-placeholder">
        <div class="ph-icon">${icon('target')}</div>
        <p>还没有有效课程</p>
        <span>先添加并完善至少一门课程，才能规划目标分数。</span>
      </div>`;

    case 'possible': {
      const items = plan.pendingItems
        .map((it) => {
          const pc = plan.pendingCourses.find((p) => p.courseId === it.courseId);
          const semName = state.targetScope === 'all' ? semesterNameOfCourse(it.courseId) : '';
          const title = semName ? `${semName} · ${it.courseName}` : it.courseName;
          const parts = [it.assessmentName, `权重 ${fmtTrim(it.weight)}%`];
          if (pc && pc.projectedTotal !== null) parts.push(`总评约 ${fmt2(pc.projectedTotal)}`);
          return `<li>
            <div class="pending-info"><strong>${esc(title)}</strong><span>${esc(parts.join(' · '))}</span></div>
            <div class="pending-need"><span>至少</span><b>${fmt2(plan.required)}</b></div>
          </li>`;
        })
        .join('');

      return `<div class="verdict verdict-possible">
          <div class="verdict-top">
            <span class="verdict-badge">${icon('check')}目标可实现</span>
            <span class="verdict-target">目标 ${fmt2(plan.target)}</span>
          </div>
          <p class="verdict-kicker">未定考核整体需达（加权平均）</p>
          <div class="verdict-number"><strong>${fmt2(plan.required)}</strong><span>分</span></div>
          <p class="verdict-copy">未定考核占最终成绩的 <b>${fmt2(plan.remainingShare)}%</b>。剩余 <b>${plan.pendingCount}</b> 项全部达到 <b>${fmt2(plan.required)}</b> 分及以上，即可达到 <b>${fmt2(plan.target)}</b> 分。</p>
        </div>
        ${plannerMetrics(summary)}
        <div class="plan-block">
          <div class="plan-block-head"><h3>均衡达标方案</h3><span>每项至少 ${fmt2(plan.required)} 分</span></div>
          <ul class="pending-list">${items}</ul>
          <p class="plan-block-note">均衡方案是最稳妥的参考线：不要求某一项超常发挥，也不假设其他项能考得更高。</p>
        </div>`;
    }

    case 'impossible':
      return `<div class="verdict verdict-impossible">
          <div class="verdict-top">
            <span class="verdict-badge">${icon('alert')}目标不可实现</span>
            <span class="verdict-target">目标 ${fmt2(plan.target)}</span>
          </div>
          <p class="verdict-kicker">即使未定考核全部满分，最终加权平均最高为</p>
          <div class="verdict-number"><strong>${fmt2(plan.maxPossibleAvg)}</strong><span>分</span></div>
          <p class="verdict-copy">距离目标还差 <b>${fmt2(plan.shortfall)}</b> 分。未定考核占最终成绩的 <b>${fmt2(plan.remainingShare)}%</b>，已无法补足差距。</p>
        </div>
        ${plannerMetrics(summary)}
        <div class="plan-tip">${icon('info')}<span>建议把目标调整到 <b>${fmt2(plan.maxPossibleAvg)}</b> 分以内，或检查是否还有未录入的课程与考核项。</span></div>`;

    case 'secured':
      return `<div class="verdict verdict-achieved">
          <div class="verdict-top">
            <span class="verdict-badge">${icon('shield')}目标已锁定</span>
            <span class="verdict-target">目标 ${fmt2(plan.target)}</span>
          </div>
          <p class="verdict-kicker">未定考核即使全部 0 分，最终加权平均也至少有</p>
          <div class="verdict-number"><strong>${fmt2(plan.lockedAvgAll)}</strong><span>分</span></div>
          <p class="verdict-copy">已出分部分锁定的分数已经足够。未定考核占最终成绩的 <b>${fmt2(plan.remainingShare)}%</b>，剩余 <b>${plan.pendingCount}</b> 项已不影响达标。</p>
        </div>
        ${plannerMetrics(summary)}`;

    case 'achieved':
      return `<div class="verdict verdict-achieved">
          <div class="verdict-top">
            <span class="verdict-badge">${icon('check')}目标已达成</span>
            <span class="verdict-target">目标 ${fmt2(plan.target)}</span>
          </div>
          <p class="verdict-kicker">所有成绩均已出分，最终加权平均为</p>
          <div class="verdict-number"><strong>${fmt2(plan.finalAvg)}</strong><span>分</span></div>
          <p class="verdict-copy">高于目标 <b>${fmt2(plan.gap)}</b> 分，目标已经达成。</p>
        </div>`;

    case 'complete-unmet':
      return `<div class="verdict verdict-impossible">
          <div class="verdict-top">
            <span class="verdict-badge">${icon('alert')}目标未达成</span>
            <span class="verdict-target">目标 ${fmt2(plan.target)}</span>
          </div>
          <p class="verdict-kicker">所有成绩均已出分，距离目标还差</p>
          <div class="verdict-number"><strong>${fmt2(plan.gap)}</strong><span>分</span></div>
          <p class="verdict-copy">当前加权平均为 <b>${fmt2(plan.finalAvg)}</b> 分。所有考核均已出分，已没有未定考核可以补足差距。</p>
        </div>`;

    default:
      return '';
  }
}

function floorNoteHtml(res) {
  if (res.floor <= 0) {
    return `<p class="focus-floor">${icon('target')}<span>理论保底线：其余未定项全部满分即可达标，该项没有保底分数要求。</span></p>`;
  }
  return `<p class="focus-floor">${icon('target')}<span>理论保底线：其余未定项全部满分时，该项至少需 <b>${fmt2(res.floor)}</b> 分。</span></p>`;
}

function renderFocusResult(res, summary, single) {
  const target = fmt2(summary.plan.target);

  if (res.status === 'invalid-assumption') {
    return '<p class="focus-placeholder">修正“其余未定项预期”后，这里会显示该项至少需要多少分。</p>';
  }
  if (res.status === 'unavailable' || res.status === 'missing-item') {
    return '<p class="focus-placeholder">当前没有可倒推的未定考核。</p>';
  }

  const bText = fmtTrim(res.assumption);

  if (res.status === 'possible') {
    const note = single
      ? `这是唯一未定考核；该项达到 <b>${fmt2(res.required)}</b> 分，最终加权平均即可达到 <b>${target}</b> 分。`
      : `其余 <b>${res.othersCount}</b> 项未定考核按 <b>${bText}</b> 分估算，主攻项需达到 <b>${fmt2(res.required)}</b> 分；两者都满足时，最终加权平均可达到 <b>${target}</b> 分。`;
    return `<div class="focus-answer is-possible">
        <span class="focus-answer-kicker">主攻项至少需要</span>
        <div class="focus-number"><strong>${fmt2(res.required)}</strong><span>分</span></div>
      </div>
      <p class="focus-note">${note}</p>
      ${floorNoteHtml(res)}`;
  }

  if (res.status === 'free') {
    const note = single
      ? `这一项即使 0 分，已锁定分数也足够达到 ${target} 分。`
      : `其余 <b>${res.othersCount}</b> 项按 <b>${bText}</b> 分估算，就足够让最终加权平均达到 <b>${target}</b> 分，该项理论上 0 分即可。`;
    return `<div class="focus-answer is-possible">
        <span class="focus-answer-kicker">这一项已无需分数</span>
        <div class="focus-number"><strong>0.00</strong><span>分</span></div>
      </div>
      <p class="focus-note">${note}</p>
      ${floorNoteHtml(res)}`;
  }

  if (res.status === 'impossible') {
    const note = single
      ? `即使该项考 100 分，最终加权平均最高也只有 <b>${fmt2(res.maxFinalAvg)}</b> 分，距目标 ${target} 还差 <b>${fmt2(res.shortfall)}</b> 分。`
      : `其余 <b>${res.othersCount}</b> 项按 <b>${bText}</b> 分估算时，即使该项考 100 分，最终加权平均最高也只有 <b>${fmt2(res.maxFinalAvg)}</b> 分，距目标 ${target} 还差 <b>${fmt2(res.shortfall)}</b> 分。可以提高“其余未定项预期”，或下调目标。`;
    return `<div class="focus-answer is-impossible">
        <span class="focus-answer-kicker">按此假设无法达标</span>
        <div class="focus-number"><strong>${fmt2(res.requiredRaw)}</strong><span>分（超过 100）</span></div>
      </div>
      <p class="focus-note">${note}</p>
      ${floorNoteHtml(res)}`;
  }

  return '';
}

function syncFocus(summary, { updateOptions = true } = {}) {
  const plan = summary.plan;
  const items = plan.pendingItems || [];
  if (items.length === 0) return;

  const scopeAll = state.targetScope === 'all';
  const sig = `${scopeAll ? 'all' : 'term'}:${items.map((it) => it.key).join('|')}`;
  if (updateOptions && els.focusSelect.dataset.sig !== sig) {
    els.focusSelect.innerHTML = items
      .map((it) => {
        const semName = scopeAll ? semesterNameOfCourse(it.courseId) : '';
        const prefix = semName ? `${semName} · ` : '';
        return `<option value="${esc(it.key)}">${esc(`${prefix}${it.courseName} · ${it.assessmentName}（${fmtTrim(it.weight)}%）`)}</option>`;
      })
      .join('');
    els.focusSelect.dataset.sig = sig;
  }

  if (!items.some((it) => it.key === ui.focusKey)) ui.focusKey = items[0].key;
  els.focusSelect.value = ui.focusKey;

  const single = items.length === 1;
  els.focusControls.classList.toggle('is-single', single);
  els.focusAssumptionField.hidden = single;

  const res = solveFocus(summary, ui.focusKey, single ? '0' : ui.assumption);
  const assumptionInvalid = !single && res.status === 'invalid-assumption';

  els.assumptionError.textContent = assumptionInvalid ? res.error : '';
  els.assumptionInput.classList.toggle('is-invalid', assumptionInvalid);
  if (assumptionInvalid) els.assumptionInput.setAttribute('aria-invalid', 'true');
  else els.assumptionInput.removeAttribute('aria-invalid');

  if (single) {
    els.focusHeading.textContent = '只有这一项未定考核，直接反推它至少需要多少分。';
  } else {
    const bText = res.status === 'invalid-assumption' ? '…' : fmtTrim(res.assumption);
    els.focusHeading.innerHTML = `假设其余未定考核都考 <b>${esc(bText)}</b> 分，主攻的这一项至少要考多少？`;
  }

  els.focusResult.innerHTML = renderFocusResult(res, summary, single);
}

function setPlannerScopeUi(overall) {
  const scopeAll = state.targetScope === 'all';
  if (els.targetScopeSwitch) {
    $$('button[data-target-scope]', els.targetScopeSwitch).forEach((btn) => {
      const active = btn.dataset.targetScope === state.targetScope;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  if (els.targetFieldLabel) {
    els.targetFieldLabel.textContent = scopeAll ? '全部学期目标加权平均分' : '目标加权平均分';
  }
  if (els.plannerScopeHint) {
    const n = state.semesters.length;
    const avgText = overall && overall.average !== null ? fmt2(overall.average) : '—';
    els.plannerScopeHint.textContent = scopeAll
      ? `按全部 ${n} 个学期合并规划（当前全部学期加权平均 ${avgText}），可汇总倒推各学期未定考核所需分数。`
      : `按当前学期「${state.semester || '未命名学期'}」规划；若想按全部学期总体均分设定目标，请切换到「全部学期」。`;
  }
}

function updatePlanner(summary, overall = computeOverall(state.semesters)) {
  setPlannerScopeUi(overall);

  const tv = summary.targetValidation;
  const wrap = els.overallTargetInput.closest('.target-input-wrap');
  if (wrap) wrap.classList.toggle('is-invalid', !tv.valid);
  if (tv.valid) els.overallTargetInput.removeAttribute('aria-invalid');
  else els.overallTargetInput.setAttribute('aria-invalid', 'true');
  els.overallTargetError.textContent = tv.valid ? '' : tv.error;

  $$('button[data-target-preset]', els.targetQuick).forEach((btn) => {
    btn.classList.toggle('is-active', tv.valid && !tv.empty && tv.value === Number(btn.dataset.targetPreset));
  });

  els.plannerResult.innerHTML = renderPlannerResult(summary);

  const { plan } = summary;
  const showFocus = plan.status === 'possible' && plan.pendingCount > 0;
  els.focusTool.hidden = !showFocus;
  if (showFocus) {
    syncFocus(summary, { updateOptions: true });
  } else {
    els.assumptionError.textContent = '';
    els.focusResult.innerHTML = '';
  }
}

/* -------------------------------------------------------------------------- */
/* 提分杠杆                                                                     */
/* -------------------------------------------------------------------------- */

function updateLevers(summary) {
  if (summary.completeCourses.length === 0) {
    els.leversList.innerHTML =
      '<p class="levers-empty">还没有完整成绩。完成至少一门课程后，这里会按“学分权重 × 距离满分的空间”给出提分优先级。</p>';
    return;
  }

  const ranked = summary.levers.filter((l) => l.potentialRaw > 0.0001);
  if (ranked.length === 0) {
    els.leversList.innerHTML = '<p class="levers-empty">已出分课程全部满分，没有提分空间了。</p>';
    return;
  }

  const top = ranked.slice(0, 3);
  const maxPotential = top[0].potentialRaw || 1;
  const html = top
    .map(
      (l, idx) => `<button type="button" class="lever-item" data-lever-course="${esc(l.courseId)}" title="若该课程提至 100 分，加权平均最多提高 ${fmt2(l.potential)} 分">
        <span class="lever-rank">${idx + 1}</span>
        <span class="lever-main">
          <span class="lever-top"><strong>${esc(l.courseName || '未命名课程')}</strong><span class="lever-potential">满分 +${fmt2(l.potential)}</span></span>
          <span class="lever-meta">${fmtTrim(l.credits)} 学分 · 当前 ${fmt2(l.total)} 分 · 每 +1 分 → 均分 +${l.perPoint.toFixed(3)}</span>
          <span class="lever-bar"><i style="width:${Math.max(8, Math.round((l.potentialRaw / maxPotential) * 100))}%"></i></span>
        </span>
      </button>`
    )
    .join('');

  els.leversList.innerHTML =
    html + (ranked.length > 3 ? '<p class="levers-foot">按满分提升空间排序，仅展示前 3 门。</p>' : '');
}

/* -------------------------------------------------------------------------- */
/* 主刷新                                                                       */
/* -------------------------------------------------------------------------- */

function refresh({ rebuild = false, save = true } = {}) {
  let summary = getSummary();

  // 第一次出现有效均分且尚未设置基准时，自动把当前均分记为基准，之后的变化即可见
  if (state.baseline === null && summary.currentAverage !== null) {
    state.baseline = summary.currentAverage;
    summary = getSummary();
  }

  const allSummary = getAllSummary();
  const viewSummary = state.targetScope === 'all' ? allSummary : summary;
  const overall = computeOverall(state.semesters);

  if (rebuild) renderCourseList(summary);
  syncCourseCards(summary);
  renderFilterChips(summary);
  updateCourseCount(summary);
  renderSemesterTabs();
  updateHero(summary, viewSummary, overall);
  updateGlobalAlert(summary);
  updatePlanner(viewSummary, overall);
  updateLevers(summary);

  if (save) persist();
  lastSummary = summary;
  return summary;
}

/* -------------------------------------------------------------------------- */
/* 数据集切换                                                                   */
/* -------------------------------------------------------------------------- */

function syncStaticInputs() {
  els.semesterInput.value = state.semester;
  els.overallTargetInput.value = state.targetScope === 'all' ? state.allTarget : state.overallTarget;
  els.searchInput.value = ui.search;
  els.assumptionInput.value = ui.assumption;
  els.focusSelect.dataset.sig = '';
  renderSemesterTabs();
}

function defaultOpenIds(nextState) {
  if (nextState.courses.length === 0) return [];
  const s = computeSummary(nextState.courses, {
    overallTarget: nextState.overallTarget,
    baseline: nextState.baseline,
  });
  const target =
    s.courses.find((c) => c.status === 'invalid') ||
    s.courses.find((c) => c.status === 'pending') ||
    s.courses[0];
  return target ? [target.id] : [];
}

function applyDataset(nextState, { openIds = null, focusKey = null } = {}) {
  state = nextState;
  ui.filter = 'all';
  ui.search = '';
  ui.assumption = '90';
  ui.focusKey = focusKey;
  ui.open = new Set(openIds || defaultOpenIds(nextState));
  syncStaticInputs();
  return refresh({ rebuild: true, save: true });
}

/* -------------------------------------------------------------------------- */
/* 课程操作                                                                     */
/* -------------------------------------------------------------------------- */

function toggleCourseOpen(courseId, force = null) {
  const open = force === null ? !ui.open.has(courseId) : Boolean(force);
  if (open) ui.open.add(courseId);
  else ui.open.delete(courseId);

  const card = getCard(courseId);
  if (card) {
    card.classList.toggle('is-open', open);
    const head = card.querySelector('.course-head');
    const body = card.querySelector('.course-body');
    if (head) head.setAttribute('aria-expanded', String(open));
    if (body) body.hidden = !open;
  }
  persist();
}

function handleAddCourse() {
  if (state.courses.length >= MAX_COURSES) {
    toast(`最多添加 ${MAX_COURSES} 门课程`, 'warning');
    return;
  }
  ui.filter = 'all';
  ui.search = '';
  els.searchInput.value = '';

  const course = createBlankCourse(nextId('c'), nextId('a'), nextId('a'));
  state.courses.push(course);
  state.isSample = false;
  ui.open.add(course.id);

  refresh({ rebuild: true, save: true });

  const card = getCard(course.id);
  if (card) {
    scrollToEl(card, 'center');
    const nameInput = card.querySelector('[data-field="name"]');
    if (nameInput) {
      nameInput.focus({ preventScroll: true });
      nameInput.select();
    }
  }
}

function requestDeleteCourse(courseId) {
  const c = state.courses.find((x) => x.id === courseId);
  if (!c) return;
  const displayName = (c.name || '').trim() || '未命名课程';
  openConfirm({
    title: '删除这门课程？',
    message: `《${displayName}》的考核项与成绩将一并删除，此操作无法撤销。`,
    confirmText: '删除课程',
    tone: 'danger',
    onConfirm: () => {
      state.courses = state.courses.filter((x) => x.id !== courseId);
      if (state.courses.length === 0) {
        state.baseline = null;
        ui.filter = 'all';
        ui.search = '';
        els.searchInput.value = '';
      }
      state.isSample = false;
      ui.open.delete(courseId);
      refresh({ rebuild: true, save: true });
      toast(`已删除《${displayName}》`, 'info');
    },
  });
}

function handleConvertToSimple(courseId) {
  const raw = state.courses.find((x) => x.id === courseId);
  if (!raw || raw.simple) return;
  const ev = lastSummary ? lastSummary.courses.find((x) => x.id === courseId) : null;
  const complete = Boolean(ev && ev.status === 'complete');
  const finalScore = complete ? fmtTrim(ev.total) : '';
  const doIt = () => {
    raw.simple = true;
    raw.assessments = [{ id: nextId('a'), name: '总评', weight: '100', score: finalScore }];
    state.isSample = false;
    refresh({ rebuild: true, save: true });
    toast(complete ? `已合并为总评直录：${fmt2(ev.total)} 分` : '已切换为总评直录，请填写总评成绩', 'success');
  };

  if (raw.assessments.length > 1) {
    openConfirm({
      title: '改为总评直录？',
      message: complete
        ? `将把 ${raw.assessments.length} 项考核合并为一项「总评」（100%）：${fmt2(ev.total)} 分。\n原有分项权重与成绩明细会被移除，无法撤销。`
        : `将把 ${raw.assessments.length} 项考核合并为一项「总评」（100%）。\n由于还有未出分考核，总评成绩会留空待录入，原有分项成绩明细不再保留。`,
      confirmText: '合并为总评',
      tone: 'danger',
      onConfirm: doIt,
    });
  } else {
    doIt();
  }
}

function handleConvertToDetailed(courseId) {
  const raw = state.courses.find((x) => x.id === courseId);
  if (!raw || !raw.simple) return;
  raw.simple = false;
  if (!Array.isArray(raw.assessments) || raw.assessments.length === 0) {
    raw.assessments = [{ id: nextId('a'), name: '总评', weight: '100', score: '' }];
  }
  state.isSample = false;
  refresh({ rebuild: true, save: true });
  toast('已改为分项考核：可以继续添加考核项，权重会自动配平', 'success');
}

function balanceCourseWeights(courseId, rebuild = true) {
  const c = state.courses.find((x) => x.id === courseId);
  if (!c || c.assessments.length === 0) return;
  const next = balanceWeights(c.assessments.map((a) => a.weight));
  c.assessments.forEach((a, i) => {
    a.weight = next[i];
  });
  state.isSample = false;
  refresh({ rebuild, save: true });
  toast('已将权重配平为 100%', 'success');
}

function nextAssessmentName(c) {
  const names = new Set(c.assessments.map((a) => String(a.name || '').trim()));
  if (!names.has('新考核')) return '新考核';
  let n = 2;
  while (names.has(`新考核 ${n}`)) n += 1;
  return `新考核 ${n}`;
}

function handleAddAssessment(courseId) {
  const c = state.courses.find((x) => x.id === courseId);
  if (!c) return;
  if (c.assessments.length >= MAX_ASSESSMENTS) {
    toast(`每门课程最多 ${MAX_ASSESSMENTS} 项考核`, 'warning');
    return;
  }

  const plan = planNewAssessmentWeight(c.assessments.map((a) => a.weight));
  if (plan.rebalanced && Array.isArray(plan.weights)) {
    c.assessments.forEach((a, i) => {
      if (plan.weights[i] !== undefined) a.weight = plan.weights[i];
    });
  }

  const newAssessment = {
    id: nextId('a'),
    name: nextAssessmentName(c),
    weight: plan.weight,
    score: '',
  };
  c.assessments.push(newAssessment);
  state.isSample = false;
  ui.open.add(c.id);

  refresh({ rebuild: true, save: true });

  const card = getCard(c.id);
  const row = findRow(card, newAssessment.id);
  const nameInput = row ? row.querySelector('[data-a="name"]') : null;
  if (nameInput) {
    nameInput.focus({ preventScroll: true });
    nameInput.select();
    scrollToEl(row, 'nearest');
  }

  if (plan.rebalanced) {
    toast('已添加考核项，并把全部权重按比例配平为 100%', 'success');
  } else if (c.assessments.length === 1) {
    toast('已添加第一项考核，权重设为 100%', 'success');
  } else {
    toast(`已添加考核项，权重设为 ${plan.weight}%（合计 100%）`, 'success');
  }
}

function handleDeleteAssessment(courseId, assessmentId) {
  const c = state.courses.find((x) => x.id === courseId);
  if (!c || c.assessments.length <= 1) return;
  const removed = c.assessments.find((a) => a.id === assessmentId);
  c.assessments = c.assessments.filter((a) => a.id !== assessmentId);
  state.isSample = false;
  refresh({ rebuild: true, save: true });
  toast(`已删除考核项“${(removed && removed.name) || '未命名'}”，记得重新配平权重`, 'info', 3400);
}

function handleFillRequirement(courseId, assessmentId) {
  const c = state.courses.find((x) => x.id === courseId);
  if (!c) return;
  const a = c.assessments.find((x) => x.id === assessmentId);
  if (!a) return;
  const evaluated = lastSummary ? lastSummary.courses.find((x) => x.id === courseId) : null;
  const req = evaluated ? evaluated.requirements[a.id] : null;
  if (!req || req.status !== 'possible' || req.required === null) return;

  const value = fmt2(req.required);
  a.score = value;
  state.isSample = false;
  refresh({ save: true });

  const card = getCard(courseId);
  const row = findRow(card, assessmentId);
  const scoreInput = row ? row.querySelector('[data-a="score"]') : null;
  if (scoreInput) {
    scoreInput.value = value;
    scoreInput.focus({ preventScroll: true });
  }
  toast(`已填入反推分数 ${value} 分${a.name ? `（${a.name}）` : ''}`, 'success');
}

function handleCourseListInput(event) {
  const input = event.target.closest('input[data-field], input[data-a]');
  if (!input) return;
  const card = input.closest('.course-card');
  if (!card) return;
  const c = state.courses.find((x) => x.id === card.dataset.courseId);
  if (!c) return;

  if (input.dataset.field) {
    c[input.dataset.field] = input.value;
  } else {
    const row = input.closest('.assess-row');
    if (!row) return;
    const a = c.assessments.find((x) => x.id === row.dataset.assessmentId);
    if (!a) return;
    a[input.dataset.a] = input.value;
  }

  state.isSample = false;
  refresh({ save: true });
}

function handleCourseListClick(event) {
  const emptyBtn = event.target.closest('[data-empty-action]');
  if (emptyBtn) {
    const action = emptyBtn.dataset.emptyAction;
    if (action === 'add') handleAddCourse();
    else if (action === 'sample') applySampleDataset(false);
    else if (action === 'reset-filters') {
      ui.filter = 'all';
      ui.search = '';
      els.searchInput.value = '';
      refresh({ rebuild: true, save: false });
    }
    return;
  }

  const head = event.target.closest('.course-head');
  if (head) {
    const card = head.closest('.course-card');
    if (card) toggleCourseOpen(card.dataset.courseId);
    return;
  }

  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  const card = actionEl.closest('.course-card');
  if (!card) return;
  const courseId = card.dataset.courseId;

  switch (actionEl.dataset.action) {
    case 'delete-course':
      requestDeleteCourse(courseId);
      break;
    case 'to-simple':
      handleConvertToSimple(courseId);
      break;
    case 'to-detailed':
      handleConvertToDetailed(courseId);
      break;
    case 'balance-weights':
      balanceCourseWeights(courseId);
      break;
    case 'add-assessment':
      handleAddAssessment(courseId);
      break;
    case 'delete-assessment': {
      const row = actionEl.closest('.assess-row');
      if (row) handleDeleteAssessment(courseId, row.dataset.assessmentId);
      break;
    }
    case 'fill-requirement': {
      const row = actionEl.closest('.assess-row');
      if (row) handleFillRequirement(courseId, row.dataset.assessmentId);
      break;
    }
    default:
      break;
  }
}

/* -------------------------------------------------------------------------- */
/* 整体目标与单点工具事件                                                       */
/* -------------------------------------------------------------------------- */

function setOverallTarget(value) {
  if (state.targetScope === 'all') state.allTarget = value;
  else state.overallTarget = value;
  state.isSample = false;
  refresh({ rebuild: false, save: true });
}

function setTargetScope(scope) {
  const next = scope === 'all' ? 'all' : 'term';
  if (state.targetScope === next) return;
  state.targetScope = next;
  state.isSample = false;
  syncStaticInputs();
  refresh({ rebuild: false, save: true });
}

function handlePresetClick(event) {
  const btn = event.target.closest('button[data-target-preset]');
  if (!btn) return;
  const value = btn.dataset.targetPreset;
  els.overallTargetInput.value = value;
  setOverallTarget(value);
}

function wirePlanner() {
  els.overallTargetInput.addEventListener('input', () => {
    setOverallTarget(els.overallTargetInput.value);
  });

  if (els.targetScopeSwitch) {
    els.targetScopeSwitch.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-target-scope]');
      if (!btn) return;
      setTargetScope(btn.dataset.targetScope);
    });
  }

  els.targetQuick.addEventListener('click', handlePresetClick);

  els.focusSelect.addEventListener('change', () => {
    ui.focusKey = els.focusSelect.value;
    refresh({ rebuild: false, save: false });
  });

  els.assumptionInput.addEventListener('input', () => {
    ui.assumption = els.assumptionInput.value;
    refresh({ rebuild: false, save: false });
  });
}

/* -------------------------------------------------------------------------- */
/* 示例、清空、导入、导出                                                        */
/* -------------------------------------------------------------------------- */

function applySampleDataset(confirmFirst = true) {
  const apply = () => {
    applyDataset(createState(createSampleState()), { openIds: ['c1'], focusKey: 'c1::c1a3' });
    toast('已载入示例数据：4 门已完成、2 门待出分', 'success');
  };

  if (!confirmFirst) {
    apply();
    return;
  }

  const hasContent = stateHasContent();
  if (state.isSample) {
    apply();
    return;
  }
  if (!hasContent) {
    apply();
    return;
  }

  openConfirm({
    title: '载入示例数据？',
    message: '示例数据会覆盖当前所有学期、课程、成绩与目标设置。如需保留当前内容，请先导出 JSON 备份。',
    confirmText: '覆盖并载入示例',
    tone: 'danger',
    onConfirm: apply,
  });
}

function stateHasContent(st = state) {
  if (!st || !Array.isArray(st.semesters)) return false;
  if (st.targetScope === 'all' && String(st.allTarget ?? '').trim() !== '') return true;
  return st.semesters.some(
    (s) =>
      (Array.isArray(s.courses) && s.courses.length > 0) ||
      String(s.overallTarget ?? '').trim() !== '' ||
      s.baseline !== null
  );
}

function handleClearAll() {
  const hasContent = stateHasContent();
  if (!hasContent) {
    toast('当前没有可清空的数据', 'info');
    return;
  }
  openConfirm({
    title: '清空全部数据？',
    message:
      '所有学期的课程、考核成绩、单科目标、整体目标与基准分都会被清除，此操作无法撤销。\n建议先导出 JSON 备份。',
    confirmText: '清空数据',
    tone: 'danger',
    onConfirm: () => {
      applyDataset(createState(createEmptyState()), { openIds: [] });
      toast('已清空全部数据，可以重新开始了', 'info');
    },
  });
}

function handleImportFile(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  if (file.size > 2 * 1024 * 1024) {
    toast('导入失败：文件不能超过 2 MB', 'error', 5000);
    return;
  }

  file
    .arrayBuffer()
    .then(async (buffer) => {
      let parsed;
      try {
        const bytes = new Uint8Array(buffer);
        const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
        const isLegacyXls =
          bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
        if (isZip) {
          parsed = await parseXlsxImport(buffer);
        } else if (isLegacyXls) {
          throw new Error('这是旧版 .xls 文件，请在 Excel / WPS 中另存为 .xlsx 或 CSV 后再导入');
        } else {
          parsed = parseImportPayload(decodeTextBuffer(buffer));
        }
      } catch (err) {
        toast(`导入失败：${err.message}`, 'error', 5200);
        return;
      }

      const nextState = stateFromParsed(parsed, false);
      const semCount = nextState.semesters.length;
      const totalCourses = nextState.semesters.reduce((n, s) => n + s.courses.length, 0);
      const errCount = nextState.semesters.reduce(
        (n, s) => n + computeSummary(s.courses, { overallTarget: s.overallTarget, baseline: s.baseline }).errorCount,
        0
      );
      const prefix = semCount > 1 ? `${semCount} 个学期、` : '';
      const warnings = Array.isArray(parsed.warnings) ? parsed.warnings.filter(Boolean) : [];

      const proceed = () => {
        const sum = applyDataset(nextState, { focusKey: null });
        const count = sum.courses.length;
        if (totalCourses === 0) {
          toast('已导入文件，但文件里没有课程', 'warning', 4000);
        } else if (errCount > 0) {
          toast(`已导入 ${prefix}${totalCourses} 门课程，发现 ${errCount} 处待完善，已为你标出`, 'warning', 5000);
        } else {
          toast(`已导入 ${prefix}${totalCourses} 门课程`, 'success');
        }
        warnings.forEach((text) => toast(text, 'warning', 6500));
      };

      if (stateHasContent()) {
        openConfirm({
          title: '导入并覆盖当前数据？',
          message: `将导入《${file.name}》中的 ${prefix}${totalCourses} 门课程${
            errCount > 0 ? `（其中约 ${errCount} 处需要完善）` : ''
          }。\n当前所有学期的内容会被覆盖，建议先导出备份。`,
          confirmText: '导入并覆盖',
          tone: 'primary',
          onConfirm: proceed,
        });
      } else {
        proceed();
      }
    })
    .catch(() => {
      toast('导入失败：无法读取该文件', 'error', 4500);
    });
}

function fileSafe(text) {
  return String(text ?? '').trim().replace(/[\\/:*?"<>|\s]+/g, '') || '我的学期';
}

function dateStamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportJson() {
  closeExportMenu();
  const payload = buildExportPayload(state);
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `学分秤_${fileSafe(state.semester)}_备份_${dateStamp()}.json`);
  toast('已导出 JSON 备份，可随时通过“导入”恢复', 'success');
}

function exportCsv() {
  closeExportMenu();
  const summary = getSummary();
  const csv = buildCsv(state, summary);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, `学分秤_${fileSafe(state.semester)}_成绩表_${dateStamp()}.csv`);
  toast('已导出 CSV 成绩表，可用 Excel / WPS 打开', 'success');
}

function exportDataCsv() {
  closeExportMenu();
  const csv = buildDataCsv(state);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, `学分秤_成绩清单_${dateStamp()}.csv`);
  toast('已导出成绩清单 CSV（含全部学期，可再次导入）', 'success');
}

const IMPORT_TEMPLATE_CSV = [
  '\uFEFF学期,课程名称,学分,考核项,权重(%),成绩,总评,单科目标',
  '2026 秋季学期,高等数学（上）,5,平时作业,20,88,,90',
  '2026 秋季学期,高等数学（上）,5,期中考试,20,82,,90',
  '2026 秋季学期,高等数学（上）,5,期末考试,60,,,90',
  '2026 秋季学期,大学英语（三）,3,,,,85,',
  '2025 春季学期,线性代数,3,,,,79,',
  '',
].join('\r\n');

function downloadImportTemplate() {
  const blob = new Blob([IMPORT_TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, '学分秤_导入模板.csv');
  toast('已下载导入模板：前 3 行为分项考核，后 2 行为只有总评的课程', 'success', 4200);
}

function openImportHelp() {
  if (!els.importHelpDialog) return;
  if (typeof els.importHelpDialog.showModal === 'function') els.importHelpDialog.showModal();
}

function closeImportHelp() {
  if (!els.importHelpDialog) return;
  if (typeof els.importHelpDialog.close === 'function') els.importHelpDialog.close();
}

/* 导出菜单 */
function openExportMenu() {
  els.exportMenu.hidden = false;
  els.exportBtn.setAttribute('aria-expanded', 'true');
  const first = els.exportJsonBtn;
  if (first) first.focus();
}

function closeExportMenu({ restoreFocus = false } = {}) {
  if (els.exportMenu.hidden) return;
  els.exportMenu.hidden = true;
  els.exportBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) els.exportBtn.focus();
}

function wireHeader() {
  els.importBtn.addEventListener('click', () => els.importFile.click());
  els.importFile.addEventListener('change', handleImportFile);

  if (els.importHelpBtn) els.importHelpBtn.addEventListener('click', openImportHelp);
  if (els.importHelpCloseBtn) els.importHelpCloseBtn.addEventListener('click', closeImportHelp);
  if (els.downloadTemplateBtn) els.downloadTemplateBtn.addEventListener('click', downloadImportTemplate);
  if (els.importHelpDialog) {
    els.importHelpDialog.addEventListener('click', (event) => {
      if (event.target === els.importHelpDialog) closeImportHelp();
    });
  }

  els.exportBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (els.exportMenu.hidden) openExportMenu();
    else closeExportMenu();
  });

  els.exportMenu.addEventListener('click', (event) => {
    if (event.target.closest('#exportJsonBtn')) exportJson();
    else if (event.target.closest('#exportCsvBtn')) exportCsv();
    else if (event.target.closest('#exportDataCsvBtn')) exportDataCsv();
    else if (event.target.closest('#printBtn')) {
      closeExportMenu();
      window.setTimeout(() => window.print(), 60);
    }
  });

  els.exportMenu.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = $$('.dropdown-item', els.exportMenu);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement);
    const next =
      event.key === 'ArrowDown'
        ? (current + 1 + items.length) % items.length
        : (current - 1 + items.length) % items.length;
    items[next].focus();
  });

  document.addEventListener('click', (event) => {
    if (!els.exportMenu.hidden && !event.target.closest('.menu-wrap')) closeExportMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.exportMenu.hidden) closeExportMenu({ restoreFocus: true });
  });

  els.sampleBtn.addEventListener('click', () => applySampleDataset(true));
  els.clearBtn.addEventListener('click', handleClearAll);
}

function handleSetBaseline() {
  if (!lastSummary || lastSummary.currentAverage === null) return;
  state.baseline = lastSummary.currentAverage;
  state.isSample = false;
  refresh({ rebuild: false, save: true });
  toast(`已将当前均分 ${fmt2(state.baseline)} 设为基准分`, 'success');
}

function resetSemesterView() {
  ui.filter = 'all';
  ui.search = '';
  ui.open = new Set();
  ui.focusKey = null;
  els.searchInput.value = '';
  els.focusSelect.dataset.sig = '';
}

function switchSemester(id) {
  if (!state.semesters.some((s) => s.id === id) || id === state.activeId) return;
  state.activeId = id;
  resetSemesterView();
  syncStaticInputs();
  refresh({ rebuild: true, save: true });
}

function nextSemesterName() {
  const names = new Set(state.semesters.map((s) => (s.name || '').trim()));
  let n = state.semesters.length + 1;
  while (names.has(`第 ${n} 学期`)) n += 1;
  return `第 ${n} 学期`;
}

function addSemester() {
  if (state.semesters.length >= 20) {
    toast('最多保留 20 个学期', 'warning');
    return;
  }
  const sem = { id: nextId('s'), name: nextSemesterName(), overallTarget: '', baseline: null, courses: [] };
  state.semesters.push(sem);
  state.isSample = false;
  state.activeId = sem.id;
  resetSemesterView();
  syncStaticInputs();
  refresh({ rebuild: true, save: true });
  toast(`已新增「${sem.name}」，现在可以录入该学期的课程`, 'success');
  if (els.semesterInput) {
    els.semesterInput.focus({ preventScroll: true });
    els.semesterInput.select();
  }
}

function requestDeleteSemester(id) {
  if (state.semesters.length <= 1) {
    toast('至少保留一个学期', 'warning');
    return;
  }
  const target = state.semesters.find((s) => s.id === id);
  if (!target) return;
  const label = (target.name || '').trim() || '未命名学期';
  openConfirm({
    title: '删除这个学期？',
    message: `将删除学期「${label}」及其中的 ${target.courses.length} 门课程、成绩与目标设置，此操作无法撤销。\n如需保留，请先导出 JSON 备份。`,
    confirmText: '删除学期',
    tone: 'danger',
    onConfirm: () => {
      const wasActive = state.activeId === id;
      state.semesters = state.semesters.filter((s) => s.id !== id);
      if (wasActive) {
        state.activeId = state.semesters[0].id;
        resetSemesterView();
      }
      state.isSample = false;
      syncStaticInputs();
      refresh({ rebuild: true, save: true });
      toast(`已删除学期「${label}」`, 'info');
    },
  });
}

function wireSemester() {
  els.semesterInput.addEventListener('input', () => {
    state.semester = els.semesterInput.value;
    state.isSample = false;
    renderSemesterTabs();
    persist();
  });
  els.semesterInput.addEventListener('blur', () => {
    if (!els.semesterInput.value.trim()) {
      state.semester = '我的学期';
      els.semesterInput.value = state.semester;
      renderSemesterTabs();
      persist();
    }
  });
  if (els.semesterTabs) {
    els.semesterTabs.addEventListener('click', (event) => {
      const del = event.target.closest('[data-semester-delete]');
      if (del) {
        requestDeleteSemester(del.dataset.semesterDelete);
        return;
      }
      const sw = event.target.closest('[data-semester-switch]');
      if (sw) {
        switchSemester(sw.dataset.semesterSwitch);
        return;
      }
      if (event.target.closest('#addSemesterBtn')) addSemester();
    });
  }
}

function wireInsights() {
  els.leversList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-lever-course]');
    if (!btn) return;
    const courseId = btn.dataset.leverCourse;
    ui.filter = 'all';
    ui.search = '';
    els.searchInput.value = '';
    ui.open.add(courseId);
    refresh({ rebuild: true, save: true });

    const card = getCard(courseId);
    if (!card) return;
    scrollToEl(card, 'center');
    card.classList.add('is-flash');
    window.setTimeout(() => card.classList.remove('is-flash'), 1500);
    const head = card.querySelector('.course-head');
    if (head) head.focus({ preventScroll: true });
  });

  els.globalAlert.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-alert-action="locate"]');
    if (!btn) return;
    const courseId = btn.dataset.courseId;
    ui.filter = 'all';
    ui.search = '';
    els.searchInput.value = '';
    ui.open.add(courseId);
    refresh({ rebuild: true, save: true });

    const card = getCard(courseId);
    if (!card) return;
    scrollToEl(card, 'center');
    card.classList.add('is-flash');
    window.setTimeout(() => card.classList.remove('is-flash'), 1500);
    window.requestAnimationFrame(() => {
      const bad = card.querySelector('.text-input.is-invalid') || card.querySelector('.course-head');
      if (bad) bad.focus({ preventScroll: true });
    });
  });
}

/* -------------------------------------------------------------------------- */
/* 初始化                                                                       */
/* -------------------------------------------------------------------------- */

function wireCourseEvents() {
  els.courseList.addEventListener('input', handleCourseListInput);
  els.courseList.addEventListener('click', handleCourseListClick);
  els.addCourseBtn.addEventListener('click', handleAddCourse);

  els.filterChips.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    const nextFilter = btn.dataset.filter;
    if (nextFilter === ui.filter) return;
    ui.filter = nextFilter;
    refresh({ rebuild: true, save: false });
    const active = els.filterChips.querySelector(`[data-filter="${nextFilter}"]`);
    if (active) active.focus({ preventScroll: true });
  });

  els.searchInput.addEventListener('input', () => {
    ui.search = els.searchInput.value;
    refresh({ rebuild: true, save: false });
  });

  els.setBaselineBtn.addEventListener('click', handleSetBaseline);
}

function init() {
  wireConfirmDialog();
  wireHeader();
  wireSemester();
  wirePlanner();
  wireCourseEvents();
  wireInsights();

  syncStaticInputs();
  refresh({ rebuild: true, save: true });
}

init();
