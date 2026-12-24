import { REQUIRED_STUDENT_EMAIL_DOMAIN } from './specConstants';

export interface OfficialRosterSeedEntry {
  serialNo: number;
  registerNumberText: string;
  officialName: string;
  collegeEmailLowercase: string;
  registerFormatException: boolean;
  exceptionReason: string;
}

export const OFFICIAL_BATCH_LABEL = 'M.Sc Data Science – Batch 2025';
export const EXCLUDED_ROLL_NUMBER = '2503717673821014';
export const EXCLUDED_SERIAL_NO = 14;

/**
 * Verified 59-student cohort extracted verbatim from the official Batch 2025 PDF.
 * Roll number 14 (2503717673821014) is intentionally excluded.
 * All register numbers are stored strictly as 16-digit strings.
 */
const RAW_OFFICIAL_ROWS: Array<[number, string, string]> = [
  [1, '2503717673821001', 'ABHIJITH. S'],
  [2, '2503717673822002', 'ABIROOPA G'],
  [3, '2503717673822003', 'ASWATHY S'],
  [4, '2503717673821004', 'AZHAGU SABAREESH. A'],
  [5, '2503717673821005', 'BARATH. R.K'],
  [6, '2503717673821006', 'CHARAN SEKHAR. C'],
  [7, '2503717673822007', 'CHITRIKA. A'],
  [8, '2503717673821008', 'DEVAKASH SUNITHA REKHUBALAN'],
  [9, '2503717673822009', 'DHANISHKA. M'],
  [10, '2503717673822010', 'FIDA ZAMER. S'],
  [11, '2503717673822011', 'HARSHINI. S'],
  [12, '2503717673822012', 'HARSHITHA HARINI.B'],
  [13, '2503717673822013', 'JEEVITHA. S'],
  // S.No 14 (2503717673821014) intentionally excluded per coordinator instruction
  [15, '2503717673822015', 'KALPITHA SRI. NA'],
  [16, '2503717673822016', 'KAMALINI DINESH KUMAR'],
  [17, '2503717673822017', 'KANISHKA. G'],
  [18, '2503717673821018', 'KATHIRAVAN. T'],
  [19, '2503717673821019', 'KISHORE. A'],
  [20, '2503717673822020', 'LAKSHITAA. S'],
  [21, '2503717673821021', 'LALIT. R'],
  [22, '2503717673822022', 'MADHUMITHA RAVINDRAN'],
  [23, '2503717673822023', 'MIRUDULA N'],
  [24, '2503717673821024', 'MONISH. B.U'],
  [25, '2503717673822025', 'NALLURI SRAVANTHI'],
  [26, '2503717673822026', 'NANTIKA. K R'],
  [27, '2503717673822027', 'NEHA SRI. S'],
  [28, '2503717673822028', 'NIHASHINI. G.S'],
  [29, '2503717673821029', 'NITHIESWAR. D'],
  [30, '2503717673821030', 'NUTHARKKANNHAN.M.R'],
  [31, '2503717673821031', 'PAVINESH. C.D'],
  [32, '2503717673821032', 'PRAGADEESWARAR.V'],
  [33, '2503717673822033', 'PRAGNYA. A'],
  [34, '2503717673821034', 'PRAJIT. W'],
  [35, '2503717673821035', 'RITHICK BALAJI. P'],
  [36, '2503717673821036', 'RITISH. S'],
  [37, '2503717673821037', 'ROSHAN. A'],
  [38, '2503717673822038', 'SAI HARSHINI. H'],
  [39, '2503717673822039', 'SAKTHI VARSHINI. T.K'],
  [40, '2503717673822040', 'SAMEEKSHA MENON'],
  [41, '2503717673822041', 'SAMIKSHA. J.L'],
  [42, '2503717673821042', 'SANKAR. B'],
  [43, '2503717673822043', 'SARMITA VAISNAVI. J'],
  [44, '2503717673821044', 'SHARAN C.S'],
  [45, '2503717673821045', 'SHIV SHARAN K'],
  [46, '2503717673822046', 'SHRI ILAKKIA. K'],
  [47, '2503717673822047', 'SHRIYA. R'],
  [48, '2503717673822048', 'SHUNMUGA SOORYA S'],
  [49, '2503717673821049', 'SIDDHARTH. A'],
  [50, '2503717673821050', 'SRI HARSHAN S B'],
  [51, '2503717673821051', 'SRIHARI. S'],
  [52, '2503717673822052', 'SRIHARINI THIRUMOORTHY'],
  [53, '2503717673822053', 'SRUTHINIRANJANA. S'],
  [54, '2503717673821054', 'SUDARSAN. B'],
  [55, '2503717673822055', 'SUDHARSHIKA. K'],
  [56, '2503717673822056', 'SWATHI. S'],
  [57, '2503717673821057', 'SWETHARANYESWARAN. N'],
  [58, '2503717673822058', 'VARSHA. S'],
  [59, '2503717673822059', 'VETHA VARNA.S.S'],
  [60, '2503717673821060', 'VIDHYUTH S R'],
];

export const OFFICIAL_BATCH_2025_ROSTER: OfficialRosterSeedEntry[] = RAW_OFFICIAL_ROWS.map(
  ([serialNo, registerNumberText, officialName]) => ({
    serialNo,
    registerNumberText,
    officialName,
    collegeEmailLowercase: `${registerNumberText}@${REQUIRED_STUDENT_EMAIL_DOMAIN}`,
    registerFormatException: false,
    exceptionReason: '',
  })
);

function escapeCsvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Generates an RFC-4180 UTF-8 CSV matching the portal's bulk roster importer format.
 */
export function buildOfficialRosterCsv(): string {
  const header = 'register_number,official_name,email,exception_flag,reason';
  const lines = OFFICIAL_BATCH_2025_ROSTER.map((row) =>
    [
      escapeCsvCell(row.registerNumberText),
      escapeCsvCell(row.officialName),
      escapeCsvCell(row.collegeEmailLowercase),
      'FALSE',
      '',
    ].join(',')
  );
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}

export function downloadOfficialRosterCsv(): void {
  const csv = buildOfficialRosterCsv();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'msc_ds_batch_2025_official_roster_59.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
