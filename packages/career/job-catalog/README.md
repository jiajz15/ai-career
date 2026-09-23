# Job Catalog

Owner-scoped durable job postings with content-hash deduplication, source tracking,
status transitions, and immutable job snapshots.

## Model Experience

This package does not call a model or add prompt tokens. Consumers receive normalized,
bounded job records and snapshots.

## Known Limitations and Deferred Work

Cross-source fuzzy identity and automatic expiry detection are deferred until Phase 5/P1.
