# Result Vault

**Result Vault** is the class result tracker for **M.Sc Data Science — Batch 2025** (Coimbatore Institute of Technology), supporting verified provisional result collection across **Semesters I–X**.

Students extract their marksheets locally in the browser (PDF text or OCR), review and verify each course, and commit immutable revisions under their roster-matched `@cit.edu.in` Google identity. Original marksheet files are never uploaded to any server.

## Architecture

```text
+-------------------------------------------------------------------+
|  Browser (React + Vite + Tailwind + TypeScript)                   |
|  PDF.js (text) / Tesseract.js (OCR) -> Local Canvas/Object URL    |
|  No marksheet files leave the device                              |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|  Google Sign-In (@cit.edu.in)                                     |
|  Exact email prefix == registerNumberText + 1-to-1 UID lock       |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|  Firebase Firestore (named DB)                                    |
|  ai-studio-b6633440-b2fb-4dd8-8542-7ed280927936                   |
|  Default-deny firestore.rules + immutable revision history        |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|  Admin Console & Audited Exports                                  |
|  Final CSV  |  All-Revisions CSV  |  Excel (.xlsx)  |  Sheets     |
+-------------------------------------------------------------------+
```

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure Firebase client settings
# Ensure firebase-applet-config.json at the repo root points to your Firebase
# project and named Firestore database.

# 3. Start the local dev server (http://localhost:3000)
npm run dev

# 4. Type-check and lint security rules
npm run lint
npm run lint:rules

# 5. Build for production
npm run build
```

## Documentation

- [SETUP.md](./SETUP.md) — Architecture, multi-semester configuration, Firebase deploy commands, Faculty Admin Quick Runbook, glossary, and browser/CDN notes.
- [security_spec.md](./security_spec.md) — Data invariants, allowlist & revision slot rules, `public_stats/wish_sparks` counter notes, and attack payload test matrix.
