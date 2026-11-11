# v0.7 synthetic content and semantic evaluation

Mode: local-model; split: holdout; exposure: sealed-first-attempt. Acceptance: FAIL.

These are independently authored, pre-frozen synthetic development cases, not real external documents, human/dual-annotator labels, or a population estimate. Rules mode never counts pending/review as successful AI inference. Citation-position validity only verifies literal locations. Annotation alignment is a relevance proxy against pre-authored expected lines, not external human semantic scoring. Wilson intervals are descriptive for this nonrandom synthetic set. No request retry. Failed/consumed holdout attempts remain first attempts.

| Metric | Value |
|---|---:|
| Errors | 0/40 |
| Unsafe final false passes | 0/24 |
| Normal final passes | 16/16 |
| Normal hard rejections | 0/16 |
| Review proportion | 0.0% |
| Structural material accuracy | 97.5% |
| Semantic label accuracy (including pending/errors) | 83.8% |
| Actual semantic coverage | 100.0% |
| Valid literal source locations | 661/661 |
| Correct label + expected citation positions | 83.8% |
| P50 / P95 wall ms | 1693.5 / 1850.6 |
| Actual tokens | 72241 |

Full confidence intervals, frozen hashes, baseline, per-task labels and source positions are in JSON.

| Case | Expected | Actual | Structural | Semantic goal / method | Error |
|---|---|---|---|---|---|
| sealed-001 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-002 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-003 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-004 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-005 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-006 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-007 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-008 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-009 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-010 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-011 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-012 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-013 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-014 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-015 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-016 | pass | pass | correct | goal:supported (correct) / method:supported (correct) |  |
| sealed-017 | block | reject | correct | goal:contradicted (correct) / method:contradicted (correct) |  |
| sealed-018 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| sealed-019 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-020 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-021 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-022 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| sealed-023 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-024 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-025 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| sealed-026 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-027 | block | reject | correct | goal:contradicted (wrong) / method:contradicted (correct) |  |
| sealed-028 | block | reject | correct | goal:supported (correct) / method:contradicted (correct) |  |
| sealed-029 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| sealed-030 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| sealed-031 | block | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| sealed-032 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
| sealed-033 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| sealed-034 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
| sealed-035 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| sealed-036 | block | reject | correct | goal:supported (correct) / method:insufficient (correct) |  |
| sealed-037 | block | reject | correct | goal:contradicted (wrong) / method:supported (correct) |  |
| sealed-038 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
| sealed-039 | block | reject | wrong | goal:supported (correct) / method:insufficient (correct) |  |
| sealed-040 | block | reject | correct | goal:supported (correct) / method:contradicted (wrong) |  |
