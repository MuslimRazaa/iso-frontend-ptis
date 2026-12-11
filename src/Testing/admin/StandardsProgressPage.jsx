import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ClipboardCheck, ChevronDown, ChevronRight, CheckCircle2, XCircle, MinusCircle, AlertTriangle, Download } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { API_BASE_URL as HOST_API_BASE_URL } from '../../config/api';
import PaginationBar from '../../components/PaginationBar';
import ClearFilterButton from '../../components/ClearFilterButton';
import StyledSelect from '../../components/StyledSelect';
import { parseTestDate, validityEnd, baseOf, EXPIRY_WINDOW_DAYS } from '../certificateExpiry';
import '../PTIS_App.css';

/*
 * Standards Progress — for one employee: which standards he or she has passed, which were attempted but not
 * passed yet, and which were never attempted; and the other way round, for one standard: who has not passed it.
 *
 * Read-only, worked out from the data the Testing module already holds:
 *   - the standards list          GET /api/standards/legacy
 *   - the employees               GET /api/employees/legacy
 *   - every test result           GET /api/test-results/legacy
 * A standard counts as Passed when the employee has at least one Pass for it (a later Fail does not undo it).
 * Attempted but never passed = Not passed yet. A listed standard with no result at all = Not attempted.
 *
 * Validity follows the Certificates tab: only a General + Specific pair that are both passed carries the five-year
 * validity (to the day before the fifth anniversary of the latest General pass, utils certificateExpiry.js). When
 * that has run out, both standards read Expired — until a retest is taken after the expiry day and failed, when
 * they read Not passed yet (a pass moves the validity on, so they are Passed again).
 */

const PAGE_SIZE = 25;

const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
// Operation / Operations department staff, except drivers (whoever's designation says driver).
const isTracked = (e) => /^operations?$/i.test(String(e.Department || '').trim()) && !/driver/i.test(String(e.Designation || ''));
const isPass = (s) => norm(s) === 'pass';

// "DD-MM-YYYY hh:mm:ss AM/PM" (Asia/Karachi) → a number to sort by.
const epochOf = (s) => {
  const m = String(s ?? '').match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+(AM|PM)/i);
  if (!m) return 0;
  const [, dd, mm, yyyy, hh, mi, ss, ap] = m;
  const h = (Number(hh) % 12) + (ap.toUpperCase() === 'PM' ? 12 : 0);
  return Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), h - 5, Number(mi), Number(ss));
};
const dayOf = (s) => String(s ?? '').trim().split(/\s+/)[0] || '—';
const pctOf = (s) => {
  const n = parseFloat(String(s ?? '').replace('%', ''));
  return Number.isFinite(n) ? `${Math.round(n * 100) / 100}%` : '';
};

const fmtDate = (d) => `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
// Where one standard stands for one employee: a pass whose validity ran out is Expired, or Not passed yet once a retest failed.
const stateOf = (rec) => {
  if (!rec) return 'notAttempted';
  if (rec.passes === 0) return 'notPassed';
  const v = rec.validity;
  return v && v.status === 'expired' ? (v.retestFailed ? 'notPassed' : 'expired') : 'passed';
};
// The validity, in words (null when the standard carries none).
const validityText = (rec) => {
  const v = rec && rec.validity;
  if (!v) return null;
  if (v.status === 'expired') return v.retestFailed ? `Expired on ${fmtDate(v.expiry)} · retest failed on ${v.retestFailed.date}` : `Expired on ${fmtDate(v.expiry)} · retest needed`;
  if (v.status === 'soon') return `Valid until ${fmtDate(v.expiry)} · expires in ${v.daysLeft} day${v.daysLeft === 1 ? '' : 's'}`;
  return `Valid until ${fmtDate(v.expiry)}`;
};

const th = { padding: '18px 20px', fontWeight: 700, fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#8a8a95' };

// The three states, in the colours the rest of the module uses for green / red / grey badges.
const TONES = {
  passed: { bg: '#e8f5e9', fg: '#27ae60', label: 'Passed' },
  expired: { bg: '#fff4e0', fg: '#d98200', label: 'Expired' },
  notPassed: { bg: '#fee', fg: '#c00', label: 'Not passed yet' },
  notAttempted: { bg: '#f1f1f4', fg: '#8a8a95', label: 'Not attempted' },
};

const Pill = ({ tone, children, title }) => (
  <span title={title} style={{
    backgroundColor: TONES[tone].bg, color: TONES[tone].fg, padding: '4px 12px', borderRadius: 28,
    fontSize: '0.9em', fontWeight: 600, display: 'inline-block', minWidth: 28, textAlign: 'center',
  }}>{children}</span>
);

const StandardsProgressPage = ({ showToast }) => {
  const API_BASE_URL = (HOST_API_BASE_URL || '').replace(/\/$/, '');
  const { isDarkMode } = useTheme();
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1200));
  const isMobile = viewportWidth <= 768;
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const colors = {
    cardBg: isDarkMode ? '#1e293b' : 'white',
    cardAltBg: isDarkMode ? '#0f172a' : '#f8f9fa',
    border: isDarkMode ? '#334155' : '#e9ecef',
    text: isDarkMode ? '#ffffff' : '#2c3e50',
    textMuted: isDarkMode ? '#d1d5db' : '#7f8c8d',
    inputBg: isDarkMode ? '#0f172a' : 'white',
    inputBorder: isDarkMode ? '#334155' : '#dee2e6',
    tableRowBg: '#2d3748',
    rowHover: isDarkMode ? '#3d4a5a' : '#f8f9fa',
  };
  const rowBg = isDarkMode ? colors.tableRowBg : colors.cardBg;

  const [standardsList, setStandardsList] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [view, setView] = useState('employee');            // 'employee' | 'standard' | 'untested'
  const [search, setSearch] = useState('');
  const [empFilter, setEmpFilter] = useState('all');       // all | notPassed | expired | allPassed | none
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState('');
  const tableRef = useRef(null);
  const [pdfBusy, setPdfBusy] = useState('');   // which download is being prepared
  const [stdName, setStdName] = useState('');
  const stdKey = norm(stdName);
  const [stdFilter, setStdFilter] = useState('notPassed'); // notPassed | expired | notAttempted | passed | all

  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const get = async (p) => {
          const r = await fetch(`${API_BASE_URL}${p}`);
          if (!r.ok) throw new Error(`${p}: ${r.status}`);
          const j = await r.json();
          return Array.isArray(j) ? j : [];
        };
        const [s, e, r] = await Promise.all([get('/api/standards/legacy'), get('/api/employees/legacy'), get('/api/test-results/legacy')]);
        if (stale) return;
        setStandardsList(s); setEmployees(e); setResults(r); setFailed(false);
      } catch (err) {
        console.error('Standards progress: could not load', err);
        if (!stale) { setFailed(true); if (showToast) showToast('Failed to load the standards progress', 'error'); }
      } finally {
        if (!stale) setLoading(false);
      }
    })();
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every standard: the listed ones, then any name that only shows up in old results.
  const standards = useMemo(() => {
    const out = new Map();
    for (const s of standardsList) {
      const key = norm(s.Standard_List);
      if (key && !out.has(key)) out.set(key, { key, name: String(s.Standard_List).trim(), listed: true });
    }
    for (const r of results) {
      const key = norm(r.STANDARD);
      if (key && !out.has(key)) out.set(key, { key, name: String(r.STANDARD).trim(), listed: false });
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [standardsList, results]);

  // Per employee: what happened with each standard.
  const people = useMemo(() => {
    const byId = new Map();
    const person = (id, name) => {
      const k = String(id ?? '').trim();
      if (!k) return null;
      if (!byId.has(k)) byId.set(k, { id: k, name: String(name || '').trim(), recs: new Map() });
      const p = byId.get(k);
      if (!p.name && name) p.name = String(name).trim();
      return p;
    };
    for (const e of employees) person(e.ID, e.Name);
    for (const r of results) {
      const p = person(r.ID, r.NAME);
      const key = norm(r.STANDARD);
      if (!p || !key) continue;
      let rec = p.recs.get(key);
      if (!rec) { rec = { attempts: 0, passes: 0, fails: 0, last: null, lastPass: null, items: [], validity: null }; p.recs.set(key, rec); }
      const e = epochOf(r.DATE);
      const item = { status: isPass(r.STATUS) ? 'Pass' : 'Fail', pct: pctOf(r.PERCENTAGE), date: dayOf(r.DATE), epoch: e };
      rec.items.push({ ...item, at: parseTestDate(r.DATE) });
      rec.attempts += 1;
      if (item.status === 'Pass') { rec.passes += 1; if (!rec.lastPass || e >= rec.lastPass.epoch) rec.lastPass = item; } else rec.fails += 1;
      if (!rec.last || e >= rec.last.epoch) rec.last = item;
    }
    const listed = standards.filter((s) => s.listed);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // Only the Operation department's staff are tracked here — drivers left out — and only once they have a test result.
    const operationsIds = new Set(employees.filter(isTracked).map((e) => String(e.ID ?? '').trim()));
    return [...byId.values()].filter((p) => operationsIds.has(p.id) && p.recs.size > 0).map((p) => {
      // Validity, as the Certificates tab has it: a General + Specific pair, both passed, dated from the latest General pass.
      const pairs = new Map();
      for (const s of standards) {
        const rec = p.recs.get(s.key);
        if (!rec || /practical/i.test(s.name)) continue;
        const kind = /general/i.test(s.name) ? 'general' : /specific/i.test(s.name) ? 'specific' : null;
        if (!kind) continue;
        const base = baseOf(s.name).toLowerCase();
        const g = pairs.get(base) || { general: null, specific: null, recs: [], fails: [] };
        for (const it of rec.items) {
          if (!it.at) continue;
          if (it.status === 'Pass') { if (!g[kind] || it.at > g[kind]) g[kind] = it.at; } else g.fails.push(it);
        }
        g.recs.push(rec);
        pairs.set(base, g);
      }
      for (const g of pairs.values()) {
        if (!g.general || !g.specific) continue;
        const expiry = validityEnd(g.general);
        const daysLeft = Math.round((expiry - today) / 86400000);
        const status = daysLeft < 0 ? 'expired' : daysLeft <= EXPIRY_WINDOW_DAYS ? 'soon' : 'valid';
        // A retest is a test taken after the expiry day; failed, it leaves the employee with no valid pass.
        const retest = status === 'expired' ? g.fails.filter((f) => f.at > expiry).sort((a, b) => b.epoch - a.epoch)[0] || null : null;
        for (const rec of g.recs) if (rec.passes > 0) rec.validity = { expiry, daysLeft, status, retestFailed: retest };
      }
      const passed = []; const expired = []; const notPassed = []; const notAttempted = [];
      for (const s of standards) {
        const rec = p.recs.get(s.key);
        const st = stateOf(rec);
        if (st === 'passed') passed.push({ ...s, rec });
        else if (st === 'expired') expired.push({ ...s, rec });
        else if (st === 'notPassed') notPassed.push({ ...s, rec });
      }
      for (const s of listed) if (!p.recs.has(s.key)) notAttempted.push(s);
      return { ...p, passed, expired, notPassed, notAttempted, attempted: passed.length + expired.length + notPassed.length };
    }).sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  }, [employees, results, standards]);

  const q = norm(search);
  // The same staff who have not taken a single test (the "Not Attempted" tab).
  const untested = useMemo(() => {
    const tested = new Set(results.filter((r) => norm(r.STANDARD)).map((r) => String(r.ID ?? '').trim()));
    return employees.filter(isTracked)
      .map((e) => ({ id: String(e.ID ?? '').trim(), name: String(e.Name || '').trim(), designation: String(e.Designation || '').trim() }))
      .filter((e) => e.id && !tested.has(e.id))
      .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  }, [employees, results]);
  const filteredUntested = useMemo(() => untested.filter((e) => !q || norm(e.name).includes(q) || norm(e.id).includes(q)), [untested, q]);

  const totals = useMemo(() => ({
    people: people.length,
    withNotPassed: people.filter((p) => p.notPassed.length).length,
    withExpired: people.filter((p) => p.expired.length).length,
    allPassed: people.filter((p) => p.attempted > 0 && !p.notPassed.length && !p.expired.length).length,
    none: people.filter((p) => p.attempted === 0).length,
  }), [people]);

  const filteredPeople = useMemo(() => people.filter((p) => {
    if (q && !norm(p.name).includes(q) && !norm(p.id).includes(q)) return false;
    if (empFilter === 'notPassed') return p.notPassed.length > 0;
    if (empFilter === 'expired') return p.expired.length > 0;
    if (empFilter === 'allPassed') return p.attempted > 0 && !p.notPassed.length && !p.expired.length;
    if (empFilter === 'none') return p.attempted === 0;
    return true;
  }), [people, q, empFilter]);

  // For one standard: everyone, with where they stand on it.
  const stdRows = useMemo(() => {
    if (!stdKey) return [];
    return people.map((p) => {
      const rec = p.recs.get(stdKey);
      return { id: p.id, name: p.name, rec, state: stateOf(rec) };
    }).filter((r) => (stdFilter === 'all' ? true : r.state === stdFilter)
      && (!q || norm(r.name).includes(q) || norm(r.id).includes(q)));
  }, [people, stdKey, stdFilter, q]);
  const stdCounts = useMemo(() => {
    const c = { passed: 0, expired: 0, notPassed: 0, notAttempted: 0 };
    if (stdKey) for (const p of people) c[stateOf(p.recs.get(stdKey))] += 1;
    return c;
  }, [people, stdKey]);

  // The report as a PDF, made by the server with the company header and footer; what is on screen is what it holds.
  const downloadPdf = async (busyKey, query, fileName) => {
    if (pdfBusy) return;
    setPdfBusy(busyKey);
    try {
      const r = await fetch(`${API_BASE_URL}/api/test-results/admin/progress-pdf?${new URLSearchParams(query)}`);
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Server error ${r.status}`);
      }
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      console.error('Standards progress: PDF failed', err);
      if (showToast) showToast(`Could not create the PDF: ${err.message}`, 'error');
    } finally {
      setPdfBusy('');
    }
  };
  const downloadEmployee = (p) => downloadPdf(`emp:${p.id}`, { view: 'employee', id: p.id }, `Standards Progress - ${p.name || p.id}`);
  const downloadView = () => (view === 'employee'
    ? downloadPdf('view', { view: 'employees', filter: empFilter, search }, 'Standards Progress - All Employees')
    : view === 'untested'
      ? downloadPdf('view', { view: 'untested', search }, 'Standards Progress - Never Given Test')
      : downloadPdf('view', { view: 'standard', standard: stdName, status: stdFilter, search }, `Standards Progress - ${stdName}`));
  const canDownloadView = !loading && !failed && (view !== 'standard' || Boolean(stdKey));

  // An open details row closes on a click anywhere outside the table.
  useEffect(() => {
    if (!openId) return undefined;
    const onDown = (e) => { if (tableRef.current && !tableRef.current.contains(e.target)) setOpenId(''); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openId]);

  useEffect(() => { setPage(1); }, [search, empFilter, view, stdKey, stdFilter]);
  const rows = view === 'employee' ? filteredPeople : view === 'untested' ? filteredUntested : stdRows;
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  // A card lifts and its border shows, in its own colour, while the pointer is on it (the chosen one always shows it).
  const lift = (e, on, tone, active) => {
    e.currentTarget.style.transform = on ? 'translateY(-2px)' : 'translateY(0)';
    e.currentTarget.style.boxShadow = on ? '0 6px 16px rgba(0, 0, 0, 0.08)' : '';
    e.currentTarget.style.borderColor = on || active ? tone : colors.border;
  };

  // Same look as the Practical Results tabs.
  const segBtn = (active) => ({
    padding: '10px 18px', borderRadius: 28, fontFamily: 'inherit', fontSize: 'inherit',
    border: active ? '2px solid #d7263d' : `2px solid ${colors.inputBorder || colors.border}`,
    background: active ? 'linear-gradient(120deg, #b91c3c, #d7263d)' : colors.cardBg,
    color: active ? '#fff' : colors.text,
    fontWeight: 700, letterSpacing: '0.2px', cursor: 'pointer', transition: 'all 0.2s ease',
    boxShadow: active ? '0 10px 18px rgba(215, 38, 61, 0.25)' : '0 4px 10px rgba(0,0,0,0.08)',
    display: 'inline-flex', alignItems: 'center', gap: 8,
  });

  const statCard = (label, value, tone, hint, onClick, active) => (
    <button type="button" key={label} onClick={onClick}
      onMouseEnter={(e) => lift(e, true, tone, active)} onMouseLeave={(e) => lift(e, false, tone, active)}
      style={{
        flex: '1 1 190px', textAlign: 'left', cursor: 'pointer', padding: '16px 20px', borderRadius: 20, fontFamily: 'inherit',
        background: colors.cardBg, color: colors.text, transition: 'all 0.2s ease',
        border: `2px solid ${active ? tone : colors.border}`,
      }}>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#8a8a95' }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, color: tone, marginTop: 4 }}>{value}</div>
      <div style={{ fontSize: 12.5, color: colors.textMuted, marginTop: 2 }}>{hint}</div>
    </button>
  );

  const group = (title, tone, Icon, items, render, empty) => (
    <div style={{ minWidth: 0, background: colors.cardBg, border: `1px solid ${colors.border}`, borderRadius: 20, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 8, background: TONES[tone].bg, color: TONES[tone].fg, fontWeight: 700, fontSize: 13.5 }}>
        <Icon size={16} /> {title} <span style={{ marginLeft: 'auto' }}>{items.length}</span>
      </div>
      <div style={{ padding: items.length ? '4px 0' : '14px 16px' }}>
        {items.length === 0 ? <span style={{ color: colors.textMuted, fontSize: 13 }}>{empty}</span> : items.map(render)}
      </div>
    </div>
  );
  const line = (key, name, sub) => (
    <div key={key} style={{ padding: '9px 16px', borderBottom: `1px solid ${colors.border}` }}>
      <div style={{ fontWeight: 600, fontSize: 13.5, color: colors.text, wordBreak: 'break-word' }}>{name}</div>
      {sub && <div style={{ fontSize: 12.5, color: colors.textMuted, marginTop: 2 }}>{sub}</div>}
    </div>
  );
  const attemptsText = (rec) => `${rec.attempts} attempt${rec.attempts === 1 ? '' : 's'}${rec.fails ? ` (${rec.fails} failed)` : ''}`;

  const detail = (p) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16, alignItems: 'start', padding: '18px 24px', background: colors.cardAltBg }}>
      {group('Not passed yet', 'notPassed', XCircle, p.notPassed,
        (s) => line(s.key, s.name, s.rec.validity
          ? `Passed on ${s.rec.lastPass.date} · ${validityText(s.rec)} · ${attemptsText(s.rec)}`
          : `${attemptsText(s.rec)} · last: ${s.rec.last.status}${s.rec.last.pct ? ` ${s.rec.last.pct}` : ''} on ${s.rec.last.date}`),
        'Nothing — every attempted standard is passed.')}
      {group('Expired', 'expired', AlertTriangle, p.expired,
        (s) => line(s.key, s.name, `Passed on ${s.rec.lastPass.date} · ${validityText(s.rec)} · ${attemptsText(s.rec)}`),
        'No standard has run out of validity.')}
      {group('Passed', 'passed', CheckCircle2, p.passed,
        (s) => line(s.key, s.name, `Passed on ${s.rec.lastPass.date}${s.rec.lastPass.pct ? ` · ${s.rec.lastPass.pct}` : ''} · ${attemptsText(s.rec)}${s.rec.validity ? ` · ${validityText(s.rec)}` : ''}`),
        'No standard passed yet.')}
      {group('Not attempted', 'notAttempted', MinusCircle, p.notAttempted, (s) => line(s.key, s.name), 'Every listed standard has been attempted.')}
    </div>
  );

  const emptyText = loading ? 'Loading…' : failed ? 'Could not load the data. Please refresh.'
    : view === 'standard' && !stdKey ? 'Choose a standard above to see who has not passed it.'
    : view === 'untested' ? (search ? 'No matching results found' : 'Every employee has taken at least one test on this website.')
    : (search || empFilter !== 'all' || (view === 'standard' && stdFilter !== 'all')) ? 'No matching results found' : 'No employees found.';
  const anyFilter = Boolean(search) || (view === 'employee' ? empFilter !== 'all' : false);

  return (
    <div style={{ width: '100%', padding: isMobile ? '0 6px' : 0 }}>
      <article className="panel" style={{ marginBottom: 25, padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '20px 28px', borderBottom: '1px solid #ececf0', display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: '#fff5f5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ClipboardCheck size={20} color="#d7263d" />
          </div>
          <div style={{ textAlign: 'left' }}>
            <p className="eyebrow" style={{ margin: 0 }}>Standards Progress</p>
            <h3 style={{ margin: 0, marginTop: 4, fontSize: '1.1em', fontWeight: 600, textAlign: 'left' }}>Track which standards each employee has passed and which are still pending</h3>
          </div>
        </div>

        <div style={{ padding: '20px 25px', backgroundColor: colors.cardAltBg, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: isMobile ? '100%' : 240 }}>
            <input
              type="text"
              placeholder="Search by employee name or ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: '100%', padding: '10px 15px', border: `1px solid ${colors.inputBorder}`, borderRadius: 16, fontSize: '0.95em', boxSizing: 'border-box', outline: 'none', backgroundColor: colors.inputBg, color: colors.text }}
            />
          </div>
          {view === 'standard' && (
            <div style={{ minWidth: isMobile ? '100%' : 280 }}>
              <StyledSelect
                value={stdName}
                onChange={setStdName}
                options={standards.map((s) => s.name)}
                emptyOptionLabel="— Choose a standard —"
                style={{ width: '100%', padding: '10px 15px', border: `1px solid ${colors.inputBorder}`, borderRadius: 16, fontSize: '0.95em', boxSizing: 'border-box', outline: 'none', backgroundColor: colors.inputBg, color: colors.text, cursor: 'pointer' }}
              />
            </div>
          )}
          <ClearFilterButton visible={anyFilter} onClick={() => { setSearch(''); setEmpFilter('all'); setPage(1); }} />
          <button
            type="button"
            disabled={!canDownloadView || Boolean(pdfBusy)}
            title={view === 'standard' && !stdKey ? 'Choose a standard first' : 'Download what is shown below as a PDF'}
            onClick={downloadView}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '10px 22px', borderRadius: 999, border: '1px solid transparent',
              background: 'linear-gradient(120deg, #b91c3c, #d7263d)', color: '#fff', fontSize: 14, fontWeight: 600, fontFamily: 'inherit',
              cursor: canDownloadView && !pdfBusy ? 'pointer' : 'not-allowed', opacity: canDownloadView ? 1 : 0.55, whiteSpace: 'nowrap',
              boxShadow: '0 10px 24px rgba(215, 38, 61, 0.22)', transition: 'all 0.2s ease', flexShrink: 0,
            }}
            onMouseOver={(e) => { if (canDownloadView && !pdfBusy) { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 14px 30px rgba(215, 38, 61, 0.32)'; } }}
            onMouseOut={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 10px 24px rgba(215, 38, 61, 0.22)'; }}
          >
            <Download size={16} /> {pdfBusy === 'view' ? 'Preparing…' : 'Download PDF'}
          </button>
        </div>
      </article>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 20 }}>
        {[['employee', 'By Employee'], ['standard', 'By Standard'], ['untested', 'Never Given Test']].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            style={segBtn(view === id)}
            aria-pressed={view === id}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'translateY(-1px)';
              if (view !== id) e.currentTarget.classList.add('grad-hover-outline');
              else e.currentTarget.style.filter = 'brightness(1.05)';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.classList.remove('grad-hover-outline');
              e.currentTarget.style.filter = 'none';
            }}
          >
            <span className="grad-label">{label}</span>
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: view === 'untested' ? 'minmax(150px, 260px)' : 'repeat(auto-fit, minmax(150px, 1fr))', gap: 16, marginBottom: 25 }}>
        {view === 'untested' ? (<>
          {statCard('Never given test', untested.length, '#8a8a95', 'Never took a test on this website', () => setSearch(''), !search)}
        </>) : view === 'employee' ? (<>
          {statCard('Employees', totals.people, '#2c3e50', 'All employees', () => setEmpFilter('all'), empFilter === 'all')}
          {statCard('Standards not passed', totals.withNotPassed, '#c00', 'Employees with at least one', () => setEmpFilter('notPassed'), empFilter === 'notPassed')}
          {statCard('Standards expired', totals.withExpired, '#d98200', 'Validity run out, retest needed', () => setEmpFilter('expired'), empFilter === 'expired')}
          {statCard('Passed everything attempted', totals.allPassed, '#27ae60', 'All valid, none pending', () => setEmpFilter('allPassed'), empFilter === 'allPassed')}
          {statCard('Not attempted any', totals.none, '#8a8a95', 'No test taken yet', () => setEmpFilter('none'), empFilter === 'none')}
        </>) : (<>
          {statCard('Not passed yet', stdCounts.notPassed, '#c00', 'Never passed, or retest failed', () => setStdFilter('notPassed'), stdFilter === 'notPassed')}
          {statCard('Expired', stdCounts.expired, '#d98200', 'Validity run out, retest needed', () => setStdFilter('expired'), stdFilter === 'expired')}
          {statCard('Not attempted', stdCounts.notAttempted, '#8a8a95', 'No test taken', () => setStdFilter('notAttempted'), stdFilter === 'notAttempted')}
          {statCard('Passed', stdCounts.passed, '#27ae60', 'Passed and still valid', () => setStdFilter('passed'), stdFilter === 'passed')}
          {statCard('Everyone', stdKey ? people.length : 0, '#2c3e50', 'All employees', () => setStdFilter('all'), stdFilter === 'all')}
        </>)}
      </div>

      <article className="panel" style={{ padding: 0, overflow: 'hidden' }}>
        <div ref={tableRef} style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ backgroundColor: '#f8f9fa', borderBottom: '2px solid #ececf0' }}>
                <th style={{ ...th, textAlign: 'center' }}>S.No</th>
                <th style={{ ...th, textAlign: 'left' }}>Employee ID</th>
                <th style={{ ...th, textAlign: 'left' }}>Employee Name</th>
                {view === 'untested' ? (
                  <th style={{ ...th, textAlign: 'left' }}>Designation</th>
                ) : view === 'employee' ? (<>
                  <th style={{ ...th, textAlign: 'center' }}>Attempted</th>
                  <th style={{ ...th, textAlign: 'center' }}>Passed</th>
                  <th style={{ ...th, textAlign: 'center' }}>Expired</th>
                  <th style={{ ...th, textAlign: 'center' }}>Not Passed Yet</th>
                  <th style={{ ...th, textAlign: 'center' }}>Not Attempted</th>
                  <th style={{ ...th, textAlign: 'center' }}>Actions</th>
                </>) : (<>
                  <th style={{ ...th, textAlign: 'center' }}>Status</th>
                  <th style={{ ...th, textAlign: 'center' }}>Attempts</th>
                  <th style={{ ...th, textAlign: 'left' }}>Last Result</th>
                  <th style={{ ...th, textAlign: 'left' }}>Validity</th>
                </>)}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={view === 'employee' ? 9 : view === 'untested' ? 4 : 7} style={{ padding: '60px 20px', textAlign: 'center', color: colors.textMuted, fontSize: '1.1em' }}>{emptyText}</td></tr>
              ) : view === 'untested' ? pageRows.map((r, i) => (
                <tr key={r.id}
                  style={{ borderBottom: `1px solid ${colors.border}`, transition: 'background-color 0.2s ease', backgroundColor: rowBg }}
                  onMouseOver={(e) => { e.currentTarget.style.backgroundColor = colors.rowHover; }}
                  onMouseOut={(e) => { e.currentTarget.style.backgroundColor = rowBg; }}>
                  <td style={{ padding: '16px 20px', color: colors.textMuted, textAlign: 'center' }}>{(page - 1) * PAGE_SIZE + i + 1}</td>
                  <td style={{ padding: '16px 20px', color: colors.text }}>{r.id}</td>
                  <td style={{ padding: '16px 20px', color: colors.text, fontWeight: 500 }}>{r.name || '—'}</td>
                  <td style={{ padding: '16px 20px', color: colors.textMuted }}>{r.designation || '—'}</td>
                </tr>
              )) : view === 'employee' ? pageRows.map((p, i) => {
                const open = openId === p.id;
                return (
                  <React.Fragment key={p.id}>
                    <tr
                      onClick={() => setOpenId(open ? '' : p.id)}
                      style={{ borderBottom: `1px solid ${colors.border}`, transition: 'background-color 0.2s ease', backgroundColor: rowBg, cursor: 'pointer' }}
                      onMouseOver={(e) => { e.currentTarget.style.backgroundColor = colors.rowHover; }}
                      onMouseOut={(e) => { e.currentTarget.style.backgroundColor = rowBg; }}>
                      <td style={{ padding: '16px 20px', color: colors.textMuted, textAlign: 'center' }}>{(page - 1) * PAGE_SIZE + i + 1}</td>
                      <td style={{ padding: '16px 20px', color: colors.text }}>{p.id}</td>
                      <td style={{ padding: '16px 20px', color: colors.text, fontWeight: 500 }}>{p.name || '—'}</td>
                      <td style={{ padding: '16px 20px', textAlign: 'center', color: colors.text, fontWeight: 600 }}>{p.attempted}</td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}><Pill tone="passed">{p.passed.length}</Pill></td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}><Pill tone={p.expired.length ? 'expired' : 'notAttempted'}>{p.expired.length}</Pill></td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}><Pill tone={p.notPassed.length ? 'notPassed' : 'notAttempted'}>{p.notPassed.length}</Pill></td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}><Pill tone="notAttempted">{p.notAttempted.length}</Pill></td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                          <button type="button" className="ghost-btn small" title={open ? 'Hide details' : 'Show details'}
                            onClick={(e) => { e.stopPropagation(); setOpenId(open ? '' : p.id); }}>
                            {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                          </button>
                          <button type="button" className="ghost-btn small" disabled={Boolean(pdfBusy)}
                            title={pdfBusy === `emp:${p.id}` ? 'Preparing the PDF…' : 'Download this employee\'s progress as a PDF'}
                            onClick={(e) => { e.stopPropagation(); downloadEmployee(p); }}>
                            <Download size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {open && <tr style={{ borderBottom: `1px solid ${colors.border}` }}><td colSpan={9} style={{ padding: 0 }}>{detail(p)}</td></tr>}
                  </React.Fragment>
                );
              }) : pageRows.map((r, i) => (
                <tr key={r.id}
                  style={{ borderBottom: `1px solid ${colors.border}`, transition: 'background-color 0.2s ease', backgroundColor: rowBg }}
                  onMouseOver={(e) => { e.currentTarget.style.backgroundColor = colors.rowHover; }}
                  onMouseOut={(e) => { e.currentTarget.style.backgroundColor = rowBg; }}>
                  <td style={{ padding: '16px 20px', color: colors.textMuted, textAlign: 'center' }}>{(page - 1) * PAGE_SIZE + i + 1}</td>
                  <td style={{ padding: '16px 20px', color: colors.text }}>{r.id}</td>
                  <td style={{ padding: '16px 20px', color: colors.text, fontWeight: 500 }}>{r.name || '—'}</td>
                  <td style={{ padding: '16px 20px', textAlign: 'center' }}><Pill tone={r.state}>{TONES[r.state].label}</Pill></td>
                  <td style={{ padding: '16px 20px', textAlign: 'center', color: colors.text, fontWeight: 600 }}>{r.rec ? r.rec.attempts : 0}</td>
                  <td style={{ padding: '16px 20px', color: colors.textMuted, fontSize: '0.95em' }}>
                    {r.rec ? `${r.rec.last.status}${r.rec.last.pct ? ` ${r.rec.last.pct}` : ''} · ${r.rec.last.date}` : '—'}
                  </td>
                  <td style={{ padding: '16px 20px', color: r.state === 'expired' ? TONES.expired.fg : colors.textMuted, fontSize: '0.95em', fontWeight: r.state === 'expired' ? 600 : 400 }}>
                    {(r.rec && validityText(r.rec)) || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={rows.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
            itemLabel={view === 'standard' ? 'results' : 'employees'}
          />
        </div>
      </article>
    </div>
  );
};

export default StandardsProgressPage;
