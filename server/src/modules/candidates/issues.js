// M3 — fixed list of campaign issues used for side-by-side panel comparison (FR-07).
// Panels write a short stance per issue into `panel_issues`; labels live in the client
// (i18n `candidates:issues.<key>`, English and Bangla), the server only validates the key.
export const ISSUE_KEYS = [
  'library',
  'dining',
  'hall_facilities',
  'transport',
  'safety',
  'academic',
  'jobs',
  'transparency',
  'culture_sports',
  'health',
];

export const STANCE_MAX = 600;
