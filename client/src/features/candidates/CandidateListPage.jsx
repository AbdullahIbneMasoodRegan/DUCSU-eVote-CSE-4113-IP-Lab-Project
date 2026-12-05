// M3 — /candidates : approved candidates grouped by post, with name search and
// post / panel / hall filters (FR-07). Controls stay mounted while results reload.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Avatar, Button, ButtonLink, Card, FormField, Loading, PageLayout } from '../../components/ui';
import { useFetch } from '../../components/ui/useFetch.js';
import { positionName } from './format.js';

export default function CandidateListPage() {
  const { t, i18n } = useTranslation('candidates');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [positionId, setPositionId] = useState('');
  const [panelId, setPanelId] = useState('');
  const [hall, setHall] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  const params = new URLSearchParams();
  if (debouncedQ) params.set('q', debouncedQ);
  if (positionId) params.set('positionId', positionId);
  if (panelId) params.set('panelId', panelId);
  if (hall) params.set('hall', hall);
  const qs = params.toString();

  const { data, error, loading, reload } = useFetch(`/candidates${qs ? `?${qs}` : ''}`);
  const { data: opts } = useFetch('/candidates/filters');

  const filtered = Boolean(q || positionId || panelId || hall);
  const clear = () => {
    setQ('');
    setDebouncedQ('');
    setPositionId('');
    setPanelId('');
    setHall('');
  };

  if (!data && loading) return <Loading label={t('common:loading', { defaultValue: 'Loading…' })} />;
  if (!data && error) {
    return (
      <Alert tone="error">
        <p>{t('loadError')}</p>
        <Button variant="secondary" className="mt-2" onClick={reload}>{t('retry')}</Button>
      </Alert>
    );
  }

  const groups = data ?? [];
  const total = groups.reduce((n, g) => n + g.candidates.length, 0);
  const positions = opts?.positions ?? groups.map((g) => g.position);

  return (
    <PageLayout
      title={t('list.title')}
      subtitle={t('list.intro')}
      actions={<ButtonLink to="/panels" variant="secondary">{t('list.panelsLink')}</ButtonLink>}
    >
      <form role="search" aria-label={t('search.title')} onSubmit={(e) => e.preventDefault()} className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FormField label={t('search.name')} as="input" type="search" value={q} placeholder={t('search.namePlaceholder')} onChange={(e) => setQ(e.target.value)} maxLength={80} />
        <FormField label={t('search.position')} as="select" value={positionId} onChange={(e) => setPositionId(e.target.value)}>
          <option value="">{t('search.allPositions')}</option>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>{p.displayOrder}. {positionName(p, i18n.language)}</option>
          ))}
        </FormField>
        <FormField label={t('search.panel')} as="select" value={panelId} onChange={(e) => setPanelId(e.target.value)}>
          <option value="">{t('search.allPanels')}</option>
          <option value="independent">{t('search.independentOnly')}</option>
          {(opts?.panels ?? []).map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </FormField>
        <FormField label={t('search.hall')} as="select" value={hall} onChange={(e) => setHall(e.target.value)}>
          <option value="">{t('search.allHalls')}</option>
          {(opts?.halls ?? []).map((h) => (
            <option key={h} value={h}>{h}</option>
          ))}
        </FormField>
      </form>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <p role="status" aria-live="polite" className="text-sm text-slate-700">
          {loading ? t('search.updating') : t('search.found', { count: total })}
        </p>
        {filtered && <Button variant="secondary" onClick={clear}>{t('search.clear')}</Button>}
      </div>
      {error && <Alert tone="error" className="mb-4">{t('loadError')}</Alert>}

      {total === 0 && !loading && (
        <Alert tone="info">{filtered ? t('search.noMatch') : t('list.noCandidates')}</Alert>
      )}

      <div className="space-y-6">
        {groups.filter((g) => !filtered || g.candidates.length > 0).map((g) => (
          <section key={g.position.id} aria-labelledby={`pos-${g.position.id}`}>
            <h2 id={`pos-${g.position.id}`} className="mb-2 text-lg font-bold text-slate-900">
              {g.position.displayOrder}. {positionName(g.position, i18n.language)}
            </h2>
            {g.candidates.length === 0 ? (
              <p className="text-sm text-slate-600">{t('list.noCandidates')}</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {g.candidates.map((c) => (
                  <li key={c.id}>
                    <Card as="div" className="h-full !p-3">
                      <Link to={`/candidates/${c.id}`} aria-label={t('list.viewProfile', { name: c.name })} className="flex items-center gap-3">
                        <Avatar src={c.photoUrl} name={c.name} size={56} />
                        <span className="min-w-0">
                          <span className="block break-words font-semibold text-brand-800 underline">{c.name}</span>
                          <span className="block text-sm text-slate-700">{c.panel ? c.panel.name : t('list.independent')}</span>
                          {c.hall && <span className="block text-xs text-slate-600">{c.hall}</span>}
                        </span>
                      </Link>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </PageLayout>
  );
}
