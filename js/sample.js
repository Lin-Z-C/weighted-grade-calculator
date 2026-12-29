/** 示例数据与空白状态工厂 */

export function createSampleState() {
  return {
    version: 1,
    isSample: true,
    semester: '2026 秋季学期',
    overallTarget: '88',
    baseline: 86.72,
    courses: [
      {
        id: 'c1',
        name: '高等数学（上）',
        credits: '5',
        target: '90',
        assessments: [
          { id: 'c1a1', name: '平时作业', weight: '20', score: '88' },
          { id: 'c1a2', name: '期中考试', weight: '20', score: '82' },
          { id: 'c1a3', name: '期末考试', weight: '60', score: '' },
        ],
      },
      {
        id: 'c2',
        name: '大学英语（三）',
        credits: '3',
        target: '',
        assessments: [
          { id: 'c2a1', name: '平时成绩', weight: '30', score: '92' },
          { id: 'c2a2', name: '口语展示', weight: '20', score: '88' },
          { id: 'c2a3', name: '期末考试', weight: '50', score: '85' },
        ],
      },
      {
        id: 'c3',
        name: '线性代数',
        credits: '3',
        target: '',
        assessments: [
          { id: 'c3a1', name: '平时作业', weight: '40', score: '84' },
          { id: 'c3a2', name: '期末考试', weight: '60', score: '78' },
        ],
      },
      {
        id: 'c4',
        name: '程序设计基础',
        credits: '4',
        target: '',
        assessments: [
          { id: 'c4a1', name: '实验作业', weight: '30', score: '95' },
          { id: 'c4a2', name: '课程项目', weight: '30', score: '90' },
          { id: 'c4a3', name: '期末考试', weight: '40', score: '88' },
        ],
      },
      {
        id: 'c5',
        name: '大学物理',
        credits: '4',
        target: '',
        assessments: [
          { id: 'c5a1', name: '平时作业', weight: '20', score: '80' },
          { id: 'c5a2', name: '实验报告', weight: '20', score: '86' },
          { id: 'c5a3', name: '期末考试', weight: '60', score: '' },
        ],
      },
      {
        id: 'c6',
        name: '体育',
        credits: '1',
        target: '',
        assessments: [
          { id: 'c6a1', name: '体测', weight: '40', score: '82' },
          { id: 'c6a2', name: '技能考核', weight: '60', score: '90' },
        ],
      },
    ],
  };
}

export function createEmptyState() {
  return {
    version: 1,
    isSample: false,
    semester: '我的学期',
    overallTarget: '',
    baseline: null,
    courses: [],
  };
}

export function createBlankCourse(id, firstAssessmentId, secondAssessmentId) {
  return {
    id,
    name: '新课程',
    credits: '3',
    target: '',
    simple: false,
    assessments: [
      { id: firstAssessmentId, name: '平时', weight: '40', score: '' },
      { id: secondAssessmentId, name: '期末', weight: '60', score: '' },
    ],
  };
}
