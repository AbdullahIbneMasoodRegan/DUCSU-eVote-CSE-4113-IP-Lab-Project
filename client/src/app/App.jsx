// M1 — router root. Shared file: small PRs only, reviewed by M1.
// Each feature owner swaps their placeholder below for their real page(s).
import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireRole } from './auth.jsx';
import Layout from './Layout.jsx';
import { VoterPlaceholder, NotFound } from './placeholders.jsx';
import VoterLoginPage from '../features/auth/VoterLoginPage.jsx';
import AdminLoginPage from '../features/auth/AdminLoginPage.jsx';
import AdminDashboard from '../features/admin/AdminDashboard.jsx';
import SettingsPage from '../features/admin-system/SettingsPage.jsx'; // M1
import EncryptionKeyPage from '../features/admin-system/EncryptionKeyPage.jsx'; // M1
import NotificationsPage from '../features/admin-system/NotificationsPage.jsx'; // M1
import ObserverDashboard from '../features/observer/ObserverDashboard.jsx'; // M1
import HomePage from '../features/public/HomePage.jsx'; // M3
import CandidateListPage from '../features/candidates/CandidateListPage.jsx'; // M3
import CandidateProfilePage from '../features/candidates/CandidateProfilePage.jsx'; // M3
import { PanelsPage, PanelDetailPage } from '../features/candidates/PanelsPage.jsx'; // M3
import { PanelComparePage } from '../features/candidates/PanelComparePage.jsx'; // M3
import TurnoutPage from '../features/public/TurnoutPage.jsx'; // M3
import TransparencyPage from '../features/public/TransparencyPage.jsx'; // M3
import NominationPage from '../features/candidates/NominationPage.jsx'; // M3
import VotingFlow from '../features/voting/VotingFlow.jsx'; // M4
import DisputePhotoPage from '../features/voting/DisputePhotoPage.jsx'; // M4
import ReceiptPage from '../features/receipts/ReceiptPage.jsx'; // M4
import PublicReceiptsPage from '../features/receipts/PublicReceiptsPage.jsx'; // M4

const ResultsPage = lazy(() => import('../features/public/ResultsPage.jsx')); // M3 (Recharts loads only here)

export const routerFuture = { v7_startTransition: true, v7_relativeSplatPath: true };

export default function App() {
  return (
    <BrowserRouter future={routerFuture}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* Public — M3 */}
        <Route index element={<HomePage />} />
        <Route path="candidates" element={<CandidateListPage />} />
        <Route path="candidates/:id" element={<CandidateProfilePage />} />
        <Route path="panels" element={<PanelsPage />} />
        <Route path="panels/compare" element={<PanelComparePage />} />
        <Route path="panels/:id" element={<PanelDetailPage />} />
        <Route path="receipts" element={<PublicReceiptsPage />} />
        <Route path="turnout" element={<TurnoutPage />} />
        <Route
          path="results"
          element={
            <Suspense fallback={<p role="status" className="py-10 text-center text-slate-600">…</p>}>
              <ResultsPage />
            </Suspense>
          }
        />
        <Route path="transparency" element={<TransparencyPage />} />

        {/* M3 — a voter's own nomination, status and panel */}
        <Route
          path="nomination"
          element={
            <RequireRole roles={['voter']}>
              <NominationPage />
            </RequireRole>
          }
        />

        {/* M1 — auth */}
        <Route path="login" element={<VoterLoginPage />} />
        <Route path="admin/login" element={<AdminLoginPage />} />

        {/* M4 — voting (voters and candidates) */}
        <Route
          path="voter/vote"
          element={
            <RequireRole roles={['voter']}>
              <VotingFlow />
            </RequireRole>
          }
        />
        <Route
          path="voter/receipt"
          element={
            <RequireRole roles={['voter']}>
              <ReceiptPage />
            </RequireRole>
          }
        />
        <Route
          path="voter/*"
          element={
            <RequireRole roles={['voter']}>
              <VoterPlaceholder />
            </RequireRole>
          }
        />

        {/* M1 — EC system pages (listed before admin/* so they win) */}
        <Route
          path="admin/settings"
          element={
            <RequireRole roles={['ec']}>
              <SettingsPage />
            </RequireRole>
          }
        />
        <Route
          path="admin/encryption"
          element={
            <RequireRole roles={['ec']}>
              <EncryptionKeyPage />
            </RequireRole>
          }
        />

        <Route
          path="admin/notifications"
          element={
            <RequireRole roles={['ec']}>
              <NotificationsPage />
            </RequireRole>
          }
        />

        {/* M4 — EC dispute photo viewer (listed before admin/* so it wins) */}
        <Route
          path="admin/photos/:voterId"
          element={
            <RequireRole roles={['ec']}>
              <DisputePhotoPage />
            </RequireRole>
          }
        />

        {/* M2 — Election Commission */}
        <Route
          path="admin/*"
          element={
            <RequireRole roles={['ec']}>
              <AdminDashboard />
            </RequireRole>
          }
        />

        {/* M1 — Observer (FR-15) */}
        <Route
          path="observer/*"
          element={
            <RequireRole roles={['observer']}>
              <ObserverDashboard />
            </RequireRole>
          }
        />

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
