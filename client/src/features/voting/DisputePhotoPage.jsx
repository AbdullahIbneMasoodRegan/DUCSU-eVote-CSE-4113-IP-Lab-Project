// M4 — EC dispute photo viewer (FR-19, NFR-06).
// Shows one voter's verification photo to the Election Commission only; every view is audited
// on the server (PHOTO_VIEWED), and photos are automatically deleted after the dispute period.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, ButtonLink, Card, Loading, PageLayout } from '../../components/ui';

export default function DisputePhotoPage() {
  const { t } = useTranslation('voting');
  const { voterId } = useParams();
  const validId = /^\d+$/.test(voterId ?? '') && Number(voterId) > 0;

  const [photoUrl, setPhotoUrl] = useState(null);
  const [errorCode, setErrorCode] = useState(validId ? null : 'INVALID_VOTER');
  const [loading, setLoading] = useState(validId);

  useEffect(() => {
    if (!validId) {
      setLoading(false);
      setErrorCode('INVALID_VOTER');
      return undefined;
    }

    const ac = new AbortController();
    let objectUrl = null;
    setLoading(true);
    setErrorCode(null);
    setPhotoUrl(null);

    fetch(`/api/admin/photos/${voterId}`, {
      method: 'GET',
      credentials: 'same-origin',
      signal: ac.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          let code = `HTTP_${res.status}`;
          try {
            const json = await res.json();
            if (json?.error?.code) code = json.error.code;
          } catch {
            /* ignore non-JSON error body */
          }
          if (!ac.signal.aborted) setErrorCode(code);
          return;
        }
        const blob = await res.blob();
        if (ac.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setPhotoUrl(objectUrl);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError' && !ac.signal.aborted) {
          setErrorCode('NETWORK_ERROR');
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });

    return () => {
      ac.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [voterId, validId]);

  return (
    <PageLayout
      title={t('dispute.title')}
      subtitle={validId ? t('dispute.voterLabel', { id: voterId }) : undefined}
      back={{ to: '/admin', label: t('dispute.backAdmin') }}
    >
      <div className="space-y-4">
        <Alert tone="warning">{t('dispute.auditNotice')}</Alert>

        {loading && <Loading label={t('dispute.loading')} />}

        {!loading && errorCode && (
          <Alert tone={errorCode === 'PHOTO_NOT_FOUND' ? 'info' : 'error'}>
            {errorCode === 'PHOTO_NOT_FOUND'
              ? t('dispute.notFound')
              : errorCode === 'INVALID_VOTER'
                ? t('dispute.invalidVoter')
                : t('dispute.loadError')}
          </Alert>
        )}

        {!loading && photoUrl && (
          <Card className="space-y-3">
            <img
              src={photoUrl}
              alt={t('dispute.photoAlt', { id: voterId })}
              className="w-full max-w-sm rounded-lg border border-slate-300"
            />
            <p className="text-sm text-slate-700">{t('dispute.privacyNote')}</p>
          </Card>
        )}

        <div>
          <ButtonLink to="/admin" variant="secondary">
            {t('dispute.backAdmin')}
          </ButtonLink>
        </div>
      </div>
    </PageLayout>
  );
}
