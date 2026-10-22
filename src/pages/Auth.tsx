import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, supabaseAnonKey, supabaseUrl } from '@/lib/supabaseClient'
import { useAuthStore } from '@/store/authStore'
import { completeSignIn, safeNextPath } from '@/lib/authFlow'
import { useTranslation } from 'react-i18next'

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/** Google is offered only once it is enabled in Supabase (Authentication → Providers). */
function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    if (!supabaseUrl || !supabaseAnonKey) return
    let alive = true
    void fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey } })
      .then((r) => r.json())
      .then((d) => alive && setEnabled(!!d?.external?.google))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  return enabled
}

export default function Auth() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNextPath(params.get('next'))
  const { user, isReady } = useAuthStore()
  const googleEnabled = useGoogleEnabled()

  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(() => /access_token=|[?&]code=/.test(window.location.href))
  const completing = useRef(false)

  const returnUrl = `${window.location.origin}/login?next=${encodeURIComponent(next)}`

  // Errors from the Google round trip come back in the query string or the URL hash.
  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const description = params.get('error_description') ?? hash.get('error_description')
    if (description) {
      setError(`${t('auth.oauthFailed')} (${description.replace(/\+/g, ' ')})`)
      setFinishing(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Signed in — by password or back from Google: finish account setup, then continue.
  const userId = user?.id ?? null
  useEffect(() => {
    if (!isReady || !user || completing.current) return
    completing.current = true
    setFinishing(true)
    void completeSignIn(user)
      .then(() => navigate(next, { replace: true }))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Sign-in failed')
        setFinishing(false)
        completing.current = false
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, userId])

  // A return from Google that produced no session must not leave the spinner up forever.
  useEffect(() => {
    if (!finishing || user) return
    const timer = window.setTimeout(() => setFinishing(false), 8000)
    return () => window.clearTimeout(timer)
  }, [finishing, user])

  const signInWithGoogle = async () => {
    setBusy(true)
    setError(null)
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: returnUrl, queryParams: { prompt: 'select_account' } },
    })
    if (oauthError) {
      setError(oauthError.message)
      setBusy(false)
    }
  }

  const resendConfirmation = async () => {
    if (!unconfirmedEmail) return
    setBusy(true)
    const { error: resendError } = await supabase.auth.resend({ type: 'signup', email: unconfirmedEmail, options: { emailRedirectTo: returnUrl } })
    setBusy(false)
    if (resendError) {
      setError(resendError.message)
      return
    }
    setError(null)
    setUnconfirmedEmail(null)
    setNotice(t('auth.confirmationSent'))
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    setUnconfirmedEmail(null)
    try {
      if (mode === 'signin') {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })
        if (signInError) {
          const code = (signInError as { code?: string }).code ?? ''
          if (code === 'email_not_confirmed' || /not confirmed/i.test(signInError.message)) {
            setUnconfirmedEmail(email)
            throw new Error(t('auth.emailNotConfirmed'))
          }
          if (code === 'invalid_credentials' || /invalid login credentials/i.test(signInError.message)) throw new Error(t('auth.invalidCredentials'))
          throw signInError
        }
        // The signed-in effect above finishes setup and navigates.
      } else {
        const { data, error: signUpError } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: returnUrl } })
        if (signUpError) throw signUpError
        if (!data.session) {
          // Email confirmation is required: there is no session until the link is opened.
          setNotice(t('auth.checkEmail'))
          setMode('signin')
          setPassword('')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setBusy(false)
    }
  }

  if (finishing) {
    return (
      <div className="mx-auto max-w-md pt-24 text-center text-sm uppercase tracking-widest text-neutral-500" role="status">
        {t('auth.signingIn')}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-md pt-12">
      <div className="border border-neutral-200 bg-white p-8 dark:border-neutral-800 dark:bg-black">
        <div className="mb-8 flex items-center justify-between">
          <h1 className="text-xl font-bold uppercase tracking-widest text-black dark:text-white">{mode === 'signin' ? t('auth.signIn') : t('auth.createAccount')}</h1>
          <Link to="/live" className="text-xs uppercase tracking-wider text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white">
            {t('common.back')}
          </Link>
        </div>

        <p className="mb-6 text-sm text-neutral-600 dark:text-neutral-300">{t('live.signInToStart')}</p>

        {googleEnabled ? (
          <>
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={busy}
              className="flex w-full items-center justify-center gap-3 border border-neutral-300 bg-white px-4 py-3 text-sm font-medium text-neutral-900 transition hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-950 dark:text-white dark:hover:bg-neutral-900"
            >
              <GoogleIcon />
              {t('auth.continueWithGoogle')}
            </button>
            <div className="my-6 flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-400" aria-hidden="true">
              <span className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
              {t('auth.orUseEmail')}
              <span className="h-px flex-1 bg-neutral-200 dark:bg-neutral-800" />
            </div>
          </>
        ) : null}

        {notice ? (
          <div className="mb-6 border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-900/10 dark:text-emerald-200" role="status">
            {notice}
          </div>
        ) : null}

        <form
          className="space-y-6"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">{t('auth.email')}</span>
            <input className="minimal-input mt-1 text-black dark:text-white" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="block">
            <span className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">{t('auth.password')}</span>
            <input
              className="minimal-input mt-1 text-black dark:text-white"
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
          </label>

          {error ? (
            <div className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-900/10 dark:text-red-200" role="alert">
              {error}
              {unconfirmedEmail ? (
                <button type="button" onClick={() => void resendConfirmation()} disabled={busy} className="mt-2 block font-semibold underline underline-offset-2">
                  {t('auth.resendConfirmation')}
                </button>
              ) : null}
            </div>
          ) : null}

          <button type="submit" disabled={busy} className="minimal-btn-primary w-full">
            {busy ? t('auth.pleaseWait') : mode === 'signin' ? t('auth.signIn') : t('auth.createAccount')}
          </button>
        </form>

        <div className="mt-6 text-center text-sm">
          <button
            type="button"
            className="text-neutral-500 hover:text-black hover:underline dark:text-neutral-400 dark:hover:text-white"
            onClick={() => {
              setMode(mode === 'signin' ? 'signup' : 'signin')
              setError(null)
              setNotice(null)
            }}
          >
            {mode === 'signin' ? t('auth.needAccount') : t('auth.haveAccount')}
          </button>
        </div>
      </div>
    </div>
  )
}
