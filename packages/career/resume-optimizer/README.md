# @deepseek-ai/dsh-resume-optimizer

Creates immutable optimization tasks, auditable resume patches, and derived resume versions.

## Model Experience

- **Context:** Resume optimization after a candidate, base resume, and job snapshot are selected.
- **Behavior:** Models may propose structured patches, but service-side policy validates every fact and JD reference.
- **Safety:** Scores or prose cannot bypass confirmed-fact, risk, state, and version guards.

## Known Limitations and Deferred Work

- Patch proposals still require explicit user approval before they can be applied.
- File generation is handled by `@deepseek-ai/dsh-resume-render` after a resume version is applied.

## Review workflow

`previewTask` derives the document from the base and approved/applied patches without writing a version. Pending and rejected suggestions do not change the preview. Only one change targeting a given existing paragraph may be approved at a time.

`resetPatch` restores an approval or rejection to pending. For an exported task it reopens the task, keeping other applied patches approved and all previously exported versions immutable. Editing requires pending status. `saveDraft` saves the task revision; individual review/edit operations are also durable immediately.

`applyTask` requires every suggestion to be reviewed. If all are rejected it creates an unchanged base-derived version; otherwise only approved changes are included. Each export after reopening creates a distinct version.
