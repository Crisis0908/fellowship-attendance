import { OFFICER_OPTIONS, esc, initTheme, toggleTheme } from './config.js';
import {
  apiBootstrap,
  apiFinalizeSession,
  apiPing,
  apiResetSession,
  apiSaveAttendance,
  apiSaveSession,
  clearPin,
  getCheckerName,
  getGasUrl,
  getPin,
  getRememberPin,
  setCheckerName,
  setGasUrl,
  setPin
} from './api.js?v=2.4.2';
import { applyBootstrapData, getDirtyRecords, markSynced, state } from './state.js';
import { getLiveRegularStats, initCheckView, renderCheckView } from './checkView.js?v=2.4.2';
import { initReportView, renderReportView } from './reportView.js';
import { initAdminView, openGuestModal, renderAdminView } from './adminView.js?v=2.4.2';

let toastTimer = null;

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function setLoading(isLoading, text = '구글 시트 동기화 중...') {
  const el = document.getElementById('loadingOverlay');
  const txt = document.getElementById('loadingText');
  if (txt) txt.textContent = text;
  if (el) el.classList.toggle('hidden', !isLoading);
}

function setHeaderBadge(connected, label) {
  const el = document.getElementById('headerStatusBadge');
  if (!el) return;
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

async function loadDateData(targetDate, opts = {}) {
  try {
    setLoading(true, `${targetDate} 출석부 불러오는 중...`);
    const data = await apiBootstrap(targetDate);
    const restored = applyBootstrapData(data);
    setHeaderBadge(true, `${getCheckerName()} 연결됨`);
    renderAll();
    if (restored > 0) {
      showToast(`미저장 로컬 기록 ${restored}명을 복원했습니다. [변경분 저장]을 눌러주세요.`);
    }
    return true;
  } catch (err) {
    const errMsg = String(err?.message || '연결에 실패했습니다.');
    if (errMsg.includes('PIN')) {
      clearPin();
    }
    setHeaderBadge(false, '연결 필요');
    showToast(errMsg);
    if (!opts.skipOpenModalOnFail) {
      openAuthModal();
    }
    return false;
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

  const summaryEl = document.getElementById('finalizeSummaryText');
  if (summaryEl) {
    summaryEl.innerHTML = `
      <strong>${esc(state.date)} (${esc(state.session.session_type)})</strong><br />
      정시 ${stats.onTime}명 · 지각 ${stats.late}명 · 공결 ${stats.excused}명 · 결석 ${stats.absent}명 · 암송 ${stats.mem}명
    `;
  }

  const unmarkedInfo = document.getElementById('finalizeUnmarkedInfo');
  if (unmarkedInfo) {
    unmarkedInfo.textContent = stats.unmarked > 0
      ? `현재 활동 인원 ${stats.total}명 중 미체크 인원이 ${stats.unmarked}명 있습니다.`
      : `활동 인원 ${stats.total}명 전원 체크가 완료되었습니다.`;
  }

  const autoCheck = document.getElementById('finalizeAutoMarkNoContact');
  if (autoCheck) {
    autoCheck.checked = !isBreak;
    autoCheck.disabled = isBreak;
  }

  document.getElementById('finalizeModal')?.classList.remove('hidden');
}

function closeFinalizeModal() {
  document.getElementById('finalizeModal')?.classList.add('hidden');
}

async function finalizeCurrentSession() {
  const autoMark = document.getElementById('finalizeAutoMarkNoContact')?.checked ?? true;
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

  const summaryBox = document.getElementById('resetSummaryBox');
  if (summaryBox) {
    summaryBox.innerHTML = `
      <strong>대상 날짜: ${esc(state.date)} (${esc(state.session.session_type || '정규')})</strong><br />
      현재 기록: 출석 체크 ${logCount}명 · 주간 마감 보고서 ${hasSummary ? '1건' : '없음'}${dirtyCount > 0 ? ` · 미저장 ${dirtyCount}명` : ''}
    `;
  }

  const labelEl = document.getElementById('resetConfirmLabel');
  if (labelEl) {
    labelEl.textContent = `${state.date} 기록만 삭제하는 것을 확인했습니다.`;
  }

  const chk = document.getElementById('resetConfirmCheckbox');
  if (chk) chk.checked = false;

  const confirmBtn = document.getElementById('btnConfirmReset');
  if (confirmBtn) confirmBtn.disabled = true;

  document.getElementById('resetModal')?.classList.remove('hidden');
}

function closeResetModal() {
  document.getElementById('resetModal')?.classList.add('hidden');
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
  if (wrap) wrap.classList.toggle('hidden', !isCustom);
  if (input) input.required = isCustom;
}

function openAuthModal() {
  const urlInput = document.getElementById('inputGasUrl');
  const pinInput = document.getElementById('inputAdminPin');
  const rememberChk = document.getElementById('chkRememberPin');

  if (urlInput) urlInput.value = getGasUrl();
  if (pinInput) pinInput.value = getPin();
  if (rememberChk) rememberChk.checked = getRememberPin();

  const savedChecker = getCheckerName();
  const selectEl = document.getElementById('selectCheckerName');
  const customInput = document.getElementById('inputCheckerCustom');
  const legacyInput = document.getElementById('inputCheckerName');

  if (selectEl) {
    if (OFFICER_OPTIONS.includes(savedChecker)) {
      selectEl.value = savedChecker;
      if (customInput) customInput.value = '';
      toggleCheckerCustomField(false);
    } else if (savedChecker && savedChecker !== '임원') {
      selectEl.value = '__custom__';
      if (customInput) customInput.value = savedChecker;
      toggleCheckerCustomField(true);
    } else {
      selectEl.value = OFFICER_OPTIONS[0];
      if (customInput) customInput.value = '';
      toggleCheckerCustomField(false);
    }
  } else if (legacyInput) {
    // 구버전 HTML 캐시 상태에서도 PIN 모달이 멈추지 않도록 폴백
    legacyInput.value = savedChecker;
  }

  document.getElementById('authModal')?.classList.remove('hidden');
}

function closeAuthModal() {
  document.getElementById('authModal')?.classList.add('hidden');
}

function initApp() {
  initTheme();

  document.getElementById('btnToggleTheme')?.addEventListener('click', () => {
    const next = toggleTheme();
    if (state.report) renderReportView();
    showToast(next === 'dark' ? '다크 모드로 전환되었습니다.' : '라이트 모드로 전환되었습니다.');
  });

  document.querySelector('.tab-bar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (btn) switchTab(btn.dataset.tab);
  });

  document.getElementById('btnOpenSettings')?.addEventListener('click', openAuthModal);
  document.getElementById('btnRefresh')?.addEventListener('click', () => loadDateData(state.date));

  document.getElementById('selectCheckerName')?.addEventListener('change', (e) => {
    toggleCheckerCustomField(e.target.value === '__custom__');
  });

  document.getElementById('btnClearSavedPin')?.addEventListener('click', () => {
    clearPin();
    const pinInput = document.getElementById('inputAdminPin');
    if (pinInput) pinInput.value = '';
    setHeaderBadge(false, '연결 필요');
    showToast('이 기기에 저장된 PIN이 삭제되었습니다.');
  });

  document.getElementById('btnCloseAuthModal')?.addEventListener('click', closeAuthModal);
  document.getElementById('btnTestPing')?.addEventListener('click', async () => {
    const url = (document.getElementById('inputGasUrl')?.value || '').trim();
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

  document.getElementById('authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const urlVal = document.getElementById('inputGasUrl')?.value || '';
    const pinVal = (document.getElementById('inputAdminPin')?.value || '').trim();
    const rememberVal = document.getElementById('chkRememberPin')?.checked ?? true;

    const selectEl = document.getElementById('selectCheckerName');
    const customInput = document.getElementById('inputCheckerCustom');
    const legacyInput = document.getElementById('inputCheckerName');

    let checkerName = '임원';
    if (selectEl) {
      checkerName = selectEl.value === '__custom__'
        ? ((customInput?.value || '').trim() || '임원')
        : selectEl.value;
    } else if (legacyInput) {
      checkerName = legacyInput.value.trim() || '임원';
    }

    setGasUrl(urlVal);
    setCheckerName(checkerName);
    // 우선 현재 세션에만 임시 반영해 서버 PIN 검증 수행
    setPin(pinVal, false);

    const ok = await loadDateData(state.date, { skipOpenModalOnFail: true });
    if (오케이) {
      // 서버 인증을 통과한 올바른 PIN만 localStorage 유지 옵션에 따라 최종 저장
      setPin(pinVal, rememberVal);
      closeAuthModal();
      showToast(
        rememberVal
          ? `${checkerName} 연결 완료 (이 기기에 PIN 유지됨)`
          : `${checkerName} 연결 완료 (현재 세션만 유지)`
      );
    } else {
      const pinInput = document.getElementById('inputAdminPin');
      if (pinInput) {
        pinInput.value = '';
        pinInput.focus();
      }
    }
  });

  document.getElementById('btnCloseFinalizeModal')?.addEventListener('click', closeFinalizeModal);
  document.getElementById('btnCancelFinalize')?.addEventListener('click', closeFinalizeModal);
  document.getElementById('btnConfirmFinalize')?.addEventListener('click', finalizeCurrentSession);
  document.getElementById('finalizeModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'finalizeModal') closeFinalizeModal();
  });

  document.getElementById('btnCloseResetModal')?.addEventListener('click', closeResetModal);
  document.getElementById('btnCancelReset')?.addEventListener('click', closeResetModal);
  document.getElementById('resetConfirmCheckbox')?.addEventListener('change', (e) => {
    const btn = document.getElementById('btnConfirmReset');
    if (btn) btn.disabled = !e.target.checked;
  });
  document.getElementById('btnConfirmReset')?.addEventListener('click', executeResetSession);
  document.getElementById('resetModal')?.addEventListener('click', (e) => {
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
