# Public URL Job Source

Fetches public static job pages without credentials, cookies, browser automation, or
script execution. Every initial and redirected target is DNS-resolved and rejected if
any result is local, private, link-local, metadata-like, reserved, or non-routable.

## Model Experience

This package does not call a model directly. Bounded extracted text is passed to the
manual source normalizer, which owns the structured model request.

## Known Limitations and Deferred Work

JavaScript-only pages, authenticated job boards, CAPTCHAs, and anti-bot bypasses are
intentionally unsupported. The user must paste the JD when static text is unavailable.
