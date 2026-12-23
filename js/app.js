import { OFFICER_OPTIONS, esc, initTheme, toggleTheme } from './config.js';
import {
  apiBootstrap,
  apiFinalizeSession,
  apiPing,
  apiResetSession,
  apiSaveAttendance,
  apiSaveSession,
  getCheckerName,
  getGasUrl,
  getPin,
  setCheckerName,
  setGasUrl,
  setPin
} from './api.js';
import { applyBootstrapData, getDirtyRecords, markSynced, state } from './state.js';
import { getLiveRegularStats, initCheckView, renderCheckView } from './checkView.js';
import { initReportView, renderReportView } from './reportView.js';
import { initAdminView, openGuestModal, renderAdminView } from './adminView.js';

let toastTimer = null;

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function setLoading(isLoading, text = '구글 시트 동기화 중...') {
  const el = document.getElementById('loadingOverlay');
  document.getElementById('loadingText').textContent = text;
  el.classList.toggle('hidden', !isLoading);
}

function setHeaderBadge(connected, label) {
  const el = document.getElementById('headerStatusBadge');
  el.textContent = label;
  el.className = `badge ${connected ? 'badge-ok' : 'badge-muted'}`;
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'report') renderReportView();
  if (tabName === 'admin') renderAdminView();
}

function renderAll() {
  renderCheckView();
  renderReportView();
  renderAdminView();
}

async function loadDateData(targetDate) {
  try {
    setLoading(true, `${targetDate} 출석부 불러오는 중...`);
    const data = await apiBootstrap(targetDate);
    const restored = applyBootstrapData(data);
    setHeaderBadge(true, `${getCheckerName()} 연결됨`);
    renderAll();
    if (restored > 0) {
      showToast(`미저장 로컬 기록 ${restored}명을 복원했습니다. [변경분 저장]을 눌러주세요.`);
    }
  } catch (err) {
    setHeaderBadge(false, '연결 필요');
    showToast(err.message);
    openAuthModal();
  } finally {
    setLoading(false);
  }
}

async function syncAttendance() {
  const records = getDirtyRecords(getCheckerName());
  const sessionMeta = {
    session_type: state.session.session_type,
    count_in_rate: state.session.count_in_rate,
    event_note: state.session.event_note
  };

  try {
    setLoading(true, '출석 기록 저장 중...');
    if (records.length > 0) {
      await apiSaveAttendance({
        session_id: state.date,
        checked_by: getCheckerName(),
        session_meta: sessionMeta,
        records
      });
      markSynced();
    } else {
      await apiSaveSession({ ...state.session, ...sessionMeta, session_id: state.date });
    }
    const fresh = await apiBootstrap(state.date);
    applyBootstrapData(fresh);
    renderAll();
    showToast(records.length > 0 ? `${records.length}명 출석 기록이 시트에 저장되었습니다.` : '일정 정보가 저장되었습니다.');
  } catch (err) {
    showToast(err.message);
  } finally {
    setLoading(false);
  }
}

function openFinalizeModal() {
  const stats = getLiveRegularStats();
  const isBreak = state.session.session_type === '휴회';

  document.getElementById('finalizeSummaryText').innerHTML = `
    <strong>${esc(state.date)} (${esc(state.session.session_type)})</strong><br />
    정시 ${stats.onTime}명 · 지각 ${stats.late}명 · 공결 ${stats.excused}명 · 결석 ${stats.absent}명 · 암송 ${stats.mem}명
  `;

  const unmarkedInfo = document.getElementById('finalizeUnmarkedInfo');
  unmarkedInfo.textContent = stats.unmarked > 0
    ? `현재 활동 인원 ${stats.total}명 중 미체크 인원이 ${stats.unmarked}명 있습니다.`
    : `활동 인원 ${stats.total}명 전원 체크가 완료되었습니다.`;

  const autoCheck = document.getElementById('finalizeAutoMarkNoContact');
  autoCheck.checked = !isBreak;
  autoCheck.disabled = isBreak;

  document.getElementById('finalizeModal').classList.remove('hidden');
}

function closeFinalizeModal() {
  document.getElementById('finalizeModal').classList.add('hidden');
}

async function finalizeCurrentSession() {
  const autoMark = document.getElementById('finalizeAutoMarkNoContact').checked;
  closeFinalizeModal();

  const sessionMeta = {
    session_type: state.session.session_type,
    count_in_rate: state.session.count_in_rate,
    event_note: state.session.event_note
  };

  try {
    setLoading(true, '주간 마감 및 보고서 집계 중...');

    const dirtyRecords = getDirtyRecords(getCheckerName());
    if (dirtyRecords.length > 0) {
      await apiSaveAttendance({
        session_id: state.date,
        checked_by: getCheckerName(),
        session_meta: sessionMeta,
        records: dirtyRecords
      });
      markSynced();
    }

    const res = await apiFinalizeSession({
      session_id: state.date,
      checked_by: getCheckerName(),
      auto_mark_no_contact: autoMark,
      session_meta: sessionMeta
    });

    const fresh = await apiBootstrap(state.date);
    applyBootstrapData(fresh);
    renderAll();
    switchTab('report');
    showToast(`마감 완료 (미체크 자동 확정 ${res.auto_marked_count}명 · Weekly_Summary 기록됨)`);
  } catch (err) {
    showToast(err.message);
  } finally {
    setLoading(false);
  }
}

function openResetModal() {
  const logCount = Object.values(state.logsMap).filter((l) => l && l.attendance_status).length;
  const hasSummary = state.weeklySummaries.some((s) => s.session_id === state.date);
  const dirtyCount = state.dirtyIds.size;

  document.getElementById('resetSummaryBox').innerHTML = `
    <strong>대상 날짜: ${esc(state.date)} (${esc(state.session.session_type || '정규')})</strong><br />
    현재 기록: 출석 체크 ${logCount}명 · 주간 마감 보고서 ${hasSummary ? '1건' : '없음'}${dirtyCount > 0 ? ` · 미저장 ${dirtyCount}명` : ''}
  `;
  document.getElementById('resetConfirmLabel').textContent = `${state.date} 기록만 삭제하는 것을 확인했습니다.`;

  const chk = document.getElementById('resetConfirmCheckbox');
  chk.checked = false;
  document.getElementById('btnConfirmReset').disabled = true;

  document.getElementById('resetModal').classList.remove('hidden');
}

function closeResetModal() {
  document.getElementById('resetModal').classList.add('hidden');
}

async function executeResetSession() {
  const targetDate = state.date;
  closeResetModal();

  try {
    setLoading(true, `${targetDate} 기록 초기화 중...`);
    const res = await apiResetSession(targetDate);
    markSynced();
    state.filterStatus = '전체';

    const fresh = await apiBootstrap(targetDate);
    applyBootstrapData(fresh);
    renderAll();
    showToast(
      `${targetDate} 초기화 완료 (로그 ${res.deleted_logs}건 · 보고서 ${res.deleted_summaries}건 삭제)`
    );
  } catch (err) {
    showToast(err.message);
  } finally {
    setLoading(false);
  }
}

function toggleCheckerCustomField(isCustom) {
  const wrap = document.getElementById('checkerCustomWrap');
  const input = document.getElementById('inputCheckerCustom');
  wrap.classList.toggle('hidden', !isCustom);
  input.required = isCustom;
}

function openAuthModal() {
  document.getElementById('inputGasUrl').value = getGasUrl();
  document.getElementById('inputAdminPin').value = getPin();

  // 이전 접속 때 선택한 임원값을 localStorage에서 자동 복원
  const savedChecker = getCheckerName();
  const selectEl = document.getElementById('selectCheckerName');
  const customInput = document.getElementById('inputCheckerCustom');

  if (OFFICER_OPTIONS.includes(savedChecker)) {
    selectEl.value = savedChecker;
    customInput.value = '';
    toggleCheckerCustomField(false);
  } else if (savedChecker && savedChecker !== '임원') {
    selectEl.value = '__custom__';
    customInput.value = savedChecker;
    toggleCheckerCustomField(true);
  } else {
    selectEl.value = OFFICER_OPTIONS[0];
    customInput.value = '';
    toggleCheckerCustomField(false);
  }

  document.getElementById('authModal').classList.remove('hidden');
}

function closeAuthModal() {
  document.getElementById('authModal').classList.add('hidden');
}

function initApp() {
  initTheme();

  document.getElementById('btnToggleTheme').addEventListener('click', () => {
    const next = toggleTheme();
    if (state.report) renderReportView();
    showToast(next === 'dark' ? '다크 모드로 전환되었습니다.' : '라이트 모드로 전환되었습니다.');
  });

  document.querySelector('.tab-bar').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (btn) switchTab(btn.dataset.tab);
  });

  document.getElementById('btnOpenSettings').addEventListener('click', openAuthModal);
  document.getElementById('btnRefresh').addEventListener('click', () => loadDateData(state.date));

  document.getElementById('selectCheckerName').addEventListener('change', (e) => {
    toggleCheckerCustomField(e.target.value === '__custom__');
  });

  document.getElementById('btnCloseAuthModal').addEventListener('click', closeAuthModal);
  document.getElementById('btnTestPing').addEventListener('click', async () => {
    const url = document.getElementById('inputGasUrl').value.trim();
    try {
      setLoading(true, '서버 연결 확인 중...');
      const res = await apiPing(url);
      showToast(`연결 성공 (v${res.version} · ${res.server_time})`);
    } catch (err) {
      showToast(err.message);
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    setGasUrl(document.getElementById('inputGasUrl').value);
    setPin(document.getElementById('inputAdminPin').value);

    const selectVal = document.getElementById('selectCheckerName').value;
    const checkerName = selectVal === '__custom__'
      ? (document.getElementById('inputCheckerCustom').value.trim() || '임원')
      : selectVal;
    setCheckerName(checkerName);

    closeAuthModal();
    await loadDateData(state.date);
  });

  document.getElementById('btnCloseFinalizeModal').addEventListener('click', closeFinalizeModal);
  document.getElementById('btnCancelFinalize').addEventListener('click', closeFinalizeModal);
  document.getElementById('btnConfirmFinalize').addEventListener('click', finalizeCurrentSession);
  document.getElementById('finalizeModal').addEventListener('click', (e) => {
    if (e.target.id === 'finalizeModal') closeFinalizeModal();
  });

  document.getElementById('btnCloseResetModal').addEventListener('click', closeResetModal);
  document.getElementById('btnCancelReset').addEventListener('click', closeResetModal);
  document.getElementById('resetConfirmCheckbox').addEventListener('change', (e) => {
    document.getElementById('btnConfirmReset').disabled = !e.target.checked;
  });
  document.getElementById('btnConfirmReset').addEventListener('click', executeResetSession);
  document.getElementById('resetModal').addEventListener('click', (e) => {
    if (e.target.id === 'resetModal') closeResetModal();
  });

  initCheckView({
    onDateChange: (d) => loadDateData(d),
    onSync: syncAttendance,
    onOpenFinalizeModal: openFinalizeModal,
    onOpenResetModal: openResetModal,
    onOpenGuestModal: openGuestModal,
    onToast: showToast
  });

  initReportView({
    onDateChange: (d) => loadDateData(d),
    onToast: showToast
  });

  initAdminView({
    onDataChanged: renderAll,
    setLoading,
    onToast: showToast
  });

  if (getGasUrl() && getPin()) {
    loadDateData(state.date);
  } else {
    openAuthModal();
  }
}

document.addEventListener('DOMContentLoaded', initApp);