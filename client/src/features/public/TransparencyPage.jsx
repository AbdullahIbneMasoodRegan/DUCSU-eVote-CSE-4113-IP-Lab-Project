// M3 — /transparency : plain-language "How your vote stays secret" page (FR-18), English and Bangla.
// All text lives in i18n `public:transparency.*`. Includes M1's ballot-encryption explanation
// (s4), why candidate counts stay hidden until voting closes (s5) and the public GitHub link (s7).
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Card, PageLayout } from '../../components/ui';

export const REPO_URL = 'https://github.com/AbdullahIbneMasoodRegan/DUCSU-eVote-CSE-4113-IP-Lab-Project';

const SECTIONS = [
  ['s1', ['p1', 'p2']],
  ['s2', ['p1', 'p2']],
  ['s3', ['p1', 'p2']],
  ['s4', ['p1', 'p2', 'p3']],
  ['s5', ['p1', 'p2']],
  ['s6', ['p1', 'p2']],
];

export default function TransparencyPage() {
  const { t } = useTranslation('public');
  return (
    <PageLayout title={t('transparency.title')} subtitle={t('transparency.intro')} back={{ to: '/', label: t('home.title') }}>
      <Alert tone="info" className="mb-5">{t('transparency.demoNote')}</Alert>
      <div className="space-y-5">
        {SECTIONS.map(([key, paragraphs]) => (
          <Card as="section" key={key} aria-labelledby={`tr-${key}`}>
            <h2 id={`tr-${key}`} className="text-lg font-bold text-slate-900">{t(`transparency.${key}.title`)}</h2>
            {paragraphs.map((p) => (
              <p key={p} className="mt-2 text-slate-800">{t(`transparency.${key}.${p}`)}</p>
            ))}
          </Card>
        ))}
        <Card as="section" aria-labelledby="tr-s7">
          <h2 id="tr-s7" className="text-lg font-bold text-slate-900">{t('transparency.s7.title')}</h2>
          <p className="mt-2 text-slate-800">{t('transparency.s7.p1')}</p>
          <p className="mt-2">
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline">
              {t('transparency.s7.link')} <span className="font-normal">{t('transparency.s7.newTab')}</span>
            </a>
          </p>
        </Card>
      </div>
      <p className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link to="/turnout" className="text-brand-700 underline">{t('transparency.links.turnout')}</Link>
        <Link to="/results" className="text-brand-700 underline">{t('transparency.links.results')}</Link>
      </p>
    </PageLayout>
  );
}
