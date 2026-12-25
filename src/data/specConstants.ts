import { GradeValue, ResultStatus, SemesterCode, SubjectMasterRecord } from '../types/domain';

export const BOOTSTRAP_ADMIN_EMAIL = 'kathiravanapm24@gmail.com';
export const REQUIRED_STUDENT_EMAIL_DOMAIN = 'cit.edu.in';
export const KNOWN_COMMON_PREFIX = '250371767382';
export const SAMPLE_REGISTER_NUMBER = '2503717673821018';
export const SCHEMA_VERSION = '1.2.0';
export const SEMESTER_OPTIONS: SemesterCode[] = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
export const DEFAULT_ACTIVE_SEMESTER: SemesterCode = 'III';
export const DEFAULT_SUBJECT_MASTER_VERSION = 'SUBJECTS-2026-V1';
export const DEFAULT_CONSENT_VERSION = 'CLASS-2025-V1';
export const DEFAULT_DISPLAY_TIMEZONE = 'Asia/Kolkata';

export const APPROVED_GRADES: GradeValue[] = ['S', 'A+', 'A', 'B+', 'B', 'C+', 'C', 'U'];

// Official provisional result legend includes W, AB, MP (and footnote '*' handled as soft review warning)
export const OFFICIAL_NON_GRADE_STATUS_ALLOWLIST = ['AB', 'W', 'RA', 'WH', 'SA', 'MP', 'NA'] as const;

export const OFFICIAL_LEGEND_NOTES: Record<string, string> = {
  AB: 'Absent',
  W: 'Withdrew',
  MP: 'Malpractice — verify exact marksheet entry and contact faculty coordinator if needed.',
  RA: 'Re-Appear',
  WH: 'Withheld',
  SA: 'Shortage of Attendance',
  '*': 'Footnote marker (*) detected — review the official footnote printed on your provisional result PDF.',
};

export const DEFAULT_SUBJECT_MASTER: SubjectMasterRecord[] = [
  {
    courseCode: '25DC12',
    officialCourseName: 'Intelligent Systems',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DC13',
    officialCourseName: 'Object Oriented Programming Using Java',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DC21',
    officialCourseName: 'Intelligent Systems Laboratory',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DC22',
    officialCourseName: 'Object Oriented Programming Using Java Laboratory',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DC32',
    officialCourseName: 'Advanced Data Structures and Design Techniques',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DC33',
    officialCourseName: 'Database Systems',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DC34',
    officialCourseName: 'Computer Networks',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DSM311',
    officialCourseName: 'Business Statistics',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25DSM321',
    officialCourseName: 'Business Statistical Laboratory',
    courseType: 'REGULAR',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['GRADED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25MC21',
    officialCourseName: 'Human Values and Professional Ethics',
    courseType: 'HUMAN_VALUES',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['PRESENT', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: [],
    gradePointRequired: false,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
  {
    courseCode: '25SSOC01',
    officialCourseName: 'Modern Data to AI Ecosystem',
    courseType: 'OPTIONAL',
    activeForCollection: true,
    officialCredits: '',
    allowedResultStatuses: ['ATTENDED', 'NOT_ATTENDED', 'ABSENT', 'WITHDREW', 'OTHER_OFFICIAL_STATUS'],
    allowedGrades: APPROVED_GRADES,
    gradePointRequired: true,
    masterVersion: DEFAULT_SUBJECT_MASTER_VERSION,
  },
];

export const RESULT_STATUS_LABELS: Record<ResultStatus, string> = {
  GRADED: 'Graded',
  PRESENT: 'Present',
  ATTENDED: 'Attended',
  NOT_ATTENDED: 'Not Attended',
  ABSENT: 'Absent (AB)',
  WITHDREW: 'Withdrew (W)',
  OTHER_OFFICIAL_STATUS: 'Other Official Status',
};

export const GRADE_DISPLAY_LABELS: Record<GradeValue, string> = {
  S: 'S',
  'A+': 'A+',
  A: 'A',
  'B+': 'B+',
  B: 'B',
  'C+': 'C+',
  C: 'C',
  U: 'U (Fail)',
};

export interface GpaFeedbackVariant {
  heading: string;
  message: string;
}

export interface GpaFeedbackBand {
  min: number;
  max: number;
  maxInclusive: boolean;
  heading: string;
  message: string;
  variants: GpaFeedbackVariant[];
}

export const GPA_FEEDBACK_BANDS: GpaFeedbackBand[] = [
  {
    min: 9.5,
    max: 10.0,
    maxInclusive: true,
    heading: 'Exceptional achievement',
    message:
      'That is an excellent semester result, and you have every reason to feel proud of the work behind it. Keep your curiosity alive, use what you have learned in practical projects, and look for challenges that help you grow beyond the classroom. Stay consistent rather than chasing perfection.',
    variants: [
      {
        heading: 'Exceptional achievement',
        message:
          'That is an excellent semester result, and you have every reason to feel proud of the work behind it. Keep your curiosity alive, use what you have learned in practical projects, and look for challenges that help you grow beyond the classroom.',
      },
      {
        heading: 'Outstanding mastery',
        message:
          'Your consistency and depth across subjects really shine through here. Take a moment to celebrate this milestone, then carry that same calm focus into real-world builds and research.',
      },
      {
        heading: 'Leading with curiosity',
        message:
          'A remarkable semester! Remember that the best part of strong fundamentals is the freedom it gives you to explore bold ideas, mentor peers, and enjoy the craft.',
      },
    ],
  },
  {
    min: 8.5,
    max: 9.5,
    maxInclusive: false,
    heading: 'Strong achievement',
    message:
      'You have built a strong academic result and a good base for what comes next. Keep strengthening the concepts you understand, revisit the topics that took extra effort, and turn your learning into practical skills. A steady routine and thoughtful questions can help you keep moving forward.',
    variants: [
      {
        heading: 'Strong achievement',
        message:
          'You have built a strong academic result and a good base for what comes next. Keep strengthening the concepts you understand, revisit the topics that took extra effort, and turn your learning into practical skills.',
      },
      {
        heading: 'Sharp & dependable progress',
        message:
          'This is a great reflection of steady effort. Pair these fundamentals with hands-on projects and collaborative problem solving, and the next semester will feel even smoother.',
      },
      {
        heading: 'Great stride forward',
        message:
          'You have set a high bar with balanced performance across your courses. Keep asking good questions, protect your rest, and stay excited about what comes next.',
      },
    ],
  },
  {
    min: 7.5,
    max: 8.5,
    maxInclusive: false,
    heading: 'Steady progress',
    message:
      'This is a solid checkpoint in your academic journey. Notice the habits that helped you reach this point, then choose one or two areas where you would like to improve. Consistent practice, asking doubts early and connecting theory with real examples can make your next semester stronger.',
    variants: [
      {
        heading: 'Steady progress',
        message:
          'This is a solid checkpoint in your academic journey. Notice the habits that helped you reach this point, then choose one or two areas where you would like to improve. Consistent practice and real examples will make your next semester stronger.',
      },
      {
        heading: 'Solid foundation',
        message:
          'You are moving forward with real stability. Pick one subject style you want to level up next term, keep your study rhythm gentle and regular, and trust your momentum.',
      },
      {
        heading: 'Well-paced growth',
        message:
          'A dependable semester result that gives you plenty of room to stretch higher. Lean into what clicked for you this term and build small weekly habits around the rest.',
      },
    ],
  },
  {
    min: 6.5,
    max: 7.5,
    maxInclusive: false,
    heading: 'Build your momentum',
    message:
      'You have a foundation to build on, and improvement does not need to happen all at once. Identify the subjects or concepts that felt difficult, break them into manageable practice sessions and ask for guidance when needed. Small, regular steps can make learning feel more manageable.',
    variants: [
      {
        heading: 'Build your momentum',
        message:
          'You have a foundation to build on, and improvement does not need to happen all at once. Identify the subjects or concepts that felt difficult, break them into manageable practice sessions and ask for guidance when needed.',
      },
      {
        heading: 'Room to rise',
        message:
          'Every strong climb starts from solid ground like this. Focus on clearing concepts early next semester—one topic at a time—and you will notice the jump in confidence right away.',
      },
      {
        heading: 'Keep stepping forward',
        message:
          'You got through a demanding semester intact. Take the lessons from what felt tricky, team up with classmates for tricky labs, and give yourself a fresh, steady start.',
      },
    ],
  },
  {
    min: 5.0,
    max: 6.5,
    maxInclusive: false,
    heading: 'Focus and strengthen',
    message:
      'Treat this result as information about where your attention may help most, not as a judgement of your ability. Start with the fundamentals, clear doubts early and make a realistic weekly plan. Recognise each concept you strengthen; progress is built through patient, repeated effort.',
    variants: [
      {
        heading: 'Focus and strengthen',
        message:
          'Treat this result as information about where your attention may help most, not as a judgement of your ability. Start with the fundamentals, clear doubts early and make a realistic weekly plan.',
      },
      {
        heading: 'Reset & rebuild',
        message:
          'A tough semester does not define your ceiling. Pick two core habits—short daily reviews and asking doubts early—and let patient, repeated effort do the heavy lifting.',
      },
      {
        heading: 'One concept at a time',
        message:
          'You made it through, and now you know exactly where to aim your energy. Break next term into small weekly wins and celebrate every concept that clicks.',
      },
    ],
  },
  {
    min: 0.0,
    max: 5.0,
    maxInclusive: false,
    heading: 'A supported fresh start',
    message:
      'This result may feel challenging, but it does not define your potential or close the door on progress. Speak with your faculty or mentor, understand any academic requirements, and make a practical recovery plan with support. You do not need to solve everything today; begin with one supported step.',
    variants: [
      {
        heading: 'A supported fresh start',
        message:
          'This result may feel challenging, but it does not define your potential or close the door on progress. Speak with your faculty or mentor, understand any academic requirements, and make a practical recovery plan with support.',
      },
      {
        heading: 'You are not alone in this',
        message:
          'Hard semesters happen to capable people. Reach out to a mentor or trusted classmate, map out the next concrete step, and take it one calm week at a time.',
      },
    ],
  },
];

export const U_GRADE_SUPPORT_MESSAGE =
  'A setback in a subject can be difficult to see, but it can also show where focused support is needed. Please review the subject details, speak with your faculty or mentor about the available academic options, and plan your next step carefully. This result does not decide your worth or remove the possibility of progress.';

export const DRAFT_NOTICE_SECTIONS = [
  {
    title: 'Class result tracker',
    body: 'Personal tracker for M.Sc Data Science Batch 2025 across Semesters I–X. Not an official college portal.',
  },
  {
    title: 'What gets saved',
    body: 'Your @cit.edu.in account, register number, selected semester, subject statuses, grades, grade points, GPA, CGPA, and revision history.',
  },
  {
    title: 'Marksheet privacy',
    body: 'Files are read locally in your browser with PDF.js and Tesseract OCR. Marksheets are never uploaded or stored on any server.',
  },
  {
    title: 'Revisions',
    body: 'Submit updated revisions anytime while collection is open. Previous snapshots stay preserved in history.',
  },
];

export const DEFAULT_CONFIG_SEED: Array<{
  key: string;
  value: string;
  description: string;
  isDeadline?: boolean;
}> = [
  {
    key: 'COLLECTION_OPEN',
    value: 'FALSE',
    description: 'Allows classmates to submit and revise results once TRUE. Defaults FALSE (fail-closed).',
  },
  {
    key: 'OPEN_SELF_REGISTRATION',
    value: 'FALSE',
    description: 'Locked FALSE. Access stays restricted to the 59-student Batch 2025 roster.',
  },
  {
    key: 'EDIT_DEADLINE_UTC',
    value: '',
    description: 'Required future deadline (ISO UTC) when opening student submissions.',
    isDeadline: true,
  },
  {
    key: 'DISPLAY_TIMEZONE',
    value: 'Asia/Kolkata',
    description: 'Timezone used when displaying timestamps and optional deadlines.',
  },
  {
    key: 'ACTIVE_CONSENT_VERSION',
    value: '2026-SEM3-DRAFT-1.0',
    description: 'Active consent notice version tag saved with each submission. Remove DRAFT before opening.',
  },
  {
    key: 'ACTIVE_SEMESTER',
    value: DEFAULT_ACTIVE_SEMESTER,
    description: 'Default semester (I–X) pre-selected for new submissions.',
  },
  {
    key: 'SUBJECT_MASTER_VERSION',
    value: DEFAULT_SUBJECT_MASTER_VERSION,
    description: 'Active subject list version across configured semesters.',
  },
  {
    key: 'MAX_FILE_SIZE_MB',
    value: '10',
    description: 'Maximum marksheet file size for local browser reading.',
  },
  {
    key: 'PROVISIONAL_RESULT_FLAG',
    value: 'TRUE',
    description: 'Marks entries as provisional marksheet checks.',
  },
  {
    key: 'COMMON_PREFIX_VERIFIED',
    value: 'FALSE',
    description: 'Highlight shared register-number prefix once verified.',
  },
  {
    key: 'RETENTION_POLICY_APPROVED',
    value: 'FALSE',
    description: 'Required retention policy approval flag (must be TRUE before opening collection).',
  },
  {
    key: 'GOOGLE_SHEETS_SPREADSHEET_ID',
    value: '',
    description: 'Optional Google Spreadsheet ID for one-click sync.',
  },
];

export const SYNTHETIC_SAMPLE_ROSTER: Array<{
  registerNumberText: string;
  officialName: string;
  collegeEmailLowercase: string;
  registerFormatException: boolean;
  exceptionReason: string;
}> = [
  {
    registerNumberText: 'SYNTH9990001',
    officialName: 'Arjun Subramanian (Synthetic)',
    collegeEmailLowercase: 'synth9990001@cit.edu.in',
    registerFormatException: false,
    exceptionReason: '',
  },
  {
    registerNumberText: 'SYNTH9990002',
    officialName: 'Kavya Nair (Synthetic)',
    collegeEmailLowercase: 'synth9990002@cit.edu.in',
    registerFormatException: false,
    exceptionReason: '',
  },
  {
    registerNumberText: 'SYNTH9990003',
    officialName: 'Rohan Deshmukh (Synthetic)',
    collegeEmailLowercase: 'synth9990003@cit.edu.in',
    registerFormatException: false,
    exceptionReason: '',
  },
  {
    registerNumberText: 'SYNTH9990004',
    officialName: 'Meera Krishnan (Synthetic)',
    collegeEmailLowercase: 'synth9990004@cit.edu.in',
    registerFormatException: false,
    exceptionReason: '',
  },
  {
    registerNumberText: 'SYNTH9990005',
    officialName: 'Pranav Venkatesh (Synthetic)',
    collegeEmailLowercase: 'synth9990005@cit.edu.in',
    registerFormatException: true,
    exceptionReason: 'Synthetic lateral-entry register format example',
  },
];
