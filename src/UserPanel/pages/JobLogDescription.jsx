import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { API_ENDPOINTS, API_BASE_URL } from '../../config/api'
import PaginationBar from '../../components/PaginationBar'
import ClearFilterButton from '../../components/ClearFilterButton'
import StyledSelect from '../../components/StyledSelect'
import MultiSelect from '../../components/MultiSelect'
import SearchSelect from '../../components/SearchSelect'
import WorkOrderTagInput from '../../components/WorkOrderTagInput'
import WorkOrderCell from '../../components/WorkOrderCell'
import { tagsOf, parseRefs, joinRefs, refOf, syncWorkOrderRefs } from '../../JLR/workOrderRefs'
import StyledDatePicker from '../../components/StyledDatePicker'
import InfoTooltip from '../../components/InfoTooltip'
import SpellField from '../../ISOForms/components/SpellField'
import { showToast } from '../../components/Toast'
import { getActorId, getActorName } from '../../utils/actorIdentity'
import { localToday } from '../../utils/localDate'
import { BsBriefcase, BsBoxSeam, BsWallet2, BsLaptop, BsClipboardData, BsPencilSquare } from 'react-icons/bs'
import { MdOutlineHealthAndSafety } from 'react-icons/md'
import {
  Plus, RefreshCw, Upload, Trash2, Search, Calendar, AlertTriangle, X,
  ClipboardList, CheckCircle2, Clock, CircleDashed, Pencil, Download, FileSpreadsheet,
  ChevronRight, ChevronDown, Users, MapPin, Building2, Send, Pause, Play
} from 'lucide-react'
import { formatDate } from '../../utils/dateFormat'
import { RATING_ITEMS, RATING_COLS, RATING_CHOICES, feedbackPercent, ratingTone, percentTone, withRating } from '../../JLR/serviceRatings'

/* ─────────────────────────────────────────────────────────────
   DB ↔ component field mapping helpers
   DB uses snake_case; component uses camelCase
───────────────────────────────────────────────────────────── */
const fromDBInspectorChange = c => ({
  id: c.id,
  fieldType: c.field_type,
  changeType: c.change_type,
  oldValue: c.old_value || '',
  newValue: c.new_value || '',
  startDate: c.start_date ? c.start_date.slice(0, 10) : '',
  endDate: c.end_date ? c.end_date.slice(0, 10) : '',
  reason: c.reason || '',
  createdBy: c.created_by || '',
})

const fromDBPause = p => ({
  id: p.id,
  pauseDate: p.pause_date ? String(p.pause_date).slice(0, 10) : '',
  resumeDate: p.resume_date ? String(p.resume_date).slice(0, 10) : '',
  reason: p.reason || '',
  pausedBy: p.paused_by || '',
  resumedBy: p.resumed_by || '',
})

/* ── Pause / Resume ─────────────────────────────────────────────
   A pause stops the job from pauseDate up to the day before resumeDate (no
   resumeDate: still paused). The ERP counts nobody on the job as Field on
   those days. */
const ymdAddDays = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number)
  const t = new Date(y, m - 1, d + n)
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}
const ymdDiff = (a, b) => { // b - a, whole days
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000)
}
// Where a job stands today: the pause in force (or the open one still to come), if any.
function pauseStateOf(pauses, today) {
  const list = pauses || []
  const now = list.find(p => p.pauseDate <= today && (!p.resumeDate || p.resumeDate > today)) || null
  const open = list.find(p => !p.resumeDate) || null
  return { now, open, current: now || open }
}
const pausedDaysText = (p) => {
  if (!p.resumeDate) return null
  const n = ymdDiff(p.pauseDate, p.resumeDate)
  return `${n} day${n === 1 ? '' : 's'}`
}
const PAUSE_CSS = `
.jlr-pp-btn{position:relative;display:inline-flex;align-items:center;gap:9px;height:38px;padding:0 15px 0 5px;border-radius:999px;border:1px solid #e0e0e6;background:#fff;font-size:13px;font-weight:700;cursor:pointer;
  transition:background .4s ease,border-color .4s ease,color .4s ease,box-shadow .25s ease,transform .15s ease}
.jlr-pp-btn:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 6px 16px rgba(20,20,40,.10)}
.jlr-pp-btn:active:not(:disabled){transform:scale(.95)}
.jlr-pp-btn:disabled{cursor:not-allowed;opacity:.5}
.jlr-pp-disc{position:relative;width:28px;height:28px;border-radius:50%;color:#fff;flex-shrink:0;
  transition:background .4s ease,transform .6s cubic-bezier(.34,1.56,.64,1)}
.jlr-pp-btn.is-running{color:#b26a00;border-color:#ffdca8;background:#fffaf2}
.jlr-pp-btn.is-running .jlr-pp-disc{background:linear-gradient(135deg,#ffb347,#f08a00)}
.jlr-pp-btn.is-paused{color:#1d814c;border-color:#bfe9d1;background:#f2fff8}
.jlr-pp-btn.is-paused .jlr-pp-disc{background:linear-gradient(135deg,#3ccf83,#1d9a5a);transform:rotate(360deg)}
.jlr-pp-btn.is-paused .jlr-pp-disc::after{content:'';position:absolute;inset:0;border-radius:50%;animation:jlrPpPulse 1.8s ease-out infinite}
.jlr-pp-icon{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  transition:opacity .3s ease,transform .5s cubic-bezier(.34,1.56,.64,1)}
.jlr-pp-icon.off{opacity:0;transform:scale(.2) rotate(-120deg)}
.jlr-pp-label{display:inline-grid;text-align:left}
.jlr-pp-label>span{grid-area:1/1;white-space:nowrap;transition:opacity .3s ease,transform .4s cubic-bezier(.34,1.56,.64,1)}
.jlr-pp-label>span.off{opacity:0;transform:translateY(9px)}
.jlr-pp-label>span.off.up{transform:translateY(-9px)}
@keyframes jlrPpPulse{0%{box-shadow:0 0 0 0 rgba(29,154,90,.5)}100%{box-shadow:0 0 0 11px rgba(29,154,90,0)}}
.jlr-paused-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;
  background:#fff7e6;color:#b26a00;border:1px solid #ffdca8;white-space:nowrap}
.jlr-paused-pill .dot{width:7px;height:7px;border-radius:50%;background:#f08a00;animation:jlrPpBlink 1.4s ease-in-out infinite}
.jlr-paused-pill.soon{background:#f4f4f7;color:#595966;border-color:#e0e0e6}
.jlr-paused-pill.soon .dot{background:#9a9aaa;animation:none}
@keyframes jlrPpBlink{0%,100%{opacity:1}50%{opacity:.25}}
.jlr-pp-panel{animation:jlrPpIn .35s cubic-bezier(.2,.9,.3,1.2) both}
.jlr-pause-row{animation:jlrPpIn .35s ease both}
@keyframes jlrPpIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
.jlr-pp-chip{padding:5px 11px;border-radius:999px;border:1px solid #e0e0e6;background:#fff;font-size:12px;font-weight:600;color:#595966;cursor:pointer;transition:all .18s ease}
.jlr-pp-chip:hover{border-color:#f0b35a;color:#b26a00}
.jlr-pp-chip.on{background:#fff4e2;border-color:#f0b35a;color:#b26a00}
@media (prefers-reduced-motion: reduce){.jlr-pp-btn,.jlr-pp-btn *,.jlr-pp-btn *::after,.jlr-pp-panel,.jlr-pause-row,.jlr-paused-pill .dot{transition:none!important;animation:none!important}}
`
function useInjectCss(id, css) {
  useEffect(() => {
    if (document.getElementById(id)) return
    const el = document.createElement('style')
    el.id = id; el.textContent = css
    document.head.appendChild(el)
  }, [id, css])
}

// The round Pause ⇄ Play button: the icons and the words cross-fade and the disc spins between the two.
function PauseResumeButton({ paused, disabled, title, onClick, active }) {
  return (
    <button type="button" className={`jlr-pp-btn ${paused ? 'is-paused' : 'is-running'}`}
      disabled={disabled} title={title} onClick={onClick} aria-pressed={!!active}
      aria-label={paused ? 'Resume job' : 'Pause job'}>
      <span className="jlr-pp-disc">
        <span className={`jlr-pp-icon ${paused ? 'off' : ''}`}><Pause size={14} strokeWidth={3} fill="currentColor" /></span>
        <span className={`jlr-pp-icon ${paused ? '' : 'off'}`}><Play size={14} strokeWidth={3} fill="currentColor" style={{ marginLeft: 2 }} /></span>
      </span>
      <span className="jlr-pp-label">
        <span className={paused ? 'off up' : ''}>Pause Job</span>
        <span className={paused ? '' : 'off'}>Resume Job</span>
      </span>
    </button>
  )
}

// "Closed" is now "Completed". Rows saved under the old wording read as the new
// one, so the badge, the filter and the counts agree even before (or without)
// the database rows being rewritten. "Incomplete" and "In Progress" are two
// different statuses and are kept apart exactly as stored.
const canonStatus = (s) => {
  const v = String(s || '').trim()
  return /^closed$/i.test(v) ? 'Completed' : v
}

const fromDB = row => ({
  id: row.id,
  sNo: row.s_no != null ? String(row.s_no) : '',
  client: row.client || '',
  workOrder: row.work_order || '',
  inspectorName: row.inspector_name || '',
  inspectorTeam: row.inspector_team || '',
  reference: row.reference || '',
  workOrderRefs: parseRefs(row.work_order_refs),
  location: row.location || '',
  natureOfJob: row.nature_of_job || '',
  startDate: row.start_date ? row.start_date.slice(0, 10) : '',
  endDate: row.end_date ? row.end_date.slice(0, 10) : '',
  entryDate: row.entry_date ? row.entry_date.slice(0, 10) : '',
  vehicleUsed: row.vehicle_used || '',
  driver: row.driver || '',
  days: row.days != null ? String(row.days) : '',
  calculatedDays: row.calculated_days != null ? String(row.calculated_days) : '',
  manPower: row.man_power != null ? String(row.man_power) : '',
  manHours: row.man_hours != null ? String(row.man_hours) : '',
  drivenKm: row.driven_km != null ? String(row.driven_km) : '',
  jmps: row.jmps || '',
  tra: row.tra || '',
  equipCL: row.equip_cl || '',
  vLog: row.v_log || '',
  tbt: row.tbt || '',
  status: canonStatus(row.status),
  statusManual: row.status_manual || '',
  // 1 = made before the status was worked out by itself (keeps its own rules); 2 = made since.
  statusRules: row.legacy_rules ? 1 : 2,
  completionDate: row.completion_date ? row.completion_date.slice(0, 10) : '',
  rept: row.rept || '',
  exp: row.exp || '',
  accounts: row.accounts || '',
  it: row.it || '',
  submissionDate: row.submission_date ? row.submission_date.slice(0, 10) : '',
  invoiceSubmissionDate: row.invoice_submission_date ? row.invoice_submission_date.slice(0, 10) : '',
  // QHSE's ten service ratings (0–5), kept as text so a real 0 stays an answer.
  ...Object.fromEntries(RATING_COLS.map(col => [col, row[col] === null || row[col] === undefined ? '' : String(row[col])])),
  // Where the work order is (worked out by the server, so the badge, the cards and the filter always agree).
  wol: row.wol || '',
  qhseReceivingDate: row.qhse_receiving_date ? row.qhse_receiving_date.slice(0, 10) : '',
  inventoryReceivingDate: row.inventory_receiving_date ? row.inventory_receiving_date.slice(0, 10) : '',
  accountsReceivingDate: row.accounts_receiving_date ? row.accounts_receiving_date.slice(0, 10) : '',
  itReceivingDate: row.it_receiving_date ? row.it_receiving_date.slice(0, 10) : '',
  source: row.source || '',
  remark: row.remark || '',
  remarks: row.remarks || '',
  // Per-department remarks
  remarkOperations: row.remark_operations || '',
  remarkQhse: row.remark_qhse || '',
  remarkInventory: row.remark_inventory || '',
  remarkAccounts: row.remark_accounts || '',
  remarkIt: row.remark_it || '',
  // Inventory department fields
  stockRequisition: row.stock_requisition || '',
  goodsIssueNote: row.goods_issue_note || '',
  consumption: row.consumption || '',
  gatePass: row.gate_pass || '',
  inspectorChanges: Array.isArray(row.inspector_changes) ? row.inspector_changes.map(fromDBInspectorChange) : [],
  pauses: Array.isArray(row.pauses) ? row.pauses.map(fromDBPause) : [],
})

const toDB = data => ({
  s_no: data.sNo || null,
  client: data.client || null,
  work_order: data.workOrder || null,
  inspector_name: data.inspectorName || null,
  inspector_team: data.inspectorTeam || null,
  reference: data.reference || null,
  // The reference of each work order (only when there are several; the server keeps `reference` as their one-line form).
  work_order_refs: tagsOf(data.workOrder).length > 1 && data.workOrderRefs && Object.keys(data.workOrderRefs).length ? data.workOrderRefs : null,
  location: data.location || null,
  nature_of_job: data.natureOfJob || null,
  start_date: data.startDate || null,
  end_date: data.endDate || null,
  entry_date: data.entryDate || null,
  vehicle_used: data.vehicleUsed || null,
  driver: data.driver || null,
  days: data.days || null,
  calculated_days: data.calculatedDays || null,
  man_power: data.manPower || null,
  man_hours: data.manHours || null,
  driven_km: data.drivenKm || null,
  jmps: data.jmps || null,
  tra: data.tra || null,
  equip_cl: data.equipCL || null,
  v_log: data.vLog || null,
  tbt: data.tbt || null,
  // Status follows the job's dates and paperwork (the server works it out); the one thing
  // saved by hand is On Hold. The completion date is worked out by the server too.
  // An older entry sends back the status it was given (the server keeps it).
  status: data.status === 'On Hold' ? 'On Hold'
    : (Number(data.statusRules) === 1 && LEGACY_STATUSES.includes(data.status) ? data.status : null),
  rept: data.rept || null,
  exp: data.exp || null,
  accounts: data.accounts || null,
  it: data.it || null,
  submission_date: data.submissionDate || null,
  invoice_submission_date: data.invoiceSubmissionDate || null,
  qhse_receiving_date: data.qhseReceivingDate || null,
  inventory_receiving_date: data.inventoryReceivingDate || null,
  accounts_receiving_date: data.accountsReceivingDate || null,
  it_receiving_date: data.itReceivingDate || null,
  source: data.source || null,
  remark: data.remark || null,
  remarks: data.remarks || null,
  remark_operations: data.remarkOperations || null,
  remark_qhse: data.remarkQhse || null,
  remark_inventory: data.remarkInventory || null,
  remark_accounts: data.remarkAccounts || null,
  remark_it: data.remarkIt || null,
  stock_requisition: data.stockRequisition || null,
  goods_issue_note: data.goodsIssueNote || null,
  consumption: data.consumption || null,
  gate_pass: data.gatePass || null,
  ...Object.fromEntries(RATING_COLS.map(col => [col, data[col] === '' || data[col] === null || data[col] === undefined ? null : data[col]])),
})

/* ─────────────────────────────────────────────────────────────
   Known locations (used for datalist autocomplete)
───────────────────────────────────────────────────────────── */
const KNOWN_LOCATIONS = [
  "Ali North-1", "Baudero-1", "Bukhari North X-1", "Chand South-1", "Chanda-5", "Gormani-1",
  "Bukhari North-1", "Hadaf X-1", "Hayat-2", "Hilong Yard", "KDT-45", "Khaddi-2", "Lakhman-01",
  "Maroja-1", "Mazari-19", "Mazari-19 / Hayat-2", "Muban-5", "Mubarak South-1", "Oderolal",
  "Ptis Lab", "Ptis Office", "Qadir Pur Deep X-1", "Qamar X-1", "Rajani-10", "Rajani-12",
  "Sachoo-01", "Sachu-1", "Sohrab Deep-7", "South Deep-4", "South Deep-7", "Suhan-1", "Sui 109",
  "Sutiari Deep 4", "Sutiari Deep 4-Mubarak South-1", "Tando Adam", "Tando Adam Yard",
  "TRS Department", "Unarpur-1", "Warar-1", "Chanda", "Hilong-2", "RAJANI-2",
  "Sonro-17/Rajani-09/Gulsher-1", "Halipota-6", "Gulsher-1", "Mazari Yard", "Well Serve Yard",
  "Tangri", "South Bozdar", "Gharo Yard", "Rahim X-1", "HL Yard", "BELA WEST X-1", "BELA WEST-1",
  "CHANG-1", "KARACHI OFFICE", "Khadi-2", "Mazari Deep -1", "MAZARI SOUTH DEEP-1", "PTIS",
  "RAHIM-4", "SUKHI SOUTH-1", "ZPEC YARD", "Hayat-1", "Port Qasim Yard", "Bin Qasim Yard",
  "Khaur North-1", "KHASKHELI YARD", "Rajani Deep - 10", "Zamzama N-2", "Khaur X-1",
  "Roshan-1 / Rehman-5", "Rehman -5", "Khaskheli", "IS YARD SUKKAR", "SUKKUR",
  "KHASKHELI BASE", "ZAMZAMA SUB - 02", "Drillnetic Energy Yard", "Naimt West", "SMD-1",
  "Guni-1", "Bari-09", "Naimat Yard", "Muqim-1 - Naimat Basal", "Muqim-1", "Naimat SWD-1",
  "Sutiari Deep-3", "Rajani-9", "Halipota-06", "Moroja-01", "MKK Tubing Yard", "Sonro - 17",
  "Ghungro East - 1", "Kakhman - 1", "Lafif - 17", "New Makran Eng", "Naimat / SWD2", "Bari-11",
  "Buzdar Deep - 9", "Naimat Basal", "Buzdar S - 09", "BSD - 09", "Saleh - 2", "Chahg-1",
  "Mubann V", "Rawal - 1", "Mazari -17", "Ghungru Deep -1", "Tando", "Bari-10", "Rajani-5",
  "South Mazari Deep-1", "Sonro - 15", "Mazari-12", "Dhabi North - 1", "Saleh - 5", "Rehab - 1",
  "Miano - 24", "Sonro - 18", "Ramdhani - 1", "Sukan - 1", "Mehar - 5", "CHAK 25 WELL 1",
  "QADIRPUR - 59", "Nur West - 1", "MELA - 6", "KHANJAR KHEL - 1", "WASSAN-1", "ZIN DEEP - 2",
  "NOOR WEST - 1", "NASHPA - 9", "SHAWA-X1", "SOORGI X-3", "KUNNAR - 12", "KOT SARANG YARD",
  "RANGLI", "KOT SARANG", "KHADEJI YARD", "PASAKI N-EAST-1", "GAHRI X-2", "PAND SULTANI",
  "SINOPAK-149", "SHAWA-1", "GARHI X-2", "SIAB - 1", "MONGINO-1", "WEST DEEP - 2",
  "DHOK HUSSAIN", "TOGH-1", "QP Deep - 6", "HUMAK YARD", "CCDC YARD", "TALAGANG", "ADHI-31",
  "MISIRAL X-1", "ADHI-10", "PINDORI-10", "KHANJAR KHEEL", "DHOKE SULTAN 02", "PHARPUR X-1",
  "CCDC-23", "JSL Yard", "Maripur Yard", "Manzalai-3", "Tolanj East-1 - Manzalai-3",
  "Benari X-1", "Nusrat X-1", "Makori-1", "Siemens Yard", "Port Qasim", "Siemens Facility",
  "SUKKAR YARD", "Nakurji-2 - Nusrat X-1", "SPRINT YARD", "I 10/3 Yard", "GULARCHI",
  "SHAH DINO", "RAJPARI-1", "REHMAN-5", "JSL YARD", "Tando M.Khan", "Pirani", "PAHAR PUR X-1",
  "ADHI-32", "CCDC-07", "BADEELX-1", "Nuricon I 10-3 Yard", "I-10 YARD", "CREEK WAY HOTEL",
  "RAJHANI-11", "Margand X-1", "Wireline Yard KK", "Bolan East-1 - Sukkur Wireline", "Bari-12",
  "Unarpur - 2", "Malhan-1", "MKK WEST CAMP (C.Y)", "RIZQ-3", "Mitha - 1", "Hawksbay Yard",
  "Sawan Pipe Yard", "Miano - 28", "Miano - 22", "DAMACH-1", "Bari-13", "MULAKI-02", "WFT Yard",
  "Anton-2001", "Scomi Yard", "GOTKI", "KDT 47", "Sui-106", "Schlumberger", "Meher 5", "Rehman-6",
  "PASAKHI-2/ N-3", "Multi Location", "Hilong - 17 / Pirani", "IOT Yard", "Adhi # 07 Pipe Yard",
  "AYUB X-1", "Agility Yard", "Gambat South", "Tarnal ITS Yard", "Adhi Well 9", "Nooh X-1",
  "Adhi Well 07", "Kandkhot", "SUI H125", "D- Suktan X- 1", "PPL Yard", "Mari - 1", "Rahib-1",
  "SUI - 108", "Jani - 1", "Gulsher - 2", "WDI - 3", "MKK", "MITHA - 2", "Mari-2", "Mari Rig",
  "MPCL YARD", "Mari - 119", "Mari - 112", "Miraj-1", "ZIA Yard Karachi", "K.K Yard",
  "Dhulian Yard", "Balkasar - 1", "Latif - 18", "Nashpa -5A", "Moregend X - 1",
  "Pasaki west Deep 2", "Sanghar", "YYK", "Bharia", "Rig-33", "Gadab", "D & M Yard", "Zamzama-3",
  "HL-4002", "ZPEC-33", "RANGUNWARI -01", "ADHI-34", "Rig-3", "Crescent Mill", "Nakurji-1",
  "SCR-1", "Joyamir-4", "Rig-66", "Anton-4001", "N-2", "Peshawar Ring Road", "Hyderabad",
  "Sprint", "Sinopec -77", "Thora Deep-3", "Bitro-1 SLR-215", "MMKS-1", "Mela-7", "MMKS-2",
  "Mulaki East-1", "Matli", "Hilong-17/ Paniro-1", "Mazari-20", "Dhoke Sultan South X-1",
  "MEC", "Adhi South X-4", "Qadirpur-14", "Bukhari Deep-4", "Sawan-4", "Muzaffargarh",
  "Hilong-16", "Jhandiyal -2", "Ghakkar Phatak Yard", "Z S 4 , ZARGHOON", "Nuricon Yard",
  "HL-02", "N-4", "Rajian-11", "Kathiar-1", "Hilong-5", "Jan-2", "Sinopec-77", "WALI-01",
  "JHANG BAHATAR YARD", "South Mazari Deep-2", "Khandkot", "Mulaki-5", "Dharian-1",
  "Karachi Yard", "Jang Bahtar Yard", "Balkasar Yard", "Weatherford Yard", "Adhi South X-3",
  "Bari-15", "Latif-23", "Rehman-07", "Jatoi -1", "Ranjho-1", "Cholistan X-1", "Qadirpur-15",
  "Tangri-04", "Adhi South X-2", "Pasaki-11 / N-55", "I.S Enterprises Yard Tarnol", "Hilal-1",
  "Miano-25", "Pasaki-10", "Rahim X-2", "Dhoro-1", "Lucky Rod X-1", "Sui Well-110", "Mazari-18",
  "Singhar-01", "BOBY DEEP X-1", "DEEP X-1 A", "Seni Gombat-1", "S.Zia Yard Islamabad",
  "Mitto-01", "Tando Muhammad Khan", "Iqbal-01", "Washuk-01", "Togh Bala-01", "Dakhni Plant",
  "Mazari-11", "Sajan-01", "Zaur-03", "Turk Deep North-01", "QP West X-1", "SUI-112",
  "Nooriabad", "Sui Gas Plant", "Kashmore", "Khaur Yard", "Zia Yard", "Sheen Dund-01",
  "Nangpir-01", "SHARF-3", "MD-21", "Baqqa-1", "KUC-1", "Qadirpur-62 OGDCL", "Sial-1 OGDCL",
  "Rig", "South Mazari Deep-3", "Singhar-1", "Deutag Yard Burhama", "Mari Deep-19",
  "Parwaz Deep-1", "Mehtab-1", "SUI", "Qadirpur Well", "Toot Deep-1/Hilong-2", "Saindad-1",
  "Manzalai-07/KCA T-72", "mehar-4", "Pasakhi WIW-1", "Kambir-1", "UEPL", "NASHPA-5",
  "MAKORI", "OGDCL N3", "latif 22", "Gagani South-1", "T 202", "North Akri -4", "Rig Mari-1",
  "MOL", "Burhan yard", "Joya mair-1 rig", "Sui 72 PPL", "baqa-3", "miano-20", "Pasakhi-7",
  "Tando Alam Mari", "Uch plant", "Suleman-1", "Qadirpur", "Khanot-1", "Tangri-3", "Tando Alam",
  "Hilong-9", "MD-18", "MPCL Daharki", "Mangrio-02", "Ludano deep-1", "Jugan-1", "Pasaki-12",
  "Moolan-2", "Sawan Gas Plant", "Rig ccdc 26", "togh-02", "Qasar x-1", "Exalo-303", "Rajian",
  "Rig CCDC-23", "Mela-8 south", "Khipro East X-1", "Taj-01", "Ranjho-2", "Bijoro-3", "Exalo",
  "Ccdc32", "Turk Deep North-2", "Bannu- west-1", "Rehman-8", "Sofiya-03", "Patani-1",
  "Turk-1", "IPC", "Tipu-1", "Nuricon energy services limited", "Fazil-01", "South Mazari-12",
  "Mazari-16", "Petro service", "Mulaki west-1", "Exalo 303", "Bari 14", "Buzdar South Deep 7",
  "DGK-1", "Exalo 2000", "umar-4", "HL-09", "Saman 1", "PKL South",
  "IVCC yard Sunder industrial estate Lahore", "Naimat west-7", "malkani-1", "Zaman 01",
  "Bhatti north 1", "RIG ZJ30", "mehar-3", "Mari DEEP-17", "Mohar-1", "Latif-10 w/o",
  "Taj 03", "Latif-10 qadanwari", "Naimat west DT-01", "Mari Rig-1", "mulaki-6", "Hl 5",
  "Mehar-6", "TAJ-4", "Kunnar 10", "HL-9", "Exalo-305", "Lakho 1", "Zpec Yard", "Islamabad",
  "Tolanj west 2", "ccdc adhi", "Ratana-05", "Tajedi-02", "Miano-26", "Mithrau-14", "Zaur West-2",
  "Tando Alam Oil Complex", "kunnar KD-11", "KCA DEUTAG", "Rig Anton 2001", "Sui 43",
  "Sinopec 077", "Adhi South-5", "Naimat west-8", "Ccdc -31", "TAAJ-06", "TURI-01", "Nim East 01",
  "Pasakhi 07", "OGDCL N-4", "Mazari-14", "Kunnar oil field", "Umar-5", "BALKASSAR YARD",
  "Sawan-10", "uet-1", "TARNOL-1", "kumbh-4", "South Buzdar-1", "Sutiari Deep 01",
  "SHAHPUARABAD-01", "Sahib Dino", "Chang - 1", "Latif 21", "MANZALAI-04", "Hilong-21",
  "Bhatti north-2", "NMW DT-02", "Jugan-2", "Saddar 1", "DHABI SOUTH-03", "Takhat-2", "UET-1",
  "Jabery South-3", "CNLC yard", "KK DT2", "CCDC 30", "ADHI-35", "Sui 115", "Minwal X-1",
  "Bobi 11", "MSU beta", "Khaskheli-19", "KK DT-04", "Mehar", "Kumbh-5", "POL", "SLR 215",
  "Shewa-2", "UMAR - 6", "Duetag Drilling", "Mari", "Adhi south -06", "CCDC-30", "UET-01",
  "Murad x 1", "Mari-105 W/O", "CHANDA-07", "Sakhi-08", "MAKORI-5", "Mohar-2", "KK DT-06",
  "Kharo-1", "Takhat-3", "JHANDIAL-3", "JHIM EAST - X1", "MAIWAND X-1", "Sono-9", "Taj South-1",
  "BADIN", "Adam 02", "Jagir-05", "SFS Yard Tando Adam", "ADHI WDW-1", "SANGJANI YARD", "MD-20",
  "Taj-08", "RAZGIR-01", "DHOK PARACHA ISLAMABAD", "HALAINI-2", "Ghazij - 4", "Isra - 01",
  "Sanwal khan", "Halipota-7", "Qabul-3HZ", "Taj-Ws-01", "BALOCH 2", "Uch-35", "Bettani",
  "Brohi -1", "MD-22", "Ghazij-05", "OGDCL", "Mohar-3", "Turk Deep North 01", "Rizq-5",
  "Dabhi South-02", "TAJ-10", "BROHI-1", "MAHAAN-1", "Spinwam - 01", "Pk Battani - 2",
  "Takhat 04", "Baqar Deep 02", "Unar pur - 1", "Sono - 7", "OCTG / Daharki Yard",
  "Sukhi Deep-1", "Sawan North Deep -1", "Kandewaro-1", "Tando Ala Yar", "Walidad-1",
  "Baloch -2", "Ghazij - 6", "Tes-1 Unerpur-1", "Rafat-1", "Sohnal-1", "H-13/4 Islamabad",
  "Soghari North-1", "126H Well", "Sabzkhani-1", "Takhat-5 / TES-1", "Shahu - 1",
  "Zorkham South-5", "Ghajij-7", "Shawal-2", "Pateji X-1", "Surhadi-1", "SND-1 / HILONG-21",
  "CHAK 202-1 . Sadqabad", "Takri -01", "Surhadi-1 / Tes-1", "Sonro-10 W/O / Anton-2001",
  "DARS WEST-1", "MAMI KHEL-1 Kohat", "IWSS ISB YARD", "Umar-8", "Chack-02", "Lodano-4",
  "Dhok Sultan -3", "Bettani Deep-1", "Sabzkani-1 / Rig Hilong 9", "Bhittai-6", "Baragzai X-1",
  "Ghazij - 8", "Umar-04", "Well Chuck 2-2", "Samabhi-1", "K-5", "Soharb Deep-1",
  "Anton-2001 / Dhabi-6", "Chak 202-2", "FAAKIR-1", "Bilal X-1", "DHAMACH-1", "HALIPOTA-8",
  "MAKORI DEEP-03", "Water Disposal Well-5", "Bolan East-2", "Soho -1", "Umer 9", "OGDCL ZJ 30",
  "UEPL Takri-2", "RAJAHU-1", "Bolan west-1", "Takri-2", "Tubing Yard (kk)", "Ghazij CF-A1",
  "FAAKIR-01", "LAL X-1/ HL-21", "Khaitian-1", "Pasaki-14", "Gurgalot X-1", "WIW Umar-11",
  "Toot deep-01", "Jakarho North-1", "Chakar-1", "Qadirpur 64", "Shawal-4", "Barki-1", "BSD-10",
  "BITRISM EAST -1", "Jhakrao N-01", "Jhandial-2", "Sahan-1", "Makhad x-1", "Exalo 305",
  "Sonro-9 / Anton-2001", "Sahan-1 / Anton-2001", "Zarghun South Ghazij-1", "BLT-1",
  "OGDCL SK-750", "RAJIAN -02", "Dars deep 01A", "Pasakhi 13 ( OGDCL )", "Ghazij-11 Well",
  "Hassu 1", "Dharian-01", "TIBRI-1", "Pindori -9", "MORO BYPASS", "PALI DEEP 01",
  "EXALO RIZQ 06 SEWAN", "Mari Deep-24 Well", "Kausar -1 SWD-1", "Chandio-01",
  "Well Gaha Wah-1", "S.ZIA-UL-HAQ YARD", "Miano TGS HZ 1", "IWSS", "Kunnar WIW 1 Rig N5",
  "Speen-1 well", "BSD-11", "Tando Allahyar", "Dars West-3", "SAHITO-1", "Sujawal Block",
  "REHMAN-09", "NWDT-03", "pasaki-13", "WIW-1 KUNNAR", "THUL WEST-1 KANDANWARI", "Shams-1 Well",
  "SUMRO-1 WELL", "CCDC-27", "Queeta Al Noor Restaurant", "Pasakhi North East-02", "Lahore",
  "Adhi/Punjab", "Soho -2 well", "Said Pur-01", "BSD-2", "well SONO-10", "well chack-203-1",
  "SONO-10", "Mari-127H", "Lashkani-1", "Chak 63-5", "Mari-128H", "Khirun-1-OGDCL",
  "TDM-OGDCL",
].sort()

const emptyEntry = {
  sNo: '', client: '', workOrder: '', inspectorName: '', inspectorTeam: '',
  reference: '', workOrderRefs: {}, location: '', natureOfJob: '', startDate: '', endDate: '',
  entryDate: '', vehicleUsed: '', driver: '', days: '', calculatedDays: '', manPower: '',
  manHours: '', drivenKm: '', jmps: '', tra: '', equipCL: '', vLog: '', tbt: '',
  status: '', completionDate: '', rept: '', exp: '', accounts: '', it: '',
  submissionDate: '', invoiceSubmissionDate: '', qhseReceivingDate: '', inventoryReceivingDate: '', accountsReceivingDate: '', itReceivingDate: '',
  source: '', remark: '', remarks: '',
  remarkOperations: '', remarkQhse: '', remarkInventory: '', remarkAccounts: '', remarkIt: '',
  stockRequisition: '', goodsIssueNote: '', consumption: '', gatePass: '',
  ...Object.fromEntries(RATING_COLS.map(col => [col, ''])),
  // Which rules the entry follows (see isLegacy) and the status it had when opened, so the On Hold
  // switch can give an older entry its own status back.
  statusRules: 2, origStatus: ''
}

// Region (stored in the `source` column) — fixed dropdown choices.
const REGION_OPTIONS = ['South Region', 'North Region']

// Reference — fixed dropdown choices; "Others" switches to a manual text box.
const REFERENCE_OPTIONS = ['Via Email', 'Via Phone call', 'Via Whatsapp']

// QHSE compliance dropdowns (Equip C/L, V. Log, REPT) — only these three values.
const QHSE_OPTIONS = ['Yes', 'No', 'NA']
const JMP_OPTIONS = ['1', '2', '3', '4', '5', 'NA']
const ROW_TONES = {
  'in progress': { edge: '#f5c518', tint: '#fffbe3' },
  incomplete: { edge: '#e5646f', tint: '#fff0f1' },
}
// The status is worked out by itself from the dates and what each department has filled;
// someone in Operations can still pick a different one, which then stays.
// The same rule the server uses (utils/jlrStatus.js), so the form can show the
// status the entry will get while it is still being filled in.
const REQUIRED_KEYS = ['entryDate', 'client', 'workOrder', 'inspectorName', 'inspectorTeam', 'reference', 'location', 'natureOfJob', 'startDate', 'endDate', 'vehicleUsed', 'days', 'calculatedDays', 'manPower', 'manHours', 'drivenKm', 'jmps', 'source', 'tra', 'equipCL', 'vLog', 'tbt', 'rept', 'submissionDate', 'exp', 'accounts', 'it', 'stockRequisition', 'goodsIssueNote', 'consumption', 'gatePass']
// Entries made before the status was worked out by itself (statusRules 1) keep the rules they were
// made under: the departments' own 11 fields, and a status someone chose by hand stands.
const REQUIRED_KEYS_V1 = ['tra', 'equipCL', 'vLog', 'tbt', 'rept', 'accounts', 'it', 'stockRequisition', 'goodsIssueNote', 'consumption', 'gatePass']
const LEGACY_STATUSES = ['In Progress', 'Incomplete', 'Completed']
const isLegacy = (e) => Number(e && e.statusRules) === 1
// An entry made on or after this day is also judged on its departments' Receiving Dates; older ones are not
// (the same day as RECEIVING_FROM_YMD in the server's utils/jlrStatus.js).
const RECEIVING_FROM_YMD = '2026-12-02'
const RECEIVING_KEYS = ['invoiceSubmissionDate', 'qhseReceivingDate', 'inventoryReceivingDate', 'accountsReceivingDate', 'itReceivingDate']
const needsReceiving = (e) => String((e && e.entryDate) || '').slice(0, 10) >= RECEIVING_FROM_YMD
const keysFor = (e) => (isLegacy(e) ? REQUIRED_KEYS_V1 : needsReceiving(e) ? [...REQUIRED_KEYS, ...RECEIVING_KEYS] : REQUIRED_KEYS)
const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const autoStatusOf = (e) => {
  if (String(e.status || '').trim().toLowerCase() === 'on hold') return 'On Hold'
  if (isLegacy(e) && LEGACY_STATUSES.includes(e.status)) return e.status
  const end = String(e.endDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end >= todayYmd()) return 'In Progress'
  // The long dash "—" is an empty cell, a typed "-" is an answer (see utils/jlrStatus.js).
  return keysFor(e).some(k => /^[–—]*$/.test(String(e[k] ?? '').trim())) ? 'Incomplete' : 'Completed'
}

// Paperwork (WOL): where a finished job's papers are — In Field, At Office or Submitted to Client, and blank while
// the job is still running, has no end date, or was made before 1 July 2026. The server works it out (see
// wolSql in utils/jlrSql.js) and sends it with every row, so the badge, the stat cards and the filter always
// say the same thing. From 4 Dec 2026 an entry that is added or saved goes At Office once its Operations
// Submission is entered and Submitted to Client once its Invoice Submission is; an entry nobody has saved
// since keeps the rules it had, which ignore both dates.
const paperworkOf = (e) => (e && e.wol) || ''
const PAPERWORK_TONES = {
  'In Field': { bg: '#fff7e6', color: '#b54708', border: '#ffe0b2' },
  'At Office': { bg: '#e3f4f7', color: '#0e7490', border: '#b3dde6' },
  'Submitted to Client': { bg: '#eeedfd', color: '#4338ca', border: '#c7c3f5' },
}
const PaperworkBadge = ({ value }) => {
  const t = PAPERWORK_TONES[value]
  if (!t) return <span style={{ color: '#c0c0cc' }}>—</span>
  return (
    <span title={value === 'In Field' ? 'The job has ended and no department has filled in its part yet' : value === 'Submitted to Client' ? 'Submitted to the client: Accounts has entered the Invoice Submission date' : 'A department has started on this work order, so it has reached the office'}
      style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap', background: t.bg, color: t.color, border: '1px solid ' + t.border }}>
      {value}
    </span>
  )
}

// QHSE's service ratings: a 0–5 number in the colour of how good it is, and the ten together as a percentage.
// The references the form starts with for an existing entry: its own, or (an entry made before each work order had one)
// its one shared reference on every work order, so nothing it showed is lost.
const editRefs = (e) => {
  const tags = tagsOf(e.workOrder)
  if (tags.length < 2) return {}
  const own = e.workOrderRefs || {}
  if (Object.keys(own).length) return own
  return e.reference ? Object.fromEntries(tags.map(t => [t, e.reference])) : {}
}

// One Reference choice (the fixed options, or "Others" with its own text) — the form has one per work order.
function ReferenceInput({ value, onChange, disabled, selectStyle }) {
  const [others, setOthers] = useState(false)
  const choice = REFERENCE_OPTIONS.includes(value) ? value : ((value || others) ? 'Others' : '')
  return (
    <>
      <StyledSelect
        value={choice}
        disabled={disabled}
        options={REFERENCE_OPTIONS}
        extraOptions={[{ value: 'Others', label: 'Others (enter manually)' }]}
        emptyOptionLabel="— Select —"
        style={selectStyle}
        onChange={v => {
          if (v === 'Others') { setOthers(true); if (REFERENCE_OPTIONS.includes(value)) onChange('') } else { setOthers(false); onChange(v) }
        }} />
      {choice === 'Others' && (
        <input type="text" value={value} placeholder="Enter reference…" style={{ marginTop: 6 }}
          disabled={disabled} onChange={e => onChange(e.target.value)} />
      )}
    </>
  )
}

const RatingBadge = ({ value }) => {
  if (value === '' || value === null || value === undefined) return <span style={{ color: '#c0c0cc' }}>—</span>
  const t = ratingTone(value)
  return <span style={{ display: 'inline-block', minWidth: 22, padding: '2px 7px', borderRadius: 6, fontSize: 12.5, fontWeight: 800, background: t.bg, color: t.color, border: '1px solid ' + t.border }}>{value}</span>
}
const PercentBadge = ({ value }) => {
  if (value === null || value === undefined) return <span style={{ color: '#c0c0cc' }}>—</span>
  const t = percentTone(value)
  return <span title={value === 'NF' ? 'The customer did not fill the form in: all ten points are NF (not filled)' : undefined} style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 800, background: t.bg, color: t.color, border: '1px solid ' + t.border }}>{value === 'NF' ? 'NF' : `${value}%`}</span>
}

// What an Incomplete entry is still missing, by the department that has to fill it in:
// [{ dept: 'QHSE', fields: ['TRA', 'V. Log'] }, …] — empty when nothing is missing.
const REQUIRED_LABELS = {
  entryDate: 'Entry Date', client: 'Client', workOrder: 'Work Order', inspectorName: 'Inspector Name', inspectorTeam: 'Inspector Team',
  reference: 'Reference', location: 'Location', natureOfJob: 'Nature of Job', startDate: 'Job Start', endDate: 'Job End',
  vehicleUsed: 'Vehicle Plate No.', days: 'Days', calculatedDays: 'Calculated Days', manPower: 'Man Power', manHours: 'Man Hrs',
  drivenKm: 'Driven Km', jmps: 'JMPs', source: 'Region',
  tra: 'TRA', equipCL: 'Equip C/L', vLog: 'V. Log', tbt: 'TBT', rept: 'REPT', submissionDate: 'Operations Submission', invoiceSubmissionDate: 'Invoice Submission', exp: 'EXP (Expenses)', accounts: 'Accounts', it: 'IT',
  stockRequisition: 'Stock Requisition', goodsIssueNote: 'Goods Issue Note', consumption: 'Consumption', gatePass: 'Gate Pass',
  qhseReceivingDate: 'Receiving Date', inventoryReceivingDate: 'Receiving Date', accountsReceivingDate: 'Receiving Date', itReceivingDate: 'Receiving Date',
}
const DEPT_ORDER = [['operations', 'Operations'], ['qhse', 'QHSE'], ['accounts', 'Finance'], ['it', 'IT'], ['inventory', 'Inventory']]

// The Operations fields the form marks with *, which an entry cannot be saved without.
// (The Entry Date is not here: it is set when the entry is made, and only an admin types one — see handleSubmit.)
const OPERATIONS_REQUIRED = [
  ['client', 'Client'], ['workOrder', 'Work Order'], ['inspectorName', 'Inspector Name'],
  ['location', 'Location'], ['natureOfJob', 'Nature of Job'], ['startDate', 'Job Start'], ['source', 'Region'],
]
const missingByDept = (e) => {
  const missing = keysFor(e).filter(k => /^[–—]*$/.test(String(e[k] ?? '').trim()))
  return DEPT_ORDER
    .map(([key, dept]) => ({ dept, fields: missing.filter(k => FIELD_DEPT[k] === key).map(k => REQUIRED_LABELS[k]) }))
    .filter(d => d.fields.length)
}

// ── CSV / Excel export ───────────────────────────────────────
// Ordered [Column header, camelCase key] pairs. Headers match the backend's
// CSV HEADER_MAP (routes/jobLog.js) so an exported file re-imports cleanly.
// Unmapped extras (per-department remarks) are included for completeness and
// are simply ignored by the importer.
// Every column of an entry goes out, so a file that is exported, corrected and
// imported again carries everything back. `ID` is the entry's own id: it is
// how an imported row is matched to the entry it came from — leave it as is.
// The legacy safety-doc columns (Job TRA … FB Form, ISO) are not on screen
// any more, but older entries still hold values in them.
const EXPORT_COLUMNS = [
  ['ID', 'id'],
  ['S#', 'sNo'],
  ['Entry Date', 'entryDate'],
  ['Client', 'client'],
  ['Work Order', 'workOrder'],
  ['Inspector Name', 'inspectorName'],
  ['Inspector Team', 'inspectorTeam'],
  ['Reference', 'reference'],
  ['Location', 'location'],
  ['Nature of Job', 'natureOfJob'],
  ['Start Date', 'startDate'],
  ['End Date', 'endDate'],
  ['Vehicle Used', 'vehicleUsed'],
  ['Driver', 'driver'],
  ['Days', 'days'],
  ['Calculated Days', 'calculatedDays'],
  ['Man Power', 'manPower'],
  ['Man Hours', 'manHours'],
  ['Driven KM', 'drivenKm'],
  ['JMPs', 'jmps'],
  ['TRA', 'tra'],
  ['Equip C/L', 'equipCL'],
  ['V. Log', 'vLog'],
  ['TBT', 'tbt'],
  ['Job TRA', 'jobTra'],
  ['Env TRA', 'envTra'],
  ['Trav TRA', 'travTra'],
  ['FM Log', 'fmLog'],
  ['FB Form', 'fbForm'],
  ['Status', 'status'],
  ['Completion Date', 'completionDate'],
  ['REPT', 'rept'],
  ['EXP', 'exp'],
  ['ISO', 'iso'],
  ['Accounts', 'accounts'],
  ['IT', 'it'],
  ['QHSE Receiving Date', 'qhseReceivingDate'],
  ...RATING_ITEMS.map(i => [`Feedback: ${i.name}`, i.col]),
  ['Feedback %', 'feedbackPercent'],
  ['Inventory Receiving Date', 'inventoryReceivingDate'],
  ['Accounts Receiving Date', 'accountsReceivingDate'],
  ['IT Receiving Date', 'itReceivingDate'],
  ['Operations Submission', 'submissionDate'],
  ['Invoice Submission', 'invoiceSubmissionDate'],
  ['Region', 'source'],
  ['Remark', 'remark'],
  ['Remarks', 'remarks'],
  ['Remark Operations', 'remarkOperations'],
  ['Remark QHSE', 'remarkQhse'],
  ['Remark Inventory', 'remarkInventory'],
  ['Remark Accounts', 'remarkAccounts'],
  ['Remark IT', 'remarkIt'],
  ['Stock Requisition', 'stockRequisition'],
  ['Goods Issue Note', 'goodsIssueNote'],
  ['Consumption', 'consumption'],
  ['Gate Pass', 'gatePass'],
]

// Wrap a value for CSV: quote when it contains a comma, quote or newline; escape
// embedded quotes by doubling them.
const csvCell = (v) => {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// Build a CSV (with UTF-8 BOM so Excel reads it correctly) from the given rows
// and trigger a download. Shared by the date-range export and the filtered
// export so both produce an identical, import-compatible file.
// Dates go out the way the site shows them (DD-MM-YYYY); the importer reads that spelling back.
const EXPORT_DATE_KEYS = new Set(['entryDate', 'startDate', 'endDate', 'completionDate', 'submissionDate', 'invoiceSubmissionDate', 'qhseReceivingDate', 'inventoryReceivingDate', 'accountsReceivingDate', 'itReceivingDate'])
const exportCell = (row, key) => (EXPORT_DATE_KEYS.has(key) ? formatDate(row[key], row[key]) : row[key])

const downloadJlrCsv = (rows, label) => {
  const header = EXPORT_COLUMNS.map(([h]) => csvCell(h)).join(',')
  const lines = rows.map(row => EXPORT_COLUMNS.map(([, key]) => csvCell(exportCell(row, key))).join(','))
  const csv = '﻿' + [header, ...lines].join('\r\n')
  const fname = `JLR_Export_${label}.csv`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fname
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  return fname
}

/* ─────────────────────────────────────────────────────────────
   Field → JLR department mapping (used by permission system)
───────────────────────────────────────────────────────────── */
const FIELD_DEPT = {
  // Operations
  sNo: 'operations', client: 'operations', workOrder: 'operations',
  inspectorName: 'operations', inspectorTeam: 'operations', reference: 'operations',
  location: 'operations', natureOfJob: 'operations',
  startDate: 'operations', endDate: 'operations', entryDate: 'operations',
  vehicleUsed: 'operations', driver: 'operations', days: 'operations', calculatedDays: 'operations',
  manPower: 'operations', manHours: 'operations', drivenKm: 'operations',
  jmps: 'operations', status: 'operations', completionDate: 'operations',
  source: 'operations', remark: 'operations', remarks: 'operations',
  remarkOperations: 'operations',
  // QHSE
  tra: 'qhse', equipCL: 'qhse', vLog: 'qhse', tbt: 'qhse',
  rept: 'qhse', qhseReceivingDate: 'qhse', remarkQhse: 'qhse',
  // Inventory
  stockRequisition: 'inventory', goodsIssueNote: 'inventory',
  consumption: 'inventory', gatePass: 'inventory', inventoryReceivingDate: 'inventory', remarkInventory: 'inventory',
  // Accounts
  exp: 'accounts', accounts: 'accounts', submissionDate: 'operations', invoiceSubmissionDate: 'accounts', accountsReceivingDate: 'accounts', remarkAccounts: 'accounts',
  // IT
  it: 'it', itReceivingDate: 'it', remarkIt: 'it',
}

const PAGE_SIZE = 50

const calculateDays = (startDate, endDate) => {
  if (!startDate || !endDate) return ''
  const s = new Date(`${startDate}T00:00:00`)
  const e = new Date(`${endDate}T00:00:00`)
  if (isNaN(s) || isNaN(e)) return ''
  const diff = e - s
  if (diff < 0) return ''
  return Math.floor(diff / 86400000) + 1
}

/* ── Column group definitions ───────────────────────────────── */
const COL_GROUPS = [
  { label: 'Identification', span: 8, color: '#eef3ff', textColor: '#2f74bf', borderColor: '#c9dcf5' },
  { label: 'Job Details', span: 4, color: '#fff8ef', textColor: '#c87e1c', borderColor: '#ffe4c4' },
  { label: 'Operational Metrics', span: 10, color: '#f0fff8', textColor: '#1d814c', borderColor: '#c3ecd4' },
  { label: 'Inventory', span: 5, color: '#fff9e6', textColor: '#a87800', borderColor: '#f4dd9d' },
  { label: 'QHSE', span: 17, color: '#fdf5ff', textColor: '#7c3aed', borderColor: '#ddb8f7' },
  { label: 'IT', span: 2, color: '#eefafb', textColor: '#0e7490', borderColor: '#b3dde6' },
  { label: 'Finance', span: 4, color: '#fff5f6', textColor: '#d7263d', borderColor: '#ffd1d8' },
  { label: 'Status & Tracking', span: 3, color: '#f1f5f9', textColor: '#475569', borderColor: '#d5dde7' },
  { label: 'Remarks', span: 1, color: '#f7f7f9', textColor: '#595966', borderColor: '#e0e0e6' },
  { label: 'Actions', span: 1, color: '#f7f7f9', textColor: '#595966', borderColor: '#e0e0e6' },
]

/* ── Badge components ───────────────────────────────────────── */
// Status filter value for the Pending card: "pending" OR not set yet.
const STATUS_PENDING_ANY = '__pending_or_blank__'

// A department name in an Incomplete entry's "Missing:" line. Hovering it opens a card
// listing that department's empty fields. The card is fixed-positioned from the chip's
// own box, so the table's scrolling area cannot clip it.
function MissingChip({ dept, fields }) {
  const [pos, setPos] = useState(null)
  const open = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const below = r.top < 220
    const w = 300
    setPos({ x: Math.min(Math.max(r.left + r.width / 2, w / 2 + 16), window.innerWidth - w / 2 - 16), y: below ? r.bottom + 8 : r.top - 8, below, w })
  }
  return (
    <span
      onMouseEnter={open} onMouseLeave={() => setPos(null)}
      style={{
        display: 'inline-block', padding: '1px 5px', borderRadius: 999, cursor: 'help', whiteSpace: 'nowrap',
        background: 'linear-gradient(135deg,#fff1f1,#fde3e3)', border: '1px solid #f6c9c9', color: '#c62828', fontWeight: 600,
      }}
    >
      {dept}
      {pos && (
        <span style={{
          position: 'fixed', left: pos.x, top: pos.y, transform: pos.below ? 'translateX(-50%)' : 'translate(-50%,-100%)',
          zIndex: 5000, width: pos.w, textAlign: 'left', whiteSpace: 'normal', pointerEvents: 'none',
          background: '#fff', border: '1px solid #f6c9c9', borderRadius: 12, overflow: 'hidden',
          boxShadow: '0 12px 32px rgba(215,38,61,0.18), 0 2px 8px rgba(20,20,28,0.10)',
          fontSize: 12.5, lineHeight: 1.4, fontWeight: 500,
        }}>
          <span style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '9px 12px',
            background: 'linear-gradient(135deg,#d7263d,#b81d31)', color: '#fff', fontWeight: 700, fontSize: 12.5,
          }}>
            <span>{dept}: still empty</span>
            <span style={{ background: 'rgba(255,255,255,0.22)', borderRadius: 999, padding: '1px 8px', fontSize: 11.5 }}>{fields.length}</span>
          </span>
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '10px 12px 12px' }}>
            {fields.map(f => (
              <span key={f} style={{
                padding: '2px 9px', borderRadius: 999, background: '#fdf2f3', border: '1px solid #ffd1d8',
                color: '#c62828', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap',
              }}>
                {f}
              </span>
            ))}
          </span>
        </span>
      )}
    </span>
  )
}

function StatusBadge({ value }) {
  if (!value) return <span style={{ color: '#bbb', fontSize: 13 }}>—</span>
  const lower = value.toLowerCase()
  let bg, color, border, icon
  if (lower === 'completed') {
    bg = 'linear-gradient(135deg,#e8fff3,#d4f8e3)'; color = '#1d814c'; border = '1px solid #c3ecd4'; icon = '✓'
  } else if (lower === 'in progress') {
    bg = 'linear-gradient(135deg,#fff8ef,#ffefdb)'; color = '#c87e1c'; border = '1px solid #ffe4c4'; icon = '◐'
  } else if (lower === 'incomplete') {
    bg = 'linear-gradient(135deg,#fff1f1,#fde3e3)'; color = '#c62828'; border = '1px solid #f6c9c9'; icon = '✕'
  } else if (lower === 'pending') {
    bg = 'linear-gradient(135deg,#f4f4f7,#ededf2)'; color = '#7a7a8c'; border = '1px solid #dcdce3'; icon = '◌'
  } else {
    bg = 'linear-gradient(135deg,#f0f7ff,#e6f2ff)'; color = '#2f74bf'; border = '1px solid #d4e6f7'; icon = '●'
  }
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 11px',
      borderRadius: 999, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', background: bg, color, border
    }}>
      {icon} {value}
    </span>
  )
}

function YesNoBadge({ value }) {
  if (!value) return <span style={{ color: '#bbb', fontSize: 13 }}>—</span>
  const lower = value.toLowerCase()
  if (['yes', 'done', 'completed', 'updated'].includes(lower))
    return <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px',
      borderRadius: 999, fontSize: 11, fontWeight: 700,
      background: 'linear-gradient(135deg,#e8fff3,#d4f8e3)', color: '#1d814c', border: '1px solid #c3ecd4'
    }}>✓ {value}</span>
  if (lower === 'no')
    return <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px',
      borderRadius: 999, fontSize: 11, fontWeight: 700,
      background: 'linear-gradient(135deg,#fff5f6,#ffe8ea)', color: '#d7263d', border: '1px solid #ffd1d8'
    }}>✗ {value}</span>
  return <span style={{
    display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px',
    borderRadius: 999, fontSize: 11, fontWeight: 700, background: '#f4f4f7',
    color: '#888', border: '1px solid #e0e0e6'
  }}>◌ {value}</span>
}

/* ── Modal section divider ──────────────────────────────────── */
function ModalSection({ Icon, title, hint }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, margin: '24px 0 12px',
      paddingBottom: 10, borderBottom: '1px solid #efeff2'
    }}>
      <span style={{
        width: 30, height: 30, borderRadius: 8, background: '#fdf2f3', color: '#d7263d',
        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, flexShrink: 0
      }}>
        {Icon ? <Icon /> : null}
      </span>
      <span style={{
        fontSize: 12.5, fontWeight: 700, color: '#32323c',
        textTransform: 'uppercase', letterSpacing: '0.08em'
      }}>{title}</span>
      {hint && (
        <span style={{
          marginLeft: 'auto', fontSize: 11, fontWeight: 600, color: '#9a9aaa',
          letterSpacing: '0.04em'
        }}>{hint}</span>
      )}
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════
   Main component
═══════════════════════════════════════════════════════════════ */
function JobLogDescription() {
  const location = useLocation()

  /* Detect theme context:
     - /user/*     → dark theme (UserPanel)
     - everything else (/job-log, /learning-management-system) → light theme
  */
  const isUser = location.pathname.startsWith('/user')

  /* ── Theme tokens (always white/red — admin & user side both) */
  const T = {
    pageBg: '#ffffff',
    bannerBg: '#ffffff',
    bannerBorder: '1px solid #e0e0e6',
    titleColor: '#1f1f27',
    subtitleColor: '#7a7a8c',
    eyebrowColor: '#d7263d',
    statCardBg: '#ffffff',
    statCardShadow: (accent) => `0 4px 18px ${accent}12`,
    statBorderFn: (accent) => `1px solid ${accent}33`,
    filtersBg: '#ffffff',
    filtersBorder: '1px solid #e0e0e6',
    inputBg: '#ffffff',
    inputBorder: '1px solid #e0e0e6',
    inputColor: '#1f1f27',
    inputPlaceholder: 'rgba(0,0,0,0.4)',
    searchIconColor: '#aaa',
    clearBtnBorder: '1px solid #dcdce3',
    clearBtnColor: '#2a2a32',
  }

  /* ── State ──────────────────────────────────────────────── */
  // The server sends one filtered, sorted page at a time — `entries` is just the page on
  // screen. Totals, stat-card counts and the register-wide facts (count, highest S#,
  // regions, statuses) come alongside it.
  const [entries, setEntries] = useState([])
  const [serverTotal, setServerTotal] = useState(0)
  const [serverStats, setServerStats] = useState({ total: 0, completed: 0, inProgress: 0, incomplete: 0, inField: 0, atOffice: 0, submitted: 0 })
  const [serverMeta, setServerMeta] = useState({ count: 0, maxSNo: 0, sources: [], statuses: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [csvMode, setCsvMode] = useState('append') // 'replace' | 'append'
  const [csvHovered, setCsvHovered] = useState(null) // 'append' | 'replace' | null — which toggle segment the pointer is over
  const [jlrPerms, setJlrPerms] = useState(null)     // null = loading / unknown

  /* ── Fetch current user's JLR permissions ───────────────────
     - On admin routes (/job-log, /lms) → full access (no restrictions)
     - On user routes (/user/*)         → load from backend by employee_id
       (not email -- email isn't guaranteed unique, so two employees
       sharing one inbox would otherwise silently swap permissions)
  ──────────────────────────────────────────────────────────── */
  useEffect(() => {
    if (!isUser) {
      // Admin context — grant full access
      setJlrPerms({ operations: true, qhse: true, inventory: true, accounts: true, it: true, full: true })
      return
    }
    const employeeId = localStorage.getItem('userEmployeeId')
    if (!employeeId) {
      // No login info — lock everything (read-only)
      setJlrPerms({ operations: false, qhse: false, inventory: false, accounts: false, it: false, full: false })
      return
    }
    fetch(`${API_BASE_URL}/api/employees/permissions/employee-id/${encodeURIComponent(employeeId)}`)
      .then(r => r.ok ? r.json() : null)
      .then(p => {
        if (p?.jlr) setJlrPerms(p.jlr)
        else setJlrPerms({ operations: false, qhse: false, inventory: false, accounts: false, it: false, full: false })
      })
      .catch(() => setJlrPerms({ operations: false, qhse: false, inventory: false, accounts: false, it: false, full: false }))
  }, [isUser])

  /* ── Permission checker — used by form inputs & action buttons */
  const canEdit = (dept) => {
    if (!jlrPerms) return false               // still loading → lock
    if (jlrPerms.full) return true            // full access overrides
    return !!jlrPerms[dept]
  }
  // Reference belongs to Operations, but Finance fills it in as well, and so does anyone given
  // "JLR — Reference only" on the ERP's employee form (every other field stays locked for them).
  const canEditReference = canEdit('operations') || canEdit('accounts') || !!(jlrPerms && jlrPerms.reference)
  // Putting a job on hold is Operations' call alone — other departments see the switch, not use it.
  const canHold = !!(jlrPerms && jlrPerms.operations)
  const canAccessAnyJlr = jlrPerms && (
    jlrPerms.full || jlrPerms.operations || jlrPerms.qhse ||
    jlrPerms.inventory || jlrPerms.accounts || jlrPerms.it || jlrPerms.reference
  )
  const isAdminContext = !isUser   // shorthand for "no permission restrictions apply"
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState('add')
  const [modalState, setModalState] = useState(emptyEntry)
  const [editingId, setEditingId] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')

  /* ── Add/Replace Inspector tab (edit mode only) ─────────────── */
  const [activeTab, setActiveTab] = useState('details') // 'details' | 'inspector'
  const [inspectorChangesList, setInspectorChangesList] = useState([])
  const [changeMode, setChangeMode] = useState('add')       // 'add' | 'replace' | 'remove'
  const [changeField, setChangeField] = useState('inspector') // 'inspector' | 'team'
  const [changeOldValue, setChangeOldValue] = useState('')
  const [changeNewValue, setChangeNewValue] = useState('')
  const [changeStart, setChangeStart] = useState('')
  const [changeEnd, setChangeEnd] = useState('')
  const [changeReason, setChangeReason] = useState('')
  const [changeSaving, setChangeSaving] = useState(false)
  const [changeError, setChangeError] = useState('')

  /* ── Pause / Resume (edit mode only) ─────────────────────────── */
  useInjectCss('jlr-pause-css', PAUSE_CSS)
  const [pausesList, setPausesList] = useState([])
  const [pausePanel, setPausePanel] = useState(null)   // null | 'pause' | 'resume'
  const [pauseFrom, setPauseFrom] = useState('')
  const [pauseUntil, setPauseUntil] = useState('')     // the day it resumes (optional when pausing)
  const [pauseReason, setPauseReason] = useState('')
  const [pauseSaving, setPauseSaving] = useState(false)
  const [pauseError, setPauseError] = useState('')
  const resetPausePanel = () => { setPausePanel(null); setPauseFrom(''); setPauseUntil(''); setPauseReason(''); setPauseError('') }

  const resetInspectorChangeForm = () => {
    setChangeMode('add'); setChangeField('inspector')
    setChangeOldValue(''); setChangeNewValue('')
    setChangeStart(''); setChangeEnd(''); setChangeReason('')
    setChangeError('')
  }
  // Rows whose expand-history sub-row is currently open in the View table.
  const [expandedRows, setExpandedRows] = useState(() => new Set())
  const toggleRowExpanded = (id) => setExpandedRows(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  // Entries whose extra work-order rows are open in the View table.
  const [expandedWo, setExpandedWo] = useState(() => new Set())
  const toggleWoExpanded = (id) => setExpandedWo(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  // Clicking anywhere outside the table closes the open work-order rows (and Escape too).
  const tableShellRef = useRef(null)
  useEffect(() => {
    if (!expandedWo.size) return undefined
    const onDown = (e) => { if (!tableShellRef.current?.contains(e.target)) setExpandedWo(new Set()) }
    const onKey = (e) => { if (e.key === 'Escape') setExpandedWo(new Set()) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [expandedWo])
  // Arriving from a dashboard stat card: land already filtered to what it
  // counted, same as the status dropdown would produce by hand. The dashboard
  // sends a stable token ('completed', 'in_progress', 'pending'; the old 'closed' still works) rather than a
  // guessed spelling — this page is what knows how a status is actually
  // spelled in the register, and resolves it once statusOptions is ready below.
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedStatusToken = searchParams.get('status')
  const requestedWol = searchParams.get('wol')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [wolFilter, setWolFilter] = useState('all') // WOL: all | In Field | At Office | Submitted to Client
  // A department's view: every entry stays, but Completed / Incomplete (cards and filter) follow that
  // department's own part — filled = Completed, something blank = Incomplete.
  const [deptFilter, setDeptFilter] = useState('all')
  const deptLabel = (DEPT_ORDER.find(([k]) => k === deptFilter) || [])[1]
  // In a department's view there is no "pending / not set" status; one picked before stays out of the way.
  useEffect(() => {
    if (deptFilter !== 'all' && !['all', 'completed', 'incomplete', 'in progress', 'on hold'].includes(String(statusFilter).toLowerCase())) setStatusFilter('all')
  }, [deptFilter]) // eslint-disable-line react-hooks/exhaustive-deps
  // One entry alone, when arriving from a report's link (?entry=<id>); cleared by Clear Filter.
  const [entryFilter, setEntryFilter] = useState('')
  const [sortBy, setSortBy] = useState('entryDesc') // entryDesc | entryAsc | sNoDesc | sNoAsc | clientAsc
  const [dateFrom, setDateFrom] = useState('') // entry-date range filter (inclusive)
  const [dateTo, setDateTo] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  // The search box is sent to the server, so it waits for a pause in typing first.
  const [debouncedSearch, setDebouncedSearch] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 300)
    return () => clearTimeout(t)
  }, [searchTerm])
  const csvInputRef = useRef(null)

  /* ── CSV / Excel export (admin) ─────────────────────────── */
  const [showExport, setShowExport] = useState(false)
  const [exportFrom, setExportFrom] = useState('') // 'YYYY-MM-DD' (inclusive)
  const [exportTo, setExportTo] = useState('')     // 'YYYY-MM-DD' (inclusive)
  const [exporting, setExporting] = useState(false) // true while the rows are being fetched and the file built
  // Bulk delete (admin only): the rows ticked on the page on screen. Only ever the current page's rows.
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkDeleting, setBulkDeleting] = useState(false)

  /* ── Delete-All guarded flow ─────────────────────────────── */
  const [deleteStep, setDeleteStep] = useState(null) // null|'confirm1'|'password'|'confirm2'|'countdown'
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleteCountdown, setDeleteCountdown] = useState(5)

  // How many entries fall in the From–To range (both inclusive; blank bound =
  // open-ended). Rows with no entry date are excluded once a bound is set; with
  // both bounds blank, everything is exported. Counted by the server (null = counting).
  const [exportCount, setExportCount] = useState(null)
  useEffect(() => {
    if (!showExport) return undefined
    let stale = false
    setExportCount(null)
    const qs = new URLSearchParams({ limit: '1' })
    if (exportFrom) qs.set('from', exportFrom)
    if (exportTo) qs.set('to', exportTo)
    fetch(`${API_ENDPOINTS.JOB_LOG}/page?${qs}`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale) setExportCount(j ? j.total : 0) })
      .catch(() => { if (!stale) setExportCount(0) })
    return () => { stale = true }
  }, [showExport, exportFrom, exportTo])

  // Every entry the given filters match — the export is not limited to the page on screen.
  const fetchExportRows = async (params) => {
    const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/export?${new URLSearchParams(params)}`)
    if (!res.ok) throw new Error(`Server error ${res.status}`)
    const json = await res.json()
    // fromDB is the on-screen shape; the export also carries the columns the
    // screen no longer shows, straight from the row.
    return (json.data ?? []).map(r => ({
      ...fromDB(r),
      feedbackPercent: (() => { const p = feedbackPercent(fromDB(r)); return p == null ? '' : p === 'NF' ? 'NF' : `${p}%` })(),
      jobTra: r.job_tra || '', envTra: r.env_tra || '', travTra: r.trav_tra || '',
      fmLog: r.fm_log || '', fbForm: r.fb_form || '', iso: r.iso || '',
    }))
  }

  // Date-range export (from the modal, used when no table filters are active).
  const handleExport = async () => {
    if (!exportCount || exporting) return
    setExporting(true)
    const label = (exportFrom || exportTo)
      ? `${exportFrom || 'start'}_to_${exportTo || 'end'}`
      : 'All'
    try {
      const rows = await fetchExportRows({ ...(exportFrom && { from: exportFrom }), ...(exportTo && { to: exportTo }) })
      const fname = downloadJlrCsv(rows, label)
      setShowExport(false)
      const msg = `Exported ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} → ${fname}`
      showToast(msg, 'success')
    } catch (err) {
      showToast(`Export failed: ${err.message}`, 'error')
    } finally {
      setExporting(false)
    }
  }

  /* ── Fetch the current page of entries from the API ─────── */
  // The page, filters and sort live in state; this reads them through a ref so the
  // many "reload after saving" calls below always ask for what is on screen.
  const queryRef = useRef(null)
  queryRef.current = {
    page: currentPage, search: debouncedSearch, status: statusFilter, source: sourceFilter,
    sort: sortBy, from: dateFrom, to: dateTo, dept: deptFilter, wol: wolFilter, entry: entryFilter,
  }
  const filterParams = (q) => {
    const params = {}
    if (q.dept && q.dept !== 'all') params.dept = q.dept
    if (q.search) params.search = q.search
    if (q.status && q.status !== 'all') params.status = q.status === STATUS_PENDING_ANY ? 'pending' : q.status
    if (q.source && q.source !== 'all') params.source = q.source
    if (q.wol && q.wol !== 'all') params.wol = q.wol
    if (q.entry) params.entry = q.entry
    if (q.from) params.from = q.from
    if (q.to) params.to = q.to
    if (q.sort) params.sort = q.sort
    return params
  }
  useEffect(() => { setSelectedIds(new Set()) },
    [currentPage, debouncedSearch, statusFilter, sourceFilter, wolFilter, deptFilter, dateFrom, dateTo, sortBy, entryFilter])
  const fetchSeq = useRef(0)
  const loadedOnce = useRef(false)
  const fetchEntries = useCallback(async () => {
    const seq = ++fetchSeq.current
    const q = queryRef.current
    try {
      // The full-page spinner is for the first load only; later pages swap in place.
      if (!loadedOnce.current) setLoading(true)
      setError(null)
      const qs = new URLSearchParams({ ...filterParams(q), page: String(q.page), limit: String(PAGE_SIZE) })
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/page?${qs}`)
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      const json = await res.json()
      if (seq !== fetchSeq.current) return // a newer request is on its way
      setEntries((json.data ?? []).map(fromDB))
      setServerTotal(json.total ?? 0)
      setServerStats(json.stats ?? { total: 0, completed: 0, inProgress: 0, incomplete: 0, inField: 0, atOffice: 0, submitted: 0 })
      setServerMeta(json.meta ?? { count: 0, maxSNo: 0, sources: [], statuses: [] })
      if (json.page && json.page !== q.page) setCurrentPage(json.page)
      loadedOnce.current = true
    } catch (err) {
      if (seq === fetchSeq.current) setError(err.message)
    } finally {
      if (seq === fetchSeq.current) setLoading(false)
    }
  }, [])

  // Reload when the page or any filter changes. A filter change goes back to page 1
  // first (that change reloads), so it does not ask for a page that may not exist.
  const filterKey = [debouncedSearch, statusFilter, sourceFilter, wolFilter, sortBy, dateFrom, dateTo, deptFilter, entryFilter].join('\u0001')
  const prevFilterKey = useRef(filterKey)
  useEffect(() => {
    if (prevFilterKey.current !== filterKey) {
      prevFilterKey.current = filterKey
      if (currentPage !== 1) { setCurrentPage(1); return }
    }
    fetchEntries()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, currentPage, fetchEntries])

  /* ── Managed dropdown lists: Customers, Locations, Inspectors ── */
  const [customers, setCustomers] = useState([])      // [{ id, name }]
  const [jlLocations, setJlLocations] = useState([])  // [{ id, name }]
  const [jlInspectors, setJlInspectors] = useState([])// [{ id, name }]
  const [jlTeams, setJlTeams] = useState([])          // [{ id, name }]
  const [drivers, setDrivers] = useState([])          // [{ id, name }] employees with a driving licence

  const fetchList = useCallback(async (path, setter) => {
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${path}`)
      const json = await res.json()
      setter(Array.isArray(json.data) ? json.data : [])
    } catch { /* keep previous list on failure */ }
  }, [])

  const fetchCustomers   = useCallback(() => fetchList('customers',  setCustomers),   [fetchList])
  const fetchJlLocations = useCallback(() => fetchList('locations',  setJlLocations), [fetchList])
  const fetchInspectors  = useCallback(() => fetchList('inspectors', setJlInspectors),[fetchList])
  const fetchTeams       = useCallback(() => fetchList('teams',      setJlTeams),     [fetchList])
  const fetchDrivers     = useCallback(() => fetchList('drivers',    setDrivers),     [fetchList])

  useEffect(() => { fetchCustomers(); fetchJlLocations(); fetchInspectors(); fetchTeams(); fetchDrivers() },
    [fetchCustomers, fetchJlLocations, fetchInspectors, fetchTeams, fetchDrivers])

  // Generic admin add → POST, refresh that list, return the saved name so the
  // caller can immediately select it.
  const addToList = async (path, name, refresh, label) => {
    const clean = (name || '').trim()
    if (!clean) return ''
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
      await refresh()
      return json.data?.name || clean
    } catch (err) {
      showToast(`Add ${label} failed: ${err.message}`, 'error')
      return ''
    }
  }
  const addCustomer  = (name) => addToList('customers',  name, fetchCustomers,   'customer')
  const addLocation  = (name) => addToList('locations',  name, fetchJlLocations, 'location')
  const addInspector = (name) => addToList('inspectors', name, fetchInspectors,  'inspector')
  const addTeam      = (name) => addToList('teams',      name, fetchTeams,       'team member')

  // Full ERP employee roster — merged straight into the Inspector Name /
  // Team Member dropdowns below, so every real employee is pickable with no
  // separate "add" or "link" step. The ERP's Attendance module then
  // recognizes a job's Inspector/Team names automatically by matching them
  // exactly against employees.full_name — no manual linking required.
  const [jlrEmployees, setJlrEmployees] = useState([]) // [{ id, empCode, name, department }]
  const fetchJlrEmployees = useCallback(async () => {
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/employees`)
      const json = await res.json()
      setJlrEmployees(Array.isArray(json.data) ? json.data : [])
    } catch { /* keep previous list on failure */ }
  }, [])
  useEffect(() => { fetchJlrEmployees() }, [fetchJlrEmployees])

  // name -> department, so the dropdowns below can show it next to the name
  // — two employees sharing a first+last name are otherwise indistinguishable
  // while picking one. Only ERP employees have a department on file; anyone
  // added via "+ Add" (labour/helpers with no ERP record) just shows plain.
  const departmentByName = useMemo(() => {
    const m = new Map()
    jlrEmployees.forEach(e => { if (e.department) m.set(e.name, e.department) })
    return m
  }, [jlrEmployees])
  const codeByName = useMemo(() => {
    const m = new Map()
    jlrEmployees.forEach(e => { if (e.empCode) m.set(e.name, e.empCode) })
    return m
  }, [jlrEmployees])
  const withDept = (name) => {
    const dept = departmentByName.get(name)
    return { name, label: dept ? `${name} — ${dept}` : name, sub: codeByName.get(name) }
  }
  // Dedupe by name (not by the whole {name,label} object — two entries for
  // the same name would otherwise both survive) while keeping each name's
  // department label.
  //
  // The same person can be on the hard-coded / "+ Add" lists as "Nand Lal" while the employee record says
  // "Mr Nand Lal". Two names are one person when they match once the title (Mr, Mrs, Dr…), dots, extra
  // spaces and capitals are ignored; the lists are passed employees first, so the employee's spelling is
  // the one that stays and the other is not shown beside it.
  const nameKey = (name) => String(name || '').replace(/^\s*(mr|mrs|ms|miss|dr|engr|eng)\b\.?\s*/i, '').replace(/\./g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
  // The first `employeeCount` entries are real employees and each one stays: "Mr Abdul Qadeer" and
  // "Abdul Qadeer" can be two different people on file, so employees are only merged when their names are
  // exactly the same. Anyone else (the "+ Add" lists) is dropped only when an employee already stands for them.
  const dedupeByName = (list, employeeCount = 0) => {
    const m = new Map()
    const employeeKeys = new Set()
    list.forEach((o, i) => {
      if (i < employeeCount) {
        const k = 'e:' + String(o.name).trim().toLowerCase()
        if (!m.has(k)) m.set(k, o)
        employeeKeys.add(nameKey(o.name) || o.name)
      } else {
        const k = nameKey(o.name) || o.name
        if (!employeeKeys.has(k) && !m.has('o:' + k)) m.set('o:' + k, o)
      }
    })
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  // Inspector Name options = every ERP employee + anyone separately added
  // via "+ Add" (labour/helpers with no ERP record — never affects
  // attendance since their name won't match any employee's full_name).
  const inspectorOptions = useMemo(
    () => dedupeByName([...jlrEmployees.map(e => withDept(e.name)), ...jlInspectors.map(i => withDept(i.name))], jlrEmployees.length),
    [jlrEmployees, jlInspectors, departmentByName, codeByName]
  )

  // Team Member options = the same, plus the team-member roster (seeded +
  // admin-added labour/helpers).
  const teamOptions = useMemo(
    () => dedupeByName([
      ...jlrEmployees.map(e => withDept(e.name)),
      ...jlInspectors.map(i => withDept(i.name)),
      ...jlTeams.map(t => withDept(t.name)),
    ], jlrEmployees.length),
    [jlrEmployees, jlInspectors, jlTeams, departmentByName, codeByName]
  )

  const appendInspector = (field, name) => {
    const cur = (modalState[field] || '').split(',').map(s => s.trim()).filter(Boolean)
    if (!cur.includes(name)) handleModalChange(field, [...cur, name].join(', '))
  }

  // Themed "Add new …" modal — opened ONLY by the + Add buttons (never by
  // clicking a field or its dropdown).
  const [addModal, setAddModal] = useState(null) // { kind, label, field } | null
  const [addModalValue, setAddModalValue] = useState('')
  const [addModalSaving, setAddModalSaving] = useState(false)
  const openAdd = (kind, label, field) => { setAddModalValue(''); setAddModal({ kind, label, field }) }
  const closeAdd = () => { setAddModal(null); setAddModalValue(''); setAddModalSaving(false) }
  const submitAddModal = async (e) => {
    e?.preventDefault?.()
    if (!addModal) return
    const name = addModalValue.trim()
    if (!name) return
    setAddModalSaving(true)
    let saved = ''
    if (addModal.kind === 'customer') saved = await addCustomer(name)
    else if (addModal.kind === 'location') saved = await addLocation(name)
    else if (addModal.kind === 'team') saved = await addTeam(name)
    else saved = await addInspector(name)
    setAddModalSaving(false)
    if (saved) {
      if (addModal.kind === 'inspector' || addModal.kind === 'team') appendInspector(addModal.field, saved)
      else handleModalChange(addModal.field, saved)
      closeAdd()
    }
  }

  const nextSerial = serverMeta.maxSNo + 1

  // Counted by the server over everything except the status filter itself — the
  // stats bar reacts to region/date/search so its counts always match what's on
  // screen, but still shows all four statuses side by side rather than zeroing the
  // other three out the moment one status card is clicked.
  const stats = serverStats

  const statusOptions = serverMeta.statuses
  // Cards know a status by name; the rows spell it however it was entered.
  const statusValueFor = useCallback(
    (name) => statusOptions.find(s => s.toLowerCase() === name) || name,
    [statusOptions])

  // Apply a token from the URL once the real spellings are known — a
  // dashboard link can arrive before statusOptions has anything in it.
  useEffect(() => {
    if (!requestedStatusToken) return
    if (requestedStatusToken === 'pending') setStatusFilter(STATUS_PENDING_ANY)
    else if (requestedStatusToken === 'all') setStatusFilter('all')
    else setStatusFilter(statusValueFor(canonStatus(requestedStatusToken.replace('_', ' ')).toLowerCase()))
    // Only on arrival — the admin's own choice from here must not be overridden
    // by a URL that is now stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedStatusToken, statusOptions])

  // An Overview WOL card arrives as ?wol=In Field / At Office.
  useEffect(() => {
    if (requestedWol === 'In Field' || requestedWol === 'At Office' || requestedWol === 'Submitted to Client') setWolFilter(requestedWol)
  }, [requestedWol])

  // The sidebar's "Add New Entry" shortcut arrives as ?add=1 — wait for
  // entries to load first so nextSerial (used to pre-fill S#) is correct,
  // then open the modal once and drop the param so a refresh doesn't reopen it.
  useEffect(() => {
    if (loading || searchParams.get('add') !== '1') return
    if (canAccessAnyJlr) openAddModal()
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('add'); return next }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, searchParams, canAccessAnyJlr])

  // Arriving from the header's global search (?q=<term>) — land already
  // filtered to that entry instead of dropping the user on the unfiltered
  // register and making them retype what they just searched.
  useEffect(() => {
    const q = searchParams.get('q')
    if (!q) return
    setSearchTerm(q)
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('q'); return next }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // Arriving from a report's link (?entry=<id>): that entry alone, with its other work orders opened.
  useEffect(() => {
    const id = searchParams.get('entry')
    if (!id || !/^\d+$/.test(id)) return
    setEntryFilter(id)
    setExpandedWo(new Set([Number(id)]))
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('entry'); return next }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])
  const sourceOptions = serverMeta.sources

  // Any active table filter/search? (sort order isn't a filter.) When true, the
  // Export button switches to "Export by Filter" and exports exactly the rows
  // the user is currently looking at, bypassing the date-range modal.
  const hasActiveFilters =
    searchTerm.trim() !== '' || statusFilter !== 'all' || sourceFilter !== 'all' || wolFilter !== 'all' || deptFilter !== 'all' ||
    dateFrom !== '' || dateTo !== '' || entryFilter !== ''

  const handleExportClick = async () => {
    if (exporting) return
    if (hasActiveFilters) {
      if (serverTotal === 0) return
      setExporting(true)
      try {
        // The search box is sent as typed, not as the debounced copy the table is showing.
        const rows = await fetchExportRows(filterParams({ ...queryRef.current, search: searchTerm.trim() }))
        if (rows.length === 0) return
        const fname = downloadJlrCsv(rows, 'Filtered')
        const msg = `Exported ${rows.length} filtered entr${rows.length === 1 ? 'y' : 'ies'} → ${fname}`
        showToast(msg, 'success')
      } catch (err) {
        showToast(`Export failed: ${err.message}`, 'error')
      } finally {
        setExporting(false)
      }
    } else {
      // No filters → the from/to date-range modal (default behaviour).
      setExportFrom(''); setExportTo(''); setShowExport(true)
    }
  }

  const totalEntries = serverTotal
  const totalPages = Math.max(1, Math.ceil(totalEntries / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const pageStartIdx = (safePage - 1) * PAGE_SIZE
  const paginatedEntries = entries

  const openAddModal = () => {
    setModalMode('add'); setEditingId(null)
    // The entry date is the day the entry is made (the server sets it; shown here as it will be saved).
    setModalState({ ...emptyEntry, sNo: nextSerial, entryDate: todayYmd() }); setIsModalOpen(true)
    setActiveTab('details'); setInspectorChangesList([]); resetInspectorChangeForm()
    setPausesList([]); resetPausePanel()
  }
  const openEditModal = entry => {
    setModalMode('edit'); setEditingId(entry.id)
    setActiveTab('details'); setInspectorChangesList(entry.inspectorChanges || []); resetInspectorChangeForm()
    setPausesList(entry.pauses || []); resetPausePanel()
    const f = k => entry[k] || ''
    setModalState({
      sNo: f('sNo'), client: f('client'), workOrder: f('workOrder'),
      inspectorName: f('inspectorName'), inspectorTeam: f('inspectorTeam'),
      reference: f('reference'), workOrderRefs: editRefs(entry), location: f('location'), natureOfJob: f('natureOfJob'),
      startDate: f('startDate'), endDate: f('endDate'), entryDate: f('entryDate'),
      vehicleUsed: f('vehicleUsed'), driver: f('driver'), days: f('days'), calculatedDays: f('calculatedDays'),
      manPower: f('manPower'), manHours: f('manHours'), drivenKm: f('drivenKm'),
      jmps: f('jmps'), tra: f('tra'), equipCL: f('equipCL'), vLog: f('vLog'), tbt: f('tbt'),
      status: f('statusManual'), completionDate: f('completionDate'), rept: f('rept'),
      statusRules: entry.statusRules != null ? entry.statusRules : 2, origStatus: f('statusManual'),
      exp: f('exp'), accounts: f('accounts'), it: f('it'),
      submissionDate: f('submissionDate'), invoiceSubmissionDate: f('invoiceSubmissionDate'), source: f('source'),
      qhseReceivingDate: f('qhseReceivingDate'), inventoryReceivingDate: f('inventoryReceivingDate'),
      accountsReceivingDate: f('accountsReceivingDate'), itReceivingDate: f('itReceivingDate'), remark: f('remark'), remarks: f('remarks'),
      remarkOperations: f('remarkOperations'), remarkQhse: f('remarkQhse'),
      remarkInventory: f('remarkInventory'), remarkAccounts: f('remarkAccounts'), remarkIt: f('remarkIt'),
      stockRequisition: f('stockRequisition'), goodsIssueNote: f('goodsIssueNote'),
      consumption: f('consumption'), gatePass: f('gatePass'),
      ...Object.fromEntries(RATING_COLS.map(col => [col, f(col)])),
    })
    setIsModalOpen(true)
  }
  const closeModal = () => {
    setIsModalOpen(false); setModalMode('add'); setEditingId(null); setModalState(emptyEntry)
    setActiveTab('details'); setInspectorChangesList([]); resetInspectorChangeForm()
    setPausesList([]); resetPausePanel()
  }
  // A rating follows the NF rule (NF on one point is NF on all ten); every other field is just set.
  // A work order change takes its reference along (see JLR/workOrderRefs.js).
  const handleModalChange = (k, v) => setModalState(p => {
    if (RATING_COLS.includes(k)) return withRating(p, k, v)
    if (k === 'workOrder') return syncWorkOrderRefs(p, v)
    return { ...p, [k]: v }
  })

  // Man Hours is auto-calculated: Calculated Days × Man Power × 10 (not manual).
  useEffect(() => {
    const cd = parseFloat(modalState.calculatedDays)
    const mp = parseFloat(modalState.manPower)
    const mh = (Number.isFinite(cd) && Number.isFinite(mp)) ? String(cd * mp * 10) : ''
    setModalState(prev => (prev.manHours === mh ? prev : { ...prev, manHours: mh }))
  }, [modalState.calculatedDays, modalState.manPower])

  // Reference dropdown: fixed options + "Others" (manual). Track the chosen
  // option separately so "Others" stays selected even before text is typed.
  const [refChoice, setRefChoice] = useState('')
  useEffect(() => {
    if (!isModalOpen) return
    const r = modalState.reference || ''
    setRefChoice(REFERENCE_OPTIONS.includes(r) ? r : (r ? 'Others' : ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen, editingId])
  // Back to a single work order, the one Reference field shows that work order's reference again.
  const manyWo = tagsOf(modalState.workOrder).length > 1
  useEffect(() => {
    if (!isModalOpen || manyWo) return
    const r = modalState.reference || ''
    setRefChoice(REFERENCE_OPTIONS.includes(r) ? r : (r ? 'Others' : ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manyWo])

  // Who is acting, for the audit trail — this app has no session to read it
  // from server-side, so it rides along as a query param on every mutating
  // request, the same way ISO Forms already does it.
  const actorQuery = () => {
    const actorId = getActorId()
    const params = new URLSearchParams({ actorName: getActorName() })
    if (actorId) params.set('actorId', actorId)
    return params.toString()
  }

  const handleSubmit = async e => {
    e.preventDefault()
    // The Operations fields marked * are compulsory, on a new entry and on an edit.
    // Only enforced for someone who can actually fill them — another department's
    // user sees them locked and must not be blocked from saving their own section.
    // A long dash is how an imported entry shows an empty cell, so it counts as empty.
    if (canEdit('operations')) {
      const missing = [...(isAdminContext ? [['entryDate', 'Entry Date']] : []), ...OPERATIONS_REQUIRED].filter(([key]) => /^[–—]*$/.test(String(modalState[key] ?? '').trim()))
      if (missing.length) {
        showToast(`Please fill in: ${missing.map(([, label]) => label).join(', ')}.`, 'error')
        return
      }
    }
    const rd = calculateDays(modalState.startDate, modalState.endDate)
    const days = rd ? String(rd) : ''
    const payload = toDB({ ...modalState, days, sNo: modalState.sNo || nextSerial })
    try {
      setSaving(true)
      let res
      if (modalMode === 'add') {
        res = await fetch(`${API_ENDPOINTS.JOB_LOG}?${actorQuery()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, edit_entry_date: isAdminContext }),
        })
      } else {
        res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${editingId}?${actorQuery()}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, edit_entry_date: isAdminContext }),
        })
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Server error ${res.status}`)
      }
      await fetchEntries()
      closeModal()
      showToast(modalMode === 'add' ? 'Entry added successfully!' : 'Entry updated successfully!', 'success')
    } catch (err) {
      showToast(`Save failed: ${err.message}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  // Current comma-split roster for the field being edited on the Add/Replace
  // Inspector tab — this is the "who's currently on it" list for Replace.
  const currentRosterFor = (field) =>
    (modalState[field === 'team' ? 'inspectorTeam' : 'inspectorName'] || '')
      .split(',').map(s => s.trim()).filter(Boolean)

  const splitNames = (s) => (s || '').split(',').map(v => v.trim()).filter(Boolean)

  // Who can be taken off this job for the chosen field: the current roster
  // plus anyone brought in by an add/replace record, minus people who
  // already have a removal record (the server allows one removal per person;
  // delete that record from the history below to change it).
  const removableMembersFor = (field) => {
    const roster = currentRosterFor(field)
    const brought = inspectorChangesList
      .filter(c => c.fieldType === field && (c.changeType === 'add' || c.changeType === 'replace'))
      .map(c => c.newValue)
    const gone = new Set(inspectorChangesList.filter(c => c.changeType === 'remove').map(c => c.oldValue.trim().toLowerCase()))
    return Array.from(new Set([...roster, ...brought].filter(Boolean))).filter(n => !gone.has(n.trim().toLowerCase()))
  }

  // Pair people being replaced with their replacements:
  // equal counts → matched 1:1 in selection order; one side has exactly one
  // entry → that single person covers/replaces every entry on the other side.
  // Any other combination is ambiguous and rejected with a clear message.
  const pairReplacements = (oldArr, newArr) => {
    if (oldArr.length === newArr.length) return oldArr.map((o, i) => [o, newArr[i]])
    if (newArr.length === 1) return oldArr.map(o => [o, newArr[0]])
    if (oldArr.length === 1) return newArr.map(n => [oldArr[0], n])
    return null
  }

  const postInspectorChange = async (payload) => {
    const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${editingId}/inspector-changes?${actorQuery()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
    return fromDBInspectorChange(json.data)
  }

  const submitInspectorChange = async e => {
    e.preventDefault()
    setChangeError('')

    if (changeMode === 'remove') {
      // Attendance in the ERP is counted day by day from these two dates, so
      // every check that can be made here is made before anything is saved.
      const member = changeOldValue.trim()
      if (!member) { setChangeError('Select who is being removed from this job.'); return }
      if (!changeStart || !changeEnd) { setChangeError('Both dates are required: the day they started on this job, and the last day they were on it.'); return }
      if (!modalState.startDate) { setChangeError("Set this job's Start Date first (Job Details tab) — a person's days on the job are counted from it."); return }
      if (changeStart > changeEnd) { setChangeError('"On the job from" cannot be after "Last day on the job".'); return }
      if (changeStart < modalState.startDate) { setChangeError(`They cannot have started before the job did (job start: ${formatDate(modalState.startDate)}).`); return }
      if (modalState.endDate && changeEnd > modalState.endDate) { setChangeError(`They cannot stay past the job's end date (${formatDate(modalState.endDate)}).`); return }
      if (!window.confirm(`Remove ${member} from this job?\n\nTheir field attendance for this job will be counted only from ${changeStart} to ${changeEnd}. Days after ${changeEnd} will no longer count for them.`)) return
      try {
        setChangeSaving(true)
        const created = await postInspectorChange({
          field_type: changeField,
          change_type: 'remove',
          old_value: member,
          new_value: null,
          start_date: changeStart,
          end_date: changeEnd,
          reason: changeReason.trim() || null,
        })
        setInspectorChangesList(prev => [...prev, created])
        resetInspectorChangeForm()
        fetchEntries()
        showToast(`${member} removed from the job.`, 'success')
      } catch (err) {
        setChangeError(err.message)
        showToast(err.message, 'error')
      } finally {
        setChangeSaving(false)
      }
      return
    }

    const newArr = splitNames(changeNewValue)
    const oldArr = splitNames(changeOldValue)

    // With no job end date yet, the end date can stay empty — it follows the job's later.
    if (newArr.length === 0 || !changeStart || (!changeEnd && modalState.endDate)) {
      setChangeError(modalState.endDate
        ? 'At least one inspector/team member and both dates are required.'
        : 'At least one inspector/team member and the start date are required.')
      return
    }

    let jobs = [] // [{ old_value, new_value }]
    if (changeMode === 'add') {
      jobs = newArr.map(n => ({ old_value: null, new_value: n }))
    } else {
      if (oldArr.length === 0 || !changeReason.trim()) {
        setChangeError('Replace requires who is being replaced and a reason.')
        return
      }
      const paired = pairReplacements(oldArr, newArr)
      if (!paired) {
        setChangeError('Select either the same number of people on both sides, or exactly one on one side.')
        return
      }
      jobs = paired.map(([o, n]) => ({ old_value: o, new_value: n }))
    }

    try {
      setChangeSaving(true)
      const created = []
      for (const job of jobs) {
        created.push(await postInspectorChange({
          field_type: changeField,
          change_type: changeMode,
          old_value: job.old_value,
          new_value: job.new_value,
          start_date: changeStart,
          end_date: changeEnd || null,
          reason: changeReason.trim() || null,
        }))
      }
      setInspectorChangesList(prev => [...prev, ...created])
      resetInspectorChangeForm()
      fetchEntries() // keep the View table's cached history in sync in the background
      showToast(changeMode === 'add' ? 'Inspector/team member added.' : 'Replacement recorded.', 'success')
    } catch (err) {
      setChangeError(err.message)
      showToast(err.message, 'error')
    } finally {
      setChangeSaving(false)
    }
  }

  // "End Replacement" — caps an ongoing replacement's end_date at today so it
  // stops reading as active, without deleting its history.
  const endReplacementNow = async (change) => {
    const today = localToday()
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${editingId}/inspector-changes/${change.id}?${actorQuery()}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ end_date: today }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
      const updated = fromDBInspectorChange(json.data)
      setInspectorChangesList(prev => prev.map(c => c.id === updated.id ? updated : c))
      fetchEntries()
      showToast('Replacement ended.', 'success')
    } catch (err) {
      showToast(`Could not end replacement: ${err.message}`, 'error')
    }
  }

  const deleteInspectorChange = async changeId => {
    if (!window.confirm('Delete this inspector change record?')) return
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${editingId}/inspector-changes/${changeId}?${actorQuery()}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Server error ${res.status}`)
      }
      setInspectorChangesList(prev => prev.filter(c => c.id !== changeId))
      fetchEntries()
      showToast('Inspector change record deleted.', 'success')
    } catch (err) {
      showToast(`Delete failed: ${err.message}`, 'error')
    }
  }

  // ── Pause / Resume ─────────────────────────────────────────
  const pauseState = pauseStateOf(pausesList, localToday())
  const canPause = canEdit('operations')
  const openPausePanel = () => {
    if (pausePanel) { resetPausePanel(); return }
    setPauseError(''); setPauseReason('')
    const today = localToday()
    if (pauseState.current) {
      const p = pauseState.current
      setPauseFrom(p.pauseDate)
      setPauseUntil(p.resumeDate || (today > p.pauseDate ? today : ymdAddDays(p.pauseDate, 1)))
      setPausePanel('resume')
    } else {
      let from = today
      if (modalState.startDate && from < modalState.startDate) from = modalState.startDate
      if (modalState.endDate && from > modalState.endDate) from = modalState.endDate
      setPauseFrom(from); setPauseUntil(''); setPausePanel('pause')
    }
  }
  const pauseRequest = async (method, path, body) => {
    const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${editingId}/pauses${path}?${actorQuery()}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
    return json.data
  }
  const submitPause = async () => {
    setPauseError('')
    if (pausePanel === 'pause') {
      if (!pauseFrom) { setPauseError('Choose the first day the job is paused.'); return }
      if (pauseUntil && pauseUntil <= pauseFrom) { setPauseError('The job must resume at least one day after it is paused.'); return }
    } else if (!pauseUntil || pauseUntil <= pauseFrom) { setPauseError('Choose the day the job continues (after the pause date).'); return }
    try {
      setPauseSaving(true)
      if (pausePanel === 'pause') {
        const created = fromDBPause(await pauseRequest('POST', '', { pause_date: pauseFrom, resume_date: pauseUntil || null, reason: pauseReason.trim() || null }))
        setPausesList(prev => [...prev, created].sort((a, b) => a.pauseDate.localeCompare(b.pauseDate)))
        showToast(pauseUntil ? `Job paused ${formatDate(pauseFrom)} – resumes ${formatDate(pauseUntil)}.` : `Job paused from ${formatDate(pauseFrom)}.`, 'success')
      } else {
        const updated = fromDBPause(await pauseRequest('PUT', `/${pauseState.current.id}`, { resume_date: pauseUntil }))
        setPausesList(prev => prev.map(p => p.id === updated.id ? updated : p))
        showToast(`Job resumes on ${formatDate(pauseUntil)}.`, 'success')
      }
      resetPausePanel()
      fetchEntries()
    } catch (err) {
      setPauseError(err.message)
    } finally {
      setPauseSaving(false)
    }
  }
  const deletePause = async (p) => {
    if (!window.confirm(`Delete this pause (${formatDate(p.pauseDate)}${p.resumeDate ? ' – ' + formatDate(p.resumeDate) : ''})?\n\nThose days will count as field days again.`)) return
    try {
      await pauseRequest('DELETE', `/${p.id}`)
      setPausesList(prev => prev.filter(x => x.id !== p.id))
      if (pausePanel) resetPausePanel()
      fetchEntries()
      showToast('Pause deleted.', 'success')
    } catch (err) {
      showToast(`Delete failed: ${err.message}`, 'error')
    }
  }

  // ── Bulk delete (admin only, one page at a time) ─────────
  const canBulkDelete = isAdminContext
  const extraCols = canBulkDelete ? 1 : 0                       // the checkbox column
  const selectedOnPage = entries.filter(e => selectedIds.has(e.id))
  const allOnPageSelected = entries.length > 0 && selectedOnPage.length === entries.length
  const toggleSelected = id => setSelectedIds(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const toggleSelectAllOnPage = () => setSelectedIds(allOnPageSelected ? new Set() : new Set(entries.map(e => e.id)))
  const handleBulkDelete = async () => {
    const picked = selectedOnPage
    if (!picked.length || bulkDeleting) return
    const nos = picked.map(e => e.sNo).filter(n => n !== '' && n != null)
    const which = nos.length ? ` (S.No ${nos.slice(0, 6).join(', ')}${nos.length > 6 ? ', …' : ''})` : ''
    if (!window.confirm(`Delete ${picked.length} selected entr${picked.length === 1 ? 'y' : 'ies'}${which}?\n\nThis cannot be undone.`)) return
    setBulkDeleting(true)
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/bulk-delete?${actorQuery()}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: picked.map(e => e.id) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
      setSelectedIds(new Set())
      await fetchEntries()
      showToast(`${json.deleted} entr${json.deleted === 1 ? 'y' : 'ies'} deleted.`, 'success')
    } catch (err) {
      showToast(`Bulk delete failed: ${err.message}`, 'error')
    } finally {
      setBulkDeleting(false)
    }
  }

  const handleDelete = async id => {
    if (!window.confirm('Are you sure you want to delete this entry?')) return
    try {
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/${id}?${actorQuery()}`, { method: 'DELETE' })
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      fetchEntries() // the page, its totals and the stat cards all change
      showToast('Entry deleted successfully!', 'success')
    } catch (err) {
      showToast(`Delete failed: ${err.message}`, 'error')
    }
  }

  /* ── CSV upload ─────────────────────────────────────────── */
  const handleCsvUpload = async e => {
    const file = e.target.files?.[0]
    if (!file) return
    // reset input so same file can be re-uploaded
    e.target.value = ''
    const formData = new FormData()
    formData.append('csv', file)
    try {
      setLoading(true); setError(null)
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/upload-csv?mode=${csvMode}&${actorQuery()}`, {
        method: 'POST',
        body: formData,
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
      const rows = json.data ?? []
      await fetchEntries()
      const modeLabel = csvMode === 'replace' ? 'replaced all data with' : 'added'
      const msg = `${modeLabel} ${json.inserted} record(s) — total: ${Array.isArray(rows) ? rows.length : '?'}`
      showToast(msg, 'success')
    } catch (err) {
      showToast(`CSV import failed: ${err.message}`, 'error')
    } finally {
      setLoading(false)
    }
  }
  /* ── Delete ALL entries ─────────────────────────────────── */
  // Multi-step "Delete All" guard:
  //   confirm1 → password → confirm2 → 5s undo countdown → actual delete.
  // Opening the flow just sets the first step; each modal button advances it.
  const handleDeleteAll = () => {
    setDeletePassword(''); setDeleteError(''); setDeleteStep('confirm1')
  }
  const closeDelete = () => setDeleteStep(null)

  const verifyDeletePassword = () => {
    const stored = localStorage.getItem('adminPassword') || 'admin123'
    if (deletePassword === stored) { setDeleteError(''); setDeleteStep('confirm2') }
    else setDeleteError('Incorrect admin password. Please try again.')
  }

  // The real deletion — only reached if the undo window elapses without an undo.
  const performDeleteAll = async () => {
    try {
      setLoading(true); setError(null)
      const res = await fetch(`${API_ENDPOINTS.JOB_LOG}/clear-all?${actorQuery()}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Server error ${res.status}`)
      await fetchEntries()
      showToast('All entries deleted.', 'success')
    } catch (err) {
      showToast(`Delete all failed: ${err.message}`, 'error')
    } finally {
      setLoading(false)
    }
  }

  // 5-second undo countdown. Entering the 'countdown' step arms a 5s timer;
  // leaving the step (Undo, or unmount) clears it so nothing gets deleted.
  useEffect(() => {
    if (deleteStep !== 'countdown') return
    setDeleteCountdown(5)
    const tick = setInterval(() => setDeleteCountdown(c => (c > 0 ? c - 1 : 0)), 1000)
    const done = setTimeout(() => { setDeleteStep(null); performDeleteAll() }, 5000)
    return () => { clearInterval(tick); clearTimeout(done) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteStep])

  const rv = v => v || '—'
  const rd = v => formatDate(v) || '—'

  /* ── Theme-aware stat card ──────────────────────────────── */
  // Clicking a card filters the table to what it counts, and clicking it again
  // clears that filter. With one card picked the others grey out, so the bar
  // shows what the table below is now listing.
  // One card at a time: picking a status card lets go of a picked WOL card, and the other way round.
  const applyStatusFilter = (value) => {
    setStatusFilter(prev => (prev === value ? 'all' : value))
    setWolFilter('all')
  }
  const applyWolFilter = (value) => {
    setWolFilter(prev => (prev === value ? 'all' : value))
    setStatusFilter('all')
  }
  const anyStatusPicked = statusFilter !== 'all'
  const anyWolPicked = wolFilter !== 'all'

  // A card is either a status card (filterValue) or a WOL card (wolValue). With any card picked
  // (of either kind) every card that is not picked greys out.
  const StatCard = ({ accent, label, value, Icon, filterValue, wolValue }) => {
    const isWol = wolValue !== undefined
    const clickable = filterValue !== undefined || isWol
    // "Total Jobs" (filterValue "all") is only the picked card while nothing else is picked.
    const active = clickable && (isWol ? wolFilter === wolValue
      : statusFilter === filterValue && (filterValue !== 'all' || !anyWolPicked))
    const dimmed = clickable && (anyStatusPicked || anyWolPicked) && !active
    return (
    <div
      onClick={clickable ? () => (isWol ? applyWolFilter(wolValue) : applyStatusFilter(filterValue)) : undefined}
      title={clickable ? `Show only ${label}` : undefined}
      style={{
      flex: '1 1 0',
      minWidth: 0,
      background: T.statCardBg,
      border: active ? `2px solid ${accent}` : T.statBorderFn(accent),
      borderRadius: 20,
      padding: '24px 18px',
      minHeight: 140,
      boxSizing: 'border-box',
      display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4,
      boxShadow: T.statCardShadow(accent),
      cursor: clickable ? 'pointer' : 'default',
      transition: 'filter 0.25s ease, opacity 0.25s ease, border-color 0.2s ease, transform 0.2s ease',
      // The cards not picked are softened, not erased: still readable, clearly not the chosen one.
      ...(dimmed ? { filter: 'grayscale(0.6)', opacity: 0.72 } : null),
    }}
      onMouseEnter={clickable ? (e) => {
        if (!active) e.currentTarget.style.border = `2px solid ${accent}`
        e.currentTarget.style.transform = 'translateY(-2px)'
      } : undefined}
      onMouseLeave={clickable ? (e) => {
        if (!active) e.currentTarget.style.border = T.statBorderFn(accent)
        e.currentTarget.style.transform = ''
      } : undefined}
    >
      <span style={{
        fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
        letterSpacing: '0.12em', color: accent,
        display: 'inline-flex', alignItems: 'center', gap: 6
      }}>{Icon && <Icon size={13} />}{label}</span>
      <span style={{ fontSize: 34, fontWeight: 800, color: accent }}>{value}</span>
    </div>
    )
  }

  /* ── Theme-aware input style ──────────────────────────────── */
  const inputStyle = {
    background: T.inputBg,
    border: T.inputBorder,
    color: T.inputColor,
    borderRadius: 16,
    padding: '12px 16px',
    fontSize: 14,
    transition: 'all 0.2s ease',
    outline: 'none',
    fontFamily: 'inherit',
  }

  // Matches the plain .modal-form select CSS (style.css) — the trigger
  // button for a StyledSelect standing in for one of those <select>s needs
  // that same look inline, since the CSS rule only targets the <select> tag.
  const modalSelectStyle = {
    border: '1px solid #dcdce3',
    borderRadius: 14,
    padding: '12px 14px',
    background: '#f9f9fb',
    color: '#14141c',
    fontFamily: 'inherit',
    fontSize: 14,
    cursor: 'pointer',
    width: '100%',
  }

  return (
    <div className="all-records-page job-log-page" style={{
      background: T.pageBg, minHeight: '100vh', color: T.titleColor
    }}>

      {/* ══ BANNER ════════════════════════════════════════════ */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
        gap: 24, padding: '32px 32px 28px', flexWrap: 'wrap',
        background: T.bannerBg, borderBottom: T.bannerBorder,
      }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          {/* Eyebrow */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{
              width: 4, height: 22, borderRadius: 4,
              background: '#d7263d',
              flexShrink: 0
            }} />
            <span style={{
              fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
              letterSpacing: '0.18em', color: T.eyebrowColor
            }}>Inspection Log Description</span>
          </div>
          {/* Title */}
          <h2 style={{ margin: '0 0 6px', fontSize: 28, fontWeight: 800, color: T.titleColor, lineHeight: 1.2 }}>
            Job Log Description
          </h2>
          {/* Subtitle */}
          <p style={{ margin: 0, fontSize: 14, color: T.subtitleColor, lineHeight: 1.6 }}>
            Track inspection activities and field job entries across all regions.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', paddingTop: 4 }}>
          {/* Hidden CSV file input */}
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv"
            style={{ display: 'none' }}
            onChange={handleCsvUpload}
          />
          {/* CSV mode toggle — admin / full access only */}
          {(isAdminContext || jlrPerms?.full) && (
            <div style={{
              display: 'flex', borderRadius: 12, overflow: 'hidden',
              border: '1px solid #e0e0e6', fontSize: 13, fontWeight: 600,
            }}>
              <button type="button" onClick={() => setCsvMode('append')}
                onMouseEnter={() => setCsvHovered('append')}
                onMouseLeave={() => setCsvHovered(null)}
                style={{
                  padding: '9px 14px', border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: csvMode === 'append' ? '#d7263d' : '#fff',
                  color: csvMode === 'append' ? '#fff' : (csvHovered === 'append' ? '#d7263d' : '#7a7a8c'),
                  transform: csvMode !== 'append' && csvHovered === 'append' ? 'translateY(-2px)' : 'translateY(0)',
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  height: '100%', boxSizing: 'border-box',
                }}>
                <Plus size={15} /> Append
              </button>
              <button type="button" onClick={() => setCsvMode('replace')}
                onMouseEnter={() => setCsvHovered('replace')}
                onMouseLeave={() => setCsvHovered(null)}
                style={{
                  padding: '9px 14px', border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  background: csvMode === 'replace' ? '#d7263d' : '#fff',
                  color: csvMode === 'replace' ? '#fff' : (csvHovered === 'replace' ? '#d7263d' : '#7a7a8c'),
                  transform: csvMode !== 'replace' && csvHovered === 'replace' ? 'translateY(-2px)' : 'translateY(0)',
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  height: '100%', boxSizing: 'border-box',
                }}>
                <RefreshCw size={15} /> Replace
              </button>
            </div>
          )}
          {(isAdminContext || jlrPerms?.full) && (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => csvInputRef.current?.click()}
              disabled={loading}
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <Upload size={16} /> Import CSV
            </button>
          )}
          {/* Read-only, unlike Import/Delete: it downloads exactly what is
              already on screen, so any user who can see the register — not
              only admins / full JLR access — can export it. */}
          {serverMeta.count > 0 && (
            <button
              type="button"
              className="ghost-btn"
              onClick={handleExportClick}
              disabled={loading || serverMeta.count === 0 || exporting}
              title={hasActiveFilters ? 'Export the currently filtered/searched rows' : 'Export by date range'}
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}
            >
              {exporting ? <span className="jlr-export-spin" /> : <Download size={16} />} {exporting ? 'Exporting…' : hasActiveFilters ? 'Export by Filter' : 'Export'}
            </button>
          )}
          {serverMeta.count > 0 && (isAdminContext || jlrPerms?.full) && (
            <button
              type="button"
              onClick={handleDeleteAll}
              disabled={loading}
              style={{
                display: 'flex', alignItems: 'center', gap: 8,
                background: 'transparent',
                border: '1px solid #ffd1d8',
                color: '#d7263d',
                padding: '10px 18px', borderRadius: 16,
                fontSize: 14, fontWeight: 600, cursor: 'pointer',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={e => {
                e.currentTarget.style.background = '#fdecea'
                e.currentTarget.style.borderColor = '#d7263d'
                e.currentTarget.style.transform = 'translateY(-2px)'
              }}
              onMouseLeave={e => {
                e.currentTarget.style.background = 'transparent'
                e.currentTarget.style.borderColor = '#ffd1d8'
                e.currentTarget.style.transform = 'translateY(0)'
              }}
            >
              <Trash2 size={15} /> Delete All
            </button>
          )}
          {canAccessAnyJlr && (
            <button type="button" className="primary-btn" onClick={openAddModal}
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Plus size={17} /> Add Entry
            </button>
          )}
        </div>
      </div>

      {/* ══ STATUS MESSAGES ════════════════════════════════════ */}
      {error && (
        <div style={{
          margin: '0 32px', marginTop: 16, padding: '12px 18px', borderRadius: 12,
          background: 'linear-gradient(135deg,#fff5f6,#ffe8ea)',
          border: '1px solid #ffd1d8', color: '#d7263d',
          fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 10,
        }}>
          <AlertTriangle size={16} /> {error}
          <button type="button" onClick={() => setError(null)}
            style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: '#d7263d', display: 'inline-flex' }}><X size={16} /></button>
        </div>
      )}

      {/* ══ STATS BAR ═════════════════════════════════════════ */}
      <div style={{
        display: 'flex', gap: 14, flexWrap: 'nowrap',
        padding: '18px 32px',
        background: T.filtersBg,
        borderBottom: T.bannerBorder,
      }}>
        <StatCard accent="#595966" Icon={ClipboardList} label="Total Jobs" value={stats.total} filterValue="all" />
        <StatCard accent="#1d814c" Icon={CheckCircle2} label="Completed" value={stats.completed} filterValue={statusValueFor('completed')} />
        <StatCard accent="#c87e1c" Icon={Clock} label="In Progress" value={stats.inProgress} filterValue={statusValueFor('in progress')} />
        <StatCard accent="#d32f2f" Icon={CircleDashed} label="Incomplete" value={stats.incomplete} filterValue={statusValueFor('incomplete')} />
        <StatCard accent="#b54708" Icon={MapPin} label="WOL · In Field" value={stats.inField ?? 0} wolValue="In Field" />
        <StatCard accent="#0e7490" Icon={Building2} label="WOL · At Office" value={stats.atOffice ?? 0} wolValue="At Office" />
        <StatCard accent="#4338ca" Icon={Send} label="WOL · Submitted to Client" value={stats.submitted ?? 0} wolValue="Submitted to Client" />
      </div>

      {/* ══ FILTERS ═══════════════════════════════════════════ */}
      <div style={{
        display: 'flex', gap: 16, padding: '20px 32px',
        background: T.filtersBg,
        borderBottom: T.bannerBorder,
        flexWrap: 'wrap', alignItems: 'center',
      }}>
        {/* Search */}
        <div style={{ flex: 1, minWidth: 220, position: 'relative' }}>
          <span style={{
            position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)',
            color: T.searchIconColor, pointerEvents: 'none', display: 'inline-flex'
          }}><Search size={15} /></span>
          <input
            type="text"
            style={{ ...inputStyle, paddingLeft: 40, width: '100%', boxSizing: 'border-box' }}
            placeholder="Search any field — client, WO, inspector, location, status, remarks…"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
        </div>
        {/* Status filter */}
        <StyledSelect
          style={{ ...inputStyle, minWidth: 160, cursor: 'pointer' }}
          value={statusFilter}
          onChange={setStatusFilter}
          options={deptFilter === 'all' ? statusOptions : ['Completed', 'In Progress', 'Incomplete', 'On Hold']}
          extraOptions={deptFilter === 'all' ? [{ value: STATUS_PENDING_ANY, label: 'Pending / not set' }] : []}
          emptyOptionLabel="All Status"
          emptyOptionValue="all"
        />
        {/* Department filter — a department's own view: the entries whose part it still has to fill. */}
        <StyledSelect
          style={{ ...inputStyle, minWidth: 170, cursor: 'pointer' }}
          value={deptFilter}
          onChange={setDeptFilter}
          options={[]}
          extraOptions={DEPT_ORDER.map(([value, label]) => ({ value, label }))}
          emptyOptionLabel="All Departments"
          emptyOptionValue="all"
        />
        {/* Region filter */}
        <StyledSelect
          style={{ ...inputStyle, minWidth: 160, cursor: 'pointer' }}
          value={sourceFilter}
          onChange={setSourceFilter}
          options={sourceOptions}
          emptyOptionLabel="All Regions"
          emptyOptionValue="all"
        />
        {/* WOL filter — where a finished work order is */}
        <StyledSelect
          style={{ ...inputStyle, minWidth: 140, cursor: 'pointer' }}
          value={wolFilter}
          onChange={setWolFilter}
          options={[]}
          extraOptions={[{ value: 'In Field', label: 'In Field' }, { value: 'At Office', label: 'At Office' }, { value: 'Submitted to Client', label: 'Submitted to Client' }]}
          emptyOptionLabel="All WOL"
          emptyOptionValue="all"
        />
        {/* Sort */}
        <StyledSelect
          style={{ ...inputStyle, minWidth: 180, cursor: 'pointer' }}
          value={sortBy}
          onChange={setSortBy}
          options={[]}
          extraOptions={[
            { value: 'entryDesc', label: 'Entry Date — Newest first' },
            { value: 'entryAsc', label: 'Entry Date — Oldest first' },
            { value: 'sNoDesc', label: 'S# — High to Low' },
            { value: 'sNoAsc', label: 'S# — Low to High' },
            { value: 'clientAsc', label: 'Client — A to Z' },
          ]}
        />
        {/* Entry-date range */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} title="Filter by entry date">
          <span style={{ fontSize: 12, fontWeight: 600, color: T.clearBtnColor, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Calendar size={13} /> From</span>
          <StyledDatePicker value={dateFrom} max={dateTo || undefined}
            style={{ ...inputStyle, padding: '10px 10px', minWidth: 0, cursor: 'pointer' }}
            onChange={setDateFrom} />
          <span style={{ fontSize: 12, fontWeight: 600, color: T.clearBtnColor }}>To</span>
          <StyledDatePicker value={dateTo} min={dateFrom || undefined}
            style={{ ...inputStyle, padding: '10px 10px', minWidth: 0, cursor: 'pointer' }}
            onChange={setDateTo} />
        </div>
        {/* Clear */}
        <ClearFilterButton
          visible={hasActiveFilters}
          onClick={() => { setSearchTerm(''); setStatusFilter('all'); setSourceFilter('all'); setWolFilter('all'); setDeptFilter('all'); setDateFrom(''); setDateTo(''); setSortBy('entryDesc'); setEntryFilter('') }}
        />
      </div>

      {/* Arrived from a report's link: say why only one entry is listed */}
      {entryFilter && (
        <div style={{ margin: '0 0 12px', padding: '10px 16px', borderRadius: 14, background: '#f0f7ff', border: '1px solid #d4e6f7', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13, color: '#2f74bf' }}>
          <span>Showing only the entry you opened from the report.</span>
          <button type="button" onClick={() => setEntryFilter('')} style={{ border: 'none', background: 'none', color: '#d7263d', fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: 13 }}>Show all entries</button>
        </div>
      )}

      {/* Bulk delete (admin only): acts on the entries ticked on THIS page */}
      {canBulkDelete && selectedOnPage.length > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, margin: '0 0 12px',
          padding: '10px 16px', borderRadius: 14, background: '#fff5f6', border: '1px solid #ffd1d8',
        }}>
          <span style={{ fontWeight: 700, color: '#14141c', fontSize: 14 }}>
            {selectedOnPage.length} selected on this page
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" className="ghost-btn small" onClick={() => setSelectedIds(new Set())} disabled={bulkDeleting}>Clear</button>
          <button type="button" className="primary-btn small" onClick={handleBulkDelete} disabled={bulkDeleting}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {bulkDeleting ? <span className="jlr-export-spin" /> : <Trash2 size={15} />}
            {bulkDeleting ? 'Deleting…' : `Delete selected (${selectedOnPage.length})`}
          </button>
        </div>
      )}

      {/* ══ TABLE SHELL ════════════════════════════════════════ */}
      <div className="job-log-table-shell" ref={tableShellRef}>
        <div className="all-records-table-container">
          <div className="all-records-table-scroll">
            <table className="all-records-table">
              <thead>
                {/* Column group labels */}
                <tr style={{ borderBottom: "none" }}>
                  {canBulkDelete && <th style={{ boxShadow: "inset 0 -2px 0 #e0e0e6, inset -2px 0 0 #e0e0e6" }} />}
                  {COL_GROUPS.map(g => (
                    <th key={g.label} colSpan={g.span} style={{
                      background: g.color, color: g.textColor,
                      // Drawn as inset shadows, not borders: a collapsed-border table loses its borders
                      // on a stuck header, so the coloured lines vanished while scrolling.
                      boxShadow: `inset 0 -2px 0 ${g.borderColor}, inset -2px 0 0 ${g.borderColor}`,
                      textAlign: 'center', fontSize: 10, fontWeight: 800,
                      textTransform: 'uppercase', letterSpacing: '0.12em',
                      padding: '8px 12px', whiteSpace: 'nowrap',
                    }}>{g.label}</th>
                  ))}
                </tr>
                {/* Column labels */}
                <tr>
                  {canBulkDelete && (
                    <th style={{ minWidth: 38, textAlign: 'center' }}>
                      <input type="checkbox" checked={allOnPageSelected} disabled={!entries.length || bulkDeleting}
                        ref={el => { if (el) el.indeterminate = selectedOnPage.length > 0 && !allOnPageSelected }}
                        onChange={toggleSelectAllOnPage}
                        title="Select every entry on this page" aria-label="Select all entries on this page"
                        style={{ accentColor: '#d7263d', cursor: 'pointer', width: 16, height: 16 }} />
                    </th>
                  )}
                  <th style={{ minWidth: 32 }}></th>
                  <th style={{ minWidth: 48 }}>S#</th>
                  <th>Entry Date</th><th>Client</th><th>Work Order</th>
                  <th>Inspector Name</th><th>Inspector Team</th><th>Reference</th>
                  <th>Location</th><th>Nature of Job</th>
                  <th>Job Start</th><th>Job End</th>
                  <th>Vehicle Plate</th>
                  <th>Driver</th>
                  <th title="Days on job">Days</th>
                  <th title="Calculated days (start→end)">Calc. Days</th>
                  <th title="No. of personnel">Man Power</th>
                  <th title="Total man-hours">Man Hrs</th>
                  <th title="Km driven">Driven Km</th>
                  <th title="Job Method Procedures">JMPs</th>
                  <th>Region</th>
                  <th title="Operations: submission">Operations Submission</th>
                  <th title="Stock Requisition">Stock Req</th>
                  <th title="Goods Issue Note">GIN</th>
                  <th>Consumption</th>
                  <th title="Gate Pass">Gate Pass</th>
                  <th title="Inventory: date the work order papers were received">Inventory Receiving</th>
                  <th title="Task Risk Assessment">TRA</th>
                  <th title="Equipment Checklist">Equip C/L</th>
                  <th title="Vehicle Log">V. Log</th>
                  <th title="Tool Box Talk">TBT</th>
                  <th title="Report">REPT</th>
                  <th title="QHSE: date the work order papers were received">QHSE Receiving</th>
                  {RATING_ITEMS.map(i => (
                    <th key={i.col} title={`Customer feedback: ${i.label} (QHSE rates it 5 best to 0)`} style={{ minWidth: 84, whiteSpace: 'normal', lineHeight: 1.25 }}>{i.name}</th>
                  ))}
                  <th title="The ten feedback ratings together as a percentage (NF points are left out); shown once all ten are answered" style={{ minWidth: 70 }}>Feedback %</th>
                  <th title="IT Department">I.T</th>
                  <th title="IT: date the work order papers were received">IT Receiving</th>
                  <th title="Expenses">EXP</th>
                  <th>Accounts</th>
                  <th title="Finance: date the work order papers were received">Finance Receiving</th>
                  <th title="Finance: invoice submission date">Invoice Submission</th>
                  <th title="Where the work order is once the job has ended: In Field until a department other than Operations fills in any of its fields, then At Office. For an entry added or saved from 4 Dec 2026, entering the Operations Submission also makes it At Office, and entering the Invoice Submission makes it Submitted to Client. Entries made before 1 July 2026 have none">WOL</th>
                  <th>Status</th>
                  <th>Completion Date</th>
                  <th>Remarks</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={55 + extraCols} style={{ padding: '60px 32px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                        <span style={{ fontSize: 36 }}>⏳</span>
                        <span style={{ fontSize: 15, fontWeight: 600, color: '#7a7a8c' }}>Loading job log entries…</span>
                      </div>
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={55 + extraCols} style={{ padding: '60px 32px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                        <ClipboardList size={44} color="#b9c0cf" />
                        <span style={{ fontSize: 16, fontWeight: 700, color: '#1f1f27' }}>No job log entries found</span>
                        <span style={{ fontSize: 14, color: '#7a7a8c' }}>
                          {searchTerm || statusFilter !== 'all' || sourceFilter !== 'all' || wolFilter !== 'all' || deptFilter !== 'all'
                            ? 'Try adjusting your filters or search term.'
                            : 'Click "Add Entry" to create the first entry, or import a CSV.'}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedEntries.map((entry, idx) => {
                    const serial = totalEntries - (pageStartIdx + idx)
                    const changes = entry.inspectorChanges || []
                    const inspectorReplaceReason = changes
                      .filter(c => c.fieldType === 'inspector' && c.changeType === 'replace')
                      .map(c => `${c.oldValue} → ${c.newValue} (${formatDate(c.startDate)} – ${c.endDate ? formatDate(c.endDate) : 'ongoing'})\n${c.reason || ''}`.trim())
                      .join('\n\n')
                    const teamReplaceReason = changes
                      .filter(c => c.fieldType === 'team' && c.changeType === 'replace')
                      .map(c => `${c.oldValue} → ${c.newValue} (${formatDate(c.startDate)} – ${c.endDate ? formatDate(c.endDate) : 'ongoing'})\n${c.reason || ''}`.trim())
                      .join('\n\n')
                    const isExpanded = expandedRows.has(entry.id)
                    // In progress rows glow amber and incomplete ones red, as expiring and
                    // expired certificates do in Testing & Certification.
                    // In a department's view the row's status is that department's own: Completed when its part
                    // is filled, Incomplete (with the fields it still lacks) when not.
                    const deptGaps = deptFilter !== 'all' ? missingByDept(entry).filter(g => g.dept === deptLabel) : null
                    // In Progress and On Hold stay as they are; only the others become this department's Completed / Incomplete.
    const keepsStatus = ['in progress', 'on hold'].includes(String(entry.status || '').toLowerCase())
    // An entry that is Completed as a whole is Completed for every department (an old one marked Completed by hand keeps it).
    const closedAsAWhole = String(entry.status || '').toLowerCase() === 'completed'
    const shownStatus = deptGaps && !keepsStatus ? (deptGaps.length && !closedAsAWhole ? 'Incomplete' : 'Completed') : entry.status
                    const rowTone = ROW_TONES[String(shownStatus || '').toLowerCase()]
                    const woTags = String(entry.workOrder || '').split(',').map(t => t.trim()).filter(Boolean)
                    const woOpen = woTags.length > 1 && expandedWo.has(entry.id)
                    // One full table row per work order: the entry's own row carries the first,
                    // and opening the dropdown shows the same row again for each of the others.
                    const renderRow = (rowKey, wo, main) => (
                      <tr key={rowKey} style={{
                        ...(rowTone ? { backgroundColor: rowTone.tint, boxShadow: `inset 4px 0 0 ${rowTone.edge}` } : (main ? {} : { background: '#fafcff' })),
                        ...(selectedIds.has(entry.id) ? { backgroundColor: '#fff1f3' } : {}),
                      }}>
                        {canBulkDelete && (
                          <td style={{ textAlign: 'center' }}>
                            {main && (
                              <input type="checkbox" checked={selectedIds.has(entry.id)} disabled={bulkDeleting}
                                onChange={() => toggleSelected(entry.id)}
                                aria-label={`Select entry ${serial}`}
                                style={{ accentColor: '#d7263d', cursor: 'pointer', width: 16, height: 16 }} />
                            )}
                          </td>
                        )}
                        <td style={{ textAlign: 'center' }}>
                          {main && changes.length > 0 && (
                            <button type="button" onClick={() => toggleRowExpanded(entry.id)}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#7a7a8c', display: 'flex', alignItems: 'center' }}
                              title="Show inspector/team change history">
                              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                          )}
                        </td>
                        <td className="all-records-cell-id" style={{ fontWeight: 700, color: '#595966', textAlign: 'center' }}>{serial}</td>
                        <td className="all-records-cell-date">{rd(entry.entryDate)}</td>
                        <td className="all-records-cell-text" style={{ fontWeight: 600 }}>{rv(entry.client)}</td>
                        <td className="all-records-cell-text">
                          <WorkOrderCell
                            value={wo}
                            count={main ? woTags.length : 1}
                            open={woOpen}
                            onToggle={() => toggleWoExpanded(entry.id)}
                          />
                        </td>
                        <td className="all-records-cell-text">
                          {rv(entry.inspectorName)}
                          {inspectorReplaceReason && <InfoTooltip text={inspectorReplaceReason} />}
                        </td>
                        <td className="all-records-cell-text" style={{ color: '#595966' }}>
                          {rv(entry.inspectorTeam)}
                          {teamReplaceReason && <InfoTooltip text={teamReplaceReason} />}
                        </td>
                        <td className="all-records-cell-text" style={{ fontSize: 12, color: '#7a7a8c' }}>{rv(refOf(entry, wo))}</td>
                        <td className="all-records-cell-text">{rv(entry.location)}</td>
                        <td className="all-records-cell-description">{rv(entry.natureOfJob)}</td>
                        <td className="all-records-cell-date">{rd(entry.startDate)}</td>
                        <td className="all-records-cell-date">{rd(entry.endDate)}</td>
                        <td className="all-records-cell-text">{rv(entry.vehicleUsed)}</td>
                        <td className="all-records-cell-text">{rv(entry.driver)}</td>
                        <td className="all-records-cell-text" style={{ textAlign: 'center', fontWeight: 700 }}>{rv(entry.days)}</td>
                        <td className="all-records-cell-text" style={{ textAlign: 'center', fontWeight: 700 }}>{rv(entry.calculatedDays)}</td>
                        <td className="all-records-cell-text" style={{ textAlign: 'center' }}>{rv(entry.manPower)}</td>
                        <td className="all-records-cell-text" style={{ textAlign: 'center' }}>{rv(entry.manHours)}</td>
                        <td className="all-records-cell-text" style={{ textAlign: 'center' }}>{rv(entry.drivenKm)}</td>
                        <td className="all-records-cell-text" style={{ textAlign: 'center', fontWeight: 700 }}>{rv(entry.jmps)}</td>
                        <td>
                          <span style={{
                            display: 'inline-block', padding: '2px 8px', borderRadius: 6,
                            background: '#f4f4f7', color: '#595966', fontSize: 12, fontWeight: 600
                          }}>
                            {rv(entry.source)}</span>
                        </td>
                        <td className="all-records-cell-date">{rd(entry.submissionDate)}</td>
                        <td className="all-records-cell-text" style={{ fontSize: 12, color: '#a87800' }}>{rv(entry.stockRequisition)}</td>
                        <td className="all-records-cell-text" style={{ fontSize: 12, color: '#a87800' }}>{rv(entry.goodsIssueNote)}</td>
                        <td className="all-records-cell-text" style={{ fontSize: 12, color: '#a87800' }}>{rv(entry.consumption)}</td>
                        <td className="all-records-cell-text" style={{ fontSize: 12, color: '#a87800' }}>{rv(entry.gatePass)}</td>
                        <td className="all-records-cell-date">{rd(entry.inventoryReceivingDate)}</td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.tra} /></td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.equipCL} /></td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.vLog} /></td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.tbt} /></td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.rept} /></td>
                        <td className="all-records-cell-date">{rd(entry.qhseReceivingDate)}</td>
                        {RATING_ITEMS.map(i => <td key={i.col} style={{ textAlign: 'center' }}><RatingBadge value={entry[i.col]} /></td>)}
                        <td style={{ textAlign: 'center' }}><PercentBadge value={feedbackPercent(entry)} /></td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.it} /></td>
                        <td className="all-records-cell-date">{rd(entry.itReceivingDate)}</td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.exp} /></td>
                        <td style={{ textAlign: 'center' }}><YesNoBadge value={entry.accounts} /></td>
                        <td className="all-records-cell-date">{rd(entry.accountsReceivingDate)}</td>
                        <td className="all-records-cell-date">{rd(entry.invoiceSubmissionDate)}</td>
                        <td style={{ textAlign: 'center' }}><PaperworkBadge value={paperworkOf(entry)} /></td>
                        <td>
                          <StatusBadge value={shownStatus} />
                          {pauseStateOf(entry.pauses, localToday()).now && (
                            <div style={{ marginTop: 4 }}>
                              <span className="jlr-paused-pill" title="The job is paused: no field attendance until it resumes"><span className="dot" />Paused</span>
                            </div>
                          )}
                          {deptGaps && deptGaps.length > 0 && shownStatus === 'Incomplete' && (
                            <div style={{ marginTop: 4, fontSize: 10.5, lineHeight: 1.3, color: '#c62828', whiteSpace: 'normal' }}>
                              <strong>{deptLabel} missing:</strong> {deptGaps.flatMap(g => g.fields).join(', ')}
                            </div>
                          )}
                          {!deptGaps && String(entry.status || '').toLowerCase() === 'incomplete' && (() => {
                            const gaps = missingByDept(entry)
                            if (!gaps.length) return null
                            return (
                              <div style={{ marginTop: 4, fontSize: 8.5, lineHeight: 1.2, color: '#c62828', whiteSpace: 'normal' }}>
                                {/* First row: "Missing:" and two departments; the rest follow three to a row. */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                                  <span style={{ fontWeight: 700, marginRight: 1 }}>Missing:</span>
                                  {gaps.slice(0, 2).map(g => <MissingChip key={g.dept} dept={g.dept} fields={g.fields} />)}
                                </div>
                                {gaps.length > 2 && (
                                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, max-content)', gap: 3, marginTop: 3 }}>
                                    {gaps.slice(2).map(g => <MissingChip key={g.dept} dept={g.dept} fields={g.fields} />)}
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                        </td>
                        <td className="all-records-cell-date">{rd(entry.completionDate)}</td>
                        <td className="all-records-cell-remarks" style={{ maxWidth: 240, fontSize: 13, color: '#595966', whiteSpace: 'pre-line' }}>
                          {rv([
                            // The departments' remarks in the order of the table's columns: Operations, Inventory, QHSE, IT, Finance.
                            entry.remarkOperations && `Operations: ${entry.remarkOperations}`,
                            entry.remarkInventory && `Inventory: ${entry.remarkInventory}`,
                            entry.remarkQhse && `QHSE: ${entry.remarkQhse}`,
                            entry.remarkIt && `IT: ${entry.remarkIt}`,
                            entry.remarkAccounts && `Finance: ${entry.remarkAccounts}`,
                            entry.remark, entry.remarks,
                          ].filter(Boolean).join('\n'))}
                        </td>
                        <td className="all-records-cell-actions" style={{ textAlign: 'center' }}>
                          <div className="all-records-actions" style={{ justifyContent: 'center' }}>
                            {canAccessAnyJlr ? (
                              <button type="button" className="action-btn edit small"
                                onClick={() => openEditModal(entry)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Pencil size={13} /> Edit</button>
                            ) : (
                              <span style={{ fontSize: 12, color: '#aaa' }}>View only</span>
                            )}
                            {(isAdminContext || jlrPerms?.full) && (
                              <button type="button" className="action-btn delete small"
                                onClick={() => handleDelete(entry.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Trash2 size={13} /> Delete</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                    return (
                      <React.Fragment key={entry.id}>
                      {renderRow(entry.id, woTags[0] || '', true)}
                      {woOpen && woTags.slice(1).map(tag => renderRow(`${entry.id}-wo-${tag}`, tag, false))}
                      {isExpanded && changes.map(c => (
                        <tr key={`${entry.id}-change-${c.id}`} style={{ background: '#fafafd' }}>
                          {canBulkDelete && <td></td>}
                          <td></td>
                          <td colSpan={37} style={{ padding: '8px 16px', fontSize: 12.5 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                              <WorkOrderCell value={entry.workOrder} />
                              <span style={{ color: '#7a7a8c', fontWeight: 700, textTransform: 'uppercase', fontSize: 10.5 }}>
                                {c.fieldType === 'team' ? 'Inspector Team' : 'Inspector Name'}
                              </span>
                              <span style={{
                                padding: '2px 8px', borderRadius: 999, fontWeight: 700, textTransform: 'uppercase', fontSize: 10.5,
                                background: c.changeType === 'replace' ? '#fff5f6' : c.changeType === 'remove' ? '#fff7e6' : '#f0fff8',
                                color: c.changeType === 'replace' ? '#d7263d' : c.changeType === 'remove' ? '#b26a00' : '#1d814c',
                              }}>{c.changeType}</span>
                              <span style={{ fontWeight: 600, color: '#1f1f27' }}>
                                {c.changeType === 'replace' ? `${c.oldValue} → ${c.newValue}` : c.changeType === 'remove' ? `− ${c.oldValue}` : `+ ${c.newValue}`}
                              </span>
                              <span style={{ color: '#595966' }}>{c.changeType === 'remove' ? `on the job ${formatDate(c.startDate)} – ${formatDate(c.endDate)}` : `${formatDate(c.startDate)} – ${c.endDate ? formatDate(c.endDate) : 'ongoing'}`}</span>
                              {c.reason && <InfoTooltip text={c.reason} />}
                            </div>
                          </td>
                        </tr>
                      ))}
                      </React.Fragment>
                    )
                  })
                )}
              </tbody>
            </table>
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={totalEntries}
              pageSize={PAGE_SIZE}
              onPageChange={setCurrentPage}
              itemLabel="entries"
            />
          </div>
        </div>
      </div>

      {/* ══ MODAL ════════════════════════════════════════════ */}
      {isModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: 900 }}>

            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 42, height: 42, borderRadius: 12,
                  background: '#fdf2f3', border: '1px solid #ffd1d8', color: '#d7263d',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18
                }}>
                  {modalMode === 'add' ? <BsClipboardData /> : <BsPencilSquare />}
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 22 }}>
                    {modalMode === 'add' ? 'Add Job Log Entry' : 'Edit Job Log Entry'}
                  </h2>
                  <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {modalMode === 'add' ? 'Fill in the job details below.' : 'Update the entry information.'}
                    {modalMode === 'edit' && pauseState.now && (
                      <span className="jlr-paused-pill" key="now"><span className="dot" />
                        Paused since {formatDate(pauseState.now.pauseDate)}{pauseState.now.resumeDate ? ` · resumes ${formatDate(pauseState.now.resumeDate)}` : ''}
                      </span>
                    )}
                    {modalMode === 'edit' && !pauseState.now && pauseState.open && (
                      <span className="jlr-paused-pill soon"><span className="dot" />Pauses from {formatDate(pauseState.open.pauseDate)}</span>
                    )}
                  </p>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {modalMode === 'edit' && (
                  <PauseResumeButton
                    paused={!!pauseState.current}
                    active={!!pausePanel}
                    disabled={!canPause}
                    title={!canPause ? 'Only Operations can pause or resume a job'
                      : pauseState.current ? 'Resume the job: field attendance continues from the day you choose'
                      : 'Pause the job for an off day: no field attendance on the paused days'}
                    onClick={openPausePanel} />
                )}
                <button className="close-modal-btn" onClick={closeModal} style={{ display: 'inline-flex', alignItems: 'center' }}><X size={18} /></button>
              </div>
            </div>

            {modalMode === 'edit' && pausePanel && (() => {
              const isPause = pausePanel === 'pause'
              const accent = isPause ? '#f08a00' : '#1d9a5a'
              const span = pauseFrom && pauseUntil && pauseUntil > pauseFrom ? ymdDiff(pauseFrom, pauseUntil) : null
              const lastPaused = span ? ymdAddDays(pauseUntil, -1) : null
              return (
                <div className="jlr-pp-panel" key={pausePanel} style={{
                  margin: '14px 24px 0', padding: '14px 16px', borderRadius: 14,
                  border: `1px solid ${isPause ? '#ffdca8' : '#bfe9d1'}`,
                  background: isPause ? 'linear-gradient(135deg,#fffaf2,#fff4e2)' : 'linear-gradient(135deg,#f2fff8,#e6faef)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <span style={{ width: 26, height: 26, borderRadius: '50%', background: accent, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {isPause ? <Pause size={13} strokeWidth={3} fill="currentColor" /> : <Play size={13} strokeWidth={3} fill="currentColor" style={{ marginLeft: 2 }} />}
                    </span>
                    <strong style={{ fontSize: 14, color: '#32323c' }}>{isPause ? 'Pause this job' : 'Resume this job'}</strong>
                    <span style={{ fontSize: 12, color: '#7a7a8c' }}>
                      {isPause ? 'e.g. a Saturday / Sunday or another off day at the site' : `Paused since ${formatDate(pauseFrom)}`}
                    </span>
                  </div>
                  <div className="form-row" style={{ marginBottom: 0 }}>
                    {isPause && (
                      <label><span>Paused from *</span>
                        <StyledDatePicker value={pauseFrom} min={modalState.startDate || undefined} max={modalState.endDate || undefined}
                          placeholder="First day off" style={modalSelectStyle}
                          onChange={v => { setPauseFrom(v); if (pauseUntil && v && pauseUntil <= v) setPauseUntil('') }} /></label>
                    )}
                    <label><span>{isPause ? 'Resumes on (if known)' : 'Resumes on *'}</span>
                      <StyledDatePicker value={pauseUntil} min={pauseFrom ? ymdAddDays(pauseFrom, 1) : undefined}
                        placeholder={isPause ? 'Leave empty: resume later' : 'Day the job continues'} style={modalSelectStyle}
                        onChange={v => setPauseUntil(v)} /></label>
                  </div>
                  {isPause && (
                    <div style={{ marginTop: 12 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#595966' }}>Reason</span>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0 8px' }}>
                        {['Weekend off', 'Site closed', 'Client hold', 'Holiday', 'Weather'].map(r => (
                          <button key={r} type="button" className={`jlr-pp-chip ${pauseReason === r ? 'on' : ''}`}
                            onClick={() => setPauseReason(pauseReason === r ? '' : r)}>{r}</button>
                        ))}
                      </div>
                      <input type="text" value={pauseReason} maxLength={500} placeholder="Or type a reason (optional)"
                        onChange={e => setPauseReason(e.target.value)}
                        style={{ width: '100%', boxSizing: 'border-box', height: 40, padding: '0 12px', borderRadius: 10, border: '1px solid #e0e0e6', background: '#fff', fontSize: 14, fontFamily: 'inherit', outline: 'none' }} />
                    </div>
                  )}
                  <p style={{ margin: '12px 0 0', fontSize: 12.5, color: '#595966', fontWeight: 600 }}>
                    {isPause
                      ? (span
                        ? `No field attendance from ${formatDate(pauseFrom)} to ${formatDate(lastPaused)} (${span} day${span === 1 ? '' : 's'}). Field days continue on ${formatDate(pauseUntil)}.`
                        : pauseFrom ? `No field attendance from ${formatDate(pauseFrom)} until you resume the job.` : '')
                      : (span
                        ? `Paused days: ${formatDate(pauseFrom)} to ${formatDate(lastPaused)} (${span} day${span === 1 ? '' : 's'}). Field attendance continues from ${formatDate(pauseUntil)}.`
                        : '')}
                  </p>
                  {pauseError && <p style={{ margin: '8px 0 0', color: '#d7263d', fontSize: 13, fontWeight: 600 }}>{pauseError}</p>}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                    <button type="button" className="ghost-btn" onClick={resetPausePanel} disabled={pauseSaving}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={submitPause} disabled={pauseSaving}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: accent, borderColor: accent }}>
                      {isPause ? <Pause size={14} strokeWidth={3} fill="currentColor" /> : <Play size={14} strokeWidth={3} fill="currentColor" />}
                      {pauseSaving ? 'Saving…' : isPause ? 'Pause Job' : 'Resume Job'}
                    </button>
                  </div>
                </div>
              )
            })()}

            {modalMode === 'edit' && pausesList.length > 0 && (
              <div style={{ margin: '12px 24px 0', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Pauses</span>
                {pausesList.map(p => {
                  const today = localToday()
                  const live = p.pauseDate <= today && (!p.resumeDate || p.resumeDate > today)
                  const ahead = p.pauseDate > today
                  const tip = [p.reason, p.pausedBy && `Paused by ${p.pausedBy}`, p.resumedBy && p.resumeDate && `Resume set by ${p.resumedBy}`].filter(Boolean).join(' · ')
                  return (
                    <span key={p.id} className="jlr-pause-row" title={tip || undefined} style={{
                      display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 6px 4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600,
                      border: `1px solid ${live ? '#ffdca8' : '#e6e6ec'}`, background: live ? '#fff7e6' : ahead ? '#f7f7fa' : '#fff', color: live ? '#b26a00' : '#595966',
                    }}>
                      <Pause size={11} strokeWidth={3} fill="currentColor" />
                      {formatDate(p.pauseDate)} → {p.resumeDate ? formatDate(p.resumeDate) : 'not resumed'}
                      {pausedDaysText(p) && <span style={{ color: '#9a9aaa' }}>· {pausedDaysText(p)} off</span>}
                      {p.reason && <span style={{ color: '#9a9aaa', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>· {p.reason}</span>}
                      {(isAdminContext || jlrPerms?.full) ? (
                        <button type="button" onClick={() => deletePause(p)} title="Delete this pause"
                          style={{ border: 'none', background: 'transparent', color: '#c62828', cursor: 'pointer', padding: '0 4px', display: 'inline-flex' }}>
                          <X size={13} />
                        </button>
                      ) : <span style={{ width: 4 }} />}
                    </span>
                  )
                })}
              </div>
            )}

            {modalMode === 'edit' && (
              <div style={{ display: 'flex', gap: 8, padding: '14px 24px 0' }}>
                {[
                  { key: 'details', label: 'Job Details' },
                  { key: 'inspector', label: 'Add / Replace / Remove Inspector' },
                ].map(t => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setActiveTab(t.key)}
                    style={{
                      padding: '8px 16px', borderRadius: '8px 8px 0 0', fontSize: 13, fontWeight: 700,
                      border: '1px solid #e0e0e6', borderBottom: activeTab === t.key ? '1px solid #fff' : '1px solid #e0e0e6',
                      background: activeTab === t.key ? '#fff' : '#f4f4f7',
                      color: activeTab === t.key ? '#d7263d' : '#7a7a8c',
                      cursor: 'pointer', marginBottom: -1, position: 'relative', zIndex: activeTab === t.key ? 1 : 0,
                    }}
                  >{t.label}</button>
                ))}
              </div>
            )}

            {activeTab === 'details' && (
            <form className="modal-form" onSubmit={handleSubmit}>

              {(() => {
                // The status is worked out from the entry as it is filled in; it is not typed in.
                const liveStatus = autoStatusOf(modalState)
                const onHold = modalState.status === 'On Hold'
                const gaps = liveStatus === 'Incomplete' ? missingByDept(modalState) : []
                const legacy = isLegacy(modalState)
                return (
                  <div style={{
                    display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14,
                    padding: '10px 14px', background: '#fafafc', border: '1px solid #ececf1', borderRadius: 12,
                  }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: '#7a7a8c', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Status</span>
                    <StatusBadge value={liveStatus} />
                    {liveStatus === 'Completed' && (modalState.completionDate || !legacy) && (
                      <span style={{ fontSize: 13, color: '#595966', fontWeight: 600 }}>
                        {modalState.completionDate ? `Completed on ${formatDate(modalState.completionDate)}` : 'Completion date is set when you save'}
                      </span>
                    )}
                    {legacy && (
                      <span title="This entry was made before the status was worked out by itself, so it keeps the status and completion date it already had."
                        style={{ fontSize: 11.5, color: '#7a7a8c', fontWeight: 600 }}>
                        Older entry · status kept as it was
                      </span>
                    )}
                    {gaps.length > 0 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, fontSize: 11.5, color: '#c62828', fontWeight: 600 }}>
                        Missing:
                        {gaps.map(g => <MissingChip key={g.dept} dept={g.dept} fields={g.fields} />)}
                      </span>
                    )}
                    <label
                      title={canHold ? 'Pause this job: it shows On Hold until you switch this off' : 'Only Operations can put a job on hold'}
                      style={{
                        marginLeft: 'auto', display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 8,
                        cursor: canHold ? 'pointer' : 'not-allowed', opacity: canHold ? 1 : 0.6,
                      }}
                    >
                      <input
                        type="checkbox" checked={onHold} disabled={!canHold}
                        // Off again: an older entry gets back the status it had; a new one is automatic.
                        onChange={(e) => handleModalChange('status', e.target.checked ? 'On Hold' : (modalState.origStatus && modalState.origStatus !== 'On Hold' ? modalState.origStatus : ''))}
                        style={{ position: 'absolute', opacity: 0, width: 0, height: 0 }}
                      />
                      <span style={{ position: 'relative', width: 38, height: 22, borderRadius: 999, background: onHold ? '#d7263d' : '#d0d0d8', transition: 'background 0.18s', flexShrink: 0 }}>
                        <span style={{ position: 'absolute', top: 2, left: onHold ? 18 : 2, width: 18, height: 18, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.25)', transition: 'left 0.18s' }} />
                      </span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: onHold ? '#d7263d' : '#595966' }}>Put on hold</span>
                    </label>
                  </div>
                )
              })()}

              <ModalSection Icon={BsBriefcase} title="Operations" hint="Job & field details" />
              <div className="form-row">
                <label><span>S#</span>
                  <input type="text" value={modalState.sNo} readOnly
                    style={{ background: '#f4f4f7', color: '#aaa', cursor: 'not-allowed' }} /></label>
                {/* The Entry Date is the day the entry is made, set automatically. Only an admin can type another one. */}
                {isAdminContext ? (
                  <label><span>Entry Date *</span>
                    <StyledDatePicker value={modalState.entryDate}
                      max={todayYmd()}
                      placeholder="Select entry date"
                      style={modalSelectStyle}
                      onChange={v => handleModalChange('entryDate', v)} /></label>
                ) : (
                  <label><span>Entry Date</span>
                    <input type="text" value={formatDate(modalState.entryDate) || formatDate(todayYmd())} readOnly tabIndex={-1}
                      title="The day the entry was made; it is set automatically"
                      style={{ background: '#f4f4f7', color: '#7a7a8c', cursor: 'not-allowed' }} /></label>
                )}
                <div className="field-col"><span>Client *</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <SearchSelect
                        value={modalState.client}
                        options={Array.from(new Set([
                          ...customers.map(c => c.name),
                          ...(modalState.client ? [modalState.client] : []),
                        ]))}
                        placeholder="— Select customer —"
                        searchPlaceholder="Search customer…"
                        disabled={!canEdit('operations')}
                        onChange={val => handleModalChange('client', val)} />
                    </div>
                    {isAdminContext && (
                      <button type="button" className="ghost-btn" onClick={() => openAdd('customer', 'Customer', 'client')}
                        disabled={!canEdit('operations')} title="Add new customer"
                        style={{ padding: '0 12px', whiteSpace: 'nowrap', flexShrink: 0, height: 42 }}>+ Add</button>
                    )}
                  </div></div>
                <div className="field-col"><span>Work Order *</span>
                  {/* Numbers only; a space makes each one a tag of its own. */}
                  <WorkOrderTagInput
                    value={modalState.workOrder}
                    disabled={!canEdit('operations')}
                    onChange={v => handleModalChange('workOrder', v)} />
                </div>
                {/* Reference is an Operations field that Finance may fill in too; it still counts as Operations' own
                    (missing lists, status), and every other Operations field stays locked for Finance. */}
                {manyWo ? (
                  <div className="field-col" style={{ gridColumn: '1 / -1' }}><span>Reference <span style={{ fontWeight: 500, color: '#7a7a8c', fontSize: 12 }}>(one for each work order, in the same order)</span></span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px 16px' }}>
                      {tagsOf(modalState.workOrder).map(tag => (
                        <div key={tag} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                          <span title="Work order" style={{ alignSelf: 'flex-start', padding: '2px 8px', borderRadius: 6, background: '#f0f7ff', color: '#2f74bf', fontSize: 12, fontWeight: 700 }}>{tag}</span>
                          <div style={{ minWidth: 0 }}>
                            <ReferenceInput
                              value={(modalState.workOrderRefs && modalState.workOrderRefs[tag]) || ''}
                              disabled={!canEditReference}
                              selectStyle={modalSelectStyle}
                              onChange={v => setModalState(prev => {
                                const refs = { ...(prev.workOrderRefs || {}), [tag]: v }
                                return { ...prev, workOrderRefs: refs, reference: joinRefs(tagsOf(prev.workOrder), refs) }
                              })} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <label><span>Reference</span>
                    <StyledSelect
                      value={refChoice}
                      disabled={!canEditReference}
                      options={REFERENCE_OPTIONS}
                      extraOptions={[{ value: 'Others', label: 'Others (enter manually)' }]}
                      emptyOptionLabel="— Select —"
                      style={modalSelectStyle}
                      onChange={v => {
                        setRefChoice(v)
                        if (v === 'Others') {
                          // keep any existing custom text; clear if it was a fixed option
                          if (REFERENCE_OPTIONS.includes(modalState.reference)) handleModalChange('reference', '')
                        } else {
                          handleModalChange('reference', v) // fixed option or '' (Select)
                        }
                      }} />
                    {refChoice === 'Others' && (
                      <input type="text" value={modalState.reference} placeholder="Enter reference…"
                        style={{ marginTop: 6 }}
                        disabled={!canEditReference}
                        onChange={e => handleModalChange('reference', e.target.value)} />
                    )}
                  </label>
                )}
              </div>

              <div className="form-row">
                <div className="field-col"><span>Inspector Name *</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <MultiSelect
                        value={modalState.inspectorName}
                        options={inspectorOptions}
                        placeholder="Select inspector(s)…"
                        searchPlaceholder="Search inspector…"
                        disabled={!canEdit('operations')}
                        onChange={val => handleModalChange('inspectorName', val)} />
                    </div>
                    {isAdminContext && (
                      <button type="button" className="ghost-btn" onClick={() => openAdd('inspector', 'Inspector', 'inspectorName')}
                        disabled={!canEdit('operations')} title="Add new inspector"
                        style={{ padding: '0 12px', whiteSpace: 'nowrap', flexShrink: 0, height: 42 }}>+ Add</button>
                    )}
                  </div></div>
                <div className="field-col"><span>Inspector Team</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <MultiSelect
                        value={modalState.inspectorTeam}
                        options={['NA', ...teamOptions.filter(o => (typeof o === 'string' ? o : o.name) !== 'NA')]}
                        exclusive="NA"
                        placeholder="Select team members…"
                        searchPlaceholder="Search inspector…"
                        disabled={!canEdit('operations')}
                        onChange={val => handleModalChange('inspectorTeam', val)} />
                    </div>
                    {isAdminContext && (
                      <button type="button" className="ghost-btn" onClick={() => openAdd('team', 'Team member', 'inspectorTeam')}
                        disabled={!canEdit('operations')} title="Add new team member"
                        style={{ padding: '0 12px', whiteSpace: 'nowrap', flexShrink: 0, height: 42 }}>+ Add</button>
                    )}
                  </div></div>
              </div>

              <div className="form-row">
                <div className="field-col"><span>Location *</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <SearchSelect
                        value={modalState.location}
                        options={Array.from(new Set([
                          ...jlLocations.map(l => l.name),
                          ...KNOWN_LOCATIONS,
                          ...(modalState.location ? [modalState.location] : []),
                        ])).sort((a, b) => String(a).localeCompare(String(b)))}
                        placeholder="— Select location —"
                        searchPlaceholder="Search location…"
                        disabled={!canEdit('operations')}
                        onChange={val => handleModalChange('location', val)} />
                    </div>
                    {isAdminContext && (
                      <button type="button" className="ghost-btn" onClick={() => openAdd('location', 'Location', 'location')}
                        disabled={!canEdit('operations')} title="Add new location"
                        style={{ padding: '0 12px', whiteSpace: 'nowrap', flexShrink: 0, height: 42 }}>+ Add</button>
                    )}
                  </div></div>
                <label><span>Nature of Job *</span>
                  <input type="text" value={modalState.natureOfJob} placeholder="Visual / NDT …" required
                    disabled={!canEdit('operations')}
                    onChange={e => handleModalChange('natureOfJob', e.target.value)} /></label>
                <label><span>Job Start *</span>
                  <StyledDatePicker value={modalState.startDate}
                    disabled={!canEdit('operations')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('startDate', v)} /></label>
                <label><span>Job End</span>
                  <StyledDatePicker value={modalState.endDate}
                    disabled={!canEdit('operations')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('endDate', v)} /></label>
                <label><span>Vehicle Plate No.</span>
                  <input type="text" value={modalState.vehicleUsed} placeholder="Hilux-12"
                    disabled={!canEdit('operations')}
                    onChange={e => handleModalChange('vehicleUsed', e.target.value)} /></label>
                <div className="field-col"><span>Driver</span>
                  {/* Employees whose driving licence is on file in the ERP (Employees → Driving License). */}
                  <SearchSelect
                    value={modalState.driver}
                    options={Array.from(new Set([...drivers.map(d => d.name), ...(modalState.driver ? [modalState.driver] : [])]))}
                    placeholder="— Select driver —"
                    searchPlaceholder="Search driver…"
                    disabled={!canEdit('operations')}
                    onChange={val => handleModalChange('driver', val)} />
                </div>
                <label><span>Days (auto)</span>
                  <input type="number" readOnly
                    value={calculateDays(modalState.startDate, modalState.endDate)}
                    style={{ background: '#f4f4f7', color: '#aaa', cursor: 'not-allowed' }} /></label>
              </div>

              <div className="form-row">
                <label><span>Calculated Days</span>
                  <input type="number" min="0" value={modalState.calculatedDays}
                    disabled={!canEdit('operations')}
                    onChange={e => handleModalChange('calculatedDays', e.target.value)} /></label>
                <label><span>Man Power</span>
                  <input type="number" min="0" value={modalState.manPower} placeholder="0"
                    disabled={!canEdit('operations')}
                    onChange={e => handleModalChange('manPower', e.target.value)} /></label>
                <label><span>Man Hrs (auto)</span>
                  <input type="number" readOnly value={modalState.manHours}
                    title="Calculated Days × Man Power × 10"
                    placeholder="0"
                    style={{ background: '#f4f4f7', color: '#777', cursor: 'not-allowed' }} /></label>
                <label><span>Driven Km</span>
                  <input type="number" min="0" value={modalState.drivenKm} placeholder="0"
                    disabled={!canEdit('operations')}
                    onChange={e => handleModalChange('drivenKm', e.target.value)} /></label>
                <label><span>JMPs</span>
                  <StyledSelect
                    value={modalState.jmps}
                    disabled={!canEdit('operations')}
                    // An older entry may hold another number (or none) — keep it
                    // selectable so editing never silently clears it.
                    options={modalState.jmps && !JMP_OPTIONS.includes(modalState.jmps)
                      ? [...JMP_OPTIONS, modalState.jmps]
                      : JMP_OPTIONS}
                    emptyOptionLabel="— Select —"
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('jmps', v)}
                  /></label>
                <label><span>Region *</span>
                  <StyledSelect
                    value={modalState.source}
                    disabled={!canEdit('operations')}
                    options={modalState.source && !REGION_OPTIONS.includes(modalState.source)
                      ? [...REGION_OPTIONS, modalState.source]
                      : REGION_OPTIONS}
                    emptyOptionLabel="— Select region —"
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('source', v)}
                  /></label>
                <label><span>Operations Submission</span>
                  <StyledDatePicker value={modalState.submissionDate}
                    disabled={!canEdit('operations')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('submissionDate', v)} /></label>
              </div>

              <label><span>Operations Remarks</span>
                <SpellField as="textarea" rows={2} spellCheck lang="en" style={{ width: '100%', boxSizing: 'border-box' }} value={modalState.remarkOperations}
                  placeholder="Operations notes…"
                  disabled={!canEdit('operations')}
                  onChange={v => handleModalChange('remarkOperations', v)} />
              </label>

              <ModalSection Icon={BsBoxSeam} title="Inventory" hint="Stock & materials" />
              <div className="form-row">
                <label><span>Stock Requisition</span>
                  <input type="text" value={modalState.stockRequisition}
                    placeholder="SR-XXXX or notes"
                    disabled={!canEdit('inventory')}
                    onChange={e => handleModalChange('stockRequisition', e.target.value)} /></label>
                <label><span>Goods Issue Note (GIN)</span>
                  <input type="text" value={modalState.goodsIssueNote}
                    placeholder="GIN-XXXX"
                    disabled={!canEdit('inventory')}
                    onChange={e => handleModalChange('goodsIssueNote', e.target.value)} /></label>
                <label><span>Consumption</span>
                  <input type="text" value={modalState.consumption}
                    placeholder="Items consumed"
                    disabled={!canEdit('inventory')}
                    onChange={e => handleModalChange('consumption', e.target.value)} /></label>
                <label><span>Gate Pass</span>
                  <input type="text" value={modalState.gatePass}
                    placeholder="GP-XXXX"
                    disabled={!canEdit('inventory')}
                    onChange={e => handleModalChange('gatePass', e.target.value)} /></label>
                <label><span>Inventory Receiving</span>
                  <StyledDatePicker value={modalState.inventoryReceivingDate}
                    disabled={!canEdit('inventory')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('inventoryReceivingDate', v)} /></label>
              </div>
              <label><span>Inventory Remarks</span>
                <SpellField as="textarea" rows={2} spellCheck lang="en" style={{ width: '100%', boxSizing: 'border-box' }} value={modalState.remarkInventory}
                  placeholder="Inventory notes…"
                  disabled={!canEdit('inventory')}
                  onChange={v => handleModalChange('remarkInventory', v)} />
              </label>

              <ModalSection Icon={MdOutlineHealthAndSafety} title="QHSE" hint="Safety & compliance" />
              <div className="form-row">
                <label><span>TRA</span>
                  <input type="number" min="0" value={modalState.tra}
                    placeholder="e.g. 3"
                    disabled={!canEdit('qhse')}
                    onChange={e => handleModalChange('tra', e.target.value)} /></label>
                <label><span>TBT</span>
                  <input type="number" min="0" value={modalState.tbt}
                    placeholder="e.g. 5"
                    disabled={!canEdit('qhse')}
                    onChange={e => handleModalChange('tbt', e.target.value)} /></label>
                {[['equipCL', 'Equip C/L'], ['vLog', 'V. Log'], ['rept', 'REPT (Report)']].map(([f, l]) => (
                  <label key={f}><span>{l}</span>
                    <StyledSelect
                      value={modalState[f]}
                      disabled={!canEdit('qhse')}
                      // Legacy rows may hold an older value (e.g. "Done") — keep it
                      // selectable so editing an entry never silently clears it.
                      options={modalState[f] && !QHSE_OPTIONS.includes(modalState[f])
                        ? [...QHSE_OPTIONS, modalState[f]]
                        : QHSE_OPTIONS}
                      emptyOptionLabel="— Select —"
                      style={modalSelectStyle}
                      onChange={v => handleModalChange(f, v)}
                    />
                  </label>
                ))}
                <label><span>QHSE Receiving</span>
                  <StyledDatePicker value={modalState.qhseReceivingDate}
                    disabled={!canEdit('qhse')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('qhseReceivingDate', v)} /></label>
              </div>
              <div style={{ margin: '14px 0 6px', display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: '#595966' }}>Customer feedback <span style={{ fontWeight: 500, color: '#7a7a8c' }}>— rate each point from 5 (best) to 0, or NF (not filled) if the customer did not fill the form in: NF on one point sets all ten to NF (and is left out of the percentages)</span></span>
                <span style={{ fontSize: 12.5, color: '#7a7a8c' }}>Feedback %: <strong style={{ color: '#1f1f27' }}>{feedbackPercent(modalState) == null ? '— (answer all ten)' : feedbackPercent(modalState) === 'NF' ? 'NF' : `${feedbackPercent(modalState)}%`}</strong></span>
              </div>
              <div className="form-row">
                {RATING_ITEMS.map(i => (
                  <label key={i.col} title={i.label}><span>{i.name}</span>
                    <StyledSelect
                      value={modalState[i.col]}
                      disabled={!canEdit('qhse')}
                      options={RATING_CHOICES}
                      emptyOptionLabel="— Rate —"
                      style={modalSelectStyle}
                      onChange={v => handleModalChange(i.col, v)}
                    />
                  </label>
                ))}
              </div>
              <label><span>QHSE Remarks</span>
                <SpellField as="textarea" rows={2} spellCheck lang="en" style={{ width: '100%', boxSizing: 'border-box' }} value={modalState.remarkQhse}
                  placeholder="QHSE notes…"
                  disabled={!canEdit('qhse')}
                  onChange={v => handleModalChange('remarkQhse', v)} />
              </label>

              <ModalSection Icon={BsLaptop} title="IT" hint="IT sign-off" />
              <div className="form-row">
                <label><span>I.T</span>
                  <StyledSelect
                    value={modalState.it}
                    disabled={!canEdit('it')}
                    options={['Yes', 'No', 'Done', 'Pending']}
                    emptyOptionLabel="— Select —"
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('it', v)}
                  /></label>
                <label><span>IT Receiving</span>
                  <StyledDatePicker value={modalState.itReceivingDate}
                    disabled={!canEdit('it')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('itReceivingDate', v)} /></label>
              </div>
              <label><span>IT Remarks</span>
                <SpellField as="textarea" rows={2} spellCheck lang="en" style={{ width: '100%', boxSizing: 'border-box' }} value={modalState.remarkIt}
                  placeholder="IT notes…"
                  disabled={!canEdit('it')}
                  onChange={v => handleModalChange('remarkIt', v)} />
              </label>

              <ModalSection Icon={BsWallet2} title="Finance" hint="Expenses & invoicing" />
              <div className="form-row">
                {[['exp', 'EXP (Expenses)'], ['accounts', 'Accounts']].map(([f, l]) => (
                  <label key={f}><span>{l}</span>
                    <StyledSelect
                      value={modalState[f]}
                      disabled={!canEdit('accounts')}
                      options={['Yes', 'No', 'Done', 'Pending']}
                      emptyOptionLabel="— Select —"
                      style={modalSelectStyle}
                      onChange={v => handleModalChange(f, v)}
                    />
                  </label>
                ))}
                <label><span>Finance Receiving</span>
                  <StyledDatePicker value={modalState.accountsReceivingDate}
                    disabled={!canEdit('accounts')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('accountsReceivingDate', v)} /></label>
                <label><span>Invoice Submission</span>
                  <StyledDatePicker value={modalState.invoiceSubmissionDate}
                    disabled={!canEdit('accounts')}
                    style={modalSelectStyle}
                    onChange={v => handleModalChange('invoiceSubmissionDate', v)} /></label>
              </div>
              <label><span>Accounts Remarks</span>
                <SpellField as="textarea" rows={2} spellCheck lang="en" style={{ width: '100%', boxSizing: 'border-box' }} value={modalState.remarkAccounts}
                  placeholder="Accounts notes…"
                  disabled={!canEdit('accounts')}
                  onChange={v => handleModalChange('remarkAccounts', v)} />
              </label>

              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={closeModal} disabled={saving}>Cancel</button>
                <button type="submit" className="primary-btn" disabled={saving}
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {saving
                    ? 'Saving…'
                    : modalMode === 'add' ? 'Add Entry' : 'Save Changes'}
                </button>
              </div>
            </form>
            )}

            {activeTab === 'inspector' && modalMode === 'edit' && (
              <div className="modal-form">
                <ModalSection Icon={Users} title="Add / Replace / Remove Inspector" hint="Mid-job team changes, with dates" />

                <form onSubmit={submitInspectorChange}>
                  {/* Step 1 — what are you doing, and to which field */}
                  <p style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 700, color: '#9a9aaa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    1. What do you want to do?
                  </p>
                  <div className="form-row">
                    <div className="field-col"><span>Action</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {[
                          { v: 'add', label: '+ Add someone new' },
                          { v: 'replace', label: '⇄ Replace someone' },
                          { v: 'remove', label: '− Remove someone' },
                        ].map(m => (
                          <button key={m.v} type="button" onClick={() => { setChangeMode(m.v); setChangeOldValue(''); setChangeNewValue('') }}
                            style={{
                              flex: 1, padding: '10px 12px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                              cursor: 'pointer',
                              border: changeMode === m.v ? '1px solid #d7263d' : '1px solid #e0e0e6',
                              background: changeMode === m.v ? '#fdf2f3' : '#fff',
                              color: changeMode === m.v ? '#d7263d' : '#595966',
                            }}>{m.label}</button>
                        ))}
                      </div>
                    </div>
                    <div className="field-col"><span>On which field?</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {[{ v: 'inspector', label: 'Inspector Name' }, { v: 'team', label: 'Inspector Team' }].map(f => (
                          <button key={f.v} type="button"
                            onClick={() => { setChangeField(f.v); setChangeOldValue(''); setChangeNewValue('') }}
                            style={{
                              flex: 1, padding: '10px 12px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                              cursor: 'pointer',
                              border: changeField === f.v ? '1px solid #d7263d' : '1px solid #e0e0e6',
                              background: changeField === f.v ? '#fdf2f3' : '#fff',
                              color: changeField === f.v ? '#d7263d' : '#595966',
                            }}>{f.label}</button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <p style={{ margin: '20px 0 8px', fontSize: 12.5, fontWeight: 700, color: '#9a9aaa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    2. {changeMode === 'replace' ? 'Who is being replaced, and by whom?' : changeMode === 'remove' ? 'Who is being removed from this job?' : 'Who is being added?'}
                  </p>
                  {changeMode === 'remove' && (
                    <div className="form-row">
                      <div className="field-col"><span>Person currently on the job *</span>
                        <StyledSelect
                          style={modalSelectStyle}
                          value={changeOldValue}
                          options={removableMembersFor(changeField)}
                          placeholder="Select who is being removed…"
                          onChange={v => {
                            setChangeOldValue(v)
                            if (!changeStart && modalState.startDate) setChangeStart(modalState.startDate) // usually they were on it from day one
                          }} />
                      </div>
                    </div>
                  )}
                  {changeMode === 'replace' && (
                    <div className="form-row">
                      <div className="field-col"><span>Currently on the job (select one or more) *</span>
                        <MultiSelect
                          value={changeOldValue}
                          options={currentRosterFor(changeField).map(withDept)}
                          placeholder="Select who is being replaced…"
                          searchPlaceholder="Search inspector…"
                          onChange={setChangeOldValue} />
                      </div>
                    </div>
                  )}

                  {changeMode !== 'remove' && (
                  <div className="form-row">
                    <div className="field-col"><span>{changeMode === 'replace' ? 'Replacing with (select one or more) *' : 'New inspector(s)/team member(s) *'}</span>
                      <MultiSelect
                        value={changeNewValue}
                        options={changeField === 'team' ? teamOptions : inspectorOptions}
                        placeholder="Select one or more…"
                        searchPlaceholder="Search inspector…"
                        onChange={setChangeNewValue} />
                    </div>
                  </div>
                  )}
                  {changeMode === 'replace' && (
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9a9aaa' }}>
                      Tip: pick the same number on both sides to match them one-to-one, or leave just one side with a single person if one person is covering — or being covered by — several.
                    </p>
                  )}

                  <p style={{ margin: '20px 0 8px', fontSize: 12.5, fontWeight: 700, color: '#9a9aaa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    3. {changeMode === 'remove' ? 'For which days was this person on the job?' : 'For which dates, and why?'}
                  </p>
                  <div className="form-row">
                    <label><span>{changeMode === 'remove' ? 'On the job from *' : 'Start Date *'}</span>
                      <StyledDatePicker value={changeStart} style={modalSelectStyle} onChange={setChangeStart}
                        min={changeMode === 'remove' ? (modalState.startDate || undefined) : undefined}
                        max={changeMode === 'remove' ? (modalState.endDate || undefined) : undefined} /></label>
                    <label><span>{changeMode === 'remove' ? 'Last day on the job *' : modalState.endDate ? 'End Date *' : 'End Date (optional)'}</span>
                      <StyledDatePicker value={changeEnd} style={modalSelectStyle} onChange={setChangeEnd}
                        min={changeMode === 'remove' ? (changeStart || modalState.startDate || undefined) : undefined}
                        max={changeMode === 'remove' ? (modalState.endDate || undefined) : undefined} /></label>
                  </div>
                  {changeMode !== 'remove' && !modalState.endDate && (
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9a9aaa' }}>
                      This job has no end date yet, so you can leave the end date empty. It is filled in automatically when the job's end date is set.
                    </p>
                  )}
                  {changeMode === 'remove' && (
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9a9aaa' }}>
                      Field attendance for this person is counted only from the first date to the last date here (Sundays and holidays in between included, unless they are on leave). Days after the last date no longer count for them; the rest of the team is not affected.
                    </p>
                  )}

                  <label><span>Reason{changeMode === 'replace' ? ' *' : ' (optional)'}</span>
                    <textarea rows="2" value={changeReason}
                      placeholder={changeMode === 'replace' ? 'Why is this person being replaced?' : changeMode === 'remove' ? 'Why are they leaving the job? (optional)' : 'Optional note…'}
                      onChange={e => setChangeReason(e.target.value)} />
                  </label>

                  {changeError && <p style={{ color: '#d7263d', fontSize: 13, fontWeight: 600 }}>{changeError}</p>}

                  <div className="modal-actions">
                    <button type="submit" className="primary-btn" disabled={changeSaving}
                      style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {changeSaving ? 'Saving…' : changeMode === 'replace' ? 'Replace' : changeMode === 'remove' ? 'Remove from Job' : '+ Add'}
                    </button>
                  </div>
                </form>

                <ModalSection Icon={ClipboardList} title="History for this entry" hint={`${inspectorChangesList.length} record(s)`} />
                {inspectorChangesList.length === 0 ? (
                  <p style={{ color: '#9a9aaa', fontSize: 13 }}>No add / replace / remove history recorded yet.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {inspectorChangesList.map(c => {
                      const today = localToday()
                      const isActiveReplacement = c.changeType === 'replace' && (!c.endDate || c.endDate >= today)
                      return (
                      <div key={c.id} style={{
                        display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', flexWrap: 'wrap',
                        border: '1px solid #efeff2', borderRadius: 8, fontSize: 13,
                      }}>
                        <span style={{
                          padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                          background: c.changeType === 'replace' ? '#fff5f6' : c.changeType === 'remove' ? '#fff7e6' : '#f0fff8',
                          color: c.changeType === 'replace' ? '#d7263d' : c.changeType === 'remove' ? '#b26a00' : '#1d814c',
                        }}>{c.changeType}</span>
                        <span style={{ color: '#7a7a8c', fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }}>
                          {c.fieldType === 'team' ? 'Team' : 'Inspector'}
                        </span>
                        <span style={{ flex: 1, fontWeight: 600 }}>
                          {c.changeType === 'replace' ? `${c.oldValue} → ${c.newValue}` : c.changeType === 'remove' ? `− ${c.oldValue}` : `+ ${c.newValue}`}
                        </span>
                        <span style={{ color: '#595966' }}>{c.changeType === 'remove' ? `on the job ${formatDate(c.startDate)} – ${formatDate(c.endDate)}` : `${formatDate(c.startDate)} – ${c.endDate ? formatDate(c.endDate) : 'ongoing'}`}</span>
                        {c.reason && <InfoTooltip text={c.reason} />}
                        {isActiveReplacement && canEdit('operations') && (
                          <button type="button" className="ghost-btn" onClick={() => endReplacementNow(c)}
                            style={{ fontSize: 12, padding: '4px 10px' }}
                            title="Close this replacement's end date to today">
                            End Replacement
                          </button>
                        )}
                        {!isActiveReplacement && c.changeType === 'replace' && (
                          <span style={{ fontSize: 11, color: '#9a9aaa', fontWeight: 600 }}>Ended</span>
                        )}
                        {(isAdminContext || jlrPerms?.full) && (
                          <button type="button" className="action-btn delete small" onClick={() => deleteInspectorChange(c.id)} title="Delete this record entirely">
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                      )
                    })}
                  </div>
                )}

                <div className="modal-actions">
                  <button type="button" className="ghost-btn" onClick={closeModal}>Close</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Themed "Add new …" modal (Customer / Location / Inspector) */}
      {addModal && (
        <div className="modal-overlay" style={{ zIndex: 2100 }}>
          <div className="modal-content" style={{ maxWidth: 460 }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 42, height: 42, borderRadius: 12,
                  background: '#fdf2f3', border: '1px solid #ffd1d8', color: '#d7263d',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 700,
                }}>+</div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>Add {addModal.label}</h2>
                  <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>Saved to the list and selected right away.</p>
                </div>
              </div>
              <button className="close-modal-btn" onClick={closeAdd} style={{ display: 'inline-flex', alignItems: 'center' }}><X size={18} /></button>
            </div>
            <form className="modal-form" onSubmit={submitAddModal}>
              <label><span>{addModal.label} Name</span>
                <input type="text" autoFocus value={addModalValue}
                  placeholder={`Enter ${addModal.label.toLowerCase()} name…`}
                  onChange={e => setAddModalValue(e.target.value)} />
              </label>
              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={closeAdd} disabled={addModalSaving}>Cancel</button>
                <button type="submit" className="primary-btn" disabled={addModalSaving || !addModalValue.trim()}>
                  {addModalSaving ? 'Saving…' : `Add ${addModal.label}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Export to CSV / Excel — pick month & year, exports from all entries */}
      {showExport && (
        <div className="modal-overlay" style={{ zIndex: 2100 }}>
          <div className="modal-content" style={{ maxWidth: 500 }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 42, height: 42, borderRadius: 12,
                  background: '#fdf2f3', border: '1px solid #ffd1d8', color: '#d7263d',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}><FileSpreadsheet size={22} /></div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>Export Data</h2>
                  <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>Pick a From–To date range, or export everything.</p>
                </div>
              </div>
              <button className="close-modal-btn" onClick={() => setShowExport(false)} style={{ display: 'inline-flex', alignItems: 'center' }}><X size={18} /></button>
            </div>
            <div className="modal-form">
              {/* Single date-range calendar: From → To (by entry date) */}
              <div className="form-row">
                <label><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Calendar size={14} /> From</span>
                  <StyledDatePicker value={exportFrom} max={exportTo || undefined}
                    onChange={setExportFrom}
                    style={{ border: '1px solid #dcdce3', borderRadius: 14, padding: '12px 14px', background: '#f9f9fb', color: '#14141c', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' }} />
                </label>
                <label><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Calendar size={14} /> To</span>
                  <StyledDatePicker value={exportTo} min={exportFrom || undefined}
                    onChange={setExportTo}
                    style={{ border: '1px solid #dcdce3', borderRadius: 14, padding: '12px 14px', background: '#f9f9fb', color: '#14141c', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' }} />
                </label>
              </div>
              <p style={{ margin: '0 0 2px', fontSize: 12.5, color: '#9a9aaa' }}>
                Leave both dates empty to export all entries. {(exportFrom || exportTo) && (
                  <button type="button" onClick={() => { setExportFrom(''); setExportTo('') }}
                    style={{ background: 'none', border: 'none', color: '#d7263d', cursor: 'pointer', fontWeight: 600, padding: 0, fontSize: 12.5 }}>
                    Clear dates
                  </button>
                )}
              </p>

              <div style={{
                marginTop: 4, padding: '12px 16px', borderRadius: 12,
                background: exportCount ? 'linear-gradient(135deg,#e8fff3,#d4f8e3)' : '#f4f4f7',
                border: `1px solid ${exportCount ? '#c3ecd4' : '#e0e0e6'}`,
                color: exportCount ? '#1d814c' : '#7a7a8c',
                fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <ClipboardList size={16} />
                {exportCount === null
                  ? 'Counting entries…'
                  : exportCount > 0
                    ? `${exportCount} entr${exportCount === 1 ? 'y' : 'ies'} will be exported`
                    : 'No entries fall in this date range'}
              </div>

              <div className="modal-actions">
                <button type="button" className="ghost-btn" onClick={() => setShowExport(false)} disabled={exporting}>Cancel</button>
                <button type="button" className="primary-btn" onClick={handleExport} disabled={!exportCount || exporting}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {exporting ? <span className="jlr-export-spin" /> : <Download size={16} />}
                  {exporting ? `Exporting ${exportCount ?? ''} entries…` : 'Export CSV'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ DELETE-ALL GUARDED FLOW ═══════════════════════════════
          confirm → admin password → confirm → 5s undo countdown → delete */}
      {deleteStep && (
        <div className="modal-overlay" style={{ zIndex: 2200 }}>
          <div className="modal-content" style={{ maxWidth: 460 }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 42, height: 42, borderRadius: 12,
                  background: '#fdf2f3', border: '1px solid #ffd1d8', color: '#d7263d',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>{deleteStep === 'countdown' ? <Clock size={22} /> : <AlertTriangle size={22} />}</div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20 }}>
                    {deleteStep === 'confirm1' && 'Delete All Entries?'}
                    {deleteStep === 'password' && 'Admin Password Required'}
                    {deleteStep === 'confirm2' && 'Final Confirmation'}
                    {deleteStep === 'countdown' && 'Deleting All Data…'}
                  </h2>
                  <p style={{ margin: 0, fontSize: 13, color: '#7a7a8c' }}>
                    {deleteStep === 'countdown' ? 'You can still undo.' : `${serverMeta.count} entries in the Job Log`}
                  </p>
                </div>
              </div>
              {deleteStep !== 'countdown' && (
                <button className="close-modal-btn" onClick={closeDelete} style={{ display: 'inline-flex', alignItems: 'center' }}><X size={18} /></button>
              )}
            </div>

            <div className="modal-form">
              {/* Step 1 — first confirmation */}
              {deleteStep === 'confirm1' && (
                <>
                  <p style={{ margin: '4px 0 0', fontSize: 14, color: '#3a3a44', lineHeight: 1.6 }}>
                    Are you sure you want to delete <strong>ALL {serverMeta.count}</strong> entries?
                    This wipes the entire Job Log.
                  </p>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={closeDelete}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={() => { setDeleteError(''); setDeleteStep('password') }}>
                      Continue
                    </button>
                  </div>
                </>
              )}

              {/* Step 2 — admin password */}
              {deleteStep === 'password' && (
                <>
                  <label><span>Enter Admin Password</span>
                    <input type="password" autoFocus value={deletePassword}
                      placeholder="Admin password"
                      onChange={e => { setDeletePassword(e.target.value); setDeleteError('') }}
                      onKeyDown={e => { if (e.key === 'Enter') verifyDeletePassword() }} />
                  </label>
                  {deleteError && (
                    <p style={{ margin: '2px 0 0', fontSize: 13, color: '#d7263d', fontWeight: 600 }}>{deleteError}</p>
                  )}
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={closeDelete}>Cancel</button>
                    <button type="button" className="primary-btn" onClick={verifyDeletePassword} disabled={!deletePassword}>
                      Verify
                    </button>
                  </div>
                </>
              )}

              {/* Step 3 — final confirmation */}
              {deleteStep === 'confirm2' && (
                <>
                  <p style={{ margin: '4px 0 0', fontSize: 14, color: '#3a3a44', lineHeight: 1.6 }}>
                    Password verified. Do you really want to <strong>delete all {serverMeta.count} entries</strong>?
                    After you confirm, you'll get a 5-second window to undo.
                  </p>
                  <div className="modal-actions">
                    <button type="button" className="ghost-btn" onClick={closeDelete}>No, keep data</button>
                    <button type="button" onClick={() => setDeleteStep('countdown')}
                      style={{
                        background: '#d7263d', color: '#fff', border: 'none',
                        padding: '10px 18px', borderRadius: 16, fontSize: 14, fontWeight: 700, cursor: 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: 8,
                      }}>
                      <Trash2 size={15} /> Yes, delete all
                    </button>
                  </div>
                </>
              )}

              {/* Step 4 — 5s undo countdown (only an Undo button) */}
              {deleteStep === 'countdown' && (
                <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
                  <div style={{
                    width: 88, height: 88, margin: '4px auto 14px', borderRadius: '50%',
                    border: '4px solid #ffd1d8', color: '#d7263d',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 38, fontWeight: 800,
                  }}>{deleteCountdown}</div>
                  <p style={{ margin: '0 0 18px', fontSize: 14, color: '#3a3a44' }}>
                    Deleting all data in <strong>{deleteCountdown}s</strong>… press Undo to cancel.
                  </p>
                  <button type="button" onClick={closeDelete}
                    style={{
                      background: '#1d814c', color: '#fff', border: 'none',
                      padding: '12px 28px', borderRadius: 16, fontSize: 15, fontWeight: 700, cursor: 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: 8,
                    }}>
                    <RefreshCw size={16} /> Undo
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default JobLogDescription
