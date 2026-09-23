# @deepseek-ai/dsh-resume-render

Generates owner-scoped DOCX/PDF resume artifacts and tracks per-job application workspaces.

## Model Experience

- **Context:** File generation starts only from stored profile, job snapshot, base resume, and optional approved resume version data.
- **Behavior:** Models do not receive file-system access; callers receive artifact metadata and controlled downloads.
- **Safety:** Owner checks, safe filenames, immutable bindings, versioning, and explicit workspace transitions apply to every artifact.

## Known Limitations and Deferred Work

- PDF generation needs a local Unicode font. Set `CAREER_PDF_FONT_PATH` when the operating system does not provide a supported CJK font.
- Automated application submission remains out of scope; the workspace returns users to the original job for manual submission.
