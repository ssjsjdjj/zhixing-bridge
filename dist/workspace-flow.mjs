import { buildDraft } from './engine.mjs';

const keys = ['name', 'studentId', 'phone', 'email', 'school', 'major', 'teamName'];
function candidates(analysis, key) {
  return JSON.stringify([...new Set((analysis?.fieldCandidates?.[key] || []).map((item) => item.value))].sort());
}

// A new analysis rebuilds attachments while retaining only the user's own field edits.
export function reconcileDraft(analysis, previous, previousAnalysis) {
  const edited = new Set([...(previous?.manualOverrides || []), ...(previous?.pendingConfirmations || [])]);
  const overrides = Object.fromEntries(keys.filter((key) => edited.has(key)).map((key) => [key, String(previous?.fields?.[key] ?? '')]));
  const draft = buildDraft(analysis, overrides);
  draft.pendingConfirmations = keys.filter((key) => edited.has(key) && (
    previous?.pendingConfirmations?.includes(key) || candidates(previousAnalysis, key) !== candidates(analysis, key)
  ));
  draft.manualOverrides = draft.manualOverrides.filter((key) => !draft.pendingConfirmations.includes(key));
  return draft;
}
