// M3 — /panels/compare?a=&b= : two panels side by side, issue by issue (FR-07).
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, FormField, Loading, PageLayout } from '../../components/ui';
import { useFetch } from '../../components/ui/useFetch.js';

export function PanelComparePage() {
  const { t } = useTranslation('candidates');
  const [params, setParams] = useSearchParams();
  const a = params.get('a') ?? '';
  const b = params.get('b') ?? '';
  const { data: panels, error: listError, loading, reload } = useFetch('/panels');
  const ready = a && b && a !== b;
  const { data: cmp, error: cmpError, loading: cmpLoading } = useFetch(
    ready ? `/panels/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}` : null,
  );

  function pick(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  if (loading && !panels) return <Loading label={t('common:loading', { defaultValue: 'Loading…' })} />;
  if (listError) {
    return (
      <Alert tone="error">
        <p>{t('compare.loadError')}</p>
        <Button variant="secondary" className="mt-2" onClick={reload}>{t('retry')}</Button>
      </Alert>
    );
  }

  const select = (key, label, value) => (
    <FormField label={label} as="select" value={value} onChange={(e) => pick(key, e.target.value)}>
      <option value="">{t('compare.choose')}</option>
      {panels.map((p) => (
        <option key={p.id} value={p.id}>{p.name}</option>
      ))}
    </FormField>
  );

  let body = null;
  if (panels.length < 2) body = <Alert tone="info">{t('compare.tooFew')}</Alert>;
  else if (a && b && a === b) body = <Alert tone="warning">{t('compare.same')}</Alert>;
  else if (!ready) body = <p className="text-sm text-slate-700">{t('compare.pick')}</p>;
  else if (cmpLoading && !cmp) body = <Loading label={t('common:loading', { defaultValue: 'Loading…' })} />;
  else if (cmpError) {
    body = <Alert tone="error">{cmpError.status === 404 ? t('compare.notFound') : t('compare.loadError')}</Alert>;
  } else if (cmp) {
    const [pa, pb] = cmp.panels;
    body =
      cmp.issues.length === 0 ? (
        <Alert tone="info">{t('compare.noIssues')}</Alert>
      ) : (
        <Card>
          <div className="overflow-x-auto" role="region" tabIndex={0} aria-label={t('compare.title')}>
            <table className="w-full min-w-[28rem] text-left text-sm">
              <caption className="sr-only">{t('compare.title')}</caption>
              <thead>
                <tr className="text-slate-800">
                  <th scope="col" className="py-2 pr-3">{t('compare.issue')}</th>
                  <th scope="col" className="px-2 py-2"><Link className="text-brand-700 underline" to={`/panels/${pa.id}`}>{pa.name}</Link></th>
                  <th scope="col" className="px-2 py-2"><Link className="text-brand-700 underline" to={`/panels/${pb.id}`}>{pb.name}</Link></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 align-top">
                {cmp.issues.map((i) => (
                  <tr key={i.issueKey}>
                    <th scope="row" className="py-3 pr-3 font-semibold text-slate-900">{t(`issues.${i.issueKey}`)}</th>
                    {[i.stanceA, i.stanceB].map((s, n) => (
                      <td key={n} className="whitespace-pre-line break-words px-2 py-3 text-slate-800">
                        {s || <span className="text-slate-600">{t('compare.noStance')}</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      );
  }

  return (
    <PageLayout title={t('compare.title')} subtitle={t('compare.intro')} back={{ to: '/panels', label: t('panels.back') }}>
      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        {select('a', t('compare.panelA'), a)}
        {select('b', t('compare.panelB'), b)}
      </div>
      {body}
    </PageLayout>
  );
}

export default PanelComparePage;
