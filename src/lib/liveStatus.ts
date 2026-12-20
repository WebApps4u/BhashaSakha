import type { SpeechStatus } from '@/hooks/useSpeechCaptions'

/** What the app is doing right now, in the order a person cares about. */
export type LiveStatusKey =
  | 'signIn'
  | 'unsupported'
  | 'starting'
  | 'finishing'
  | 'detecting'
  | 'speaking'
  | 'hearing'
  | 'translating'
  | 'writing'
  | 'listening'
  | 'paused'
  | 'ready'

export const liveStatus = (s: {
  signedIn: boolean
  supported: boolean
  busy: 'starting' | 'stopping' | null
  status: SpeechStatus
  detecting: boolean
  /** Somebody is talking into the microphone. */
  hearing: boolean
  /** The app's voice is playing. */
  speaking: boolean
  /** Speech is being turned into text. */
  writing: boolean
  translating: boolean
}): LiveStatusKey => {
  if (!s.signedIn) return 'signIn'
  if (s.busy === 'starting') return 'starting'
  if (s.speaking) return 'speaking'
  if (s.detecting) return 'detecting'
  if (s.status === 'listening' && s.hearing) return 'hearing'
  if (s.translating) return 'translating'
  if (s.writing) return 'writing'
  if (s.busy === 'stopping') return 'finishing'
  if (s.status === 'listening') return 'listening'
  if (s.status === 'paused') return 'paused'
  return s.supported ? 'ready' : 'unsupported'
}
