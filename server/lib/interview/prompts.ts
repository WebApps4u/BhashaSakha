// Prompt builders for the interview simulator. Every prompt asks for a single JSON object
// (the model gateway enforces JSON output).

import {
  DIFFICULTIES,
  DURATIONS,
  EXPERIENCE_LEVELS,
  INTENSITIES,
  INTERVIEW_LEVELS,
  INTERVIEW_TYPES,
  MODES,
  ROLE_FAMILIES,
  STYLES,
  type InterviewConfig,
  type Panelist,
  type Round,
} from './catalog.js'

const clip = (text: string | null | undefined, max: number) => {
  const t = (text ?? '').trim()
  return t.length > max ? `${t.slice(0, max)}\n[…truncated]` : t
}

const list = (values: readonly string[]) => values.join(' | ')

// ---------------------------------------------------------------------------
// 1. Profile analysis + recommended settings
// ---------------------------------------------------------------------------

export const buildAnalysisPrompt = (input: {
  resumeText: string
  jdText: string
  targetTitle: string
  companyName: string
  linkedinUrl: string
  portfolioUrl: string
}) =>
  [
    'You are an expert technical recruiter and interview coach preparing a personalised mock interview.',
    'Analyse the candidate resume and the target job, then recommend interview settings.',
    'Use ONLY information present in the inputs. Never invent employers, projects, skills, dates or numbers. Use null or [] when unknown.',
    '',
    `TARGET JOB TITLE (from candidate): ${input.targetTitle || 'not provided'}`,
    `COMPANY (from candidate): ${input.companyName || 'not provided'}`,
    `LINKEDIN URL (not fetched, reference only): ${input.linkedinUrl || 'not provided'}`,
    `PORTFOLIO / GITHUB URL (not fetched, reference only): ${input.portfolioUrl || 'not provided'}`,
    '',
    'RESUME:',
    clip(input.resumeText, 14_000) || '(not provided)',
    '',
    'JOB DESCRIPTION:',
    clip(input.jdText, 9_000) || '(not provided)',
    '',
    'Return JSON with exactly this shape:',
    `{
  "candidate": {
    "name": string|null,
    "current_role": string|null,
    "current_company": string|null,
    "years_experience": number|null,
    "seniority": ${list(EXPERIENCE_LEVELS)},
    "previous_roles": [{"title": string, "company": string|null, "period": string|null}],
    "education": [string],
    "certifications": [string]
  },
  "skills": {"technical": [string], "tools": [string], "domains": [string], "soft": [string]},
  "projects": [{"name": string, "summary": string, "technologies": [string], "impact": string|null}],
  "achievements": [string],
  "jd": {"title": string|null, "company": string|null, "summary": string, "required_skills": [string], "nice_to_have": [string], "responsibilities": [string]} | null,
  "match": {"matching_skills": [string], "missing_skills": [string], "partial_skills": [string], "match_score": 0-100|null},
  "weak_areas": [string],
  "career_gaps": [{"period": string, "note": string}],
  "deep_dive_areas": [string],
  "resume_claims": [{"id": "c1", "claim": string, "source_quote": string, "topic": string, "priority": 1-3}],
  "focus_areas": [string],
  "likely_topics": [string],
  "role_family": ${list(ROLE_FAMILIES)},
  "domain": string|null,
  "recommended_config": {
    "target_role": string,
    "experience_level": ${list(EXPERIENCE_LEVELS)},
    "years_experience": number|null,
    "interview_level": ${list(INTERVIEW_LEVELS)},
    "interview_type": ${list(INTERVIEW_TYPES)},
    "duration_min": ${list(DURATIONS.map(String))},
    "difficulty": ${list(DIFFICULTIES)},
    "style": ${list(STYLES)},
    "mode": ${list(MODES)},
    "intensity": ${list(INTENSITIES)}
  },
  "recommendation_reasons": {"target_role": string, "experience_level": string, "interview_level": string, "interview_type": string, "duration_min": string, "difficulty": string, "style": string, "mode": string},
  "summary": string
}`,
    '',
    'Guidance:',
    '- resume_claims: 4–10 specific, testable claims an interviewer would cross-question (architecture built, results achieved, leadership claimed). source_quote must be copied verbatim from the resume (≤ 25 words). priority 1 = most worth probing.',
    '- missing_skills: JD requirements with no evidence in the resume. weak_areas: likely weak spots for this role based on the gap and the resume.',
    '- career_gaps: only gaps of 6+ months visible from dates in the resume; otherwise [].',
    '- focus_areas: 5–8 topics the interview should cover. likely_topics: concrete question topics.',
    '- recommendation_reasons: one short sentence each citing the evidence, e.g. "8 years, leads a team of 5 → Senior".',
    '- Default mode "simulation", style "professional", intensity "normal" unless the inputs suggest otherwise. duration_min: 20 for fresher/junior, 30 for mid-level and above; 45–60 only for final rounds or director-level roles.',
    '- If no resume is given, infer only from the job; if no job is given, recommend for the resume\'s most natural next role.',
  ].join('\n')

// The owner's own server reads about 1000 and writes about 100 characters a second, so it gets compact
// versions of the two long prompts; the expand functions turn its answers into the full shape.
export const buildShortAnalysisPrompt = (input: { resumeText: string; jdText: string; targetTitle: string; companyName: string }) =>
  [
    'You are a recruiter preparing a mock interview. Compare the resume with the job.',
    'Use ONLY facts from the inputs. Never invent employers, skills, dates or numbers. Use null or [] when unknown.',
    '',
    `TARGET JOB: ${input.targetTitle || 'not provided'} | COMPANY: ${input.companyName || 'not provided'}`,
    '',
    'RESUME:',
    clip(input.resumeText, 8_000) || '(not provided)',
    '',
    'JOB DESCRIPTION:',
    clip(input.jdText, 3_000) || '(not provided)',
    '',
    'Return ONLY this JSON, on one line without indentation, at most 6 words per list item:',
    `{"name":string|null,"role":string|null,"company":string|null,"years":number|null,"level":${list(EXPERIENCE_LEVELS)},"jobs":[{"title":string,"company":string,"period":string}] max 3,"education":[string] max 1,"skills":[string] max 5,"tools":[string] max 4,"projects":[{"name":string,"summary":string}] max 2,"achievements":[string] max 2,"required":["skill the job asks for"] max 5,"duties":["task in the new job"] max 3,"matching":["required skill shown in the resume"] max 4,"missing":["required skill with no evidence in the resume"] max 4,"score":0-100|null,"weak":[string] max 2,"deep_dive":[string] max 2,"claims":[always 3: {"claim":string,"quote":"copied word for word from the resume, max 10 words","topic":string}],"focus":["topic the interview should cover"] max 4,"family":${list(ROLE_FAMILIES)},"domain":string|null,"target_role":string,"interview_type":${list(INTERVIEW_TYPES)},"difficulty":${list(DIFFICULTIES)},"why_level":"max 10 words","why_type":"max 10 words","summary":"max 25 words"}`,
  ].join('\n')

const SHORT_LEVEL: Record<string, { interview_level: string; duration_min: number }> = {
  fresher: { interview_level: 'basic', duration_min: 20 },
  junior: { interview_level: 'intermediate', duration_min: 20 },
  mid: { interview_level: 'intermediate', duration_min: 30 },
  senior: { interview_level: 'advanced', duration_min: 30 },
  lead: { interview_level: 'advanced', duration_min: 30 },
  manager: { interview_level: 'advanced', duration_min: 30 },
  director: { interview_level: 'expert', duration_min: 45 },
}

const arr = (v: unknown, max = 5): any[] => (Array.isArray(v) ? v.slice(0, max) : [])
/** Only real words: the model sometimes fills a list with numbers. */
const words = (v: unknown, max = 5) => arr(v, 20).filter((x) => typeof x === 'string' && /\p{L}{2}/u.test(x)).slice(0, max)

export const expandShortAnalysis = (o: any) => {
  if (!o || typeof o !== 'object') return o
  const focus = words(o.focus).length ? words(o.focus) : words(o.required)
  const level = typeof o.level === 'string' && SHORT_LEVEL[o.level] ? o.level : 'mid'
  return {
    candidate: {
      name: o.name ?? null,
      current_role: o.role ?? null,
      current_company: o.company ?? null,
      years_experience: o.years ?? null,
      seniority: level,
      previous_roles: arr(o.jobs),
      education: words(o.education),
      certifications: [],
    },
    skills: { technical: words(o.skills), tools: words(o.tools), domains: [], soft: [] },
    projects: arr(o.projects).map((p) => ({ name: p?.name ?? '', summary: p?.summary ?? '', technologies: [], impact: null })),
    achievements: words(o.achievements),
    jd: words(o.required).length || words(o.duties).length
      ? { title: o.target_role ?? null, company: null, summary: '', required_skills: words(o.required), nice_to_have: [], responsibilities: words(o.duties) }
      : null,
    match: { matching_skills: words(o.matching), missing_skills: words(o.missing), partial_skills: [], match_score: o.score ?? null },
    weak_areas: words(o.weak).length ? words(o.weak) : words(o.missing),
    career_gaps: [],
    deep_dive_areas: words(o.deep_dive),
    // The caller keeps only claims whose quote is really in the resume; achievements are usually copied from it.
    resume_claims: (arr(o.claims).length ? arr(o.claims) : words(o.achievements).map((x: string) => ({ claim: x, quote: x, topic: '' }))).map((c, i) => ({ claim: c?.claim, source_quote: c?.quote, topic: c?.topic, priority: i + 1 })),
    focus_areas: focus,
    likely_topics: focus,
    role_family: o.family,
    domain: o.domain ?? null,
    recommended_config: {
      target_role: o.target_role,
      experience_level: level,
      years_experience: o.years ?? null,
      ...SHORT_LEVEL[level],
      interview_type: o.interview_type,
      difficulty: o.difficulty,
      style: 'professional',
      mode: 'simulation',
      intensity: 'normal',
    },
    recommendation_reasons: { experience_level: o.why_level ?? '', interview_type: o.why_type ?? '' },
    summary: o.summary ?? '',
  }
}

/** The next interviewer line. Same decisions as buildDirectorPrompt, with only the rules that matter most. */
export const buildShortDirectorPrompt = (c: DirectorContext) =>
  [
    'You play the interviewers in a realistic mock job interview on a video call. Write the single next thing an interviewer says.',
    `ROLE: ${c.config.target_role}${c.config.company_name ? ` at ${c.config.company_name}` : ''} | level: ${c.config.experience_level} | interview: ${c.config.interview_type} | difficulty: ${c.config.difficulty} | tone: ${c.config.style} | mode: ${c.config.mode}`,
    c.config.focus_topics.length ? `FOCUS ON: ${c.config.focus_topics.slice(0, 5).join(', ')}` : '',
    `PANEL: ${c.panel.map((p) => `${p.id} = ${p.name}, ${p.title}`).join('; ')}`,
    'CANDIDATE:',
    clip(c.profileSummary, 1200),
    c.unprobedClaims.length ? `RESUME CLAIMS TO TEST: ${c.unprobedClaims.slice(0, 3).map((x) => `${x.id}: ${x.claim}`).join('; ')}` : '',
    `ROUND: ${c.round.label} - ${c.round.description}. Best panelists: ${c.round.persona_kinds.join(', ')}.`,
    c.notes.length ? `EARLIER ANSWERS:\n${c.notes.slice(-6).join('\n')}` : '',
    'RECENT TRANSCRIPT:',
    c.recentTranscript.split('\n').slice(-4).map((l) => l.slice(0, 350)).join('\n'),
    `LATEST ANSWER ${c.latestAnswerRef}: "${clip(c.latestAnswer, 2000)}"`,
    'RULES:',
    '- Speak naturally, 1-2 short sentences, at most 35 words, exactly ONE question. No compliments, no lists. Never say you are an AI.',
    '- Ask something new and specific. Never repeat a question.',
    c.closingReply
      ? '- CLOSING: answer the candidate\'s question briefly in general terms if there is one, thank them and close. Ask no question. action must be "wrap_up".'
      : c.roundChanged || c.currentThread.followUps >= c.currentThread.maxFollowUps
        ? '- Start a NEW topic that fits this round: action "next_topic".'
        : '- Vague answer or a claim without proof: action "follow_up". Complete answer, or the candidate does not know: action "next_topic". Candidate asked something: action "respond", answer briefly.\n- If the candidate did not hear or understand, or asks to repeat: action "respond" and ask the LAST QUESTION in the transcript again in simpler words, nothing new.',
    c.recentOpeners.length ? `- Do not begin with: ${c.recentOpeners.map((x) => `"${x}"`).join(', ')}.` : '',
    '- Never ask about age, religion, caste, family, health or nationality.',
    c.config.mode === 'stress' ? '- Push back politely on vague claims and ask for numbers.' : '',
    'Return ONLY this JSON on one line:',
    `{"action": "follow_up" | "next_topic" | "respond" | "probe_resume_claim"${c.closingReply ? ' | "wrap_up"' : ''}, "persona_id": ${c.panel.map((p) => `"${p.id}"`).join(' | ')}, "utterance": string, "resume_claim_id": string|null, "difficulty": 1-5, "answer_note": "what the candidate said, max 12 words", "answer_quality": "strong" | "adequate" | "weak" | "non_answer"${c.config.mode === 'practice' ? ', "practice_tip": "one sentence of coaching, max 20 words"' : ''}}`,
  ]
    .filter((line) => line !== '')
    .join('\n')

export const buildShortEvaluationPrompt = (input: { config: InterviewConfig; profileFacts: string; jdSummary: string; threadTranscript: string }) =>
  [
    'You are an interview coach evaluating ONE question from a mock interview. Be specific and fair.',
    `TARGET: ${input.config.target_role} | level: ${input.config.experience_level} | interview: ${input.config.interview_type}`,
    '',
    'RESUME FACTS:',
    clip(input.profileFacts, 2000) || '(none)',
    '',
    'JOB:',
    clip(input.jdSummary, 800) || '(none)',
    '',
    'CONVERSATION (turn numbers in brackets):',
    clip(input.threadTranscript, 8000),
    '',
    'Return ONLY this JSON, on one line without indentation, one short sentence per text:',
    `{"question":"max 20 words","category":"behavioral"|"technical"|"situational"|"motivation"|"resume"|"system_design"|"hr_logistics","verdict":"strong"|"adequate"|"weak","did_well":[{"point":string,"turn":"T4","quote":string}] max 2,"missing":[string] max 3,"steps":["step to structure a better answer"] max 4,"mistakes":[{"type":${list(MISTAKE_TYPES)},"what":"what went wrong","why":"why it matters","fix":"how to improve it","turn":"T4","quote":string}] max 2,"framework":"STAR"|"technical_tradeoff"|"problem_solving"|"structured_opinion"|"none","star":["situation"|"task"|"action"|"result"] parts present, or null when not behavioral,"stronger_answer":"first person, 50-80 words","why_stronger":[string] max 2,"scores":{"communication":1-5,"relevance":1-5,"structure":1-5,"clarity":1-5,"specificity":1-5,"confidence":1-5,"role_alignment":1-5,"technical":1-5|null,"problem_solving":1-5|null,"star_usage":1-5|null}}`,
    '',
    'RULES:',
    '- quote: max 12 words, copied word for word from a CANDIDATE turn. What was absent goes in "missing".',
    '- stronger_answer: use ONLY facts from the candidate\'s answers or the resume facts. Where a detail is needed but not given, write a placeholder such as [number of customers]. Never invent names, numbers or results, also not as an example in "fix".',
    '- scores: 3 = acceptable for the level, 5 = exceptional, 1 = clearly insufficient.',
    '- The text comes from speech recognition: ignore punctuation and misheard words.',
  ].join('\n')

export const expandShortEvaluation = (o: any) => {
  if (!o || typeof o !== 'object') return {}
  const evidence = (x: any) => [{ turn: x?.turn, quote: x?.quote }]
  const parts = Array.isArray(o.star) ? o.star : null
  return {
    ...o,
    did_well: arr(o.did_well).map((d) => ({ point: d?.point, evidence: evidence(d) })),
    mistakes: arr(o.mistakes).map((m) => ({ type: m?.type, what_happened: typeof m?.what === 'string' && /\s/.test(m.what.trim()) ? m.what : m?.why, evidence: evidence(m), why_it_matters: m?.why, how_to_improve: m?.fix })),
    better_approach: words(o.steps),
    star: parts ? { situation: parts.includes('situation'), task: parts.includes('task'), action: parts.includes('action'), result: parts.includes('result') } : null,
  }
}

export const SHORT_SUMMARY_NOTE =
  '\n\nLENGTH LIMIT (more important than the counts above): the whole JSON must stay under 2500 characters. Write it on one line without indentation. ' +
  'At most 2 items per area list, 3 or 4 action_plan steps, 4 recommended_topics, one short sentence per text.'

// ---------------------------------------------------------------------------
// 2. Interview director: decides the single next interviewer utterance
// ---------------------------------------------------------------------------

export type DirectorContext = {
  config: InterviewConfig
  panel: Panelist[]
  profileSummary: string
  unprobedClaims: Array<{ id: string; claim: string }>
  round: Round
  nextRound: Round | null
  roundChanged: boolean
  roundSecondsLeft: number
  totalSecondsLeft: number
  currentThread: { id: string; followUps: number; maxFollowUps: number }
  notes: string[]
  recentTranscript: string
  latestAnswerRef: string
  latestAnswer: string
  latestAnswerMeta: string
  baselineDifficulty: number
  closingReply: boolean
  /** First few words of the last interviewer lines, so the next one can start differently. */
  recentOpeners: string[]
}

export const DIRECTOR_ACTIONS = ['follow_up', 'probe_resume_claim', 'next_topic', 'handoff', 'challenge', 'respond', 'wrap_up'] as const

export const buildDirectorPrompt = (c: DirectorContext) => {
  const panel = c.panel.map((p) => `- ${p.id}: ${p.name}, ${p.title} (${p.kind_label}); focus: ${p.focus.join(', ')}`).join('\n')
  const modeRules: Record<InterviewConfig['mode'], string> = {
    practice: 'PRACTICE mode: set practice_tip to one sentence of concrete coaching on the latest answer (max 25 words). The interviewer itself stays in character.',
    simulation: 'SIMULATION mode: behave exactly like a real interviewer. practice_tip must be null. Never praise or grade answers ("great answer") — stay neutral.',
    stress: 'STRESS mode: pressure-test answers. Push back on vague or inflated claims, ask for specifics and numbers, and challenge decisions. If the answer was interrupted or rambling, cut in politely ("Let me stop you there —"). Stay professional; never rude, personal or demeaning. practice_tip null.',
    deep_dive: 'TECHNICAL DEEP DIVE mode: favour technical threads and dig several levels deep (why, how exactly, what failed, how measured, what would you change). practice_tip null.',
    final_round: 'FINAL ROUND mode: mixed panel; rotate between HR, technical and managerial angles; senior-level bar. practice_tip null.',
  }
  const styleRules: Record<InterviewConfig['style'], string> = {
    friendly: 'Tone: warm and encouraging, but still rigorous.',
    professional: 'Tone: polite, neutral, efficient.',
    challenging: 'Tone: rigorous; probe weak spots and ask for evidence.',
    aggressive: 'Tone: cross-questioning; challenge assumptions directly and follow inconsistencies. Never insulting.',
    executive: 'Tone: concise and strategic; emphasise business impact, judgement and trade-offs.',
  }

  return [
    'You are the director of a realistic mock job interview conducted as a live video call with a panel.',
    'Decide the single next thing an interviewer says. You are NOT a chatbot: you are a human interviewer speaking out loud.',
    '',
    `ROLE: ${c.config.target_role} | level: ${c.config.experience_level}${c.config.years_experience != null ? ` (${c.config.years_experience} yrs)` : ''} | interview: ${c.config.interview_type} | difficulty: ${c.config.difficulty} | intensity: ${c.config.intensity}`,
    c.config.company_name ? `COMPANY: ${c.config.company_name}` : '',
    c.config.focus_topics.length ? `CANDIDATE ASKED TO FOCUS ON: ${c.config.focus_topics.join(', ')}` : '',
    '',
    'PANEL:',
    panel,
    '',
    'CANDIDATE PROFILE:',
    clip(c.profileSummary, 3500),
    '',
    c.unprobedClaims.length ? `RESUME CLAIMS NOT YET PROBED:\n${c.unprobedClaims.map((x) => `- ${x.id}: ${x.claim}`).join('\n')}` : 'RESUME CLAIMS NOT YET PROBED: none',
    '',
    `CURRENT ROUND: ${c.round.label} — ${c.round.description}. Preferred panelists: ${c.round.persona_kinds.join(', ')}. Round time left: ${Math.max(0, Math.round(c.roundSecondsLeft))}s. Interview time left: ${Math.max(0, Math.round(c.totalSecondsLeft))}s.`,
    c.roundChanged
      ? `THE ROUND HAS JUST CHANGED to "${c.round.label}". Start a new topic for this round (action next_topic, or handoff if a different panelist should lead it — the previous speaker briefly hands over by name).`
      : c.nextRound
        ? `Next round: ${c.nextRound.label}.`
        : '',
    `CURRENT THREAD ${c.currentThread.id}: ${c.currentThread.followUps}/${c.currentThread.maxFollowUps} follow-ups used.${c.currentThread.followUps >= c.currentThread.maxFollowUps ? ' LIMIT REACHED — you must move to a new topic.' : ''}`,
    '',
    c.notes.length ? `EARLIER ANSWERS (notes):\n${c.notes.join('\n')}` : '',
    '',
    'RECENT TRANSCRIPT:',
    c.recentTranscript,
    '',
    `CANDIDATE'S LATEST ANSWER ${c.latestAnswerRef} (${c.latestAnswerMeta}):`,
    `"${clip(c.latestAnswer, 4000)}"`,
    '',
    c.closingReply
      ? 'CLOSING: the panel asked whether the candidate has questions. If they asked questions, answer briefly and realistically in general terms (do not invent confidential company facts), then thank them and close the interview. If they have none, thank them and close. action MUST be "wrap_up".'
      : '',
    'RULES:',
    '- Speak naturally as on a call: usually 1–2 short sentences, at most 40 words. Real interviewers ask short questions. No lists, no markdown, no stage directions. Never reveal you are an AI or mention scores.',
    '- Ask exactly ONE question. You may open with a brief neutral acknowledgement ("Okay.", "Right.") or a few words picking up what they said — never a compliment or judgement ("good answer", "great summary", "interesting") unless the mode allows encouragement.',
    '- When referencing the resume, paraphrase in a few words ("On the EKS migration —"). Never read a resume line back verbatim.',
    '- Vary your phrasing: do not start consecutive questions the same way (avoid repeating "You mentioned…"). Avoid vague "Can you elaborate on…"; ask something specific (why that choice, how exactly, what broke, how you measured it, what you would change).',
    c.recentOpeners.length ? `- Your last lines began with: ${c.recentOpeners.map((x) => `"${x}…"`).join(', ')}. Begin this one with different words.` : '',
    '- Do not repeat a question already asked. Do not ask about anything the candidate already answered fully.',
    '- Prefer follow_up when the answer was vague, made a claim worth testing, skipped the trade-off, lacked a measurable result, or conflicted with the resume. Good follow-ups: why that choice over alternatives, how exactly it worked, what went wrong, how it was measured, what they would change.',
    '- Choose next_topic when the thread is exhausted, the answer was complete, or the follow-up limit is reached.',
    '- probe_resume_claim: in resume/deep-dive rounds, pick an unprobed claim and reference it explicitly ("You mentioned that you …").',
    '- If the candidate asked a question or asked you to repeat/clarify, use action "respond": clarify briefly, then re-ask or continue.',
    '- If the candidate says they don\'t know, acknowledge neutrally and move on or simplify; do not lecture.',
    '- Never use "wrap_up" unless the CLOSING instruction above is present; the system ends the interview on time.',
    `- Difficulty 1–5. Baseline ${c.baselineDifficulty}. Step up after a strong answer, step down or probe fundamentals after a weak one.`,
    '- The asking panelist should match the topic (technical topics → technical/principal; ownership/conflict → hiring manager; motivation/salary → HR). Salary and notice period only in the Expectations round.',
    '- Never ask about protected characteristics (age, religion, caste, marital or family status, pregnancy, health, disability, nationality).',
    `- ${modeRules[c.config.mode]}`,
    `- ${styleRules[c.config.style]}`,
    '',
    'Return JSON:',
    `{"action": ${list(DIRECTOR_ACTIONS)}, "persona_id": string, "utterance": string, "resume_claim_id": string|null, "difficulty": 1-5, "rationale": "why this question (≤ 25 words)", "answer_note": "factual one-line note of what the candidate said in ${c.latestAnswerRef} (≤ 25 words)", "answer_quality": "strong" | "adequate" | "weak" | "non_answer", "practice_tip": string|null}`,
  ]
    .filter((line) => line !== '')
    .join('\n')
}

// ---------------------------------------------------------------------------
// 3. Per-thread evaluation
// ---------------------------------------------------------------------------

export const MISTAKE_TYPES = [
  'rambling',
  'off_question',
  'generic',
  'no_example',
  'no_metrics',
  'weak_technical',
  'resume_contradiction',
  'overclaiming',
  'no_clarifying_question',
  'missing_business_impact',
  'poor_structure',
] as const

export const buildEvaluationPrompt = (input: {
  config: InterviewConfig
  profileFacts: string
  jdSummary: string
  threadTranscript: string
  metricsSummary: string
}) =>
  [
    'You are an expert interview coach evaluating ONE question thread from a mock interview.',
    'Be specific, fair and evidence-based. Calibrate to the target level.',
    '',
    `TARGET: ${input.config.target_role} | level: ${input.config.experience_level} | interview: ${input.config.interview_type} | difficulty: ${input.config.difficulty}`,
    '',
    'CANDIDATE FACTS FROM RESUME (the ONLY facts you may use in the stronger answer besides what the candidate said):',
    clip(input.profileFacts, 5000) || '(no resume provided)',
    '',
    'JOB REQUIREMENTS:',
    clip(input.jdSummary, 2000) || '(no job description provided)',
    '',
    'THREAD (turn references in brackets):',
    input.threadTranscript,
    '',
    'MEASURED DELIVERY (computed from timing, not estimated):',
    input.metricsSummary || 'n/a (typed answers)',
    '',
    'Return JSON:',
    `{
  "question": "the main question being evaluated, restated concisely",
  "category": "behavioral" | "technical" | "situational" | "motivation" | "resume" | "system_design" | "hr_logistics",
  "verdict": "strong" | "adequate" | "weak",
  "did_well": [{"point": string, "evidence": [{"turn": "T4", "quote": string}]}],
  "missing": [string],
  "mistakes": [{"type": ${list(MISTAKE_TYPES)}, "what_happened": string, "evidence": [{"turn": "T4", "quote": string}], "why_it_matters": string, "how_to_improve": string}],
  "better_approach": [string],
  "framework": "STAR" | "technical_tradeoff" | "problem_solving" | "structured_opinion" | "none",
  "star": {"situation": boolean, "task": boolean, "action": boolean, "result": boolean} | null,
  "stronger_answer": string,
  "why_stronger": [string],
  "scores": {"communication": 1-5|null, "relevance": 1-5|null, "structure": 1-5|null, "technical": 1-5|null, "problem_solving": 1-5|null, "confidence": 1-5|null, "clarity": 1-5|null, "specificity": 1-5|null, "leadership": 1-5|null, "domain": 1-5|null, "role_alignment": 1-5|null, "star_usage": 1-5|null}
}`,
    '',
    'RULES:',
    '- Quotes must be copied word-for-word from CANDIDATE turns only (≤ 20 words each). Findings without a real quote will be discarded.',
    '- Every did_well item and every mistake needs at least one quote. Things that were absent go in "missing" (no quote needed).',
    '- Do not report filler words, pauses or pace — those are measured separately.',
    '- The transcript comes from speech recognition: ignore missing punctuation and obvious mis-transcriptions.',
    '- better_approach: 3–6 ordered steps describing how to structure this answer. For behavioral questions use STAR (Situation → Task → Action → Result) and set "star" to which parts were present; otherwise "star" is null.',
    '- stronger_answer: a first-person spoken answer of 90–160 words that improves the candidate\'s OWN answer through structure, clarity and directness.',
    '  * Use ONLY facts stated in the candidate\'s answers or the resume facts above. Do NOT add any technology, service, component, event, team, decision, reason, number or outcome that is not stated there — even if it is typical or plausible.',
    '  * Wherever a stronger answer needs a specific the candidate has not given, write a short placeholder in square brackets describing what to fill in, e.g. [which flows needed synchronous REST and why], [p95 latency before → after], [one incident and how it was resolved]. Placeholders are expected; 2–5 is normal.',
    '  * Keep every resume fact attached to its stated cause and context. If the resume says a result came from X, never credit it to anything else; leave out resume facts that are not directly relevant to this question.',
    '  * Never borrow a metric from a different achievement to show impact. If this specific decision needs a measurable result the candidate has not stated, use a placeholder such as [measured result of this decision].',
    '  * Before answering, check every concrete noun, number and cause-and-effect claim in stronger_answer against the candidate\'s words and the resume facts; replace anything not found there with a placeholder.',
    '- why_stronger: 2–5 short reasons (more specific, better structure, measurable impact, directly answers the question, aligned with the JD…).',
    '- scores: 3 = acceptable for the target level, 5 = exceptional for the target level, 1 = clearly insufficient. Use null for dimensions this thread cannot show (e.g. leadership in a pure coding question).',
  ].join('\n')

// ---------------------------------------------------------------------------
// 4. Session summary + improvement plan
// ---------------------------------------------------------------------------

export const buildSummaryPrompt = (input: {
  config: InterviewConfig
  profileSummary: string
  threadDigest: string
  scorecard: string
  deliveryDigest: string
}) =>
  [
    'You are an expert interview coach writing the final debrief for a mock interview.',
    'The candidate must finish knowing exactly what to improve before the real interview. Be direct, specific and kind.',
    '',
    `TARGET: ${input.config.target_role} | level: ${input.config.experience_level} | interview: ${input.config.interview_type} | mode: ${input.config.mode}${input.config.company_name ? ` | company: ${input.config.company_name}` : ''}`,
    '',
    'CANDIDATE PROFILE:',
    clip(input.profileSummary, 2500),
    '',
    'QUESTION-BY-QUESTION RESULTS:',
    input.threadDigest,
    '',
    'COMPUTED SCORES (0–100, from the evaluations above):',
    input.scorecard,
    '',
    'MEASURED DELIVERY:',
    input.deliveryDigest || 'n/a',
    '',
    'Return JSON:',
    `{
  "overall_summary": "3–4 sentences",
  "strong_areas": [{"area": string, "detail": string, "questions": ["Q1"]}],
  "weak_areas": [{"area": string, "detail": string, "questions": ["Q2"]}],
  "critical_areas": [{"area": string, "detail": string, "questions": ["Q3"]}],
  "biggest_risk": "one sentence: the single biggest risk before the real interview",
  "communication_analysis": "2–3 sentences on clarity, structure and delivery",
  "action_plan": [{"title": string, "why": string, "how": string, "practice_type": "hr" | "behavioral" | "technical" | "managerial" | "system_design" | "mixed"}],
  "recommended_topics": [string]
}`,
    '',
    'RULES:',
    '- Ground every statement in the question results; reference questions as Q1, Q2….',
    '- critical_areas: only issues likely to fail a real interview at this level (may be empty).',
    '- action_plan: 4–7 concrete practice steps ordered by impact, e.g. "Prepare 3 STAR stories about leading under deadline pressure".',
    '- Do not restate numeric scores; explain what drives them.',
  ].join('\n')
