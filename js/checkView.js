/**
 * 2027 대학부 교제 출석부 TAB 1: 출석체크 · 일정 바 · 사유 모달 (v3.0.0)
 */
import {
    esc,
    getDefaultLateTimeForDate,
    getKoreanWeekday,
    isAfterLateTime,
    matchesKoreanQuery,
    sortMembers
} from './config.js?v=3.0.0';
import { getCheckerName } from './api.js?v=3.0.0';
import { getActiveReasons, getReasonById, setMemberLog, state } from './state.js?v=3.0.0';

let modalMemberId = null;
let selectedReasonId = '';
let callbacks = {};

export function initCheckView(handlers) {
    callbacks = handlers || {};

    document.getElementById('sessionDate')?.addEventListener('change', (e) => {
        if (e.target.value && callbacks.onDateChange) {
            callbacks.onDateChange(e.target.value);
        }
    });

    document.getElementById('btnToggleSessionPanel')?.addEventListener('click', () => {
        state.sessionPanelOpen = !state.sessionPanelOpen;
        renderSessionBar();
    });

    document.getElementById('btnResetDate')?.addEventListener('click', () => {
        if (callbacks.onOpenResetModal) callbacks.onOpenResetModal();
    });

    const sessionTypeEl = document.getElementById('sessionType');
    const countInRateEl = document.getElementById('sessionCountInRate');
    const sessionNoteEl = document.getElementById('sessionNote');

    sessionTypeEl?.addEventListener('change', () => {
        state.session.session_type = sessionTypeEl.value;
        state.session.count_in_rate = sessionTypeEl.value === '정규';
        if (countInRateEl) countInRateEl.checked = state.session.count_in_rate;
        renderSessionBar();
    });

    countInRateEl?.addEventListener('change', () => {
        state.session.count_in_rate = countInRateEl.checked;
        renderSessionBar();
    });

    sessionNoteEl?.addEventListener('input', () => {
        state.session.event_note = sessionNoteEl.value;
        renderSessionBar();
    });

    const autoLateEl = document.getElementById('autoLateToggle');
    const lateTimeEl = document.getElementById('lateTimeInput');
    autoLateEl?.addEventListener('change', () => {
        state.autoLate = autoLateEl.checked;
        renderSessionBar();
    });
    lateTimeEl?.addEventListener('change', () => {
        state.lateTime = lateTimeEl.value || getDefaultLateTimeForDate(state.date);
        renderSessionBar();
    });

    document.getElementById('liveStatsStrip')?.addEventListener('click', (e) => {
        const pill = e.target.closest('.stat-pill');
        if (!pill) return;
        const target = pill.dataset.statusFilter;
        state.filterStatus = state.filterStatus === target ? '전체' : target;
        renderCheckView();
    });

    document.getElementById('btnClearStatusFilter')?.addEventListener('click', () => {
        state.filterStatus = '전체';
        renderCheckView();
    });

    document.getElementById('genderFilterGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.filterGender = btn.dataset.gender;
        document.querySelectorAll('#genderFilterGroup .seg-btn').forEach((b) => {
            b.classList.toggle('active', b === btn);
        });
        renderMemberCards();
    });

    document.getElementById('sortOrderGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.sortMode = btn.dataset.sort;
        document.querySelectorAll('#sortOrderGroup .seg-btn').forEach((b) => {
            b.classList.toggle('active', b === btn);
        });
        renderMemberCards();
    });

    document.getElementById('memberSearchInput')?.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderMemberCards();
    });

    document.getElementById('showInactiveToggle')?.addEventListener('change', (e) => {
        state.showInactive = e.target.checked;
        renderMemberCards();
    });

    document.getElementById('btnAddGuest')?.addEventListener('click', () => {
        if (callbacks.onOpenGuestModal) callbacks.onOpenGuestModal();
    });

    document.getElementById('memberCardList')?.addEventListener('click', (e) => {
        const card = e.target.closest('.member-card');
        if (!card) return;
        const memberId = card.dataset.memberId;
        const checker = getCheckerName();

        const memBtn = e.target.closest('.btn-mem');
        if (memBtn) {
            const current = state.logsMap[memberId];
            const nextMem = !(current && current.memorization);
            const patch = { memorization: nextMem };
            if (!current || !current.attendance_status) {
                patch.attendance_status = (state.autoLate && isAfterLateTime(state.lateTime)) ? '지각' : '출석';
            }
            setMemberLog(memberId, patch, checker);
            renderCheckView();
            return;
        }

        const stBtn = e.target.closest('.st-btn');
        if (stBtn) {
            const targetStatus = stBtn.dataset.status;
            if (targetStatus === '출석' && state.autoLate && isAfterLateTime(state.lateTime)) {
                const curStatus = state.logsMap[memberId]?.attendance_status;
                const resolved = curStatus === '지각' ? '출석' : '지각';
                setMemberLog(memberId, { attendance_status: resolved }, checker);
                if (resolved === '지각' && callbacks.onToast) {
                    callbacks.onToast(`기준 시각(${state.lateTime}) 이후라 지각 처리됨 (다시 누르면 정시 전환)`);
                }
                renderCheckView();
                return;
            }

            setMemberLog(memberId, { attendance_status: targetStatus }, checker);
            renderCheckView();

            if (targetStatus === '공결' || targetStatus === '결석') {
                openReasonModal(memberId);
            }
            return;
        }

        const reasonBtn = e.target.closest('.reason-bar-btn');
        if (reasonBtn) {
            openReasonModal(memberId);
        }
    });

    document.getElementById('btnSaveAttendance')?.addEventListener('click', () => {
        if (callbacks.onSync) callbacks.onSync();
    });

    document.getElementById('btnFinalizeSession')?.addEventListener('click', () => {
        if (callbacks.onOpenFinalizeModal) callbacks.onOpenFinalizeModal();
    });

    document.getElementById('btnCloseReasonModal')?.addEventListener('click', closeReasonModal);
    document.getElementById('reasonModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'reasonModal') closeReasonModal();
    });

    document.getElementById('reasonChipGrid')?.addEventListener('click', (e) => {
        const chip = e.target.closest('.reason-chip');
        if (!chip) return;
        const rid = chip.dataset.reasonId || '';
        selectedReasonId = selectedReasonId === rid ? '' : rid;
        document.querySelectorAll('#reasonChipGrid .reason-chip').forEach((c) => {
            c.classList.toggle('selected', c.dataset.reasonId === selectedReasonId);
        });
    });

    document.getElementById('btnClearReason')?.addEventListener('click', () => {
        if (!modalMemberId) return;
        setMemberLog(modalMemberId, {
            reason_id: '',
            reason_label: '',
            reason_detail: ''
        }, getCheckerName());
        closeReasonModal();
        renderCheckView();
    });

    document.getElementById('btnApplyReason')?.addEventListener('click', () => {
        if (!modalMemberId) return;
        const reasonObj = selectedReasonId ? getReasonById(selectedReasonId) : null;
        const detail = (document.getElementById('reasonDetailInput')?.value || '').trim();
        const currentStatus = state.logsMap[modalMemberId]?.attendance_status;

        let nextStatus = currentStatus;
        if (reasonObj) {
            nextStatus = reasonObj.excused_default ? '공결' : (currentStatus === '지각' ? '지각' : '결석');
        } else if (!nextStatus) {
            nextStatus = '결석';
        }

        setMemberLog(modalMemberId, {
            attendance_status: nextStatus,
            reason_id: reasonObj ? reasonObj.reason_id : '',
            reason_label: reasonObj ? reasonObj.label : '',
            reason_detail: detail
        }, getCheckerName());

        closeReasonModal();
        renderCheckView();
    });
}

export function renderCheckView() {
    document.querySelectorAll('#sortOrderGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.sort === state.sortMode);
    });
    renderSessionBar();
    renderLiveStats();
    renderMemberCards();
    renderDirtyBadge();
}

function renderSessionBar() {
    const dateEl = document.getElementById('sessionDate');
    const typeEl = document.getElementById('sessionType');
    const rateEl = document.getElementById('sessionCountInRate');
    const noteEl = document.getElementById('sessionNote');
    const autoLateEl = document.getElementById('autoLateToggle');
    const lateTimeEl = document.getElementById('lateTimeInput');

    if (dateEl) dateEl.value = state.date;
    if (typeEl) typeEl.value = state.session.session_type || '정규';
    if (rateEl) rateEl.checked = Boolean(state.session.count_in_rate);
    if (noteEl) noteEl.value = state.session.event_note || '';
    if (autoLateEl) autoLateEl.checked = state.autoLate;
    if (lateTimeEl) lateTimeEl.value = state.lateTime;

    const drawer = document.getElementById('sessionDetailDrawer');
    const toggleBtn = document.getElementById('btnToggleSessionPanel');
    if (drawer) drawer.classList.toggle('hidden', !state.sessionPanelOpen);
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', String(state.sessionPanelOpen));
        toggleBtn.textContent = state.sessionPanelOpen ? '일정 설정 ▴' : '일정 설정 ▾';
    }

    const metaEl = document.getElementById('sessionSummaryMeta');
    if (!metaEl) return;

    const weekday = getKoreanWeekday(state.date);
    const pills = [];
    if (weekday) {
        pills.push(`<span class="tag tag-bro">${esc(weekday)}요일</span>`);
    }
    pills.push(`<span class="tag ${state.session.session_type === '정규' ? 'tag-ok' : 'tag-sub'}">${esc(state.session.session_type || '정규')}</span>`);
    pills.push(`<span class="tag">${state.session.count_in_rate ? '출석률 반영' : '출석률 제외'}</span>`);
    if (state.autoLate) {
        pills.push(`<span class="tag">자동지각 ${esc(state.lateTime)}</span>`);
    }
    if (state.session.event_note) {
        pills.push(`<span class="tag tag-sub">${esc(state.session.event_note)}</span>`);
    }
    metaEl.innerHTML = pills.join('');
}

export function getLiveRegularStats() {
    const regularActive = state.members.filter((m) => m.active && m.group_status === '활동');
    const stats = {
        total: regularActive.length,
        onTime: 0,
        late: 0,
        excused: 0,
        absent: 0,
        mem: 0,
        unmarked: 0
    };

    regularActive.forEach((m) => {
        const log = state.logsMap[m.member_id];
        if (!log || !log.attendance_status) {
            stats.unmarked++;
            return;
        }
        if (log.attendance_status === '출석') stats.onTime++;
        else if (log.attendance_status === '지각') stats.late++;
        else if (log.attendance_status === '공결') stats.excused++;
        else if (log.attendance_status === '결석') stats.absent++;
        if (log.memorization) stats.mem++;
    });
    return stats;
}

function renderLiveStats() {
    const stats = getLiveRegularStats();
    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };
    setTxt('cntOnTime', stats.onTime);
    setTxt('cntLate', stats.late);
    setTxt('cntExcused', stats.excused);
    setTxt('cntAbsent', stats.absent);
    setTxt('cntMem', stats.mem);
    setTxt('cntUnmarked', stats.unmarked);

    document.querySelectorAll('#liveStatsStrip .stat-pill').forEach((pill) => {
        pill.classList.toggle('active-filter', pill.dataset.statusFilter === state.filterStatus);
    });

    const bar = document.getElementById('activeFilterBar');
    if (!bar) return;

    if (state.filterStatus !== '전체') {
        const labelMap = {
            출석: '정시 출석 인원만 보는 중',
            지각: '지각 인원만 보는 중',
            공결: '공결 인원만 보는 중',
            결석: '결석 인원만 보는 중',
            암송: '암송 완료 인원만 보는 중',
            미체크: '아직 체크하지 않은 인원만 보는 중'
        };
        setTxt('activeFilterLabel', labelMap[state.filterStatus] || '');
        bar.classList.remove('hidden');
    } else {
        bar.classList.add('hidden');
    }
}

function renderCardHtml(m) {
    const log = state.logsMap[m.member_id] || {};
    const st = log.attendance_status || '';
    const isDirty = state.dirtyIds.has(m.member_id);
    const reasonObj = log.reason_id ? getReasonById(log.reason_id) : null;
    const reasonText = [log.reason_label, log.reason_detail].filter(Boolean).join(' · ');
    const statuses = ['출석', '지각', '공결', '결석'];

    const buttonsHtml = statuses.map((s) => `
    <button type="button" class="st-btn ${st === s ? `active-${s}` : ''}" data-status="${s}">${s}</button>
  `).join('');

    return `
    <article class="member-card ${st ? `status-${st}` : ''} ${isDirty ? 'is-dirty' : ''}" data-member-id="${esc(m.member_id)}">
      <div class="member-head">
        <div class="member-meta">
          <span class="member-name">${esc(m.name)}</span>
          <span class="tag ${m.gender === '형제' ? 'tag-bro' : 'tag-sis'}">${esc(m.gender)}</span>
          ${m.grade ? `<span class="tag">${esc(m.grade)}</span>` : ''}
          ${m.group_status !== '활동' ? `<span class="tag tag-sub">${esc(m.group_status)}</span>` : ''}
          ${!m.active ? '<span class="tag">비활성</span>' : ''}
        </div>
        <button type="button" class="btn-mem ${log.memorization ? 'active' : ''}">
          암송 ${log.memorization ? 'O' : 'X'}
        </button>
      </div>

      <div class="status-btn-row">${buttonsHtml}</div>

      <button type="button" class="reason-bar-btn ${reasonText ? 'has-reason' : ''}">
        <span class="reason-bar-left">
          ${reasonText
            ? `<span class="reason-dot" style="background:${esc(reasonObj?.color_hex || '#64748b')}"></span><span>${esc(reasonText)}</span>`
            : '<span>+ 사유 · 세부 메모 입력</span>'}
        </span>
        <span class="reason-bar-edit">${reasonText ? '수정' : '선택'}</span>
      </button>
    </article>
  `;
}

function renderMemberCards() {
    const container = document.getElementById('memberCardList');
    if (!container) return;

    const list = state.members.filter((m) => {
        const log = state.logsMap[m.member_id] || {};
        if (!state.showInactive && (!m.active || m.group_status !== '활동')) {
            if (!log.attendance_status) return false;
        }
        if (state.filterGender !== '전체' && m.gender !== state.filterGender) return false;
        if (!matchesKoreanQuery(m.name, state.searchQuery)) return false;

        if (state.filterStatus !== '전체') {
            if (state.filterStatus === '미체크' && log.attendance_status) return false;
            if (state.filterStatus === '암송' && !log.memorization) return false;
            if (['출석', '지각', '공결', '결석'].includes(state.filterStatus) && log.attendance_status !== state.filterStatus) {
                return false;
            }
        }
        return true;
    });

    if (list.length === 0) {
        container.innerHTML = '<div class="card muted">조건에 맞는 인원이 없습니다. 상단 필터나 검색어를 확인해 주세요.</div>';
        return;
    }

    if (state.filterGender === '전체') {
        const brothers = sortMembers(list.filter((m) => m.gender === '형제'), state.sortMode);
        const sisters = sortMembers(list.filter((m) => m.gender === '자매'), state.sortMode);
        const blocks = [];

        if (brothers.length > 0) {
            blocks.push(`
        <div>
          <h3 class="group-section-title">형제 (${brothers.length}명)</h3>
          <div class="member-grid">${brothers.map(renderCardHtml).join('')}</div>
        </div>
      `);
        }
        if (sisters.length > 0) {
            blocks.push(`
        <div>
          <h3 class="group-section-title">자매 (${sisters.length}명)</h3>
          <div class="member-grid">${sisters.map(renderCardHtml).join('')}</div>
        </div>
      `);
        }
        container.innerHTML = blocks.join('');
        return;
    }

    const sorted = sortMembers(list, state.sortMode);
    container.innerHTML = `<div class="member-grid">${sorted.map(renderCardHtml).join('')}</div>`;
}

function renderDirtyBadge() {
    const badge = document.getElementById('dirtyBadge');
    if (!badge) return;
    const count = state.dirtyIds.size;
    if (count > 0) {
        badge.textContent = `미저장 ${count}명`;
        badge.className = 'badge badge-warn';
    } else if (state.session.finalized_at) {
        badge.textContent = `마감 완료 (${state.session.finalized_at.slice(11, 16)})`;
        badge.className = 'badge badge-ok';
    } else {
        badge.textContent = '동기화됨';
        badge.className = 'badge badge-muted';
    }
}

function openReasonModal(memberId) {
    modalMemberId = memberId;
    const member = state.members.find((m) => m.member_id === memberId);
    const log = state.logsMap[memberId] || {};
    selectedReasonId = log.reason_id || '';

    const titleEl = document.getElementById('reasonModalTitle');
    const detailEl = document.getElementById('reasonDetailInput');
    const chipGrid = document.getElementById('reasonChipGrid');

    if (titleEl) titleEl.textContent = `${member ? member.name : ''} 사유·메모 선택`;
    if (detailEl) detailEl.value = log.reason_detail || '';
    if (chipGrid) {
        chipGrid.innerHTML = getActiveReasons().map((r) => `
      <button
        type="button"
        class="reason-chip ${r.excused_default ? 'is-excused' : ''} ${r.reason_id === selectedReasonId ? 'selected' : ''}"
        data-reason-id="${esc(r.reason_id)}"
      >
        <span class="reason-dot" style="background:${esc(r.color_hex)}"></span>
        <span>${esc(r.label)}${r.excused_default ? ' (공결)' : ''}</span>
      </button>
    `).join('');
    }

    const modal = document.getElementById('reasonModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeReasonModal() {
    modalMemberId = null;
    const modal = document.getElementById('reasonModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}