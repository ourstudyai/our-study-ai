'use client';

// Calm, on-demand upload coverage for the dashboard (no red). Uses the
// ".lux-info-dot" breathing animation defined in the dashboard page.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CoverageMap, CourseCounts, Level, courseCoverage, summarize, MIN_HANDOUTS, MIN_PAST_QUESTIONS } from '@/lib/coverage';

type CourseLite = { id: string; name: string };

const TONE: Record<Level, string> = { done: '#7fd1a0', partial: 'var(--gold)', missing: 'var(--text-muted)' };
const SYMBOL: Record<Level, string> = { done: '✓', partial: '◐', missing: '○' };
const muted: React.CSSProperties = { fontSize: '0.72rem', color: 'var(--text-muted)' };
const pill: React.CSSProperties = { padding: '6px 14px', borderRadius: '99px', border: '1px solid var(--border-strong)', background: 'var(--gold-dim)', color: 'var(--gold)', fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer', flexShrink: 0 };

const pqText = (n: number) => (n >= MIN_PAST_QUESTIONS ? String(n) : `${n}/${MIN_PAST_QUESTIONS}`);

function InfoMark({ open }: { open: boolean }) {
  return (
    <span className="lux-info-dot" style={{
      width: '19px', height: '19px', borderRadius: '50%', border: '1px solid rgba(255,255,255,0.4)',
      background: open ? 'rgba(255,255,255,0.12)' : 'transparent', color: 'rgba(255,255,255,0.75)',
      fontFamily: 'Georgia, serif', fontStyle: 'italic', fontSize: '0.7rem', lineHeight: 1,
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>i</span>
  );
}

function InfoDot({ open, onClick, label }: { open: boolean; onClick: (e: React.MouseEvent) => void; label: string }) {
  return (
    <button onClick={onClick} aria-label={label} aria-expanded={open}
      style={{ width: '36px', height: '36px', margin: '-8px', padding: 0, background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <InfoMark open={open} />
    </button>
  );
}

function Dots({ n, goal, color }: { n: number; goal: number; color: string }) {
  return <span style={{ color, letterSpacing: '3px', fontSize: '0.8rem' }}>{Array.from({ length: goal }, (_, i) => (i < n ? '●' : '○')).join('')}</span>;
}

// Far-right stack on a course card: H, PQ and the little i.
export function CourseCoverageStats({ counts, open, onToggle }: { counts?: CourseCounts; open: boolean; onToggle: () => void }) {
  const c = courseCoverage(counts);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px', flexShrink: 0 }}>
      <span style={{ fontSize: '0.7rem', color: TONE[c.handoutsLevel] }}>H {c.handouts}</span>
      <span style={{ fontSize: '0.7rem', color: TONE[c.pastQuestionsLevel] }}>PQ {pqText(c.pastQuestions)}</span>
      <InfoDot open={open} onClick={(e) => { e.stopPropagation(); onToggle(); }} label="Show upload coverage" />
    </div>
  );
}

// Shown inside the card after tapping its i.
export function CourseCoverageInfo({ courseId, counts }: { courseId: string; counts?: CourseCounts }) {
  const router = useRouter();
  const c = courseCoverage(counts);
  const row = (label: string, n: number, goal: number, level: Level) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '4px 0' }}>
      <span style={{ ...muted, width: '92px', flexShrink: 0 }}>{label}</span>
      <Dots n={n} goal={goal} color={TONE[level]} />
      <span style={{ ...muted, flex: 1, textAlign: 'right' }}>{n >= goal ? `${n} available ✓` : `${n} available · at least ${goal - n} more`}</span>
    </div>
  );
  return (
    <div onClick={(e) => e.stopPropagation()} style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--border)', cursor: 'default' }}>
      {row('Handouts', c.handouts, MIN_HANDOUTS, c.handoutsLevel)}
      {row('Past questions', c.pastQuestions, MIN_PAST_QUESTIONS, c.pastQuestionsLevel)}
      {!c.complete && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
          <button onClick={() => router.push('/contribute?course=' + encodeURIComponent(courseId))} style={pill}>Upload</button>
        </div>
      )}
    </div>
  );
}

// The whole card is the button. Details appear on tap.
export function SemesterProgressCard({ courses, yearCourses, coverage, year, semester }: {
  courses: CourseLite[]; yearCourses: CourseLite[]; coverage: CoverageMap; year: number; semester: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  if (courses.length === 0) return null;

  const s = summarize(courses.map((c) => c.id), coverage);
  const y = yearCourses.length > 0 ? summarize(yearCourses.map((c) => c.id), coverage) : null;
  const lvl = (n: number): Level => (n === s.totalCourses ? 'done' : n > 0 ? 'partial' : 'missing');
  const hL = lvl(s.handoutCourses);
  const pL = lvl(s.pastQuestionCourses);
  const byId: Record<string, CourseLite> = {};
  courses.forEach((c) => { byId[c.id] = c; });

  const metric = (title: string, goal: string, n: number, level: Level) => (
    <div style={{ marginBottom: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
        <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)' }}>{title}</span>
        <span style={muted}>{n} of {s.totalCourses} courses</span>
      </div>
      <div style={{ height: '5px', borderRadius: '99px', background: 'var(--border)', overflow: 'hidden', marginTop: '6px' }}>
        <div style={{ width: (s.totalCourses ? Math.round((n / s.totalCourses) * 100) : 0) + '%', height: '100%', background: TONE[level], opacity: 0.85 }} />
      </div>
      <div style={{ ...muted, fontSize: '0.68rem', marginTop: '4px', opacity: 0.8 }}>{goal}</div>
    </div>
  );

  return (
    <div style={{ marginBottom: '14px', background: 'var(--navy-card)', border: '1px solid var(--border)', borderRadius: '12px', overflow: 'hidden' }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 14px', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
        <span style={{ ...muted, flex: 1 }}>Upload progress</span>
        <span style={{ fontSize: '0.74rem', color: TONE[hL] }}>H {s.handoutCourses}/{s.totalCourses}</span>
        <span style={{ fontSize: '0.74rem', color: TONE[pL] }}>PQ {s.pastQuestionCourses}/{s.totalCourses}</span>
        <InfoMark open={open} />
      </button>

      {open && (
        <div style={{ padding: '2px 14px 14px', borderTop: '1px solid var(--border)' }}>
          <p style={{ ...muted, margin: '12px 0 14px' }}>Year {year} · Semester {semester} &nbsp;|&nbsp; H = handouts, PQ = past questions</p>
          {metric('Handouts', "We'd love at least 1 handout per course", s.handoutCourses, hL)}
          {metric('Past questions', "We'd love at least 3 past questions per course", s.pastQuestionCourses, pL)}
          {y && <p style={{ ...muted, margin: '2px 0 12px' }}>Whole year: {y.completeCourses} of {y.totalCourses} courses complete</p>}

          {s.needy.length === 0 ? (
            <p style={{ fontSize: '0.75rem', color: TONE.done, margin: 0 }}>✓ Every course here is covered. More uploads are still welcome.</p>
          ) : (
            <>
              <button onClick={() => setListOpen(!listOpen)}
                style={{ width: '100%', textAlign: 'left', background: 'transparent', border: '1px solid var(--border)', borderRadius: '8px', padding: '9px 12px', color: 'var(--gold)', fontSize: '0.76rem', fontWeight: 600, cursor: 'pointer' }}>
                {listOpen ? '▾' : '▸'} {s.needy.length} course{s.needy.length !== 1 ? 's' : ''} still need uploads
              </button>
              {listOpen && (
                <div style={{ marginTop: '6px' }}>
                  <p style={{ ...muted, fontSize: '0.68rem', margin: '6px 2px' }}>✓ available &nbsp; ◐ some &nbsp; ○ none</p>
                  {s.needy.map(({ id, coverage: c }) => (
                    <div key={id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 2px', borderBottom: '1px solid var(--border)' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)' }}>{byId[id]?.name ?? id}</div>
                        <div style={{ ...muted, marginTop: '2px' }}>
                          <span style={{ color: TONE[c.handoutsLevel] }}>H {SYMBOL[c.handoutsLevel]}</span>
                          {'   '}
                          <span style={{ color: TONE[c.pastQuestionsLevel] }}>PQ {SYMBOL[c.pastQuestionsLevel]} {pqText(c.pastQuestions)}</span>
                        </div>
                      </div>
                      <button onClick={() => router.push('/contribute?course=' + encodeURIComponent(id))} style={pill}>Upload</button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
