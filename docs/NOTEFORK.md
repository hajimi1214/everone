# 分笺 / Note Fork

**分笺** is a local three-way comparison for a narrow archival-note task, not a Tropy synchronization engine. Given one shared-base Tropy 1.17.3 export and two branch exports, it evaluates item metadata, tag arrays, complete photo-note arrays and complete per-location selection-note arrays. Equal values are retained; a one-sided edit is applied against an unchanged other side; conflicting edits require an explicit human choice. Deletion remains different from empty or null. A resolved proposed export and an auditable JSON report are separate downloads.

## Constrained identity

Tropy exports an @graph. Its exporter drops the database IDs for items, photos, selections and notes. Item templates and photo checksums identify formats/content, not native record identity. Rectangular selections have x, y, width, height and optional image adjustments; geometry is not a durable identity after edits. Notes serialize a ProseMirror document to HTML and optionally text/Markdown; photos retain local paths, dimensions and a checksum. The v1.17.3 importer creates records in a project rather than updating existing items by export ID.

The adapter accepts exactly one built-in-generic Item, one built-in-photo Photo, equal inline contexts and at most 24 unique, in-bounds, unrotated and unmirrored built-in-selection rectangles. All branches must match exactly on photo path, stored checksum, size, template, image adjustments and rectangle-position set. No images are downloaded, no input photo path is read, and the checksum algorithm or image bytes are not verified. Unchanged, uniquely located regions are addressed by their exact full-precision rectangle coordinates, **not entity ID**. The browser never claims to detect an exchange of content between identical unchanged locations. Each note array is one indivisible value; it never guesses individual note identity. A move/ambiguous mapping rejects.

Schema-invalid vocabularies, lists, transcriptions/OCR and custom templates reject instead of silently disappearing. A valid three-file input only establishes an assumed common base and locations; it cannot prove the history. The optional user-chosen preview is a local visual aid and is not cryptographically matched to the Tropy checksum.

## Native integration

The proposed JSON structure follows pinned v1.17.3 first-party export/import code, but **native Tropy import and re-export have not been run**. The official Windows launch path has no discovered fully isolated mode: it invokes system registration of the tropy: protocol outside the workspace. No launch or outside change was made. The downloaded JSON is therefore labelled an unverified candidate. Its import must create a new Tropy project and keep its source photo path accessible; it never writes back into an existing project.

Merged-report output includes the values needed to inspect changed fields, which may be private archival notes. Files stay local, have no automatic persistence or upload, and should be shared only after a human review. Source summaries omit absolute photo paths.

## Evidence

- [Tropy v1.17.3 release](https://github.com/tropy/tropy/releases/tag/v1.17.3) pins the stable format version; beta/newer versions are unverified.
- First-party [export selector](https://github.com/tropy/tropy/blob/v1.17.3/src/selectors/export.js), [export context/properties](https://github.com/tropy/tropy/blob/v1.17.3/src/common/export.js), and [import normalization/record conversion](https://github.com/tropy/tropy/blob/v1.17.3/src/common/import.js) substantiate the JSON and ID/import boundary.
- The [January 2025 maintainer reply](https://forums.tropy.org/t/can-multiple-people-have-access-to-the-same-material/2119/4) confirms shared-folder concurrent-edit failure. It supports exploring a report-first comparator, not safe synchronization, general project merging or team-efficiency claims.

51 focused tests exercise all 27 absent/A/B field triples, deletion and conflict resolution, deep-equality semantics, detached JSON, invalid metadata, source/image mismatch and the pinned export format. They are reducer and format-bound checks, **not an actual Tropy round-trip**, archival interpretation validation or collaboration study.
