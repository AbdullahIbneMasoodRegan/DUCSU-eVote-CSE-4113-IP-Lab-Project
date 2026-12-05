// M3 Phase 2 — turnout, results, transparency, panel comparison and the issues editor (fetch mocked).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../app/auth.jsx';
import PanelIssuesEditor from '../candidates/PanelIssuesEditor.jsx';
import { AppRoutes, routerFuture } from '../../app/App.jsx';
import i18n from '../../i18n/index.js';

vi.mock('./ResultsChart.jsx', () => ({
  default: ({ candidates, label }) => <div role="img" aria-label={label} data-testid="chart">{candidates.length} bars</div>,
}));

const json = (status, body) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const ok = (data) => () => json(200, { data });
const err = (status, code) => () => json(status, { error: { code, message: '' } });

function mockServer(handlers) {
  const calls = [];
  globalThis.fetch = vi.fn((url, opts = {}) => {
    const key = `${opts.method ?? 'GET'} ${url}`;
    calls.push(key);
    const h = handlers[key];
    return h ? h(opts) : json(404, { error: { code: 'ROUTE_NOT_FOUND', message: '' } });
  });
  return calls;
}
const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]} future={routerFuture}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
const anon = { 'GET /api/me': err(401, 'UNAUTHENTICATED') };

beforeEach(() => vi.restoreAllMocks());
afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

const turnout = (over = {}) => ({
  electionStatus: 'open', registered: 10, total: 10, voted: 3, votesCast: 3, turnoutPercent: 30,
  byHall: [{ hall: 'Jagannath Hall', registered: 10, total: 10, voted: 3, turnoutPercent: 30 }],
  updatedAt: '2026-12-05T00:00:00Z', ...over,
});

describe('turnout page', () => {
  it('shows overall and per-hall turnout and no candidate data', async () => {
    mockServer({ ...anon, 'GET /api/turnout': ok(turnout()) });
    renderAt('/turnout');
    expect(await screen.findByTestId('overall-percent')).toHaveTextContent('30%');
    expect(screen.getByText('3 of 10 registered voters have voted')).toBeInTheDocument();
    const row = screen.getByRole('rowheader', { name: 'Jagannath Hall' }).closest('tr');
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
  });

  it('refreshes every 10 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = mockServer({ ...anon, 'GET /api/turnout': ok(turnout()) });
    renderAt('/turnout');
    await screen.findByTestId('overall-percent');
    const n = () => calls.filter((c) => c === 'GET /api/turnout').length;
    const before = n();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });
    expect(n()).toBeGreaterThan(before);
  });

  it('keeps the last numbers and warns when a refresh fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fail = false;
    mockServer({ ...anon, 'GET /api/turnout': () => (fail ? json(500, { error: { code: 'X', message: '' } }) : json(200, { data: turnout() })) });
    renderAt('/turnout');
    await screen.findByTestId('overall-percent');
    fail = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });
    expect(await screen.findByText(/Showing the last numbers/)).toBeInTheDocument();
    expect(screen.getByTestId('overall-percent')).toHaveTextContent('30%');
  });
});

const results = (over = {}) => ({
  election: { resultsPublishedAt: '2026-12-05T04:00:00Z' },
  positions: [
    {
      positionId: 1, nameEn: 'Vice-President (VP)', nameBn: 'সহ-সভাপতি (ভিপি)', displayOrder: 1, maxSelections: 1,
      candidates: [
        { candidateId: 1, name: 'Rahim', hall: 'H', panelName: 'Ekota Panel', votes: 5, isWinner: true, tieFlag: false },
        { candidateId: 2, name: 'Karim', hall: 'H', panelName: 'Independent', votes: 2, isWinner: false, tieFlag: false },
      ],
    },
  ],
  consistency: { totalBallots: 7, totalReceipts: 7, votersMarkedVoted: 7, isConsistent: true },
  ...over,
});

describe('results page', () => {
  it('explains that results are not published yet', async () => {
    mockServer({ ...anon, 'GET /api/results': err(403, 'RESULTS_NOT_PUBLISHED') });
    renderAt('/results');
    expect(await screen.findByText('Results are not published yet')).toBeInTheDocument();
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
  });

  it('shows a chart per post, the winner, consistency line and translated Independent', async () => {
    mockServer({ ...anon, 'GET /api/results': ok(results()) });
    renderAt('/results');
    expect(await screen.findByTestId('chart')).toBeInTheDocument();
    const rahim = screen.getByRole('rowheader', { name: 'Rahim' }).closest('tr');
    expect(within(rahim).getByText('Winner')).toBeInTheDocument();
    expect(screen.getByText(/Ballots: 7 · Receipts: 7 · Voters marked as voted: 7/)).toBeInTheDocument();
    expect(screen.getByText('All three numbers match.')).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Karim' }).closest('tr')).toHaveTextContent('Independent');
  });

  it('flags an inconsistency and an open tie', async () => {
    const r = results({ consistency: { totalBallots: 7, totalReceipts: 6, votersMarkedVoted: 7, isConsistent: false } });
    r.positions[0].candidates[1] = { ...r.positions[0].candidates[1], votes: 5, isWinner: false, tieFlag: true };
    r.positions[0].candidates[0] = { ...r.positions[0].candidates[0], isWinner: false, tieFlag: true };
    mockServer({ ...anon, 'GET /api/results': ok(r) });
    renderAt('/results');
    expect(await screen.findByText(/do not match/)).toBeInTheDocument();
    expect(screen.getAllByText('Tie').length).toBeGreaterThan(0);
  });
});

describe('transparency page', () => {
  it('has the GitHub link opening safely in a new tab (English)', async () => {
    mockServer(anon);
    renderAt('/transparency');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /GitHub/i });
    expect(link).toHaveAttribute('href', 'https://github.com/AbdullahIbneMasoodRegan/DUCSU-eVote-CSE-4113-IP-Lab-Project');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('renders in Bangla', async () => {
    await i18n.changeLanguage('bn');
    mockServer(anon);
    renderAt('/transparency');
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(h1.textContent).toMatch(/[ঀ-৿]/);
  });
});

describe('panel comparison', () => {
  const panels = [{ id: 1, name: 'Ekota Panel', memberCount: 2 }, { id: 2, name: 'Progoti Panel', memberCount: 2 }];
  it('compares two panels issue by issue', async () => {
    mockServer({
      ...anon,
      'GET /api/panels': ok(panels),
      'GET /api/panels/compare?a=1&b=2': ok({
        panels: [{ id: 1, name: 'Ekota Panel' }, { id: 2, name: 'Progoti Panel' }],
        issues: [{ issueKey: 'library', stanceA: 'Open 24h', stanceB: null }],
      }),
    });
    renderAt('/panels/compare?a=1&b=2');
    const row = (await screen.findByRole('rowheader', { name: 'Library' })).closest('tr');
    expect(within(row).getByText('Open 24h')).toBeInTheDocument();
    expect(within(row).getByText('No stance published')).toBeInTheDocument();
  });

  it('asks for two different panels', async () => {
    mockServer({ ...anon, 'GET /api/panels': ok(panels) });
    renderAt('/panels/compare?a=1&b=1');
    expect(await screen.findByText('Choose two different panels.')).toBeInTheDocument();
  });
});

describe('panel issues editor', () => {
  it('saves only the non-empty stances', async () => {
    let body = null;
    mockServer({
      'GET /api/panels/issue-keys': ok({ issueKeys: ['library', 'dining'], stanceMax: 600 }),
      'PUT /api/panels/3/issues': (opts) => {
        body = JSON.parse(opts.body);
        return json(200, { data: { ok: true } });
      },
    });
    const t = i18n.getFixedT('en', 'candidates');
    render(<PanelIssuesEditor t={t} panel={{ id: 3, issues: [] }} />);
    const box = await screen.findByLabelText('Library');
    fireEvent.change(box, { target: { value: '  Open 24h  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save issues' }));
    await waitFor(() => expect(body).toEqual({ issues: [{ issueKey: 'library', stance: 'Open 24h' }] }));
    expect(await screen.findByText('Issues saved.')).toBeInTheDocument();
  });
});
