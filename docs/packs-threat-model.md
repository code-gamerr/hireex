# Pack threat model

Packs are public files with an Ed25519 signature. Treat the file as untrusted
until its structure and signature have been checked. Treat its publisher as
unknown until you have verified the key separately.

| Threat | Control | Regression test |
| --- | --- | --- |
| A field carries data expected by another subsystem, such as a prompt, shell fragment or private notes. | The wire models in `domain/packs/format.py` define the fields and bound types and text. The same models are used on export and import. Imported entries are source settings for registered adapters, not prompts or commands. | `test_pack_rejects_private_or_unknown_fields_before_writes`, `test_pack_exports_only_public_fields_and_keeps_local_key_private` |
| A board pointer directs Hireex to an arbitrary host. | A board slug must match an available adapter. A job pointer must match an approved adapter host and path. The adapter builds its request and normal source handling enforces refusal, robots and delay policies. CLI file previews are local. Web previews send the signed company file to your Hireex server. | `test_pack_counts_unhandled_host_without_adding_it`, `test_pack_jobs_observe_adapter_delay_and_never_request_foreign_host`, `test_pack_modules_do_not_import_http_clients`, `test_pack_round_trip_reaches_shipped_discovery` |
| A changed file, mismatched key or publisher impersonation causes an unexpected import. | Check the key fingerprint and signature before preview or import. Confirm the expected key ID for a write. Verify the first fingerprint through a separate trusted channel. | `test_pack_import_rejects_a_one_byte_change_without_writes`, `test_pack_confirm_requires_the_verified_publishers_key` |
| A truncated, duplicate-field or malformed file causes a partial import. | Bound the file before parsing and validate the whole document and signature before starting the settings transaction. | `test_pack_rejects_private_or_unknown_fields_before_writes`, `test_pack_stops_on_truncation_without_partial_writes` |
| Publishing discloses the list of boards and the publisher's focus. | Review the scope, date, public key, selected boards and any job pointers and listing metadata before distributing a pack. | `test_pack_exports_only_public_fields_and_keeps_local_key_private`, `test_pack_job_export_excludes_origin_text_and_contacts` |
| Downloading reveals which lists interest a subscriber. | Index and pack hosts see the requesting IP address and files requested from them. Subscriptions are experimental and off by default. The first import requires publisher confirmation. | `test_unused_pack_feature_adds_no_discovery_request`, `test_subscription_is_inactive_by_default_and_requires_manual_confirmation`, `test_snapshot_downloads_only_selected_region` |

## Publisher keys

Record a trusted fingerprint before accepting the first pack. Use the same
publisher key for subsequent exports. The signature links the new file to the
same key while the fingerprint stays constant.

If the publisher rotates the key, verify the new fingerprint through the
same trusted channel and confirm it explicitly before importing again. If a
key is lost or compromised, stop confirming that key, announce its revocation
through the trusted channel and distribute a newly signed snapshot from a new
key. A previously downloaded file will still pass its old signature check, so
revocation depends on subscribers rejecting the old fingerprint.

## Removing an entry

The publisher exports a fresh signed pack without the entry and replaces
the published file. For subscriptions, update the pack's date, size and
hash in the index and sign the index again.

On the next verified update, the subscription removes boards it manages
that are absent from all selected packs. Remove manually added boards in
**Settings → Sources**. If all selected packs omit a job pointer, the
subscription stops checking it. The posting already read from its origin
stays in the workspace. If verification fails, previous imports stay in place.
