# @deepseek-ai/dsh-job-matching

Persists job preferences and resume-customization targets, and produces deterministic,
explainable job reports from confirmed candidate facts and immutable job inputs.

## Model experience

The service never lets generated prose determine a score. Hard filters and weighted rules
produce the recommendation, evidence, gaps, missing information, and uncertainties.

## Limitations

Salary and experience parsing intentionally supports common numeric JD forms only. Missing
or ambiguous values are reported instead of guessed. P0 uses no embeddings.
