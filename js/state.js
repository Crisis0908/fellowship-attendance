/**
 * 2027 대학부 교제 출석부 전역 상태 · 로컬 임시저장 관리 (v3.0.0)
 */
import {
    CONFIG,
    getDefaultFellowshipDateKst,
    getDefaultLateTimeForDate,
    getQuarter,
    nowKstStr
} from './config.js?v=3.0.0';

const initialDate = getDefaultFellowshipDateKst();

export const state = {
    apiVersion: '',
    date: initialDate,
    session: {
        session_id: initialDate,
        quarter: getQuarter(initialDate),
        session_type: '정규',
        count_in_rate: true,
        event_note: '',
        finalized_at: ''
    },
    members: [],
    reasons: [],
    sessions: [],
    weeklySummaries: [],
    allLogsCompact: [],
    report: null,
    logsMap: {},
    dirtyIds: new Set(),
    activeTab: 'check',
    filterGender: '전체',
    filterStatus: '전체',
    sortMode: 'grade_desc',
    searchQuery: '',
    showInactive: false,
    sessionPanelOpen: false,
    autoLate: true,
    lateTime: getDefaultLateTimeForDate(initialDate),
    trendRange: 8,
    trendTab: 'all',             // v3.0: 'all' | 'brother' | 'sister' | 'mem'
    pngForceLight: true,
    reportSubTab: 'weekly',
    personalPeriodUnit: 'year',
    personalPeriodValue: '2027',
    personalGender: '전체',
    personalSort: 'site_desc',
    personalSearch: '',
    personalShowInactive: false,
    adminSubTab: 'members',
    adminSearch: '',
    adminFilter: '전체',
    adminSortMode: 'grade_desc'
};

function draftKey(date) {
    return `${CONFIG.STORAGE_KEYS.DRAFT_PREFIX}${date}`;
}

export function saveLocalDraft() {
    if (!state.date) return;
    const dirtyPayload = {};
    state.dirtyIds.forEach((id) => {
        if (state.logsMap[id]) dirtyPayload[id] = state.logsMap[id];
    });
    if (Object.keys(dirtyPayload).length === 0) {
        localStorage.removeItem(draftKey(state.date));
        return;
    }
    localStorage.setItem(draftKey(state.date), JSON.stringify({
        saved_at: nowKstStr(),
        records: dirtyPayload
    }));
}

export function loadLocalDraft(date) {
    try {
        const raw = localStorage.getItem(draftKey(date));
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function clearLocalDraft(date) {
    localStorage.removeItem(draftKey(date));
}

export function applyBootstrapData(data) {
    state.apiVersion = data.api_version || '';
    state.date = data.date;
    state.session = data.session;
    state.lateTime = getDefaultLateTimeForDate(data.date);
    state.members = data.members || [];
    state.reasons = data.reasons || [];
    state.sessions = data.sessions || [];
    state.weeklySummaries = data.weekly_summaries || [];
    state.allLogsCompact = Array.isArray(data.all_logs_compact) ? data.all_logs_compact : null;
    state.report = data.report || null;

    state.logsMap = {};
    (data.logs || []).forEach((log) => {
        state.logsMap[log.member_id] = { ...log };
    });
    state.dirtyIds.clear();

    const draft = loadLocalDraft(state.date);
    let restoredCount = 0;
    if (draft && draft.records) {
        Object.entries(draft.records).forEach(([memberId, rec]) => {
            state.logsMap[memberId] = { ...rec };
            state.dirtyIds.add(memberId);
            restoredCount++;
        });
    }
    return restoredCount;
}

export function setMemberLog(memberId, patch, checkedBy = '임원') {
    const prev = state.logsMap[memberId] || {
        log_key: `${state.date}_${memberId}`,
        session_id: state.date,
        member_id: memberId,
        attendance_status: '',
        memorization: false,
        reason_id: '',
        reason_label: '',
        reason_detail: '',
        checked_at: '',
        checked_by: checkedBy
    };

    const next = {
        ...prev,
        ...patch,
        session_id: state.date,
        member_id: memberId,
        checked_at: nowKstStr(),
        checked_by: checkedBy
    };

    if (next.attendance_status === '출석') {
        next.reason_id = '';
        next.reason_label = '';
    }

    state.logsMap[memberId] = next;
    state.dirtyIds.add(memberId);
    saveLocalDraft();
    return next;
}

export function getDirtyRecords(checkedBy) {
    const validStatuses = new Set(['출석', '지각', '공결', '결석']);
    const out = [];
    state.dirtyIds.forEach((memberId) => {
        const rec = state.logsMap[memberId];
        if (rec && validStatuses.has(rec.attendance_status)) {
            out.push({
                member_id: rec.member_id,
                attendance_status: rec.attendance_status,
                memorization: Boolean(rec.memorization),
                reason_id: rec.reason_id || '',
                reason_label: rec.reason_label || '',
                reason_detail: rec.reason_detail || '',
                checked_at: rec.checked_at || nowKstStr(),
                checked_by: rec.checked_by || checkedBy
            });
        }
    });
    return out;
}

export function markSynced() {
    state.dirtyIds.clear();
    clearLocalDraft(state.date);
}

export function getReasonById(reasonId) {
    return state.reasons.find((r) => r.reason_id === reasonId) || null;
}

export function getActiveReasons() {
    return state.reasons.filter((r) => r.active);
}