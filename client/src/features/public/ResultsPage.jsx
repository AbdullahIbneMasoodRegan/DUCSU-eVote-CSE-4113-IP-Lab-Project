// M3 — /results : public election results (FR-14). Real data from M2's GET /api/results, which the
// server only returns to the public after the Election Commission publishes (403 before that).
//   • one Recharts bar chart per post, winners highlighted (star + colour + table label)
//   • tie notes: open ties, and ties the Election Commission has resolved
//   • the ballots = receipts = voters-marked-as-voted consistency line
import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Loading, PageLayout, useFetch } from '../../components/ui';
import { formatDhakaTime } from '../../i18n/index.js';
import { positionName } from '../candidates/format.js';
import { tieState } from './tieState.js';

const ResultsChart = lazy(() => import('./ResultsChart.jsx'));

function PositionResult({ position, lang, t }) {
  const name = positionName(position, lang);
  const tie = tieState(position.candidates);
  const panelOf = (c) => (c.panelName === 'Independent' ? t('results.independent') : c.panelName);
  return (
    <Card as="article" aria-labelledby={`result-${position.positionId}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`result-${position.positionId}`} className="text-lg font-bold text-slate-900">
          {t('results.post', { order: position.displayOrder })} · {name}
        </h2>
        <span className="text-xs font-semibold text-slate-700">
          {t('results.seats', { count: position.maxSelections })}
        </span>
      </div>

      {position.candidates.length === 0 ? (
        <p className="mt-3 text-sm text-slate-700">{t('results.noCandidates')}</p>
      ) : (
        <>
          <div className="mt-3">
            <Suspense fallback={<Loading />}>
              <ResultsChart candidates={position.candidates} label={t('results.chartLabel', { post: name })} />
            </Suspense>
          </div>
          <div className="mt-3 overflow-x-auto" role="region" tabIndex={0} aria-label={t('results.tableCaption', { post: name })}>
            <table className="w-full min-w-[18rem] text-left text-sm">
              <caption className="sr-only">{t('results.tableCaption', { post: name })}</caption>
              <thead className="text-xs font-semibold text-slate-700">
                <tr>
                  <th scope="col" className="py-2 pr-3">{t('results.candidate')}</th>
                  <th scope="col" className="px-2 py-2">{t('results.panel')}</th>
                  <th scope="col" className="px-2 py-2 text-right">{t('results.votes')}</th>
                  <th scope="col" className="py-2 pl-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {position.candidates.map((c) => (
                  <tr key={c.candidateId} className={c.isWinner ? 'bg-brand-50' : undefined}>
                    <th scope="row" className="py-2 pr-3 font-medium text-slate-900">{c.name}</th>
                    <td className="px-2 py-2 text-slate-700">{panelOf(c)}</td>
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">{c.votes}</td>
                    <td className="py-2 pl-3">
                      {c.isWinner && <Badge tone="success">{t('results.winner')}</Badge>}
                      {c.tieFlag && <Badge tone="warning">{t('results.tieBadge')}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tie && (
        <Alert tone={tie === 'open' ? 'warning' : 'info'} className="mt-3">
          {tie === 'open' ? t('results.tieOpen') : t('results.tieResolved')}
        </Alert>
      )}
    </Card>
  );
}

export default function ResultsPage() {
  const { t, i18n } = useTranslation('public');
  const { data, error, loading, reload } = useFetch('/results');

  if (loading && !data && !error) return <Loading label={t('common:loading', { defaultValue: 'Loading…' })} />;

  if (error?.code === 'RESULTS_NOT_PUBLISHED') {
    return (
      <PageLayout title={t('results.title')} back={{ to: '/', label: t('home.title') }}>
        <Alert tone="info" title={t('results.notPublishedTitle')}>
          <p>{t('results.notPublishedBody')}</p>
          <p className="mt-2 flex flex-wrap gap-4">
            <Link to="/turnout" className="font-semibold text-brand-700 underline">{t('results.viewTurnout')}</Link>
            <Link to="/transparency" className="font-semibold text-brand-700 underline">{t('turnout.learnMore')}</Link>
          </p>
        </Alert>
      </PageLayout>
    );
  }
  if (error) {
    return (
      <Alert tone="error">
        <p>{t('results.loadError')}</p>
        <Button variant="secondary" className="mt-2" onClick={reload}>{t('results.retry')}</Button>
      </Alert>
    );
  }
  if (!data || !data.positions?.length) {
    return (
      <PageLayout title={t('results.title')} back={{ to: '/', label: t('home.title') }}>
        <Alert tone="info">{t('results.noResults')}</Alert>
      </PageLayout>
    );
  }

  const { election, consistency, positions } = data;
  return (
    <PageLayout
      title={t('results.title')}
      subtitle={election?.resultsPublishedAt ? t('results.published', { time: formatDhakaTime(election.resultsPublishedAt) }) : t('results.intro')}
      back={{ to: '/', label: t('home.title') }}
    >
      {consistency && (
        <Alert tone={consistency.isConsistent ? 'success' : 'error'} title={t('results.consistencyTitle')} className="mb-5">
          <p>
            {t('results.consistencyLine', {
              ballots: consistency.totalBallots,
              receipts: consistency.totalReceipts,
              voters: consistency.votersMarkedVoted,
            })}
          </p>
          <p className="mt-1 font-semibold">
            {consistency.isConsistent ? t('results.consistent') : t('results.inconsistent')}
          </p>
        </Alert>
      )}
      <div className="space-y-5">
        {positions.map((p) => (
          <PositionResult key={p.positionId} position={p} lang={i18n.language} t={t} />
        ))}
      </div>
      <p className="mt-6 text-sm">
        <Link to="/transparency" className="text-brand-700 underline">{t('turnout.learnMore')}</Link>
      </p>
    </PageLayout>
  );
}
