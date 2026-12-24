# Result Vault — Setup & Launch Guide

**Result Vault** is the class result tracker for **M.Sc Data Science — Batch 2025** at CIT, supporting verified provisional result collection across **Semesters I–X** via the `ACTIVE_SEMESTER` configuration key (defaults to `'III'` when unset).

## 1. Architecture & Privacy Model

- **Frontend:** React + Vite + TypeScript + Tailwind CSS (no external backend upload for marksheets).
- **Local Marksheet Processing:** PDF.js (`pdfjs-dist`) and Tesseract OCR (`tesseract.js`) run strictly in the browser. The side-by-side preview pane (`MarksheetPreviewPane`) renders PDF pages on a local `<canvas>` and images via a local object URL revoked on Clear, Replace, confirmed submission, or unmount. Original files are **never uploaded** to Firebase Storage or Firestore.
- **Database & Rules:** Firebase Firestore (Enterprise Edition, named database `ai-studio-b6633440-b2fb-4dd8-8542-7ed280927936`) with default-closed security rules in `firestore.rules`.
- **Identity Authority:**
  - The app enforces a **hardcoded 59-student Batch 2025 allowlist** in `firestore.rules` (`isOfficialBatch2025Register`, S.No 1–13 and 15–60; roll number 14, `2503717673821014`, is intentionally excluded), alongside admin-imported `roster/{registerNumberText}` records.
  - Students must sign in with a verified Google account ending in `@cit.edu.in`.
  - The authenticated email local-part must match `registerNumberText` exactly (`<registerNumber>@cit.edu.in`).
  - `/roster_uid_locks/{uid}` enforces strict 1-to-1 Google UID ↔ student binding so no Google identity can claim multiple students and no student can claim another student's register number.
- **Multi-Semester Support (`I–X`):** Set `config/ACTIVE_SEMESTER.value` to one of `'I'`, `'II'`, `'III'`, `'IV'`, `'V'`, `'VI'`, `'VII'`, `'VIII'`, `'IX'`, `'X'`. Student writes are restricted to the active semester (defaulting to `'III'` if the config document does not exist).

## 2. Academic Validation Rules

- **Official Courses:** Predefined per semester in `src/data/specConstants.ts` and editable in Firestore `subject_master/{courseCode}` by `SUPER_ADMIN`.
- **Grade and Grade Point:** Printed and stored separately (never inferred from one another). Decimal grade points such as `6.5` are supported (`0.00–10.00` range, never auto-corrected or rounded).
- **Semester GPA:** Printed on the provisional result sheet (extracted as editable starting value).
- **Cumulative CGPA:** Not printed on the provisional sheet — students enter it manually from official college records.
- **`25MC21` (Human Values and Professional Ethics):** Status-only, normally `PRESENT`.
- **`25SSOC01` (Modern Data to AI Ecosystem):** Conditional course (`ATTENDED` or explicitly confirmed `NOT_ATTENDED`).
- **Official Status Legend:** Includes `W`, `AB`, `MP`, `RA`, `WH`, `SA`, and footnote marker `*` (soft review warning).
- **Weighted GPA checks:** Disabled until reliable official subject credit weights are entered by an authorized admin. Do **not** invent credits or grade-to-GP mappings.
- **Unmatched courses:** Preserved for review as possible electives, arrears, or unmatched courses — never silently discarded.

## 3. Roster CSV Import (RFC-4180)

In **Admin Console → Roster Manager**, paste CSV rows using the format:

```csv
register_number,official_name,email,exception_flag,reason
2503717673821018,"Kumar, Arjun",2503717673821018@cit.edu.in,FALSE,
2503717673820007,Kavya Nair,2503717673820007@cit.edu.in,FALSE,
```

- Supports quoted fields, commas inside names, and escaped quotes (`""`).
- Register numbers are always stored as plain text strings (never parsed as numbers).
- Emails must end in `@cit.edu.in` with local-part matching `register_number` exactly.
- **Re-imports are safe:** Existing `googleSub`, `identityStatus`, and `linkedAtUtc` bindings are preserved on update.

## 4. Synthetic Test Data Separation & Cleanup

- Synthetic test rows seeded from the Admin Console are flagged with `isSyntheticSample: true` across `roster`, `submission_history`, `revision_slots`, `subject_results`, `semester_summary`, `ocr_audit`, `unmatched_courses`, and `consent_records`.
- Production KPI counts, tables, CSV, All-Revisions CSV, XLSX workbook, and Google Sheets sync **exclude** synthetic rows by default.
- `SUPER_ADMIN` can safely remove test data via **Clean up synthetic test data** (Firestore rules enforce `allow delete` strictly when `isSyntheticSample == true`; production records remain non-deletable).

## 5. Exports & Google Sheets Sync

- **Final CSV:** Latest committed revision per active student (all IDs/register numbers neutralized against formula injection and kept as text).
- **All Revisions CSV:** Every revision in history (including superseded revisions) with both original OCR values and verified values.
- **Excel Workbook (`.xlsx`):** Multi-tab workbook forcing cell type `'s'` and format `'@'` on all cells so 16-digit register numbers never become scientific notation.
- **Direct Google Sheets Sync:** Configure `GOOGLE_SHEETS_SPREADSHEET_ID` in **Config & Subjects** and approve Google Sheets permission when prompted. Access tokens are held in JavaScript memory only (never stored in `localStorage`/`sessionStorage`).

## 6. Firebase Deployment (Named Database)

Result Vault targets the named Firestore database `ai-studio-b6633440-b2fb-4dd8-8542-7ed280927936` in project `magnificent-aria-f4flp`.

Ensure your workspace has `.firebaserc`, `firebase.json`, and `firestore.indexes.json` configured for the named database:

```json
// firebase.json (reference)
{
  "firestore": {
    "database": "ai-studio-b6633440-b2fb-4dd8-8542-7ed280927936",
    "rules": "firestore.rules",
    "indexes": "firestore.indexes.json"
  }
}
```

Deploy rules and indexes directly to the named database:

```bash
# Authenticate and select project (using .firebaserc default or explicit --project)
firebase login
firebase use magnificent-aria-f4flp

# Deploy Firestore security rules and composite indexes
firebase deploy --only firestore:rules,firestore:indexes --project magnificent-aria-f4flp
```

> [!WARNING]
> **`EDIT_DEADLINE_UTC.timestampValue` must be a Firestore Timestamp, not a plain string.**
> In `firestore.rules`, deadline enforcement checks:
> `!(get(.../config/EDIT_DEADLINE_UTC).data.timestampValue is timestamp) || request.time <= ...timestampValue`.
> If you write `EDIT_DEADLINE_UTC` manually in the Firebase Console or via script, make sure `timestampValue` has field type **timestamp** (not `string`). Storing a plain ISO string in `timestampValue` will silently bypass the deadline check!

## 7. Production Inputs & Admin Roles

1. **Exact collection/editing deadline:** Set `EDIT_DEADLINE_UTC` with a true Firestore `timestamp` in `timestampValue` (e.g. `2027-01-15T18:29:59.000Z`). Server enforces exact `request.time <= timestampValue` with **no retry grace window**.
2. **Active semester:** Set `ACTIVE_SEMESTER` to the target semester (`I`–`X`; defaults to `III`).
3. **Retention policy & consent notice:** Finalize institutional notice wording, set `ACTIVE_CONSENT_VERSION` (without `DRAFT`, e.g. `2026-SEM3-FINAL-1.0`), and toggle `RETENTION_POLICY_APPROVED` to `TRUE`.
4. **Additional authorized admin accounts (optional):** Bootstrap owner `kathiravanapm24@gmail.com` remains the sole `SUPER_ADMIN` until additional faculty/coordinator UIDs and emails are added to `admin_allowlist`.

| Role | Roster & Config | Admin Corrections | View & Export | Delete Synthetic Test Data |
| --- | :---: | :---: | :---: | :---: |
| `SUPER_ADMIN` | Full | Yes (logged revision) | Yes | Yes (`isSyntheticSample == true` only) |
| `RESULT_ADMIN` | Read-only | Yes (logged revision) | Yes | No |
| `READ_ONLY_ADMIN` | Read-only | No | Yes | No |

## 8. Faculty Admin Quick Runbook

- **Open collection:**
  1. Sign in with a `SUPER_ADMIN` account and open **Admin Console → Config & Subjects**.
  2. Set `ACTIVE_SEMESTER` (e.g. `III`), verify `EDIT_DEADLINE_UTC` (if used) is a Firestore Timestamp, and confirm `COLLECTION_OPEN` is `TRUE`.
- **Pause / Reopen collection:**
  1. In **Config & Subjects**, set `COLLECTION_OPEN` to `FALSE` to immediately block new student writes and revisions.
  2. Set `COLLECTION_OPEN` back to `TRUE` when ready to reopen (verify `EDIT_DEADLINE_UTC` has not expired).
- **Set deadline & Export:**
  1. Update `EDIT_DEADLINE_UTC` using the Admin Console picker (which writes a proper Firestore `timestampValue`).
  2. After the deadline passes, run **Final CSV**, **All Revisions CSV**, or **Excel (.xlsx)** export (or trigger **Sync to Google Sheets**) and archive the output.
- **Unlink / recover student UID lock:**
  1. Only `SUPER_ADMIN` can delete `/roster_uid_locks/{oldUid}`.
  2. Delete the stale `/roster_uid_locks/{oldUid}` document in the Firebase Console (named DB `ai-studio-b6633440-b2fb-4dd8-8542-7ed280927936`).
  3. On `roster/{registerNumberText}`, clear `googleSub` to `""`, set `identityStatus` to `'UNLINKED'`, and remove `linkedAtUtc`. The student can then sign in again and re-link.
- **Clean up stuck `PENDING` submission:**
  1. Locate the stuck `submission_history/{submissionId}` document with `submissionState == 'PENDING'`.
  2. As `SUPER_ADMIN` or `RESULT_ADMIN`, update `submissionState` to `'ABANDONED'` (or `'REJECTED'`). Do **not** alter `payloadSha256`, `revisionNo`, or `createdAtUtc`.
  3. Ask the student to refresh and submit a fresh revision.
- **Transfer bootstrap admin ownership:**
  1. Add the new faculty/coordinator owner's Firebase Auth UID to `admin_allowlist/{newUid}` with `role: 'SUPER_ADMIN'` and `active: true` while signed in as the current bootstrap admin.
  2. Update `isBootstrapAdmin()` in `firestore.rules` to the new owner's verified email, lint with `npm run lint:rules`, and redeploy rules.
  3. Optionally demote or remove the previous admin from `admin_allowlist`.

## 9. Browser & CDN Notes

- **HTTPS / Secure Context for `crypto.subtle`:** Submission hashing (`payloadSha256`) uses the Web Crypto API (`window.crypto.subtle.digest('SHA-256', ...)`). This requires `https://` in production or `http://localhost` during local development. Plain `http://` on a LAN IP will fail hashing.
- **Tesseract.js CDN Requirement:** OCR extraction loads Tesseract worker/WASM/language data from CDN at runtime. Devices running scanned PDF/image OCR must allow outbound access to the configured Tesseract CDN; native PDF text extraction (`pdfjs-dist`) and manual entry continue to work even when OCR assets are unreachable.

## 10. Glossary

| Term | Meaning |
| --- | --- |
| **CIT** | Coimbatore Institute of Technology (verified student email domain `@cit.edu.in`). |
| **`W`** | Withdrew — student officially withdrew from the course. |
| **`AB`** | Absent — student was absent for the examination. |
| **`MP`** | Malpractice — result flagged for malpractice review. |
| **`RA`** | Reappear — student must reappear for the course examination. |
| **`WH`** | Withheld — result temporarily withheld by the Controller of Examinations. |
| **`SA`** | Shortage of Attendance — student not permitted to sit due to attendance shortage. |
| **`25MC21`** | *Human Values and Professional Ethics* — status-only course (normally `PRESENT`). |
| **`25SSOC01`** | *Modern Data to AI Ecosystem* — conditional course (`ATTENDED` or confirmed `NOT_ATTENDED`). |
| **RFC-4180** | Standard CSV format supporting quoted fields, embedded commas, and escaped double quotes (`""`). |
| **`isSyntheticSample`** | Boolean flag marking Admin Console test rows so production KPIs/exports exclude them and `SUPER_ADMIN` can safely delete them. |
| **Key Collections** | `config`, `subject_master`, `admin_allowlist`, `roster`, `roster_uid_locks`, `roster/{reg}/revision_slots`, `submission_history`, `subject_results`, `semester_summary`, `ocr_audit`, `unmatched_courses`, `consent_records`, `admin_corrections`, `public_stats/wish_sparks`. |

## 11. Running Tests & Checks

```bash
# Type-check application
npm run lint

# Lint Firestore security rules
npm run lint:rules

# Production build
npm run build
```
