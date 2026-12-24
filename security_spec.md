# Security Specification — Result Vault

## 1. Data Invariants

1. **Roster Identity Authority & Batch 2025 Allowlist**:
   - Arbitrary self-registration is disabled for non-allowlisted users.
   - `firestore.rules` enforces a **hardcoded 59-student M.Sc Data Science — Batch 2025 allowlist** (`isOfficialBatch2025Register`, S.No 1–13 and 15–60). Roll number 14 (`2503717673821014`) is explicitly excluded.
   - An allowlisted student signing in for the first time with an exact `@cit.edu.in` email may atomically create their own `roster/{registerNumberText}` document and `/roster_uid_locks/{uid}` lock. Pre-imported `roster/{registerNumberText}` documents (created by `SUPER_ADMIN`) must have `active == true` and `identityStatus == 'UNLINKED'` for first-time linking.
2. **Verified `@cit.edu.in` Exact Prefix Match**: All student operations require `request.auth.token.email_verified == true`, email ending in `@cit.edu.in`, and the authenticated email's local part matching `registerNumberText` exactly (`email.lower() == registerNumberText.lower() + '@cit.edu.in'`).
3. **One-to-One Google UID ↔ Student Lock**: `/roster_uid_locks/{uid}` immutably binds one Google UID to one `registerNumberText`, preventing a single Google identity from linking to or claiming multiple student records.
4. **Immutable Committed History**: Once `submission_history/{submissionId}.submissionState == 'COMMITTED'`, neither students nor admins may modify that snapshot. Corrections create a new revision linked via `supersedesSubmissionId`. Production records cannot be deleted; only `SUPER_ADMIN` may delete documents explicitly flagged `isSyntheticSample == true`.
5. **Student Isolation**: Student A cannot `get` or `list` Student B's `roster`, `roster_uid_locks`, `submission_history`, `subject_results`, `semester_summary`, `ocr_audit`, `unmatched_courses`, or `consent_records`.
6. **Admin Role Hierarchy**: `config`, `subject_master`, `admin_allowlist`, and roster deletion require `SUPER_ADMIN` (bootstrap owner: `kathiravanapm24@gmail.com`). Admin correction revisions require `SUPER_ADMIN` or `RESULT_ADMIN` with a mandatory `reason`. `READ_ONLY_ADMIN` can inspect and export only.
7. **Collection Gate, Active Semester & Server Deadline**: Student creates/updates are checked against:
   - `config/COLLECTION_OPEN.value != 'FALSE'` (open by default for verified Batch 2025 classmates unless paused).
   - `config/EDIT_DEADLINE_UTC.timestampValue` — when present as a Firestore **Timestamp** (not a plain string), `request.time <= timestampValue` is enforced with **no retry grace window**.
   - `config/ACTIVE_SEMESTER.value` — student submission creates must match the active semester (`'I'`–`'X'`, defaulting to `'III'` when unset).
8. **Schema Strictness & ID Safety**: All document IDs match `^[a-zA-Z0-9_-]+$` (`<= 128` chars), every string has explicit `.size()` bounds, and `hasAll`/`hasOnly` reject undeclared shadow fields. Students may never set `isSyntheticSample: true`.
9. **Sequential Revision Guard**: The subcollection document at `roster/{registerNumberText}/revision_slots/{registerNumberText}__s{semester}__r{revisionNo}` guarantees two simultaneous tabs cannot commit the same revision number for the same student and semester.
10. **Bounded Public Counter (`public_stats/wish_sparks`)**: A single non-PII document supporting the seasonal landing card. Public clients may `get` it and may only create it with `count == 1` or update it by strictly `+1` (`count == existing().count + 1`, bounded `<= 100000000`, `updatedAtUtc == request.time`). Listing and deletion are denied.

> [!NOTE]
> **App Check & Rate-Limit Recommendation:** Because `public_stats/wish_sparks` allows unauthenticated `get`/`update` (+1) writes, enable **Firebase App Check** (reCAPTCHA Enterprise/v3) on Firestore and consider adding client-side cooldown or Cloud Monitoring alert rules to deter automated counter abuse.

## 2. Attack Payloads (All Must Return `PERMISSION_DENIED`)

1. Unverified email spoofing bootstrap admin email (`email: 'kathiravanapm24@gmail.com'`, `email_verified: false`).
2. Student using a personal Gmail or non-`@cit.edu.in` account to link a roster row.
3. Student with `2503717673821018@cit.edu.in` attempting to link or submit under `2503717673821019`.
4. Excluded roll number 14 (`2503717673821014@cit.edu.in`) attempting self-link creation against the Batch 2025 allowlist.
5. One Google UID attempting to create a second `/roster_uid_locks/{uid}` pointing to a different `registerNumberText`.
6. Non-allowlisted `@cit.edu.in` account attempting to create a new `/roster/{registerNumberText}` document.
7. Student adding a shadow field `{ isVerifiedAdmin: true }` or `{ isSyntheticSample: true }` to `submission_history`.
8. Student editing an already `COMMITTED` `submission_history` record to change `payloadSha256`.
9. Student or admin attempting to delete a production record (missing or `false` `isSyntheticSample`).
10. Student attempting to read `admin_allowlist` or `admin_corrections`.
11. Student submitting while `COLLECTION_OPEN == 'FALSE'`, outside `ACTIVE_SEMESTER`, or when `request.time > EDIT_DEADLINE_UTC.timestampValue`.
12. `READ_ONLY_ADMIN` attempting to create an `admin_corrections` entry or modify `config`.
13. Query-scraping `list` request on `submission_history` without filtering by `studentUid == request.auth.uid`.
14. Unauthenticated client attempting to `list` `/public_stats`, jump `wish_sparks.count` by more than `+1`, or add extra fields to `public_stats/wish_sparks`.
