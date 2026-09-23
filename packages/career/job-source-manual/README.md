# Manual Job Source

Imports pasted or manually completed job descriptions. The configured Harness LLM
normalizes untrusted text before the durable Job Catalog accepts it.

## Model Experience

One structured extraction call uses up to the configured input byte limit and 6,144
output tokens. Invalid JSON is retried once. Job text is explicitly model-untrusted.

## Known Limitations and Deferred Work

The extractor does not infer missing company or title when neither the text nor user
metadata supports them.
