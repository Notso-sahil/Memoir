---
name: audit-api-contracts
description: Cross-checks FastAPI Pydantic schemas, memoir.db SQLite table definitions, and React Native TypeScript interfaces against API_AND_SCHEMA_CONTRACTS.md. Run before starting Phase 4 integration or after any schema change.
---

# /audit-api-contracts — Memoir Schema Audit Skill

## Audit Steps

1. Read `API_AND_SCHEMA_CONTRACTS.md` in full.
2. Read `backend/app/schemas.py` and `backend/app/database.py`.
3. Read `mobile/src/db/client_db.ts` and `mobile/src/api/` directory.
4. Read `mobile/src/types/contracts.ts`.

## Verification Checklist

- [ ] Every `SyncState` enum value in Python matches TypeScript exactly: `PENDING_SYNC`, `EXCLUDED_LOCAL`, `SYNCED_BOTH`, `ARCHIVED_SERVER_ONLY`, `SERVER_TRASHED`.
- [ ] Every `ManualOverride` enum: `NONE`, `FORCE_INCLUDE`, `FORCE_EXCLUDE`.
- [ ] `server_protection_lock = 1` is never set to 0 by any client sync operation.
- [ ] `PATCH /api/v1/media/device-status` sets only `is_deleted_on_device = 1` — never deletes the file from `E:\Memoir_SSD\storage\`.
- [ ] `POST /api/v1/sync/delta-check` request and response shapes match Sections 3.4 exactly.
- [ ] `POST /api/v1/upload/init` request shape matches Section 3.5 exactly (all 13 fields present).
- [ ] `PUT /api/v1/upload/chunk/{upload_session_id}` headers `X-Chunk-Index` and `X-Chunk-SHA256` match Section 3.6.
- [ ] `POST /api/v1/upload/complete/{upload_session_id}` response includes `server_protection_lock: true` per Section 3.7.
- [ ] Client ledger database filename is `memoir_client_ledger.db` (not `client_ledger.db`).
- [ ] Server database filename is `memoir.db` (not `vault.db`).

## Output

Produce a pass/fail table covering all 10 endpoints listed in `API_AND_SCHEMA_CONTRACTS.md` and all 7 SQLite tables (`users`, `devices`, `trusted_networks`, `media_assets`, `upload_sessions`, `local_asset_ledger`, `album_sync_rules`).
