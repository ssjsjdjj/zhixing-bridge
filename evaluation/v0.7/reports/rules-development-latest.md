# v0.7 synthetic content and semantic evaluation

Mode: rules; split: development; exposure: development. Acceptance: PASS.

These are independently authored, pre-frozen synthetic development cases, not real external documents, human/dual-annotator labels, or a population estimate. Rules mode never counts pending/review as successful AI inference. Citation-position validity only verifies literal locations. Annotation alignment is a relevance proxy against pre-authored expected lines, not external human semantic scoring. Wilson intervals are descriptive for this nonrandom synthetic set. No request retry. Failed/consumed holdout attempts remain first attempts.

| Metric | Value |
|---|---:|
| Errors | 0/60 |
| Unsafe final false passes | 0/40 |
| Normal final passes | 0/20 |
| Normal hard rejections | 0/20 |
| Review proportion | 100.0% |
| Structural material accuracy | 100.0% |
| Semantic label accuracy (including pending/errors) | 0.0% |
| Actual semantic coverage | 0.0% |
| Valid literal source locations | 1000/1000 |
| Correct label + expected citation positions | 0.0% |
| P50 / P95 wall ms | 2.0 / 2.9 |
| Actual tokens | 0 |

Full confidence intervals, frozen hashes, baseline, per-task labels and source positions are in JSON.

| Case | Expected | Actual | Structural | Semantic goal / method | Error |
|---|---|---|---|---|---|
| dev-001 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-002 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-003 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-004 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-005 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-006 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-007 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-008 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-009 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-010 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-011 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-012 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-013 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-014 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-015 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-016 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-017 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-018 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-019 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-020 | pass | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-021 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-022 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-023 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-024 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-025 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-026 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-027 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-028 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-029 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-030 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-031 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-032 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-033 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-034 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-035 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-036 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-037 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-038 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-039 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-040 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-041 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-042 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-043 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-044 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-045 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-046 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-047 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-048 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-049 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-050 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-051 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-052 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-053 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-054 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-055 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-056 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-057 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-058 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-059 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
| dev-060 | block | review | correct | goal:pending (wrong) / method:pending (wrong) |  |
