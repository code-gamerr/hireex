# Legacy company seed import

`scripts/import_companies_seed.py` and the `core` schema are retained for
historical source installations. They are not bundled in the current Hireex
wheel or Lite image and do not populate the current employer browser.

The original data source, [Israeli Tech Map](https://github.com/mluggy/techmap)
by Michael Lugassy, identifies its database license as **ODbL 1.0**, not MIT.
See its [license notice at the reviewed revision](https://github.com/mluggy/techmap/blob/ed4e82ef1b0f7d8d5d94c74a112fe92c650368ed/LICENSE.txt)
and the [full ODbL text](https://opendatacommons.org/licenses/odbl/1-0/).
Keep database attribution and applicable sharing conditions separate from
the application license. A directory entry does not establish permission
to collect or redistribute a linked site's job descriptions.

The importer expects explicit JSON booleans for `isActive` and, when
present, `isMultinational`. Strings such as `"false"`, null values and a
missing activity flag are rejected.
This intentionally replaces the legacy default of treating a missing flag as
active, even though upstream permits omitted flags. Such records need an
explicit source status before this importer will update them.
Rejected records leave the prior stored row unchanged. Activity identifies
the source's company status; it does not prove current hiring.

Each company filename must contain 1 to 16 ASCII digits, and its JSON object
must have a nonblank string name. Duplicate JSON keys, nonfinite numbers and
unreadable UTF-8 are rejected. These checks cover import identity and status;
they do not validate the full upstream schema or verify website contents.

Use `--mark-removed` only with an intentionally complete source snapshot and
a compatible backup. It marks absent rows inactive without deleting their
history; absence does not prove company closure. A file that cannot be read
or fails these checks suppresses that marking step. This guard cannot detect
a syntactically valid but incomplete selection of files. Valid records may
already have committed in earlier batches, so inspect the import receipt
before retrying. No dataset is shipped or imported by this documentation.
