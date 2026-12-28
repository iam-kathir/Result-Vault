import { SemesterCode } from '../types/domain';

export type SavedResultFilter = 'all' | 'submitted' | 'not_submitted' | 'flagged' | 'u_grade';
export type SavedSortKey = 'reg' | 'name' | 'gpa' | 'cgpa' | 'rev' | 'updated';
export type SavedSortDir = 'asc' | 'desc';

export interface SavedFilterView {
  id: string;
  name: string;
  builtIn?: boolean;
  semesterFilter: SemesterCode | 'ALL';
  filter: SavedResultFilter;
  gpaBandFilter: string;
  linkFilter: 'all' | 'linked' | 'unlinked';
  revisedOnly: boolean;
  searchQuery: string;
  sortKey: SavedSortKey;
  sortDir: SavedSortDir;
}

export interface StudentAdminNote {
  registerNumberText: string;
  pdfVerified: boolean;
  contacted: boolean;
  resolved: boolean;
  note: string;
  updatedAtIso: string;
}

const VIEWS_KEY = 'result_vault_admin_saved_views_v1';
const NOTES_KEY = 'result_vault_admin_private_notes_v1';

export const BUILT_IN_FILTER_VIEWS: SavedFilterView[] = [
  {
    id: 'builtin_toppers',
    name: 'Toppers 9.0+',
    builtIn: true,
    semesterFilter: 'ALL',
    filter: 'submitted',
    gpaBandFilter: '9_10',
    linkFilter: 'all',
    revisedOnly: false,
    searchQuery: '',
    sortKey: 'gpa',
    sortDir: 'desc',
  },
  {
    id: 'builtin_review',
    name: 'Needs Review',
    builtIn: true,
    semesterFilter: 'ALL',
    filter: 'flagged',
    gpaBandFilter: 'all',
    linkFilter: 'all',
    revisedOnly: false,
    searchQuery: '',
    sortKey: 'reg',
    sortDir: 'asc',
  },
  {
    id: 'builtin_ugrade',
    name: 'Has U Grade',
    builtIn: true,
    semesterFilter: 'ALL',
    filter: 'u_grade',
    gpaBandFilter: 'all',
    linkFilter: 'all',
    revisedOnly: false,
    searchQuery: '',
    sortKey: 'gpa',
    sortDir: 'asc',
  },
];

export function loadSavedFilterViews(): SavedFilterView[] {
  try {
    const raw = window.localStorage.getItem(VIEWS_KEY);
    if (!raw) return [...BUILT_IN_FILTER_VIEWS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...BUILT_IN_FILTER_VIEWS];
    const custom = parsed.filter(
      (item): item is SavedFilterView =>
        Boolean(item) && typeof item === 'object' && typeof (item as SavedFilterView).id === 'string' && typeof (item as SavedFilterView).name === 'string' && !(item as SavedFilterView).builtIn
    );
    return [...BUILT_IN_FILTER_VIEWS, ...custom];
  } catch {
    return [...BUILT_IN_FILTER_VIEWS];
  }
}

export function saveCustomFilterViews(allViews: SavedFilterView[]): void {
  try {
    const custom = allViews.filter((v) => !v.builtIn);
    window.localStorage.setItem(VIEWS_KEY, JSON.stringify(custom));
  } catch {
    // ignore storage errors
  }
}

export function loadStudentNotesMap(): Record<string, StudentAdminNote> {
  try {
    const raw = window.localStorage.getItem(NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, StudentAdminNote>;
  } catch {
    return {};
  }
}

export function saveStudentNotesMap(notes: Record<string, StudentAdminNote>): void {
  try {
    window.localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
  } catch {
    // ignore storage errors
  }
}

export function exportNotesAsJsonFile(notes: Record<string, StudentAdminNote>): void {
  const payload = JSON.stringify({ exportedAtIso: new Date().toISOString(), notes }, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ResultVault_AdminNotes_Backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseImportedNotesJson(rawText: string): Record<string, StudentAdminNote> {
  const parsed = JSON.parse(rawText) as { notes?: unknown } | unknown;
  const candidate =
    parsed && typeof parsed === 'object' && 'notes' in (parsed as Record<string, unknown>)
      ? (parsed as { notes: unknown }).notes
      : parsed;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new Error('Invalid backup file. Expected a JSON object of student notes.');
  }
  const clean: Record<string, StudentAdminNote> = {};
  for (const [key, val] of Object.entries(candidate as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as Partial<StudentAdminNote>;
    clean[key] = {
      registerNumberText: key,
      pdfVerified: Boolean(obj.pdfVerified),
      contacted: Boolean(obj.contacted),
      resolved: Boolean(obj.resolved),
      note: String(obj.note || '').slice(0, 2000),
      updatedAtIso: typeof obj.updatedAtIso === 'string' ? obj.updatedAtIso : new Date().toISOString(),
    };
  }
  return clean;
}
