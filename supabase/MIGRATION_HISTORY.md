# Supabase Migration History Reconciliation

Snapshot date: 2026-12-14

Repository migration filenames match the version and name pairs in
`supabase/migrations/`.

| Migration                                                  | State                                    |
| ---------------------------------------------------------- | ---------------------------------------- |
| `20260528094250_mvp_schema_guest_identity.sql`             | Applied                                  |
| `20260528094847_task9_advisor_fixes.sql`                   | Applied                                  |
| `20260529140202_room_lifecycle_saved_rooms.sql`            | Applied                                  |
| `20260529140307_room_lifecycle_saved_by_indexes.sql`       | Applied                                  |
| `20260612132118_account_identity_owner_authority.sql`      | Applied                                  |
| `20260612132354_account_guest_migration_fk_indexes.sql`    | Applied                                  |
| `20260613153741_r2_media_library.sql`                      | Applied                                  |
| `20260613153949_r2_media_library_advisor_fixes.sql`        | Applied                                  |
| `20260614083934_media_library_folders_posters_live.sql`    | Applied                                  |
| `20260614090210_media_folder_policy_consolidation.sql`     | Applied                                  |
| `20260614093956_media_library_management_refinement.sql`   | Applied                                  |
| `20260614103125_media_multipart_upload_progress.sql`       | Applied                                  |
| `20260617070756_cloudconvert_processing_pipeline.sql`      | Applied                                  |
| `20260617164154_cloudconvert_credit_efficiency.sql`        | Applied                                  |
| `20260709080604_uploaded_catalogue_authorization.sql`      | Applied                                  |
| `20260709092938_room_media_sessions.sql`                   | Applied                                  |
| `20260714153348_task009_database_integrity_indexes.sql`    | Applied                                  |
| `20260715092501_media_upload_completion_idempotency.sql`   | Applied                                  |
| `20260716064635_recommendation_durable_store.sql`          | Applied                                  |
| `20260908110656_room_kind_legacy_foundation.sql`           | Applied                                  |
| `20260908110657_personal_room_creation_and_access.sql`     | Applied                                  |
| `20260908124308_recommendation_learning_policy.sql`        | Applied                                  |
| `20260908131607_shared_room_membership_and_consent.sql`    | Applied                                  |
| `20260909073834_room_kind_audit_corrections.sql`           | Applied                                  |
| `20260909080558_themed_room_direction.sql`                 | Applied                                  |
| `20260909085012_temporary_room_lifecycle.sql`              | Applied                                  |
| `20260909102917_persistent_room_retirement.sql`            | Applied                                  |
| `20260909150143_personal_discover_feedback.sql`            | Applied                                  |
| `20260911055006_personal_music_catalogue.sql`              | Applied                                  |
| `20260911085543_recommendation_delivery_lease.sql`         | Applied                                  |
| `20260911093623_catalogue_country_admission.sql`           | Applied                                  |
| `20260911100302_catalogue_claim_reference_batch.sql`       | Applied                                  |
| `20260911123216_owned_themed_choice_learning.sql`          | Applied                                  |
| `20260911123235_listening_permission_history.sql`          | Applied                                  |
| `20260911123251_listener_receipts.sql`                     | Applied                                  |
| `20260911163824_recording_identity_foundation.sql`         | Applied                                  |
| `20260911163857_musicbrainz_reference_review.sql`          | Applied                                  |
| `20260911163915_durable_shadow_enrichment.sql`             | Applied                                  |
| `20260911170825_shadow_admission_performance.sql`          | Applied                                  |
| `20260911184812_shadow_favourites_priority.sql`            | Applied                                  |
| `20260911184825_shadow_tag_diagnostics.sql`                | Applied                                  |
| `20260915100111_catalogue_maintenance_scheduling.sql`      | Applied                                  |
| `20260916000001_room_media_sessions_cascade_delete.sql`    | Verify / apply in prod SQL Editor        |

> Note: `20260916000001_room_media_sessions_cascade_delete.sql` adds `ON DELETE CASCADE` on `room_media_sessions.media_asset_id`. Confirm it is applied on `qzmivwhzotuleivzphhm` (the app and `scripts/delete-media-assets.mjs` also explicitly delete `room_media_sessions` rows before deleting `media_assets` so asset deletion remains safe either way).

## Reconciled Idempotency Guard

The live database contains:

```sql
create unique index media_assets_owner_source_object_unique_idx
  on public.media_assets (owner_user_id, source_object_key)
  where source_object_key is not null;
```

That definition is equivalent to the guard in
`20260715092501_media_upload_completion_idempotency.sql`. On 2026-07-15, the
same idempotent SQL was applied through the supported migration path. It made no
schema change and registered the previously missing history row.

## TASK-009 Advisor Result

The TASK-009 migration was applied on 2026-07-14 and the three missing
foreign-key index findings no longer appear. The remaining performance notices
are informational unused-index findings and need production traffic before any
removal decision.

Security advisors still report two intentional service-role-only tables with
RLS enabled and no client policies, plus leaked-password protection disabled.
The tables deny `anon` and `authenticated`; password authentication is not an
active product path while Google remains the only account provider.

## Recovery Rule

The three TASK-009 indexes are additive and can be rolled back with
`drop index concurrently if exists public.<index_name>` in a separately
reviewed recovery migration. Do not edit an already-applied migration file.
