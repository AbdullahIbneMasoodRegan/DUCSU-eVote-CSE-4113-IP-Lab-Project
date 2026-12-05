// M3 — the panel creator writes a short stance per issue (FR-07 comparison). PUT /panels/:id/issues.
import { useState } from 'react';
import { Alert, Button, FormField } from '../../components/ui';
import { useFetch } from '../../components/ui/useFetch.js';
import { api } from '../../app/api.js';
import { errorMessage } from './format.js';

export default function PanelIssuesEditor({ t, panel, onSaved }) {
  const { data: meta } = useFetch('/panels/issue-keys');
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  if (!meta) return null;

  const saved = Object.fromEntries((panel.issues ?? []).map((i) => [i.issueKey, i.stance]));
  const value = (k) => draft[k] ?? saved[k] ?? '';

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const issues = meta.issueKeys
      .map((k) => ({ issueKey: k, stance: value(k).trim() }))
      .filter((i) => i.stance);
    try {
      await api.put(`/panels/${panel.id}/issues`, { issues });
      setDraft({});
      setNotice(t('issuesEditor.saved'));
      await onSaved?.();
    } catch (err) {
      setError(errorMessage(t, 'panelManager.errors', err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3" aria-labelledby="issues-editor-h">
      <h3 id="issues-editor-h" className="font-semibold text-slate-900">{t('issuesEditor.heading')}</h3>
      <p className="text-sm text-slate-700">{t('issuesEditor.hint')}</p>
      {meta.issueKeys.map((k) => (
        <FormField
          key={k}
          label={t(`issues.${k}`)}
          as="textarea"
          rows={2}
          maxLength={meta.stanceMax}
          hint={t('issuesEditor.maxHint', { max: meta.stanceMax })}
          value={value(k)}
          onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
        />
      ))}
      {notice && <Alert tone="success">{notice}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" loading={busy}>{t('issuesEditor.save')}</Button>
    </form>
  );
}
