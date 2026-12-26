/**
 * 2027 대학부 교제 출석부 TAB 3: 명단 · 사유 관리 (v3.0.0)
 */
import { esc, matchesKoreanQuery, sortMembers } from './config.js?v=3.0.0';
import { apiUpsertMember, apiUpsertReason } from './api.js?v=3.0.0';
import { state } from './state.js?v=3.0.0';

let callbacks = {};

export function initAdminView(handlers) {
    callbacks = handlers || {};

    document.getElementById('adminSubTabBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.subtab-btn');
        if (!btn) return;
        state.adminSubTab = btn.dataset.subtab;
        renderAdminView();
    });

    document.getElementById('adminMemberFilter')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.adminFilter = btn.dataset.filter;
        document.querySelectorAll('#adminMemberFilter .seg-btn').forEach((b) => {
            b.classList.toggle('active', b === btn);
        });
        renderAdminMembersTable();
    });

    document.getElementById('adminSortOrderGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.adminSortMode = btn.dataset.sort;
        document.querySelectorAll('#adminSortOrderGroup .seg-btn').forEach((b) => {
            b.classList.toggle('active', b === btn);
        });
        renderAdminMembersTable();
    });

    document.getElementById('adminMemberSearch')?.addEventListener('input', (e) => {
        state.adminSearch = e.target.value;
        renderAdminMembersTable();
    });

    document.getElementById('btnNewMember')?.addEventListener('click', () => openMemberModal(null, false));
    document.getElementById('btnCloseMemberModal')?.addEventListener('click', closeMemberModal);
    document.getElementById('btnCancelMember')?.addEventListener('click', closeMemberModal);
    document.getElementById('memberModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'memberModal') closeMemberModal();
    });

    document.getElementById('adminMembersBody')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.btn-edit-member');
        if (editBtn) {
            const m = state.members.find((x) => x.member_id === editBtn.dataset.id);
            if (m) openMemberModal(m, false);
            return;
        }

        const toggleBtn = e.target.closest('.btn-toggle-member');
        if (toggleBtn) {
            const m = state.members.find((x) => x.member_id === toggleBtn.dataset.id);
            if (!m) return;
            await saveMemberPayload({ ...m, active: !m.active });
        }
    });

    document.getElementById('memberForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            member_id: (document.getElementById('mfMemberId')?.value || '').trim(),
            name: (document.getElementById('mfName')?.value || '').trim(),
            gender: document.getElementById('mfGender')?.value || '형제',
            grade: (document.getElementById('mfGrade')?.value || '').trim(),
            group_status: document.getElementById('mfGroupStatus')?.value || '활동',
            sort_order: (document.getElementById('mfSortOrder')?.value || '').trim(),
            active: document.getElementById('mfActive')?.checked ?? true
        };
        const ok = await saveMemberPayload(payload);
        if (ok) closeMemberModal();
    });

    document.getElementById('btnNewReason')?.addEventListener('click', () => openEditReasonModal(null));
    document.getElementById('btnCloseEditReasonModal')?.addEventListener('click', closeEditReasonModal);
    document.getElementById('btnCancelEditReason')?.addEventListener('click', closeEditReasonModal);
    document.getElementById('editReasonModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'editReasonModal') closeEditReasonModal();
    });

    document.getElementById('adminReasonsBody')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.btn-edit-reason');
        if (editBtn) {
            const r = state.reasons.find((x) => x.reason_id === editBtn.dataset.id);
            if (r) openEditReasonModal(r);
            return;
        }

        const toggleBtn = e.target.closest('.btn-toggle-reason');
        if (toggleBtn) {
            const r = state.reasons.find((x) => x.reason_id === toggleBtn.dataset.id);
            if (!r) return;
            await saveReasonPayload({ ...r, active: !r.active });
        }
    });

    document.getElementById('editReasonForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            reason_id: (document.getElementById('rfReasonId')?.value || '').trim(),
            label: (document.getElementById('rfLabel')?.value || '').trim(),
            color_hex: document.getElementById('rfColorHex')?.value || '#64748b',
            sort_order: (document.getElementById('rfSortOrder')?.value || '').trim(),
            excused_default: document.getElementById('rfExcusedDefault')?.checked ?? false,
            active: document.getElementById('rfActive')?.checked ?? true
        };
        const ok = await saveReasonPayload(payload);
        if (ok) closeEditReasonModal();
    });
}

export function openGuestModal() {
    openMemberModal(null, true);
}

export function renderAdminView() {
    const mBadge = document.getElementById('adminMemberCountBadge');
    const rBadge = document.getElementById('adminReasonCountBadge');
    if (mBadge) mBadge.textContent = state.members.length;
    if (rBadge) rBadge.textContent = state.reasons.length;

    document.querySelectorAll('#adminSubTabBar .subtab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.subtab === state.adminSubTab);
    });
    document.querySelectorAll('#adminSortOrderGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.sort === state.adminSortMode);
    });
    document.getElementById('adminPanelMembers')?.classList.toggle('hidden', state.adminSubTab !== 'members');
    document.getElementById('adminPanelReasons')?.classList.toggle('hidden', state.adminSubTab !== 'reasons');

    renderAdminMembersTable();
    renderAdminReasonsTable();
}

function renderAdminMembersTable() {
    const mBody = document.getElementById('adminMembersBody');
    if (!mBody) return;

    const filtered = state.members.filter((m) => {
        if (state.adminFilter === '형제' && m.gender !== '형제') return false;
        if (state.adminFilter === '자매' && m.gender !== '자매') return false;
        if (state.adminFilter === '비활성' && m.active) return false;
        if (!matchesKoreanQuery(m.name, state.adminSearch)) return false;
        return true;
    });

    if (filtered.length === 0) {
        mBody.innerHTML = '<tr><td colspan="8" class="muted">표시할 명단이 없습니다.</td></tr>';
        return;
    }

    const sorted = state.adminFilter === '전체'
        ? [
            ...sortMembers(filtered.filter((m) => m.gender === '형제'), state.adminSortMode),
            ...sortMembers(filtered.filter((m) => m.gender === '자매'), state.adminSortMode)
        ]
        : sortMembers(filtered, state.adminSortMode);

    mBody.innerHTML = sorted.map((m) => `
    <tr class="${m.active ? '' : 'row-inactive'}">
      <td data-label="ID">${esc(m.member_id)}</td>
      <td data-label="이름"><strong>${esc(m.name)}</strong></td>
      <td data-label="성별"><span class="tag ${m.gender === '형제' ? 'tag-bro' : 'tag-sis'}">${esc(m.gender)}</span></td>
      <td data-label="학년">${esc(m.grade || '-')}</td>
      <td data-label="상태"><span class="tag ${m.group_status === '활동' ? 'tag-ok' : 'tag-sub'}">${esc(m.group_status)}</span></td>
      <td data-label="순서">${esc(m.sort_order)}</td>
      <td data-label="활성"><span class="tag ${m.active ? 'tag-ok' : ''}">${m.active ? '활성' : '비활성'}</span></td>
      <td data-label="관리">
        <div class="action-cell">
          <button type="button" class="btn btn-outline btn-sm btn-edit-member" data-id="${esc(m.member_id)}">수정</button>
          <button type="button" class="btn btn-outline btn-sm btn-toggle-member" data-id="${esc(m.member_id)}">${m.active ? '숨김' : '복구'}</button>
        </div>
      </td>
    </tr>
  `).join('');
}

function renderAdminReasonsTable() {
    const rBody = document.getElementById('adminReasonsBody');
    if (!rBody) return;

    rBody.innerHTML = state.reasons.map((r) => `
    <tr class="${r.active ? '' : 'row-inactive'}">
      <td data-label="ID">${esc(r.reason_id)}</td>
      <td data-label="사유명"><strong>${esc(r.label)}</strong></td>
      <td data-label="처리 유형">
        <span class="tag ${r.excused_default ? 'tag-ok' : ''}">${r.excused_default ? '공결 자동' : '결석'}</span>
      </td>
      <td data-label="색상">
        <span class="swatch">
          <span class="swatch-box" style="background:${esc(r.color_hex)}"></span>
          <span>${esc(r.color_hex)}</span>
        </span>
      </td>
      <td data-label="순서">${esc(r.sort_order)}</td>
      <td data-label="활성"><span class="tag ${r.active ? 'tag-ok' : ''}">${r.active ? '활성' : '비활성'}</span></td>
      <td data-label="관리">
        <div class="action-cell">
          <button type="button" class="btn btn-outline btn-sm btn-edit-reason" data-id="${esc(r.reason_id)}">수정</button>
          <button type="button" class="btn btn-outline btn-sm btn-toggle-reason" data-id="${esc(r.reason_id)}">${r.active ? '숨김' : '복구'}</button>
        </div>
      </td>
    </tr>
  `).join('');
}

function openMemberModal(member, isGuestQuick) {
    const titleEl = document.getElementById('memberModalTitle');
    if (titleEl) {
        titleEl.textContent = member
            ? `인원 수정 (${member.member_id})`
            : (isGuestQuick ? '게스트 즉석 추가' : '신규 인원 추가');
    }

    const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v;
    };
    setVal('mfMemberId', member ? member.member_id : '');
    setVal('mfName', member ? member.name : '');
    setVal('mfGender', member ? member.gender : '형제');
    setVal('mfGrade', member ? (member.grade || '') : '');
    setVal('mfGroupStatus', member ? member.group_status : (isGuestQuick ? '게스트' : '활동'));
    setVal('mfSortOrder', member ? member.sort_order : '');

    const activeEl = document.getElementById('mfActive');
    if (activeEl) activeEl.checked = member ? Boolean(member.active) : true;

    const modal = document.getElementById('memberModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeMemberModal() {
    const modal = document.getElementById('memberModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

function openEditReasonModal(reason) {
    const titleEl = document.getElementById('editReasonModalTitle');
    if (titleEl) {
        titleEl.textContent = reason ? `사유 수정 (${reason.reason_id})` : '새 사유 추가';
    }

    const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = v;
    };
    setVal('rfReasonId', reason ? reason.reason_id : '');
    setVal('rfLabel', reason ? reason.label : '');
    setVal('rfColorHex', reason ? (reason.color_hex || '#64748b') : '#6366f1');
    setVal('rfSortOrder', reason ? reason.sort_order : '');

    const excusedEl = document.getElementById('rfExcusedDefault');
    const activeEl = document.getElementById('rfActive');
    if (excusedEl) excusedEl.checked = reason ? Boolean(reason.excused_default) : false;
    if (activeEl) activeEl.checked = reason ? Boolean(reason.active) : true;

    const modal = document.getElementById('editReasonModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeEditReasonModal() {
    const modal = document.getElementById('editReasonModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

async function saveMemberPayload(payload) {
    try {
        if (callbacks.setLoading) callbacks.setLoading(true, '명단 저장 중...');
        const res = await apiUpsertMember(payload);
        state.members = res.members || state.members;
        if (callbacks.onDataChanged) callbacks.onDataChanged();
        if (callbacks.onToast) callbacks.onToast(`${res.member.name} 명단이 저장되었습니다.`);
        return true;
    } catch (err) {
        if (callbacks.onToast) callbacks.onToast(err.message);
        return false;
    } finally {
        if (callbacks.setLoading) callbacks.setLoading(false);
    }
}

async function saveReasonPayload(payload) {
    try {
        if (callbacks.setLoading) callbacks.setLoading(true, '사유 저장 중...');
        const res = await apiUpsertReason(payload);
        state.reasons = res.reasons || state.reasons;
        if (callbacks.onDataChanged) callbacks.onDataChanged();
        if (callbacks.onToast) callbacks.onToast(`'${res.reason.label}' 사유가 저장되었습니다.`);
        return true;
    } catch (err) {
        if (callbacks.onToast) callbacks.onToast(err.message);
        return false;
    } finally {
        if (callbacks.setLoading) callbacks.setLoading(false);
    }
}