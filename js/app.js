/**
 * 2027 대학부 교제 출석부 메인 진입점 · 인증 · 마감/초기화 · 이탈 방지 (v3.0.0)
 */
import { OFFICER_OPTIONS, esc, getKoreanWeekday, initTheme, toggleTheme } from './config.js?v=3.0.0';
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
} from './api.js?v=3.0.0';
import { applyBootstrapData, getDirtyRecords, markSynced, state } from './state.js?v=3.0.0';
import { getLiveRegularStats, initCheckView, renderCheckView } from './checkView.js?v=3.0.0';
import { initReportView, renderReportView } from './reportView.js?v=3.1.0';
import { initAdminView, openGuestModal, renderAdminView } from './adminView.js?v=3.0.0';

let toastTimer = null;
let isConnected = false;
let isAuthSubmitting = false;

function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

function setLoading(isLoading, text = '구글 시트 동기화 중...') {
    const el = document.getElementById('loadingOverlay');
    const txt = document.getElementById('loadingText');
    if (txt) txt.textContent = text;
    if (el) el.classList.toggle('hidden', !isLoading);
}

function setHeaderBadge(connected, label) {
    isConnected = connected;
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

function ensureV30StateFields(data) {
    state.apiVersion = data.api_version || '';
    state.allLogsCompact = Array.isArray(data.all_logs_compact) ? data.all_logs_compact : null;
    if (!state.trendTab) state.trendTab = 'all';
    if (!state.reportSubTab) state.reportSubTab = 'weekly';
    if (!state.personalPeriodUnit) state.personalPeriodUnit = 'year';
    if (!state.personalPeriodValue) state.personalPeriodValue = '2027';
    if (!state.personalGender) state.personalGender = '전체';
    if (!state.personalSort) state.personalSort = 'site_desc';
    if (state.personalSearch === undefined) state.personalSearch = '';
    if (state.personalShowInactive === undefined) state.personalShowInactive = false;
}

async function loadDateData(targetDate, opts = {}) {
    let data;
    try {
        setLoading(true, `${targetDate} 출석부 불러오는 중...`);
        data = await apiBootstrap(targetDate);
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
        setLoading(false);
        return false;
    }

    if (opts.pinToCommit) {
        setPin(opts.pinToCommit.pin, opts.pinToCommit.remember);
    }
    closeAuthModal();
    setHeaderBadge(true, `${getCheckerName()} 연결됨`);

    try {
        const restored = applyBootstrapData(data);
        ensureV30StateFields(data);
        renderAll();
        if (restored > 0) {
            showToast(`미저장 로컬 기록 ${restored}명을 복원했습니다. [변경분 저장]을 눌러주세요.`);
        } else if (opts.showWelcome) {
            showToast(`${getCheckerName()}님 환영합니다!`);
        }
    } catch (renderErr) {
        console.error('renderAll error:', renderErr);
        showToast(`화면 표시 중 오류가 발생했습니다: ${renderErr.message}`);
    } finally {
        setLoading(false);
    }

    return true;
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
            // finalized_at 미전달 -> 서버(Code.gs v3.0)가 기존 마감 시각 보존
            await apiSaveSession({ session_id: state.date, ...sessionMeta });
        }
        const fresh = await apiBootstrap(state.date);
        applyBootstrapData(fresh);
        ensureV30StateFields(fresh);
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
    const wd = getKoreanWeekday(state.date);
    const dayPart = wd ? ` (${wd})` : '';

    const summaryEl = document.getElementById('finalizeSummaryText');
    if (summaryEl) {
        summaryEl.innerHTML = `
      <strong>${esc(state.date)}${esc(dayPart)} · ${esc(state.session.session_type)}</strong><br />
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

    const modal = document.getElementById('finalizeModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeFinalizeModal() {
    const modal = document.getElementById('finalizeModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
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
        ensureV30StateFields(fresh);
        state.reportSubTab = 'weekly';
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
    const wd = getKoreanWeekday(state.date);
    const dayPart = wd ? ` (${wd})` : '';

    const summaryBox = document.getElementById('resetSummaryBox');
    if (summaryBox) {
        summaryBox.innerHTML = `
      <strong>대상 날짜: ${esc(state.date)}${esc(dayPart)} · ${esc(state.session.session_type || '정규')}</strong><br />
      현재 기록: 출석 체크 ${logCount}명 · 주간 마감 보고서 ${hasSummary ? '1건' : '없음'}${dirtyCount > 0 ? ` · 미저장 ${dirtyCount}명` : ''}
    `;
    }

    const labelEl = document.getElementById('resetConfirmLabel');
    if (labelEl) {
        labelEl.textContent = `${state.date}${dayPart} 기록만 삭제하는 것을 확인했습니다.`;
    }

    const chk = document.getElementById('resetConfirmCheckbox');
    if (chk) chk.checked = false;

    const confirmBtn = document.getElementById('btnConfirmReset');
    if (confirmBtn) confirmBtn.disabled = true;

    const modal = document.getElementById('resetModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeResetModal() {
    const modal = document.getElementById('resetModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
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
        ensureV30StateFields(fresh);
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
    const pinVisBtn = document.getElementById('btnTogglePinVis');
    const rememberChk = document.getElementById('chkRememberPin');
    const advDetails = document.getElementById('advancedServerDetails');

    const currentUrl = getGasUrl();
    if (urlInput) urlInput.value = currentUrl;
    if (pinInput) {
        pinInput.value = getPin();
        pinInput.type = 'password';
    }
    if (pinVisBtn) pinVisBtn.textContent = '보기';
    if (rememberChk) rememberChk.checked = getRememberPin();
    // URL이 이미 내장/저장되어 있으면 고급 설정을 접어 임원 오조작 방지
    if (advDetails) advDetails.open = !currentUrl;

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
        legacyInput.value = savedChecker;
    }

    const modal = document.getElementById('authModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeAuthModal() {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
    }
    const modal = document.getElementById('authModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

function initApp() {
    initTheme();

    // 미저장 변경사항이 있을 때 브라우저 닫기·새로고침 경고
    window.addEventListener('beforeunload', (e) => {
        if (state.dirtyIds.size > 0) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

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

    document.getElementById('btnTogglePinVis')?.addEventListener('click', () => {
        const pinInput = document.getElementById('inputAdminPin');
        const btn = document.getElementById('btnTogglePinVis');
        if (!pinInput || !btn) return;
        const nextType = pinInput.type === 'password' ? 'text' : 'password';
        pinInput.type = nextType;
        btn.textContent = nextType === 'text' ? '숨김' : '보기';
    });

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
    document.getElementById('authModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'authModal' && isConnected) closeAuthModal();
    });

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
        if (isAuthSubmitting) return;

        const urlInput = document.getElementById('inputGasUrl');
        const advDetails = document.getElementById('advancedServerDetails');
        const urlVal = (urlInput?.value || getGasUrl() || '').trim();
        if (!urlVal) {
            if (advDetails) advDetails.open = true;
            urlInput?.focus();
            showToast('Apps Script 웹 앱 URL(/exec)을 입력해 주세요.');
            return;
        }

        isAuthSubmitting = true;
        const submitBtn = document.getElementById('btnAuthSubmit');
        if (submitBtn) submitBtn.disabled = true;

        try {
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
            setPin(pinVal, false);

            const ok = await loadDateData(state.date, {
                skipOpenModalOnFail: true,
                pinToCommit: { pin: pinVal, remember: rememberVal }
            });

            if (ok) {
                closeAuthModal();
                showToast(
                    rememberVal
                        ? `${checkerName}님 환영합니다! (이 기기에 PIN 유지됨)`
                        : `${checkerName}님 환영합니다! (현재 세션만 유지)`
                );
            } else {
                const pinInput = document.getElementById('inputAdminPin');
                if (pinInput) {
                    pinInput.value = '';
                    pinInput.focus();
                }
            }
        } finally {
            isAuthSubmitting = false;
            if (submitBtn) submitBtn.disabled = false;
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
        loadDateData(state.date, { showWelcome: true });
    } else {
        openAuthModal();
    }
}

document.addEventListener('DOMContentLoaded', initApp);