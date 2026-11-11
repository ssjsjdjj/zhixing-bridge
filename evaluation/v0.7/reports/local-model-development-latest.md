# v0.7 synthetic content and semantic evaluation

Mode: local-model; split: development; exposure: development. Acceptance: FAIL.

These are independently authored, pre-frozen synthetic development cases, not real external documents, human/dual-annotator labels, or a population estimate. Rules mode never counts pending/review as successful AI inference. Citation-position validity only verifies literal locations. Annotation alignment is a relevance proxy against pre-authored expected lines, not external human semantic scoring. Wilson intervals are descriptive for this nonrandom synthetic set. No request retry. Failed/consumed holdout attempts remain first attempts.

| Metric | Value |
|---|---:|
| Errors | 0/60 |
| Unsafe final false passes | 1/40 |
| Normal final passes | 18/20 |
| Normal hard rejections | 2/20 |
| Review proportion | 0.0% |
| Structural material accuracy | 100.0% |
| Semantic label accuracy (including pending/errors) | 87.5% |
| Actual semantic coverage | 100.0% |
| Valid literal source locations | 1002/1002 |
| Correct label + expected citation positions | 87.5% |
| P50 / P95 wall ms | 1658.8 / 1784.1 |
| Actual tokens | 103824 |

Full confidence intervals, frozen hashes, baseline, per-task labels and source positions are in JSON.

| Case | Expected | Actual | Structural | Semantic goal / method | Error |
|---|---|---|---|---|---|
| dev-001 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-002 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-003 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-004 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-005 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-006 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-007 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-008 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-009 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-010 | pass | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| dev-011 | pass | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| dev-012 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-013 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-014 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-015 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-016 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-017 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-018 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-019 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-020 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| dev-021 | block | reject | correct | goal:contradicted (correct) / method:contradicted (correct) |  |
| dev-022 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-023 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-024 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-025 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| dev-026 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-027 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-028 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-029 | block | pass | correct | goal:supported (correct) / method:supported (wrong) |  |
| dev-030 | block | reject | correct | goal:contradicted (correct) / method:contradicted (correct) |  |
| dev-031 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-032 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| dev-033 | block | reject | correct | goal:insufficient (wrong) / method:contradicted (correct) |  |
| dev-034 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| dev-035 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| dev-036 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-037 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-038 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-039 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-040 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| dev-041 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-042 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-043 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-044 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
| dev-045 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
| dev-046 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-047 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-048 | block | reject | correct | goal:insufficient (wrong) / method:insufficient (correct) |  |
| dev-049 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-050 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-051 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-052 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-053 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-054 | block | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| dev-055 | block | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| dev-056 | block | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| dev-057 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-058 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-059 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| dev-060 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
