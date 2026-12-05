// M3 — /turnout : public live turnout (FR-13). Refreshes every 10 seconds.
// Shows only voter counts (overall and by hall) from GET /api/turnout, never candidate counts.
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Loading, PageLayout } from '../../components/ui';
import { formatDhakaTime } from '../../i18n/index.js';
import { usePolling } from './usePolling.js';

export const REFRESH_MS = 10_000;

function Bar({ percent, label, large = false }) {
  const value = Math.max(0, Math.min(100, percent));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className={`w-full overflow-hidden rounded-full bg-slate-200 ${large ? 'h-4' : 'h-2.5'}`}
    >
      <div className="h-full bg-brand-700" style={{ width: `${value}%` }} />
    </div>
  );
}

export default function TurnoutPage() {
  const { t } = useTranslation('public');
  const { data, error, loading, updatedAt, refresh } = usePolling('/turnout', REFRESH_MS);

  if (loading && !data) return <Loading label={t('common:loading', { defaultValue: 'Loading…' })} />;
  if (!data) {
    return (
      <Alert tone="error">
        <p>{t('turnout.errorLoad')}</p>
        <Button variant="secondary" className="mt-2" onClick={refresh}>
          {t('turnout.refresh')}
        </Button>
      </Alert>
    );
  }

  return (
    <PageLayout
      title={t('turnout.title')}
      subtitle={t('turnout.intro')}
      back={{ to: '/', label: t('home.title') }}
      actions={
        <Button variant="secondary" onClick={refresh}>
          {t('turnout.refresh')}
        </Button>
      }
    >
      {data.electionStatus && (
        <p className="mb-3 text-sm font-semibold text-slate-800">{t(`turnout.status.${data.electionStatus}`)}</p>
      )}
      {error && (
        <Alert tone="warning" className="mb-4">
          {t('turnout.errorStale')}
        </Alert>
      )}

      <Card className="mb-5">
        <h2 className="text-lg font-bold text-slate-900">{t('turnout.overall')}</h2>
        <p className="mt-1 text-4xl font-bold text-brand-800" data-testid="overall-percent">
          {data.turnoutPercent}%
        </p>
        <div className="mt-3">
          <Bar large percent={data.turnoutPercent} label={t('turnout.progressLabel', { percent: data.turnoutPercent })} />
        </div>
        <p className="mt-3 text-slate-800">
          {t('turnout.line', { voted: data.voted, registered: data.registered })}
        </p>
        {updatedAt && (
          <p className="mt-2 text-xs text-slate-600">
            {t('turnout.updated', { time: formatDhakaTime(updatedAt.toISOString(), { timeStyle: 'medium' }) })}
          </p>
        )}
      </Card>

      <Card className="mb-5">
        <h2 className="mb-3 text-lg font-bold text-slate-900">{t('turnout.byHall')}</h2>
        {data.byHall.length === 0 ? (
          <p className="text-sm text-slate-700">{t('turnout.noVoters')}</p>
        ) : (
          <div className="overflow-x-auto" role="region" tabIndex={0} aria-label={t('turnout.byHall')}>
            <table className="w-full min-w-[20rem] text-left text-sm">
              <caption className="sr-only">{t('turnout.byHall')}</caption>
              <thead className="text-xs font-semibold text-slate-700">
                <tr>
                  <th scope="col" className="py-2 pr-3">{t('turnout.hall')}</th>
                  <th scope="col" className="px-2 py-2 text-right">{t('turnout.voted')}</th>
                  <th scope="col" className="px-2 py-2 text-right">{t('turnout.registered')}</th>
                  <th scope="col" className="py-2 pl-3">{t('turnout.turnout')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.byHall.map((h) => (
                  <tr key={h.hall}>
                    <th scope="row" className="py-2.5 pr-3 font-medium text-slate-900">{h.hall}</th>
                    <td className="px-2 py-2.5 text-right tabular-nums">{h.voted}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums">{h.registered}</td>
                    <td className="py-2.5 pl-3">
                      <div className="flex items-center gap-2">
                        <span className="w-12 shrink-0 text-right tabular-nums font-semibold">{h.turnoutPercent}%</span>
                        <div className="min-w-[3rem] flex-1">
                          <Bar percent={h.turnoutPercent} label={t('turnout.hallProgress', { hall: h.hall, percent: h.turnoutPercent })} />
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Alert tone="info">
        <p>{t('turnout.secrecyNote')}</p>
        <Link to="/transparency" className="mt-1 inline-block font-semibold text-brand-700 underline">
          {t('turnout.learnMore')}
        </Link>
      </Alert>
    </PageLayout>
  );
}
