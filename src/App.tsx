import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import AppShell from '@/components/AppShell'
import Auth from '@/pages/Auth'
import Dashboard from '@/pages/Dashboard'
import Session from '@/pages/Session'
import SharedSession from '@/pages/SharedSession'
import Live from '@/pages/Live'
import Account from '@/pages/Account'
import Usage from '@/pages/Usage'
import Models from '@/pages/Models'
import AdminShell from '@/components/admin/AdminShell'
import AdminHome from '@/pages/admin/AdminHome'
import AdminUsers from '@/pages/admin/AdminUsers'
import AdminLanguages from '@/pages/admin/AdminLanguages'
import AdminSettings from '@/pages/admin/AdminSettings'
import AdminFlags from '@/pages/admin/AdminFlags'
import AdminLogs from '@/pages/admin/AdminLogs'
import AdminPlans from '@/pages/admin/AdminPlans'
import AdminUsage from '@/pages/admin/AdminUsage'
import AdminAIProviders from '@/pages/admin/AdminAIProviders'
import AdminAIModels from '@/pages/admin/AdminAIModels'
import AdminAIRouting from '@/pages/admin/AdminAIRouting'
import AdminAIEntitlements from '@/pages/admin/AdminAIEntitlements'
import Setup from '@/pages/Setup'
import InterviewHome from '@/pages/interview/InterviewHome'
import InterviewSetup from '@/pages/interview/InterviewSetup'
import InterviewRoom from '@/pages/interview/InterviewRoom'
import InterviewReport from '@/pages/interview/InterviewReport'
import { isSupabaseConfigured, supabaseConfigError } from '@/lib/supabaseClient'
import { DEFAULT_LIVE_PATH } from '@/lib/liveSections'

function NotFound() {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
      Page not found.
    </div>
  )
}

export default function App() {
  if (!isSupabaseConfigured) {
    return <Setup error={supabaseConfigError} />
  }

  return (
    <Router>
      <Routes>
        <Route path="/admin" element={<AdminShell />}>
          <Route index element={<AdminHome />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="plans" element={<AdminPlans />} />
          <Route path="usage" element={<AdminUsage />} />
          <Route path="ai/providers" element={<AdminAIProviders />} />
          <Route path="ai/models" element={<AdminAIModels />} />
          <Route path="ai/routing" element={<AdminAIRouting />} />
          <Route path="ai/entitlements" element={<AdminAIEntitlements />} />
          <Route path="languages" element={<AdminLanguages />} />
          <Route path="settings" element={<AdminSettings />} />
          <Route path="flags" element={<AdminFlags />} />
          <Route path="logs" element={<AdminLogs />} />
        </Route>
        <Route path="/interview/:sessionId/room" element={<InterviewRoom />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<Navigate to={DEFAULT_LIVE_PATH} replace />} />
          <Route path="/live" element={<Navigate to={DEFAULT_LIVE_PATH} replace />} />
          <Route path="/live/:category" element={<Live />} />
          <Route path="/interview" element={<InterviewHome />} />
          <Route path="/interview/new" element={<InterviewSetup />} />
          <Route path="/interview/:sessionId/report" element={<InterviewReport />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/login" element={<Auth />} />
          <Route path="/account" element={<Account />} />
          <Route path="/usage" element={<Usage />} />
          <Route path="/models" element={<Models />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/session/:sessionId" element={<Session />} />
          <Route path="/s/:shareId" element={<SharedSession />} />
          <Route path="/other" element={<Navigate to="/" replace />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Router>
  )
}
