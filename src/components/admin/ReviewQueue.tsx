// src/components/admin/ReviewQueue.tsx
'use client';

import { useState } from 'react';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db, auth } from '@/lib/firebase/config';
import { moveUploads, keepInYear, deptYearLabel, movedFromLabel } from '@/lib/moveUpload';
import { popList } from '@/lib/ui/popList';
import { Material } from '@/lib/firestore/materials';
import { CATEGORY_LABEL, normalizeCategory } from '@/lib/categories';
import { authFetch } from '@/lib/auth/authFetch';
import { logAdminAction } from '@/lib/analytics/tracker';
import { acceptMaterial, acceptBlockReason, CourseLite } from '@/lib/reviewApprove';

const KIND_LABEL: Record<string, string> = {
  handout: 'Handout', student_notes: "Student's notes", past_questions: 'Past questions',
  aoc: 'Areas of concentration', syllabus: 'Syllabus', textbook: 'Textbook', other: 'Other',
};
const CONF_COLOR: Record<string, string> = { high: '#22c55e', medium: '#eab308', low: '#ef4444' };

function arrangeLine(a: any): string {
  const st = a.arrangeStatus;
  const c = a.arrangeChunks || {};
  if (st === 'running') return 'Cleaning text… ' + (c.done ?? 0) + ' of ' + (c.total ?? '?') + ' parts';
  if (st === 'done') return c.kept > 0 ? 'Text cleaned · ' + c.kept + ' of ' + c.total + ' parts kept as original' : 'Text cleaned';
  if (st === 'failed') return 'Cleaning failed' + (a.arrangeError ? ': ' + a.arrangeError : '');
  return '';
}

// Group label and sort order for the Review list: Department + Year, with "No course matched" first.
function groupKey(c: CourseLite | null): string { return c ? String(c.department) + '|' + Number(c.year || 0) : 'none|0'; }
function groupLabel(c: CourseLite | null): string { return c ? deptYearLabel(c.department, c.year) : 'No course matched'; }

// Wraps every match of the course code in <mark> so an admin can spot it in the opening text.
function highlight(text: string, code?: string): React.ReactNode {
  const c = (code || '').trim();
  if (!c) return text;
  const pat = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  let parts: string[];
  try { parts = text.split(new RegExp('(' + pat + ')', 'i')); } catch { return text; }
  if (parts.length < 2) return text;
  return parts.map((p, i) => i % 2 === 1
    ? <mark key={i} style={{ background: 'rgba(234,179,8,0.28)', color: 'inherit', borderRadius: 3, padding: '0 2px' }}>{p}</mark>
    : p);
}

type Props = {
  materials: Material[];
  courses: CourseLite[];
  onEdit: (m: Material) => void;
  onChanged: () => void;
};

const btn = (primary: boolean, disabled?: boolean): React.CSSProperties => ({
  padding: '8px 14px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 700, cursor: disabled ? 'default' : 'pointer',
  border: primary ? 'none' : '1px solid var(--border)',
  background: primary ? 'var(--gold)' : 'transparent',
  color: primary ? 'var(--navy)' : 'var(--text-secondary)',
  opacity: disabled ? 0.5 : 1, minHeight: 36,
});

const chip = (on: boolean): React.CSSProperties => ({
  padding: '5px 12px', borderRadius: 99, fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer', minHeight: 30,
  border: on ? 'none' : '1px solid var(--border)', background: on ? 'var(--gold)' : 'transparent',
  color: on ? 'var(--navy)' : 'var(--text-secondary)',
});

export default function ReviewQueue({ materials, courses, onEdit, onChanged }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [firstPage, setFirstPage] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [bulk, setBulk] = useState<'idle' | 'confirm' | 'running'>('idle');
  const [bulkMsg, setBulkMsg] = useState('');
  const [reading, setReading] = useState(false);
  const [cleaned, setCleaned] = useState<Record<string, string>>({});
  const [showClean, setShowClean] = useState<Record<string, boolean>>({});
  const [openG, setOpenG] = useState<Record<string, boolean>>({});
  const [groupConfirm, setGroupConfirm] = useState<string | null>(null);
  const [onlyLook, setOnlyLook] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  function info(m: Material) {
    const a = m as any;
    const r = a.reading || null;
    const course = courses.find(c => c.id === a.suggestedCourseId) || null;
    const upYear = Number(a.uploadYear) || null;
    const yearFlag = !!(course && upYear && course.year !== upYear && !a.keepInYear);
    const deptFlag = !!(course && a.uploadDepartment && course.department !== a.uploadDepartment);
    const block = acceptBlockReason(a, courses);
    const ready = !!(r && r.confidence === 'high' && course && !yearFlag && !deptFlag && !block);
    return { a, r, course, upYear, yearFlag, deptFlag, block, ready };
  }

  const ready = materials.filter(m => info(m).ready);
  const unread = materials.filter(m => !(m as any).reading && (m as any).readStatus !== 'queued');

  async function toggle(m: Material) {
    if (open === m.id) { setOpen(null); return; }
    setOpen(m.id);
    if (firstPage[m.id] === undefined) {
      try {
        const s = await getDoc(doc(db, 'materials', m.id, 'body', 'reading'));
        const t = String((s.data() as any)?.firstPage ?? '');
        setFirstPage(p => ({ ...p, [m.id]: t || 'No cleaned preview yet.' }));
      } catch {
        setFirstPage(p => ({ ...p, [m.id]: 'Could not load the preview.' }));
      }
    }
  }

  async function restartClean(m: Material) {
    try {
      await authFetch('/api/admin/rearrange', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ materialIds: [m.id] }),
      });
    } catch { /* the line keeps showing the old state */ }
    onChanged();
  }

  async function toggleCleaned(m: Material) {
    const on = !showClean[m.id];
    setShowClean(p => ({ ...p, [m.id]: on }));
    if (on && cleaned[m.id] === undefined) {
      try {
        const d = await fetch('/api/material-body?materialId=' + encodeURIComponent(m.id) + '&v=cleaned').then(r => r.json());
        const t = String(d.extractedText ?? '');
        const cut = t.length > 6000 ? t.slice(0, 6000) + '\n\n… (first 6,000 characters shown)' : t;
        setCleaned(p => ({ ...p, [m.id]: cut || 'No text.' }));
      } catch {
        setCleaned(p => ({ ...p, [m.id]: 'Could not load the cleaned text.' }));
      }
    }
  }

  async function accept(m: Material) {
    setBusy(m.id);
    setErrs(e => ({ ...e, [m.id]: '' }));
    const out = await acceptMaterial(m as any, courses);
    if (!out.ok) setErrs(e => ({ ...e, [m.id]: out.error || 'Failed.' }));
    setBusy(null);
    if (out.ok) onChanged();
  }

  async function acceptAllConfident() {
    setBulk('running');
    let done = 0; let failed = 0;
    for (let i = 0; i < ready.length; i++) {
      setBulkMsg('Accepting ' + (i + 1) + ' of ' + ready.length + '…');
      const out = await acceptMaterial(ready[i] as any, courses);
      if (out.ok) done++; else { failed++; setErrs(e => ({ ...e, [ready[i].id]: out.error || 'Failed.' })); }
    }
    setBulkMsg(done + ' accepted' + (failed ? ', ' + failed + ' need attention' : '') + '.');
    setBulk('idle');
    onChanged();
  }

  async function readNow(ids: string[]) {
    if (ids.length === 0) return;
    setReading(true);
    try {
      await authFetch('/api/admin/read-now', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ materialIds: ids }),
      });
    } catch { /* the cards keep showing "not read yet" */ }
    setReading(false);
    onChanged();
  }

  async function switchCourse(m: Material, c: { id: string; name: string }) {
    try {
      await updateDoc(doc(db, 'materials', m.id), { suggestedCourseId: c.id, suggestedCourseName: c.name });
      onChanged();
    } catch {
      setErrs(e => ({ ...e, [m.id]: 'Could not change the course.' }));
    }
  }

  async function moveToCourseYear(m: Material, course: CourseLite) {
    const a = m as any;
    setBusy(m.id);
    try {
      await moveUploads([m.id], { dept: String(a.uploadDepartment || ''), year: Number(a.uploadYear) || 0 },
        { dept: String(course.department), year: Number(course.year) }, auth.currentUser?.email || '');
      onChanged();
    } catch { setErrs(e => ({ ...e, [m.id]: 'Could not move it.' })); }
    setBusy(null);
  }

  async function keepHere(m: Material) {
    setBusy(m.id);
    try { await keepInYear([m.id]); onChanged(); }
    catch { setErrs(e => ({ ...e, [m.id]: 'Could not keep it here.' })); }
    setBusy(null);
  }

  async function toggleLook(m: Material) {
    try { await updateDoc(doc(db, 'materials', m.id), { needsLook: !(m as any).needsLook }); onChanged(); }
    catch { setErrs(e => ({ ...e, [m.id]: 'Could not change the tag.' })); }
  }

  async function acceptGroup(list: Material[]) {
    setGroupConfirm(null);
    setBulk('running');
    let done = 0; let failed = 0;
    for (let i = 0; i < list.length; i++) {
      setBulkMsg('Accepting ' + (i + 1) + ' of ' + list.length + '…');
      const out = await acceptMaterial(list[i] as any, courses);
      if (out.ok) done++; else { failed++; setErrs(e => ({ ...e, [list[i].id]: out.error || 'Failed.' })); }
    }
    setBulkMsg(done + ' accepted' + (failed ? ', ' + failed + ' need attention' : '') + '.');
    setBulk('idle');
    onChanged();
  }

  async function quarantineRequest(m: Material): Promise<boolean> {
    try {
      const res = await authFetch('/api/admin/reindex-material', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ materialId: m.id, quarantine: true }),
      });
      if (!res.ok) throw new Error('Server returned ' + res.status);
      logAdminAction({ adminId: auth.currentUser?.uid ?? '', email: auth.currentUser?.email ?? '', action: 'material_quarantined', targetId: m.id, targetName: (m as any).fileName }).catch(() => {});
      return true;
    } catch {
      setErrs(e => ({ ...e, [m.id]: 'Could not quarantine it.' }));
      return false;
    }
  }

  async function quarantineOne(m: Material) {
    setBusy(m.id);
    const ok = await quarantineRequest(m);
    setBusy(null);
    if (ok) onChanged();
  }

  async function quarantineMany(list: Material[]) {
    setGroupConfirm(null);
    setBulk('running');
    let done = 0; let failed = 0;
    for (let i = 0; i < list.length; i++) {
      setBulkMsg('Quarantining ' + (i + 1) + ' of ' + list.length + '…');
      if (await quarantineRequest(list[i])) done++; else failed++;
    }
    setBulkMsg(done + ' quarantined' + (failed ? ', ' + failed + ' failed' : '') + '.');
    setBulk('idle');
    onChanged();
  }

  async function deleteOne(m: Material) {
    setConfirmDel(null);
    setBusy(m.id);
    try {
      const res = await fetch('/api/admin/delete-material', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ materialId: m.id, publicId: (m as any).publicId || null }),
      });
      if (!res.ok) throw new Error('Server returned ' + res.status);
      logAdminAction({ adminId: auth.currentUser?.uid ?? '', email: auth.currentUser?.email ?? '', action: 'material_deleted', targetId: m.id, targetName: (m as any).fileName, details: (m as any).publicId ?? '' }).catch(() => {});
      onChanged();
    } catch (e: any) {
      setErrs(p => ({ ...p, [m.id]: 'Delete failed. ' + (e?.message || '') }));
    }
    setBusy(null);
  }

  const lookCount = materials.filter(m => (m as any).needsLook).length;
  const shown = onlyLook ? materials.filter(m => (m as any).needsLook) : materials;
  const groupsOf = (() => {
    const map: Record<string, { key: string; label: string; dept: string; year: number; items: Material[] }> = {};
    shown.forEach(m => {
      const c = info(m).course;
      const k = groupKey(c);
      if (!map[k]) map[k] = { key: k, label: groupLabel(c), dept: c ? String(c.department) : '', year: c ? Number(c.year || 0) : 0, items: [] };
      map[k].items.push(m);
    });
    return Object.keys(map).map(k => map[k]).sort((x, y) =>
      (x.key === 'none|0' ? -1 : y.key === 'none|0' ? 1 : x.dept.localeCompare(y.dept) || x.year - y.year));
  })();
  const firstReady = groupsOf.find(g => g.items.some(m => info(m).ready));
  const defaultOpen = (firstReady || groupsOf[0] || { key: '' }).key;
  const isGroupOpen = (k: string) => (openG[k] === undefined ? k === defaultOpen : openG[k]);

  if (materials.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '60px 20px' }}>
        <p style={{ fontSize: '2rem', marginBottom: 8 }}>✓</p>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>All clear. Nothing to review.</p>
      </div>
    );
  }

  return (
    <div ref={popList} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
          {materials.length} to review · {ready.length} ready to accept
        </span>
        {ready.length > 0 && bulk === 'idle' && (
          <button onClick={() => setBulk('confirm')} style={btn(true)}>Accept all confident ({ready.length})</button>
        )}
        {bulk === 'confirm' && (
          <>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Approve and index {ready.length} files?</span>
            <button onClick={acceptAllConfident} style={btn(true)}>Yes, accept</button>
            <button onClick={() => setBulk('idle')} style={btn(false)}>Cancel</button>
          </>
        )}
        {unread.length > 0 && bulk === 'idle' && (
          <button onClick={() => readNow(unread.map(m => m.id))} disabled={reading} style={btn(false, reading)}>
            {reading ? 'Sending…' : 'Read ' + unread.length + ' unread now'}
          </button>
        )}
      </div>
      {bulkMsg && <p style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{bulkMsg}</p>}

      {lookCount > 0 && (
        <div style={{ display: 'flex', gap: 6 }}>
          <button onClick={() => setOnlyLook(false)} style={chip(!onlyLook)}>All</button>
          <button onClick={() => setOnlyLook(true)} style={chip(onlyLook)}>Needs a look · {lookCount}</button>
        </div>
      )}

      {groupsOf.map(g => {
        const gReady = g.items.filter(m => info(m).ready);
        const gOpen = isGroupOpen(g.key);
        return (
          <div key={g.key} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button onClick={() => setOpenG(p => ({ ...p, [g.key]: !gOpen }))} style={{
              display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', cursor: 'pointer',
              background: 'transparent', border: 'none', borderBottom: '1px solid var(--border)', padding: '8px 2px', minHeight: 40,
            }}>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem', width: 12 }}>{gOpen ? '▾' : '▸'}</span>
              <span style={{ flex: 1, fontFamily: 'Georgia, serif', fontSize: '0.92rem', fontWeight: 700, color: g.key === 'none|0' ? '#eab308' : 'var(--gold)' }}>{g.label}</span>
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {g.items.length}{gReady.length > 0 ? ' · ' + gReady.length + ' ready' : ''}
              </span>
            </button>
            {gOpen && gReady.length > 0 && bulk === 'idle' && (
              groupConfirm === g.key ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Approve and index {gReady.length} files?</span>
                  <button onClick={() => acceptGroup(gReady)} style={btn(true)}>Yes, accept</button>
                  <button onClick={() => setGroupConfirm(null)} style={btn(false)}>Cancel</button>
                </div>
              ) : (
                <div><button onClick={() => setGroupConfirm(g.key)} style={btn(false)}>Accept confident here ({gReady.length})</button></div>
              )
            )}
            {gOpen && g.key === 'none|0' && bulk === 'idle' && (
              groupConfirm === 'q|' + g.key ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>Quarantine {g.items.length} files? They stay stored and can be restored.</span>
                  <button onClick={() => quarantineMany(g.items)} style={btn(true)}>Yes, quarantine</button>
                  <button onClick={() => setGroupConfirm(null)} style={btn(false)}>Cancel</button>
                </div>
              ) : (
                <div><button onClick={() => setGroupConfirm('q|' + g.key)} style={btn(false)}>Quarantine all ({g.items.length})</button></div>
              )
            )}
            {gOpen && (
            <div ref={popList} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {g.items.map(m => {
        const { a, r, course, upYear, yearFlag, deptFlag, block, ready: isReady } = info(m);
        const kind = r ? (r.handwritten ? 'Handwritten notes' : (KIND_LABEL[r.kind] || 'Other')) : (CATEGORY_LABEL[normalizeCategory(a.category)] || '');
        const conf = r?.confidence || a.confidence || '';
        const isOpen = open === m.id;
        const alts: any[] = [];
        if (r?.course && (!course || r.course.id !== course.id)) alts.push(r.course);
        (r?.alsoFits || []).forEach((c: any) => { if (!course || c.id !== course.id) alts.push(c); });
        return (
          <div key={m.id} style={{ background: 'var(--navy-card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: 2 }}>
                  {course ? ((course.code ? course.code + ' · ' : '') + course.name) : 'No course matched'}
                </p>
                <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {(r?.title || a.fileName || '')}{course ? ' · Year ' + course.year + ' · Sem ' + course.semester : ''}
                </p>
              </div>
              {conf && <span style={{ fontSize: '0.64rem', fontWeight: 700, color: CONF_COLOR[conf] || 'var(--text-muted)', whiteSpace: 'nowrap' }}>● {conf}</span>}
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
              {kind && <span style={{ fontSize: '0.64rem', background: 'rgba(196,160,80,0.1)', color: 'var(--gold)', borderRadius: 99, padding: '2px 8px' }}>{kind}</span>}
              {!r && <span style={{ fontSize: '0.64rem', color: 'var(--text-muted)' }}>{a.readStatus === 'queued' ? 'AI is reading…' : a.readStatus === 'failed' ? 'AI could not read it' : 'Not read by AI yet'}</span>}
              {a.needsLook && !(yearFlag || deptFlag) && <button onClick={() => toggleLook(m)} style={{ fontSize: '0.64rem', padding: '2px 8px', borderRadius: 99, cursor: 'pointer', background: 'rgba(234,179,8,0.12)', border: 'none', color: '#eab308' }}>Needs a look ✓</button>}
              {movedFromLabel(a) && <span style={{ fontSize: '0.64rem', color: 'var(--text-muted)' }}>Moved from {movedFromLabel(a)}</span>}
              {a.wordCount ? <span style={{ fontSize: '0.64rem', color: 'var(--text-muted)' }}>{Number(a.wordCount).toLocaleString()} words</span> : null}
              {(a.arrangeStatus === 'failed' || (a.arrangeStatus === 'running' && Date.now() - Date.parse(a.arrangeStartedAt || '') > 15 * 60 * 1000)) && (
                <button onClick={() => restartClean(m)} style={{ fontSize: '0.64rem', padding: '2px 8px', borderRadius: 99, cursor: 'pointer', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>Restart cleaning</button>
              )}
              {arrangeLine(a) && <span style={{ fontSize: '0.64rem', color: a.arrangeStatus === 'failed' ? '#ef4444' : 'var(--text-muted)' }}>{arrangeLine(a)}</span>}
            </div>

            {r?.summary && (
              <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 6,
                display: isOpen ? 'block' : '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {r.summary}
              </p>
            )}

            {(yearFlag || deptFlag) && course && (
              <div style={{ border: '1px solid rgba(234,179,8,0.45)', borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 10, rowGap: 3, fontSize: '0.72rem', marginBottom: 6 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Uploaded to</span>
                  <span style={{ color: 'var(--text-primary)' }}>{deptYearLabel(a.uploadDepartment, upYear)}</span>
                  <span style={{ color: '#eab308' }}>AI places it</span>
                  <span style={{ color: 'var(--text-primary)' }}>{deptYearLabel(course.department, course.year)} · Sem {course.semester} · {course.name}</span>
                </div>
                {r?.reason && (
                  <p style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', lineHeight: 1.45, marginBottom: 8,
                    display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>Why: {r.reason}</p>
                )}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button onClick={() => moveToCourseYear(m, course)} disabled={busy === m.id} style={btn(true, busy === m.id)}>
                    Move to {deptFlag ? deptYearLabel(course.department, course.year) : 'Year ' + course.year}
                  </button>
                  <button onClick={() => keepHere(m)} disabled={busy === m.id} style={btn(false, busy === m.id)}>Keep here</button>
                  <button onClick={() => toggleLook(m)} style={btn(false)}>{a.needsLook ? 'Tagged ✓' : 'Needs a look'}</button>
                </div>
              </div>
            )}

            {alts.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Also fits:</span>
                {alts.slice(0, 4).map((c: any) => (
                  <button key={c.id} onClick={() => switchCourse(m, c)} style={{
                    fontSize: '0.66rem', padding: '3px 9px', borderRadius: 99, cursor: 'pointer',
                    background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)',
                  }}>
                    {(c.code || c.name)} · Y{c.year || '?'} S{c.semester || '?'}
                  </button>
                ))}
              </div>
            )}

            {errs[m.id] && <p style={{ fontSize: '0.72rem', color: '#ef4444', marginBottom: 6 }}>{errs[m.id]}</p>}
            {!isReady && block && !errs[m.id] && <p style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: 6 }}>{block}</p>}

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {course && (
                <button onClick={() => accept(m)} disabled={!!block || busy === m.id || bulk === 'running'} style={btn(true, !!block || busy === m.id || bulk === 'running')}>
                  {busy === m.id ? 'Accepting…' : 'Accept'}
                </button>
              )}
              <button onClick={() => onEdit(m)} style={btn(!course)}>{course ? 'Edit' : 'Pick course'}</button>
              {!course && (
                <button onClick={() => quarantineOne(m)} disabled={busy === m.id || bulk === 'running'} style={btn(false, busy === m.id || bulk === 'running')}>
                  {busy === m.id ? 'Working…' : 'Quarantine'}
                </button>
              )}
              {!course && (
                <button onClick={() => setConfirmDel(m.id)} disabled={busy === m.id || bulk === 'running'}
                  style={{ ...btn(false, busy === m.id || bulk === 'running'), color: '#ef4444', borderColor: 'rgba(239,68,68,0.45)' }}>Delete</button>
              )}
              {!r && a.readStatus !== 'queued' && (
                <button onClick={() => readNow([m.id])} disabled={reading} style={btn(false, reading)}>Read now</button>
              )}
              <button onClick={() => toggle(m)} style={{ marginLeft: 'auto', background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: '0.72rem', cursor: 'pointer' }}>
                {isOpen ? 'Hide ▴' : 'Details ▾'}
              </button>
            </div>

            {confirmDel === m.id && (
              <div style={{ marginTop: 8, border: '1px solid rgba(239,68,68,0.45)', borderRadius: 10, padding: '10px 12px' }}>
                <p style={{ fontSize: '0.74rem', color: 'var(--text-primary)', lineHeight: 1.45, marginBottom: 8 }}>
                  Delete this file for good? The original is removed from storage too. This cannot be undone.
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => deleteOne(m)} style={{ ...btn(false), background: '#ef4444', color: '#fff', border: 'none' }}>Yes, delete</button>
                  <button onClick={() => setConfirmDel(null)} style={btn(false)}>Cancel</button>
                </div>
              </div>
            )}

            {isOpen && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                {r?.keyPoints?.length > 0 && (
                  <ul style={{ margin: '0 0 10px 16px', padding: 0, fontSize: '0.74rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    {r.keyPoints.map((k: string, i: number) => <li key={i}>{k}</li>)}
                  </ul>
                )}
                {r?.reason && <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: 8 }}>Why: {r.reason}</p>}
                <p style={{ fontSize: '0.66rem', color: 'var(--text-muted)', marginBottom: 4 }}>Opening of the file (cleaned text, not the original)</p>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.55,
                  maxHeight: 260, overflowY: 'auto', background: 'rgba(255,255,255,0.03)', borderRadius: 8, padding: 10 }}>
                  {firstPage[m.id] === undefined ? 'Loading…' : highlight(firstPage[m.id], course?.code)}
                </div>
                {a.arrangeStatus === 'done' && (
                  <div style={{ marginTop: 8 }}>
                    <button onClick={() => toggleCleaned(m)} style={btn(false)}>{showClean[m.id] ? 'Hide cleaned text' : 'Show cleaned text'}</button>
                    {showClean[m.id] && (
                      <div style={{ marginTop: 8, fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.55,
                        maxHeight: 320, overflowY: 'auto', background: 'rgba(255,255,255,0.03)', borderRadius: 8, padding: 10 }}>
                        {cleaned[m.id] === undefined ? 'Loading…' : cleaned[m.id]}
                      </div>
                    )}
                  </div>
                )}
                <p style={{ fontSize: '0.64rem', color: 'var(--text-muted)', marginTop: 6 }}>
                  {a.fileName} · {a.uploaderEmail || 'unknown uploader'}
                </p>
              </div>
            )}
          </div>
        );
      })}
            </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
