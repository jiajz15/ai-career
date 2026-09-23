# @deepseek-ai/dsh-resume-optimizer

Creates immutable optimization tasks, auditable resume patches, and derived resume versions.

## Model Experience

- **Context:** Resume optimization after a candidate, base resume, and job snapshot are selected.
- **Behavior:** Models may propose structured patches, but service-side policy validates every fact and JD reference.
- **Safety:** Scores or prose cannot bypass confirmed-fact, risk, state, and version guards.

## Known Limitations and Deferred Work

- Patch proposals still require explicit user approval before they can be applied.
- File generation is handled by `@deepseek-ai/dsh-resume-render` after a resume version is applied.
