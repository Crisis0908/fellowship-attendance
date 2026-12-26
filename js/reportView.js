/**
 * 2027 대학부 교제 출석부 TAB 2:
 * - 주간 보고서 · 1줄 압축 범례 · 4탭 주간 추이 그래프
 * - 날짜×지체 출결표 매트릭스 (출석/암송 전환 · CSV 저장)
 * - 1탭 개인 출결 타임라인 모달 · 2주 연속 결석 배지(공결 제외)
 * - 개인별 누적 · 연말 시상 집계 (2027 체제 12/26~ · 분모 이중 방어)
 * (v3.1.0)
 */
import {
    CONFIG,
    esc,
    getKoreanWeekday,
    matchesKoreanQuery,
    sortMembers,
    todayKstStr
} from './config.js?v=3.0.0';
import { state } from './state.js?v=3.0.0';

const TERM_2027_START = CONFIG.REGIME_START_DATE || '2026-12-26';

const charts = {
    status: null,
    gender: null,
    trend: null,
    reason: null
};

let callbacks = {};
let lastPersonalRows = [];
let lastPersonalTotalSessions = 0;
let lastMatrixSessions = [];
let lastMatrixRows = [];
let historyModalMemberId = null;

function ensureMatrixAndHistoryState() {
    if (!state.matrixMetric) state.matrixMetric = 'attendance';
    if (!state.matrixRange) state.matrixRange = 'recent_8';
    if (!state.matrixGender) state.matrixGender = '전체';
    if (!state.matrixSort) state.matrixSort = 'grade_desc';
    if (state.matrixSearch === undefined) state.matrixSearch = '';
    if (state.matrixShowInactive === undefined) state.matrixShowInactive = false;
    if (!state.historyFilter) state.historyFilter = 'all';
}

function isIn2027Regime(dateStr) {
    return Boolean(dateStr && String(dateStr) >= TERM_2027_START);
}

function getTermYear(dateStr) {
    const s = String(dateStr || '');
    if (s >= TERM_2027_START && s <= '2026-12-31') return '2027';
    return s.slice(0, 4);
}

function getTermQuarter(dateStr) {
    const s = String(dateStr || '');
    if (s >= TERM_2027_START && s <= '2026-12-31') return '2027-Q1';
    const parts = s.split('-');
    if (parts.length !== 3) return '';
    return `${parts[0]}-Q${Math.ceil(Number(parts[1]) / 3)}`;
}

function getMonthKey(dateStr) {
    return String(dateStr || '').slice(0, 7);
}

/* ============================================================================
 * 공통 로그 인덱싱 · 연속 결석(공결 제외) 계산 엔진
 * ========================================================================== */

function buildLogIndexAndSessions() {
    const byMember = {};
    const loggedSessionIds = new Set();

    (state.allLogsCompact || []).forEach((item) => {
        if (!Array.isArray(item) || item.length < 3) return;
        const [sid, mid, status, memFlag, reasonLabel = '', reasonDetail = ''] = item;
        if (!sid || !mid) return;
        loggedSessionIds.add(sid);
        if (!byMember[mid]) byMember[mid] = {};
        byMember[mid][sid] = {
            status: String(status || '').trim(),
            mem: memFlag === 1 || memFlag === true,
            reason_label: String(reasonLabel || '').trim(),
            reason_detail: String(reasonDetail || '').trim()
        };
    });

    const sessionMap = {};
    (state.sessions || []).forEach((s) => {
        if (s && s.session_id) sessionMap[s.session_id] = { ...s };
    });

    // 로그가 존재하지만 Sessions 행이 누락된 예외 날짜 방어 보정
    loggedSessionIds.forEach((sid) => {
        if (!sessionMap[sid]) {
            sessionMap[sid] = {
                session_id: sid,
                quarter: getTermQuarter(sid),
                session_type: '정규',
                count_in_rate: true,
                event_note: '',
                finalized_at: ''
            };
        }
    });

    const realizedSessions = Object.values(sessionMap)
        .filter((s) => isIn2027Regime(s.session_id) && (Boolean(s.finalized_at) || loggedSessionIds.has(s.session_id)))
        .sort((a, b) => a.session_id.localeCompare(b.session_id));

    const regularSessionsAsc = realizedSessions.filter((s) => Boolean(s.count_in_rate));

    return { byMember, loggedSessionIds, realizedSessions, regularSessionsAsc };
}

/**
 * 최근 연속 결석 주수 계산 (대학부 공결 제외 규칙):
 * - 2027 체제 정규 교제를 최신 날짜부터 거꾸로 탐색
 * - 출석 · 지각 · 공결(교회 공식 일정 인정 참여)은 연속 결석을 중단(0으로 끊음)
 * - 미마감 진행 중 교제의 빈 칸은 결석으로 오판하지 않고 건너뜀
 * - 비활성 · 군대 · 휴학 · 게스트는 경고 대상에서 제외(0 반환)
 */
function computeAbsentStreak(member, regularSessionsAsc, byMember) {
    if (!member || !member.active || member.group_status !== '활동') return 0;
    const mLogs = byMember[member.member_id] || {};
    let streak = 0;

    for (let i = regularSessionsAsc.length - 1; i >= 0; i--) {
        const s = regularSessionsAsc[i];
        const log = mLogs[s.session_id];
        if (!log || !log.status) {
            if (!s.finalized_at) continue;
            streak++;
        } else if (log.status === '결석') {
            streak++;
        } else {
            // 출석 · 지각 · 공결 모두 연속 결석 종료
            break;
        }
    }
    return streak;
}

/* ============================================================================
 * Chart.js 팔레트 · 1줄 압축 범례 · 수치 라벨 플러그인
 * ========================================================================== */

function getChartPalette(forceTheme) {
    const theme = forceTheme || (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    if (theme === 'dark') {
        return {
            text: '#e2e8f0',
            muted: '#94a3b8',
            grid: 'rgba(148, 163, 184, 0.16)',
            surfaceBg: '#151e31',
            surfaceBorder: '#151e31'
        };
    }
    return {
        text: '#1e293b',
        muted: '#64748b',
        grid: 'rgba(148, 163, 184, 0.24)',
        surfaceBg: '#ffffff',
        surfaceBorder: '#ffffff'
    };
}

function getCompactLegendOptions(textColor) {
    return {
        position: 'bottom',
        labels: {
            color: textColor,
            boxWidth: 9,
            boxHeight: 9,
            padding: 10,
            font: {
                size: 11,
                weight: '600'
            }
        }
    };
}

function drawRoundedPill(ctx, cx, cy, text, bgColor, borderColor, textColor) {
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
    const metrics = ctx.measureText(text);
    const padX = 5;
    const w = Math.max(20, metrics.width + padX * 2);
    const h = 16;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const r = 6;

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();

    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
}

const valueLabelPlugin = {
    id: 'valueLabelPlugin',
    afterDatasetsDraw(chart, _args, pluginOptions) {
        const { ctx, chartArea } = chart;
        const textColor = pluginOptions?.textColor || '#1e293b';
        const mutedColor = pluginOptions?.mutedColor || '#64748b';
        const surfaceBg = pluginOptions?.surfaceBg || '#ffffff';
        const chartType = chart.config.type;

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (chartType === 'doughnut') {
            const meta = chart.getDatasetMeta(0);
            const data = chart.data.datasets[0]?.data || [];
            ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
            meta.data.forEach((arc, i) => {
                const val = Number(data[i]) || 0;
                if (val <= 0) return;
                if ((arc.endAngle - arc.startAngle) < 0.22) return;
                const pos = arc.tooltipPosition();
                ctx.fillStyle = '#ffffff';
                ctx.fillText(String(val), pos.x, pos.y);
            });

            if (pluginOptions?.centerTitle && meta.data.length > 0) {
                const { x, y } = meta.data[0];
                ctx.fillStyle = textColor;
                ctx.font = '700 17px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                ctx.fillText(pluginOptions.centerTitle, x, y - 7);
                if (pluginOptions.centerSub) {
                    ctx.fillStyle = mutedColor;
                    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                    ctx.fillText(pluginOptions.centerSub, x, y + 12);
                }
            }
            ctx.restore();
            return;
        }

        if (chart.options.indexAxis === 'y') {
            const meta = chart.getDatasetMeta(0);
            const data = chart.data.datasets[0]?.data || [];
            ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
            ctx.textAlign = 'left';
            ctx.fillStyle = textColor;
            meta.data.forEach((bar, i) => {
                const val = Number(data[i]) || 0;
                if (val <= 0) return;
                ctx.fillText(`${val}명`, bar.x + 6, bar.y);
            });
            ctx.restore();
            return;
        }

        if (pluginOptions?.singleSeriesUnit) {
            const unitSuffix = pluginOptions.singleSeriesUnit;
            const ds = chart.data.datasets[0];
            const meta = chart.getDatasetMeta(0);
            if (ds && meta && !meta.hidden) {
                const isLine = (ds.type || chartType) === 'line';
                const minY = chartArea ? chartArea.top + 10 : 12;
                const maxY = chartArea ? chartArea.bottom - 10 : 9999;

                meta.data.forEach((el, i) => {
                    const val = Number(ds.data[i]) || 0;
                    const label = `${val}${unitSuffix}`;
                    if (isLine) {
                        const cy = Math.max(minY, Math.min(maxY, el.y - 14));
                        drawRoundedPill(ctx, el.x, cy, label, surfaceBg, ds.borderColor || '#10b981', ds.borderColor || '#10b981');
                    } else {
                        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                        ctx.fillStyle = textColor;
                        const ty = Math.max(minY, el.y - 10);
                        ctx.fillText(label, el.x, ty);
                    }
                });
            }
            ctx.restore();
            return;
        }

        const isStackedBar = Boolean(pluginOptions?.showStackTotal);
        const stackedTotals = {};
        const stackedTopY = {};
        const lineLabels = [];

        chart.data.datasets.forEach((ds, dsIdx) => {
            const meta = chart.getDatasetMeta(dsIdx);
            if (meta.hidden) return;
            const dsType = ds.type || chartType;

            meta.data.forEach((el, i) => {
                const val = Number(ds.data[i]) || 0;
                if (val <= 0) return;

                if (dsType === 'line') {
                    lineLabels.push({ i, x: el.x, y: el.y, val, color: ds.borderColor || '#10b981' });
                    return;
                }

                if (isStackedBar && ds.stack === 'att') {
                    stackedTotals[i] = (stackedTotals[i] || 0) + val;
                    stackedTopY[i] = stackedTopY[i] === undefined ? el.y : Math.min(stackedTopY[i], el.y);
                    const barHeight = Math.abs(el.base - el.y);
                    if (barHeight >= 18) {
                        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                        ctx.fillStyle = '#ffffff';
                        ctx.fillText(String(val), el.x, (el.y + el.base) / 2);
                    }
                } else {
                    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
                    ctx.fillStyle = textColor;
                    ctx.fillText(String(val), el.x, el.y - 9);
                }
            });
        });

        const minY = chartArea ? chartArea.top + 10 : 12;
        const maxY = chartArea ? chartArea.bottom - 10 : 9999;

        const totalLabelY = {};
        if (isStackedBar) {
            const firstBarMeta = chart.getDatasetMeta(0);
            ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
            ctx.fillStyle = textColor;
            Object.entries(stackedTotals).forEach(([idxStr, total]) => {
                const i = Number(idxStr);
                const barEl = firstBarMeta.data[i];
                if (!barEl || total <= 0) return;
                const labelY = Math.max(minY, stackedTopY[i] - 11);
                totalLabelY[i] = labelY;
                ctx.fillText(`${total}명`, barEl.x, labelY);
            });
        }

        lineLabels.forEach((item) => {
            let cy = item.y - 14;
            if (totalLabelY[item.i] !== undefined && Math.abs(cy - totalLabelY[item.i]) < 18) {
                cy = item.y + 15;
            }
            cy = Math.max(minY, Math.min(maxY, cy));
            drawRoundedPill(ctx, item.x, cy, String(item.val), surfaceBg, item.color, item.color);
        });

        ctx.restore();
    }
};

/* ============================================================================
 * 초기화 · 이벤트 위임 등록
 * ========================================================================== */

export function initReportView(handlers) {
    callbacks = handlers || {};
    ensureMatrixAndHistoryState();

    document.getElementById('reportSubTabBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.subtab-btn');
        if (!btn) return;
        state.reportSubTab = btn.dataset.subtab;
        renderReportView();
    });

    // 주간 보고서 이벤트
    document.getElementById('reportDateSelect')?.addEventListener('change', (e) => {
        if (e.target.value && callbacks.onDateChange) {
            callbacks.onDateChange(e.target.value);
        }
    });

    document.getElementById('trendRangeSelect')?.addEventListener('change', (e) => {
        state.trendRange = Number(e.target.value) || 0;
        renderTrendChart();
    });

    document.getElementById('trendTabBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.trend-tab-btn');
        if (!btn) return;
        state.trendTab = btn.dataset.trendTab || 'all';
        renderTrendChart();
    });

    const pngLightEl = document.getElementById('pngForceLightToggle');
    if (pngLightEl) {
        pngLightEl.checked = state.pngForceLight;
        pngLightEl.addEventListener('change', () => {
            state.pngForceLight = pngLightEl.checked;
        });
    }

    document.getElementById('btnCopyAdminReport')?.addEventListener('click', () => {
        copyText(state.report?.report_text_admin, '임원용 전체 보고서가 복사되었습니다.');
    });

    document.getElementById('btnCopyPublicReport')?.addEventListener('click', () => {
        copyText(state.report?.report_text_public, '공지용 보고서(연락X 제외)가 복사되었습니다.');
    });

    document.getElementById('btnDownloadPng')?.addEventListener('click', downloadReportPng);

    // 출결표(매트릭스) 이벤트
    document.getElementById('matrixMetricGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.matrixMetric = btn.dataset.metric || 'attendance';
        renderMatrixView();
    });

    document.getElementById('matrixRangeSelect')?.addEventListener('change', (e) => {
        state.matrixRange = e.target.value || 'recent_8';
        renderMatrixView();
    });

    document.getElementById('matrixSortSelect')?.addEventListener('change', (e) => {
        state.matrixSort = e.target.value || 'grade_desc';
        renderMatrixView();
    });

    document.getElementById('matrixGenderFilter')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.matrixGender = btn.dataset.gender || '전체';
        renderMatrixView();
    });

    document.getElementById('matrixSearchInput')?.addEventListener('input', (e) => {
        state.matrixSearch = e.target.value;
        renderMatrixView();
    });

    document.getElementById('matrixShowInactiveToggle')?.addEventListener('change', (e) => {
        state.matrixShowInactive = e.target.checked;
        renderMatrixView();
    });

    document.getElementById('btnExportMatrixCsv')?.addEventListener('click', exportMatrixCsv);

    // 출결표 내 이름·셀·연속결석 배너 클릭 -> 1탭 개인 타임라인 모달
    document.getElementById('matrixTableWrap')?.addEventListener('click', (e) => {
        const target = e.target.closest('[data-history-member-id]');
        if (!target) return;
        openMemberHistoryModal(target.dataset.historyMemberId);
    });

    document.getElementById('matrixStreakBanner')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-history-member-id]');
        if (!btn) return;
        openMemberHistoryModal(btn.dataset.historyMemberId);
    });

    // 개인별 누적·시상 이벤트
    document.getElementById('personalPeriodUnitGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.personalPeriodUnit = btn.dataset.unit;
        state.personalPeriodValue = getDefaultPeriodValue(state.personalPeriodUnit);
        renderPersonalStatsView();
    });

    document.getElementById('personalPeriodValueSelect')?.addEventListener('change', (e) => {
        state.personalPeriodValue = e.target.value;
        renderPersonalStatsView();
    });

    document.getElementById('personalSortSelect')?.addEventListener('change', (e) => {
        state.personalSort = e.target.value || 'site_desc';
        renderPersonalStatsView();
    });

    document.getElementById('personalGenderFilter')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.personalGender = btn.dataset.gender;
        document.querySelectorAll('#personalGenderFilter .seg-btn').forEach((b) => {
            b.classList.toggle('active', b === btn);
        });
        renderPersonalStatsView();
    });

    document.getElementById('personalSearchInput')?.addEventListener('input', (e) => {
        state.personalSearch = e.target.value;
        renderPersonalStatsView();
    });

    document.getElementById('personalShowInactiveToggle')?.addEventListener('change', (e) => {
        state.personalShowInactive = e.target.checked;
        renderPersonalStatsView();
    });

    // 개인 누적 표의 행 클릭 -> 1탭 개인 타임라인 모달
    document.getElementById('personalStatsList')?.addEventListener('click', (e) => {
        const row = e.target.closest('.pstat-row[data-history-member-id]');
        if (!row) return;
        openMemberHistoryModal(row.dataset.historyMemberId);
    });

    document.getElementById('btnCopyPersonalStats')?.addEventListener('click', copyPersonalStatsText);
    document.getElementById('btnExportPersonalCsv')?.addEventListener('click', exportPersonalStatsCsv);

    // 개인 타임라인 모달 이벤트
    document.getElementById('btnCloseHistoryModal')?.addEventListener('click', closeMemberHistoryModal);
    document.getElementById('btnCloseHistoryModalFooter')?.addEventListener('click', closeMemberHistoryModal);
    document.getElementById('memberHistoryModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'memberHistoryModal') closeMemberHistoryModal();
    });
    document.getElementById('historyFilterGroup')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.historyFilter = btn.dataset.hfilter || 'all';
        if (historyModalMemberId) renderMemberHistoryModal(historyModalMemberId);
    });
    document.getElementById('btnCopyMemberHistory')?.addEventListener('click', copyMemberHistoryText);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && historyModalMemberId) {
            closeMemberHistoryModal();
        }
    });
}

export function renderReportView(opts = {}) {
    ensureMatrixAndHistoryState();
    const activeSub = ['weekly', 'matrix', 'personal'].includes(state.reportSubTab)
        ? state.reportSubTab
        : 'weekly';
    state.reportSubTab = activeSub;

    document.querySelectorAll('#reportSubTabBar .subtab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.subtab === activeSub);
    });
    document.getElementById('reportPanelWeekly')?.classList.toggle('hidden', activeSub !== 'weekly');
    document.getElementById('reportPanelMatrix')?.classList.toggle('hidden', activeSub !== 'matrix');
    document.getElementById('reportPanelPersonal')?.classList.toggle('hidden', activeSub !== 'personal');

    renderWeeklyPanel(opts);
    if (activeSub === 'matrix') renderMatrixView();
    renderPersonalStatsView();
    if (historyModalMemberId) renderMemberHistoryModal(historyModalMemberId);
}

/* ============================================================================
 * A. 주간 보고서 · 4종 그래프
 * ========================================================================== */

function renderWeeklyPanel(opts = {}) {
    renderDateDropdown();
    const r = state.report;
    if (!r) return;

    const dateDot = r.session_id.replace(/-/g, '.');
    const weekday = r.weekday || getKoreanWeekday(r.session_id);
    const dayPart = weekday ? ` (${weekday})` : '';
    const displayQuarter = isIn2027Regime(r.session_id) ? getTermQuarter(r.session_id) : r.quarter;

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setTxt('reportTitle', `${dateDot}${dayPart} 대학부 교제 출석 보고서`);
    setTxt(
        'reportSubtitle',
        `${displayQuarter} · ${r.session_type}${r.event_note ? ` · ${r.event_note}` : ''} · 활동 총원 ${r.active_total}명`
    );
    setTxt('kpiSite', `${r.site_attended_cnt}명`);
    setTxt('kpiExcused', `${r.excused_cnt}명`);
    setTxt('kpiAttRate', `${(r.attendance_rate * 100).toFixed(1)}%`);
    setTxt('kpiMem', `${r.memorization_cnt}명 (${(r.memorization_rate * 100).toFixed(1)}%)`);

    renderNameCards(r);
    setTxt('reportTextPreview', r.report_text_admin || '');

    if (state.reportSubTab === 'weekly' || opts.forceTheme) {
        renderAllCharts(r, opts);
    }
}

function renderAllCharts(r, opts = {}) {
    if (!r || typeof window.Chart === 'undefined') return;
    renderStatusDonut(r, opts);
    renderGenderBar(r, opts);
    renderTrendChart(opts);
    renderReasonBar(r, opts);
}

function renderDateDropdown() {
    const select = document.getElementById('reportDateSelect');
    if (!select) return;

    const today = todayKstStr();
    const sumMap = {};
    (state.weeklySummaries || []).forEach((s) => { sumMap[s.session_id] = s; });
    const sesMap = {};
    (state.sessions || []).forEach((s) => { sesMap[s.session_id] = s; });

    const dateSet = new Set([state.date]);
    Object.keys(sumMap).forEach((d) => dateSet.add(d));
    Object.keys(sesMap).forEach((d) => dateSet.add(d));

    const realized = [];
    const futureScheduled = [];

    Array.from(dateSet).forEach((d) => {
        if (d === state.date || sumMap[d] || d <= today || (sesMap[d] && sesMap[d].finalized_at)) {
            realized.push(d);
        } else {
            futureScheduled.push(d);
        }
    });

    realized.sort().reverse();
    futureScheduled.sort();
    const ordered = [...realized, ...futureScheduled];

    select.innerHTML = ordered.map((d) => {
        const wd = getKoreanWeekday(d);
        const dayTag = wd ? ` (${wd})` : '';
        const sum = sumMap[d];
        const ses = sesMap[d];

        let suffix = '(미마감)';
        if (sum) {
            suffix = `(${sum.session_type} · 출석 ${sum.site_attended_cnt}명)`;
        } else if (ses && !ses.finalized_at && d > today) {
            suffix = `(예정 · ${ses.session_type}${ses.event_note ? ' ' + ses.event_note : ''})`;
        } else if (ses && ses.session_type !== '정규') {
            suffix = `(${ses.session_type} · 미마감)`;
        }

        return `<option value="${esc(d)}" ${d === state.date ? 'selected' : ''}>${esc(`${d}${dayTag} ${suffix}`)}</option>`;
    }).join('');
}

function renderNameCards(r) {
    const container = document.getElementById('reportNameCards');
    if (!container) return;
    const absentEntries = Object.entries(r.absent_groups || {});

    const absentHtml = absentEntries.length
        ? absentEntries.map(([reason, names]) => `
        <div class="reason-group-row">
          <strong>${esc(reason)} (${names.length})</strong>: ${esc(names.join(', '))}
        </div>
      `).join('')
        : '<span class="muted">결석자 없음</span>';

    container.innerHTML = `
    <div class="name-card">
      <h4>형제 출석 (${r.brother_cnt}명)</h4>
      <div class="name-list">${r.attended_brothers.length ? esc(r.attended_brothers.join(', ')) : '<span class="muted">없음</span>'}</div>
    </div>
    <div class="name-card">
      <h4>자매 출석 (${r.sister_cnt}명)</h4>
      <div class="name-list">${r.attended_sisters.length ? esc(r.attended_sisters.join(', ')) : '<span class="muted">없음</span>'}</div>
    </div>
    <div class="name-card">
      <h4>암송 (${r.memorization_cnt}명)</h4>
      <div class="name-list">${r.memorization_names.length ? esc(r.memorization_names.join(', ')) : '<span class="muted">없음</span>'}</div>
    </div>
    <div class="name-card">
      <h4>공결 · 교회 공식 일정 (${r.excused_cnt}명)</h4>
      <div class="name-list">${r.excused_names.length ? esc(r.excused_names.join(', ')) : '<span class="muted">없음</span>'}</div>
    </div>
    ${r.guest_cnt > 0 ? `
      <div class="name-card full">
        <h4>게스트 · 방문 참석 (${r.guest_cnt}명)</h4>
        <div class="name-list">${esc(r.guest_names.join(', '))}</div>
      </div>
    ` : ''}
    <div class="name-card full">
      <h4>결석 사유별 명단 (${r.absent_cnt}명)</h4>
      ${absentHtml}
    </div>
  `;
}

function destroyChart(key) {
    if (charts[key]) {
        charts[key].destroy();
        charts[key] = null;
    }
}

function renderStatusDonut(r, opts = {}) {
    destroyChart('status');
    const ctx = document.getElementById('chartStatusDonut');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);

    charts.status = new window.Chart(ctx, {
        type: 'doughnut',
        plugins: [valueLabelPlugin],
        data: {
            labels: ['정시', '지각', '공결', '결석'],
            datasets: [{
                data: [r.on_time_cnt, r.late_cnt, r.excused_cnt, r.absent_cnt],
                backgroundColor: ['#10b981', '#f59e0b', '#0ea5e9', '#64748b'],
                borderWidth: 2,
                borderColor: pal.surfaceBorder
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '58%',
            animation: opts.noAnim ? false : { duration: 220 },
            plugins: {
                legend: getCompactLegendOptions(pal.text),
                valueLabelPlugin: {
                    textColor: pal.text,
                    mutedColor: pal.muted,
                    surfaceBg: pal.surfaceBg,
                    centerTitle: `${r.site_attended_cnt}명`,
                    centerSub: `출석 (${(r.attendance_rate * 100).toFixed(1)}%)`
                }
            }
        }
    });
}

function renderGenderBar(r, opts = {}) {
    destroyChart('gender');
    const ctx = document.getElementById('chartGenderBar');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);
    const activeRegular = state.members.filter((m) => m.active && m.group_status === '활동');
    const broTotal = activeRegular.filter((m) => m.gender === '형제').length;
    const sisTotal = activeRegular.filter((m) => m.gender === '자매').length;

    let broMem = 0;
    let sisMem = 0;
    activeRegular.forEach((m) => {
        const log = state.logsMap[m.member_id];
        if (log && log.memorization) {
            if (m.gender === '형제') broMem++;
            else sisMem++;
        }
    });

    const maxVal = Math.max(broTotal, sisTotal, r.brother_cnt, r.sister_cnt, broMem, sisMem, 1);
    const suggestedMax = Math.ceil(maxVal * 1.2) + 1;

    charts.gender = new window.Chart(ctx, {
        type: 'bar',
        plugins: [valueLabelPlugin],
        data: {
            labels: ['형제', '자매'],
            datasets: [
                { label: '활동 총원', data: [broTotal, sisTotal], backgroundColor: '#94a3b8', borderRadius: 4 },
                { label: '출석', data: [r.brother_cnt, r.sister_cnt], backgroundColor: '#2563eb', borderRadius: 4 },
                { label: '암송', data: [broMem, sisMem], backgroundColor: '#7c3aed', borderRadius: 4 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: opts.noAnim ? false : { duration: 220 },
            layout: { padding: { top: 20 } },
            scales: {
                x: { ticks: { color: pal.text }, grid: { display: false } },
                y: {
                    beginAtZero: true,
                    suggestedMax,
                    ticks: { precision: 0, color: pal.muted },
                    grid: { color: pal.grid }
                }
            },
            plugins: {
                legend: getCompactLegendOptions(pal.text),
                valueLabelPlugin: { textColor: pal.text, surfaceBg: pal.surfaceBg }
            }
        }
    });
}

function renderTrendChart(opts = {}) {
    destroyChart('trend');
    const ctx = document.getElementById('chartWeeklyTrend');
    if (!ctx) return;

    const activeTab = ['all', 'brother', 'sister', 'mem'].includes(state.trendTab)
        ? state.trendTab
        : 'all';
    state.trendTab = activeTab;

    document.querySelectorAll('#trendTabBar .trend-tab-btn').forEach((btn) => {
        const isSelected = btn.dataset.trendTab === activeTab;
        btn.classList.toggle('active', isSelected);
        btn.setAttribute('aria-selected', String(isSelected));
    });

    const pal = getChartPalette(opts.forceTheme);
    let list = [...(state.weeklySummaries || [])];
    if (state.trendRange > 0 && list.length > state.trendRange) {
        list = list.slice(-state.trendRange);
    }

    const labels = list.map((s) => {
        const wd = getKoreanWeekday(s.session_id);
        const dayTag = wd ? `(${wd})` : '';
        const extra = s.count_in_rate ? '' : `·${s.session_type}`;
        return `${s.session_id.slice(5)}${dayTag}${extra}`;
    });

    let chartType = 'bar';
    let datasets = [];
    let isStacked = false;
    let maxVal = 1;
    let pluginCfg = {
        textColor: pal.text,
        surfaceBg: pal.surfaceBg
    };

    if (activeTab === 'brother') {
        const vals = list.map((s) => s.brother_cnt || 0);
        maxVal = Math.max(...vals, 1);
        datasets = [{
            label: '형제 출석',
            data: vals,
            backgroundColor: '#3b82f6',
            maxBarThickness: 52,
            borderRadius: 5
        }];
        pluginCfg.singleSeriesUnit = '명';
    } else if (activeTab === 'sister') {
        const vals = list.map((s) => s.sister_cnt || 0);
        maxVal = Math.max(...vals, 1);
        datasets = [{
            label: '자매 출석',
            data: vals,
            backgroundColor: '#f472b6',
            maxBarThickness: 52,
            borderRadius: 5
        }];
        pluginCfg.singleSeriesUnit = '명';
    } else if (activeTab === 'mem') {
        const vals = list.map((s) => s.memorization_cnt || 0);
        maxVal = Math.max(...vals, 1);
        chartType = 'line';
        datasets = [{
            label: '암송',
            data: vals,
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.14)',
            fill: true,
            borderWidth: 2.6,
            tension: 0.25,
            pointRadius: 4.5,
            pointBackgroundColor: '#10b981'
        }];
        pluginCfg.singleSeriesUnit = '명';
    } else {
        isStacked = true;
        maxVal = Math.max(
            ...list.map((s) => Math.max((s.brother_cnt || 0) + (s.sister_cnt || 0), s.memorization_cnt || 0)),
            1
        );
        datasets = [
            {
                label: '형제 출석',
                data: list.map((s) => s.brother_cnt || 0),
                backgroundColor: '#3b82f6',
                stack: 'att',
                order: 2,
                maxBarThickness: 54,
                borderRadius: 4
            },
            {
                label: '자매 출석',
                data: list.map((s) => s.sister_cnt || 0),
                backgroundColor: '#f472b6',
                stack: 'att',
                order: 2,
                maxBarThickness: 54,
                borderRadius: 4
            },
            {
                type: 'line',
                label: '암송',
                data: list.map((s) => s.memorization_cnt || 0),
                borderColor: '#10b981',
                backgroundColor: '#10b981',
                borderWidth: 2.5,
                tension: 0.25,
                pointRadius: 4,
                stack: 'mem',
                order: 1
            }
        ];
        pluginCfg.showStackTotal = true;
    }

    const suggestedMax = Math.ceil(maxVal * 1.25) + 1;

    charts.trend = new window.Chart(ctx, {
        type: chartType,
        plugins: [valueLabelPlugin],
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: opts.noAnim ? false : { duration: 220 },
            layout: { padding: { top: 24, bottom: 4 } },
            scales: {
                x: { stacked: isStacked, ticks: { color: pal.text }, grid: { display: false } },
                y: {
                    stacked: isStacked,
                    beginAtZero: true,
                    suggestedMax,
                    ticks: { precision: 0, color: pal.muted },
                    grid: { color: pal.grid }
                }
            },
            plugins: {
                legend: { display: false },
                valueLabelPlugin: pluginCfg
            }
        }
    });
}

function renderReasonBar(r, opts = {}) {
    destroyChart('reason');
    const ctx = document.getElementById('chartReasonBar');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);
    const entries = Object.entries(r.reason_counts || {}).sort((a, b) => b[1] - a[1]);
    const colorMap = {};
    state.reasons.forEach((item) => { colorMap[item.label] = item.color_hex; });

    const labels = entries.length ? entries.map(([k]) => k) : ['사유 기록 없음'];
    const values = entries.length ? entries.map(([, v]) => v) : [0];
    const colors = entries.length ? entries.map(([k]) => colorMap[k] || '#64748b') : ['#94a3b8'];

    const maxVal = Math.max(...values, 1);
    const suggestedMax = Math.ceil(maxVal * 1.18) + 1;

    charts.reason = new window.Chart(ctx, {
        type: 'bar',
        plugins: [valueLabelPlugin],
        data: {
            labels,
            datasets: [{
                label: '인원(명)',
                data: values,
                backgroundColor: colors,
                borderRadius: 6,
                maxBarThickness: 30
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            animation: opts.noAnim ? false : { duration: 220 },
            layout: { padding: { right: 38 } },
            scales: {
                x: {
                    beginAtZero: true,
                    suggestedMax,
                    ticks: { precision: 0, color: pal.muted },
                    grid: { color: pal.grid }
                },
                y: { ticks: { color: pal.text }, grid: { display: false } }
            },
            plugins: {
                legend: { display: false },
                valueLabelPlugin: { textColor: pal.text, surfaceBg: pal.surfaceBg }
            }
        }
    });
}

/* ============================================================================
 * B. 출결표 매트릭스 (날짜 × 지체 · 연속 결석 알림 · CSV 저장)
 * ========================================================================== */

function renderMatrixRangeOptions() {
    const select = document.getElementById('matrixRangeSelect');
    if (!select) return;

    const years = getAvailableTermYears();
    const options = [
        { value: 'recent_8', label: '최근 8회' },
        { value: 'recent_13', label: '최근 13회 (약 1분기)' },
        { value: 'all', label: '2027 체제 전체' }
    ];

    years.forEach((y) => {
        options.push({
            value: `quarter:${y}-Q1`,
            label: y === '2027' ? '2027년 1분기 (12/26~3월)' : `${y}년 1분기`
        });
        options.push({ value: `quarter:${y}-Q2`, label: `${y}년 2분기` });
        options.push({ value: `quarter:${y}-Q3`, label: `${y}년 3분기` });
        options.push({ value: `quarter:${y}-Q4`, label: `${y}년 4분기` });
    });

    const valid = new Set(options.map((o) => o.value));
    if (!valid.has(state.matrixRange)) state.matrixRange = 'recent_8';

    select.innerHTML = options
        .map((o) => `<option value="${esc(o.value)}" ${o.value === state.matrixRange ? 'selected' : ''}>${esc(o.label)}</option>`)
        .join('');
}

function getMatrixSessions(realizedSessions) {
    const range = state.matrixRange || 'recent_8';
    if (range === 'recent_8') return realizedSessions.slice(-8);
    if (range === 'recent_13') return realizedSessions.slice(-13);
    if (range.startsWith('quarter:')) {
        const q = range.slice(8);
        return realizedSessions.filter((s) => getTermQuarter(s.session_id) === q);
    }
    return realizedSessions;
}

function renderMatrixView() {
    ensureMatrixAndHistoryState();
    renderMatrixRangeOptions();

    document.querySelectorAll('#matrixMetricGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.metric === state.matrixMetric);
    });
    document.querySelectorAll('#matrixGenderFilter .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.gender === state.matrixGender);
    });
    const sortEl = document.getElementById('matrixSortSelect');
    if (sortEl) sortEl.value = state.matrixSort;

    const { byMember, realizedSessions, regularSessionsAsc } = buildLogIndexAndSessions();
    const displaySessions = getMatrixSessions(realizedSessions);
    lastMatrixSessions = displaySessions;

    const badgeEl = document.getElementById('matrixPeriodBadge');
    if (badgeEl) badgeEl.textContent = `${displaySessions.length}회 표시`;

    // 2주 이상 연속 결석(공결 제외) 배너 계산 (전체 활동 지체 기준)
    const streakAlerts = (state.members || [])
        .filter((m) => m.active && m.group_status === '활동')
        .map((m) => ({
            member: m,
            streak: computeAbsentStreak(m, regularSessionsAsc, byMember)
        }))
        .filter((x) => x.streak >= 2)
        .sort((a, b) => (b.streak - a.streak) || a.member.name.localeCompare(b.member.name, 'ko'));

    const bannerEl = document.getElementById('matrixStreakBanner');
    if (bannerEl) {
        if (streakAlerts.length > 0) {
            bannerEl.classList.remove('hidden');
            bannerEl.innerHTML = `
        <div class="streak-alert-head">
          <span>심방 참고 · 2주 이상 연속 결석 (${streakAlerts.length}명 · 공결 제외)</span>
          <span class="muted">이름 클릭 시 개인 출결 타임라인 열림</span>
        </div>
        <div class="streak-chip-list">
          ${streakAlerts.map(({ member, streak }) => `
            <button type="button" class="streak-member-btn" data-history-member-id="${esc(member.member_id)}">
              <span>${esc(member.name)}</span>
              <span class="tag tag-streak">${streak}주 연속</span>
            </button>
          `).join('')}
        </div>
      `;
        } else {
            bannerEl.classList.add('hidden');
            bannerEl.innerHTML = '';
        }
    }

    // 지체 필터링 & 정렬
    const filtered = (state.members || []).filter((m) => {
        if (!state.matrixShowInactive && (!m.active || m.group_status !== '활동')) return false;
        if (state.matrixGender !== '전체' && m.gender !== state.matrixGender) return false;
        if (!matchesKoreanQuery(m.name, state.matrixSearch)) return false;
        return true;
    });

    const enriched = filtered.map((m) => ({
        ...m,
        streak: computeAbsentStreak(m, regularSessionsAsc, byMember)
    }));

    let sorted;
    if (state.matrixSort === 'streak_desc') {
        sorted = [...enriched].sort((a, b) => (b.streak - a.streak) || a.name.localeCompare(b.name, 'ko'));
    } else if (state.matrixGender === '전체') {
        sorted = [
            ...sortMembers(enriched.filter((m) => m.gender === '형제'), state.matrixSort),
            ...sortMembers(enriched.filter((m) => m.gender === '자매'), state.matrixSort)
        ];
    } else {
        sorted = sortMembers(enriched, state.matrixSort);
    }

    lastMatrixRows = sorted;
    const wrapEl = document.getElementById('matrixTableWrap');
    if (!wrapEl) return;

    if (displaySessions.length === 0) {
        wrapEl.innerHTML = '<div class="muted" style="padding:16px;">선택한 구간에 진행된 2027 체제 교제 기록이 없습니다.</div>';
        return;
    }

    if (sorted.length === 0) {
        wrapEl.innerHTML = '<div class="muted" style="padding:16px;">조건에 맞는 인원이 없습니다.</div>';
        return;
    }

    const isMemMode = state.matrixMetric === 'memorization';
    const colTotals = displaySessions.map(() => ({ att: 0, mem: 0 }));

    const headColsHtml = displaySessions.map((s) => {
        const wd = getKoreanWeekday(s.session_id);
        const md = s.session_id.slice(5);
        const nonReg = !s.count_in_rate;
        return `<th class="${nonReg ? 'col-nonreg' : ''}" title="${esc(`${s.session_id} (${wd}) · ${s.session_type}${s.event_note ? ' · ' + s.event_note : ''}`)}">${esc(md)}(${esc(wd)})${nonReg ? `<br /><small>${esc(s.session_type)}</small>` : ''}</th>`;
    }).join('');

    const bodyHtml = sorted.map((m) => {
        const mLogs = byMember[m.member_id] || {};
        const isRegularActive = m.active && m.group_status === '활동';

        let rangeAtt = 0;
        let rangeMem = 0;

        const cellsHtml = displaySessions.map((s, idx) => {
            const log = mLogs[s.session_id];
            const st = log?.status || '';
            const mem = Boolean(log?.mem);
            const reasonTxt = [log?.reason_label, log?.reason_detail].filter(Boolean).join('·');

            if (isRegularActive) {
                if (st === '출석' || st === '지각') colTotals[idx].att++;
                if (mem) colTotals[idx].mem++;
            }
            if (st === '출석' || st === '지각') rangeAtt++;
            if (mem) rangeMem++;

            if (isMemMode) {
                if (!s.count_in_rate && !mem && !st) {
                    return `<td><button type="button" class="matrix-cell-btn mcell-break" data-history-member-id="${esc(m.member_id)}">${esc(s.session_type.slice(0, 2))}</button></td>`;
                }
                return `<td><button type="button" class="matrix-cell-btn ${mem ? 'mcell-mem' : 'mcell-empty'}" data-history-member-id="${esc(m.member_id)}" title="${esc(`${m.name} · ${s.session_id} · 암송 ${mem ? 'O' : 'X'}`)}">${mem ? 'O' : '·'}</button></td>`;
            }

            // 출석 모드
            let cls = 'mcell-empty';
            let mark = '·';
            let subHtml = '';

            if (st === '출석') {
                cls = 'mcell-ontime';
                mark = '출석';
                if (mem) subHtml = '<span class="mcell-mem-mini">암</span>';
            } else if (st === '지각') {
                cls = 'mcell-late';
                mark = '지각';
                if (mem) subHtml = '<span class="mcell-mem-mini">암</span>';
            } else if (st === '공결') {
                cls = 'mcell-excused';
                mark = '공결';
                if (log.reason_label) subHtml = `<span class="mcell-sub">${esc(log.reason_label)}</span>`;
            } else if (st === '결석') {
                cls = 'mcell-absent';
                mark = '결석';
                if (log.reason_label) subHtml = `<span class="mcell-sub">${esc(log.reason_label)}</span>`;
            } else if (!s.count_in_rate) {
                cls = 'mcell-break';
                mark = s.session_type === '연합행사' ? '연합' : (s.session_type || '휴회');
            } else if (s.finalized_at) {
                cls = 'mcell-absent';
                mark = '결석';
                subHtml = '<span class="mcell-sub">미체크</span>';
            }

            const tip = `${m.name} · ${s.session_id} · ${st || (s.count_in_rate ? '미체크' : s.session_type)}${mem ? ' · 암송O' : ''}${reasonTxt ? ' · ' + reasonTxt : ''}`;
            return `<td><button type="button" class="matrix-cell-btn ${cls}" data-history-member-id="${esc(m.member_id)}" title="${esc(tip)}"><span>${esc(mark)}</span>${subHtml}</button></td>`;
        }).join('');

        const streakHtml = m.streak >= 2 ? `<span class="tag tag-streak">${m.streak}주↓</span>` : '';
        const subMeta = `${m.gender}${m.grade ? '·' + m.grade : ''} · ${isMemMode ? `암송 ${rangeMem}` : `출석 ${rangeAtt}`}`;

        return `
      <tr class="${m.active ? '' : 'row-inactive'}">
        <td class="col-sticky">
          <button type="button" class="matrix-member-btn" data-history-member-id="${esc(m.member_id)}">
            <span class="matrix-member-top">
              <span class="matrix-member-name">${esc(m.name)}</span>
              ${streakHtml}
            </span>
            <span class="matrix-member-sub">${esc(subMeta)}</span>
          </button>
        </td>
        ${cellsHtml}
      </tr>
    `;
    }).join('');

    const footerColsHtml = colTotals.map((t) => {
        const val = isMemMode ? `${t.mem}명` : `${t.att}명`;
        return `<td>${val}</td>`;
    }).join('');

    wrapEl.innerHTML = `
    <table class="matrix-table">
      <thead>
        <tr>
          <th class="col-sticky">이름 · 구간 합계</th>
          ${headColsHtml}
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
      <tfoot>
        <tr>
          <td class="col-sticky">${isMemMode ? '암송 합계 (활동)' : '출석 합계 (활동)'}</td>
          ${footerColsHtml}
        </tr>
      </tfoot>
    </table>
  `;
}

function exportMatrixCsv() {
    if (!lastMatrixSessions.length || !lastMatrixRows.length) {
        if (callbacks.onToast) callbacks.onToast('내보낼 출결표 데이터가 없습니다.');
        return;
    }

    const { byMember } = buildLogIndexAndSessions();
    const isMemMode = state.matrixMetric === 'memorization';
    const headers = [
        'ID', '이름', '성별', '학년', '상태', '연속결석(공결제외)',
        ...lastMatrixSessions.map((s) => `${s.session_id}(${getKoreanWeekday(s.session_id)})`)
    ];
    const csvRows = [headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(',')];

    lastMatrixRows.forEach((m) => {
        const mLogs = byMember[m.member_id] || {};
        const dateVals = lastMatrixSessions.map((s) => {
            const log = mLogs[s.session_id];
            if (isMemMode) return log?.mem ? 'O' : '';
            if (!log || !log.status) return s.count_in_rate ? (s.finalized_at ? '결석(미체크)' : '') : s.session_type;
            const parts = [log.status];
            if (log.mem) parts.push('암송O');
            const rTxt = [log.reason_label, log.reason_detail].filter(Boolean).join('·');
            if (rTxt) parts.push(rTxt);
            return parts.join(' / ');
        });

        const cols = [
            m.member_id,
            m.name,
            m.gender,
            m.grade || '',
            m.group_status,
            m.streak >= 2 ? `${m.streak}주` : (m.streak > 0 ? `${m.streak}주` : '0'),
            ...dateVals
        ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
        csvRows.push(cols.join(','));
    });

    const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.download = `대학부_출결표_${state.matrixMetric}_${state.matrixRange}.csv`;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);
    if (callbacks.onToast) callbacks.onToast('출결표 CSV 파일이 저장되었습니다.');
}

/* ============================================================================
 * C. 1탭 개인 출결 타임라인 모달 (이력 조회 · 심방용 텍스트 복사)
 * ========================================================================== */

function openMemberHistoryModal(memberId) {
    if (!memberId) return;
    historyModalMemberId = memberId;
    state.historyFilter = 'all';
    renderMemberHistoryModal(memberId);

    const modal = document.getElementById('memberHistoryModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
}

function closeMemberHistoryModal() {
    historyModalMemberId = null;
    const modal = document.getElementById('memberHistoryModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
}

function buildMemberHistoryData(memberId) {
    const member = (state.members || []).find((m) => m.member_id === memberId);
    if (!member) return null;

    const { byMember, realizedSessions, regularSessionsAsc } = buildLogIndexAndSessions();
    const mLogs = byMember[memberId] || {};
    const streak = computeAbsentStreak(member, regularSessionsAsc, byMember);

    let onTime = 0;
    let late = 0;
    let excused = 0;
    let absent = 0;
    let mem = 0;

    regularSessionsAsc.forEach((s) => {
        const log = mLogs[s.session_id];
        if (log && log.status) {
            if (log.status === '출석') onTime++;
            else if (log.status === '지각') late++;
            else if (log.status === '공결') excused++;
            else if (log.status === '결석') absent++;
            if (log.mem) mem++;
        } else if (s.finalized_at) {
            absent++;
        }
    });

    const site = onTime + late;
    const denom = Math.max(0, regularSessionsAsc.length - excused);
    const rate = denom > 0 ? site / denom : 0;

    const entries = [...realizedSessions].reverse().map((s) => {
        const log = mLogs[s.session_id] || null;
        const status = log?.status || (!s.count_in_rate ? s.session_type : (s.finalized_at ? '결석' : '미체크'));
        return {
            session: s,
            weekday: getKoreanWeekday(s.session_id),
            status,
            isUnmarkedFinalized: (!log || !log.status) && s.count_in_rate && Boolean(s.finalized_at),
            mem: Boolean(log?.mem),
            reason_label: log?.reason_label || '',
            reason_detail: log?.reason_detail || ''
        };
    });

    return {
        member,
        streak,
        totalRegular: regularSessionsAsc.length,
        stats: { onTime, late, site, excused, absent, mem, rate },
        entries
    };
}

function renderMemberHistoryModal(memberId) {
    const info = buildMemberHistoryData(memberId);
    if (!info) return;

    const { member, streak, totalRegular, stats, entries } = info;

    const titleEl = document.getElementById('historyModalTitle');
    if (titleEl) titleEl.textContent = `${member.name} 출결 타임라인`;

    const subEl = document.getElementById('historyModalSubtitle');
    if (subEl) {
        subEl.textContent = `${member.gender}${member.grade ? ' · ' + member.grade : ''} · ${member.group_status} · 2027 체제 정규 ${totalRegular}회 기준`;
    }

    const streakEl = document.getElementById('historyStreakBadge');
    if (streakEl) {
        if (streak >= 2) {
            streakEl.textContent = `${streak}주 연속 결석`;
            streakEl.classList.remove('hidden');
        } else {
            streakEl.classList.add('hidden');
        }
    }

    const sumEl = document.getElementById('historySummaryGrid');
    if (sumEl) {
        sumEl.innerHTML = `
      <div class="hsum-box"><span>정시</span><strong style="color:var(--success)">${stats.onTime}</strong></div>
      <div class="hsum-box"><span>지각</span><strong style="color:var(--late)">${stats.late}</strong></div>
      <div class="hsum-box"><span>공결</span><strong style="color:var(--excused)">${stats.excused}</strong></div>
      <div class="hsum-box"><span>결석</span><strong style="color:#dc2626">${stats.absent}</strong></div>
      <div class="hsum-box"><span>암송</span><strong style="color:var(--mem)">${stats.mem}</strong></div>
      <div class="hsum-box"><span>출석률</span><strong>${(stats.rate * 100).toFixed(1)}%</strong></div>
    `;
    }

    const curFilter = state.historyFilter || 'all';
    document.querySelectorAll('#historyFilterGroup .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.hfilter === curFilter);
    });

    const visibleEntries = entries.filter((e) => {
        if (curFilter === 'present') return e.status === '출석' || e.status === '지각';
        if (curFilter === 'excused') return e.status === '공결';
        if (curFilter === 'absent') return e.status === '결석';
        if (curFilter === 'mem') return e.mem;
        return true;
    });

    const listEl = document.getElementById('historyTimelineList');
    if (!listEl) return;

    if (visibleEntries.length === 0) {
        listEl.innerHTML = '<div class="muted" style="padding:12px 4px;">해당 조건의 출결 기록이 없습니다.</div>';
        return;
    }

    listEl.innerHTML = visibleEntries.map((e) => {
        const dateDot = e.session.session_id.replace(/-/g, '.');
        const nonRegTag = !e.session.count_in_rate
            ? `<span class="tag tag-sub">${esc(e.session.session_type)}</span>`
            : '';
        const notePart = e.session.event_note ? `<span class="muted">${esc(e.session.event_note)}</span>` : '';

        let badgeCls = 'hbadge-muted';
        let statusLabel = e.status;
        if (e.status === '출석') { badgeCls = 'hbadge-ontime'; statusLabel = '정시'; }
        else if (e.status === '지각') { badgeCls = 'hbadge-late'; }
        else if (e.status === '공결') { badgeCls = 'hbadge-excused'; }
        else if (e.status === '결석') { badgeCls = 'hbadge-absent'; }

        const reasonParts = [e.reason_label, e.reason_detail].filter(Boolean);
        if (e.isUnmarkedFinalized && reasonParts.length === 0) reasonParts.push('미체크 마감');
        const reasonHtml = reasonParts.length
            ? `<div class="htime-reason">${esc(reasonParts.join(' · '))}</div>`
            : '';

        return `
      <div class="htime-row">
        <div class="htime-left">
          <div class="htime-date">
            <span>${esc(dateDot)} (${esc(e.weekday)})</span>
            ${nonRegTag}
            ${notePart}
          </div>
          ${reasonHtml}
        </div>
        <div class="htime-right">
          ${e.mem ? '<span class="hbadge hbadge-mem">암송 O</span>' : ''}
          <span class="hbadge ${badgeCls}">${esc(statusLabel)}</span>
        </div>
      </div>
    `;
    }).join('');
}

function copyMemberHistoryText() {
    if (!historyModalMemberId) return;
    const info = buildMemberHistoryData(historyModalMemberId);
    if (!info) return;

    const { member, streak, totalRegular, stats, entries } = info;
    const lines = [
        `[${member.name} (${member.gender}${member.grade ? '/' + member.grade : ''}) 대학부 출결 이력]`,
        `2027 체제 정규 ${totalRegular}회 기준 · 출석 ${stats.site}회(정시 ${stats.onTime}·지각 ${stats.late}) / 공결 ${stats.excused} / 결석 ${stats.absent} / 암송 ${stats.mem} / 출석률 ${(stats.rate * 100).toFixed(1)}%`
    ];
    if (streak >= 2) lines.push(`※ 최근 ${streak}주 연속 결석 (공결 제외)`);
    lines.push('');

    entries.forEach((e) => {
        const dateDot = e.session.session_id.replace(/-/g, '.');
        const rTxt = [e.reason_label, e.reason_detail].filter(Boolean).join('·');
        const extra = [e.mem ? '암송O' : '', rTxt].filter(Boolean).join(', ');
        lines.push(`- ${dateDot}(${e.weekday}): ${e.status}${extra ? ` (${extra})` : ''}`);
    });

    copyText(lines.join('\n'), `${member.name} 개인 출결 이력이 복사되었습니다.`);
}

/* ============================================================================
 * D. 개인별 누적 출석 · 지각 · 공결 · 암송 (2027 체제 · 연속 결석 배지 연동)
 * ========================================================================== */

function getAvailableTermYears() {
    const years = new Set(['2027']);
    (state.sessions || []).forEach((s) => {
        if (isIn2027Regime(s.session_id)) {
            const ty = getTermYear(s.session_id);
            if (Number(ty) >= 2027) years.add(ty);
        }
    });
    return Array.from(years).sort().reverse();
}

function getPeriodOptionsForUnit(unit) {
    const years = getAvailableTermYears();

    if (unit === 'year') {
        return years.map((y) => ({
            value: y,
            label: y === '2027' ? '2027년 전체 (26.12.26~)' : `${y}년 전체`
        }));
    }

    if (unit === 'quarter') {
        const out = [];
        years.forEach((y) => {
            out.push({
                value: `${y}-Q1`,
                label: y === '2027' ? '2027년 1분기 (12/26~3월)' : `${y}년 1분기 (1~3월)`
            });
            out.push({ value: `${y}-Q2`, label: `${y}년 2분기 (4~6월)` });
            out.push({ value: `${y}-Q3`, label: `${y}년 3분기 (7~9월)` });
            out.push({ value: `${y}-Q4`, label: `${y}년 4분기 (10~12월)` });
        });
        return out;
    }

    const out = [];
    const ascYears = [...years].sort();
    ascYears.forEach((y) => {
        if (y === '2027') {
            out.push({ value: '2026-12', label: '2026년 12월 (12/26 · 27체제 시작)' });
        }
        for (let m = 1; m <= 12; m++) {
            const mm = String(m).padStart(2, '0');
            out.push({ value: `${y}-${mm}`, label: `${y}년 ${m}월` });
        }
    });
    return out;
}

function getDefaultPeriodValue(unit) {
    const options = getPeriodOptionsForUnit(unit);
    const validSet = new Set(options.map((o) => o.value));

    if (isIn2027Regime(state.date)) {
        const candidate = unit === 'year'
            ? getTermYear(state.date)
            : unit === 'quarter'
                ? getTermQuarter(state.date)
                : getMonthKey(state.date);
        if (validSet.has(candidate)) return candidate;
    }

    if (unit === 'year') return '2027';
    if (unit === 'quarter') return '2027-Q1';
    return '2026-12';
}

function renderPersonalPeriodControls() {
    const unit = ['year', 'quarter', 'month'].includes(state.personalPeriodUnit)
        ? state.personalPeriodUnit
        : 'year';
    state.personalPeriodUnit = unit;

    document.querySelectorAll('#personalPeriodUnitGroup .seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.unit === unit);
    });

    const options = getPeriodOptionsForUnit(unit);
    const validSet = new Set(options.map((o) => o.value));
    if (!validSet.has(state.personalPeriodValue)) {
        state.personalPeriodValue = getDefaultPeriodValue(unit);
    }

    const select = document.getElementById('personalPeriodValueSelect');
    if (select) {
        select.innerHTML = options
            .map((o) => `<option value="${esc(o.value)}" ${o.value === state.personalPeriodValue ? 'selected' : ''}>${esc(o.label)}</option>`)
            .join('');
    }

    const found = options.find((o) => o.value === state.personalPeriodValue);
    return found ? found.label : state.personalPeriodValue;
}

function computePersonalStats() {
    const unit = state.personalPeriodUnit || 'year';
    const val = state.personalPeriodValue || '2027';
    const { byMember, loggedSessionIds, regularSessionsAsc } = buildLogIndexAndSessions();

    const matchedSessions = (state.sessions || []).filter((s) => {
        if (!isIn2027Regime(s.session_id)) return false;
        if (!s.count_in_rate) return false;
        if (!s.finalized_at && !loggedSessionIds.has(s.session_id)) return false;
        if (unit === 'year') return getTermYear(s.session_id) === val;
        if (unit === 'quarter') return getTermQuarter(s.session_id) === val;
        return getMonthKey(s.session_id) === val;
    });

    const validSessionIds = new Set(matchedSessions.map((s) => s.session_id));
    const totalSessions = validSessionIds.size;

    const bucket = {};
    (state.allLogsCompact || []).forEach((item) => {
        const [sid, mid, status, memFlag] = item;
        if (!validSessionIds.has(sid)) return;
        if (!bucket[mid]) {
            bucket[mid] = { on_time: 0, late: 0, excused: 0, absent: 0, mem: 0 };
        }
        if (status === '출석') bucket[mid].on_time++;
        else if (status === '지각') bucket[mid].late++;
        else if (status === '공결') bucket[mid].excused++;
        else if (status === '결석') bucket[mid].absent++;
        if (memFlag === 1 || memFlag === true) bucket[mid].mem++;
    });

    const rows = (state.members || []).map((m) => {
        const c = bucket[m.member_id] || { on_time: 0, late: 0, excused: 0, absent: 0, mem: 0 };
        const site = c.on_time + c.late;
        const denom = Math.max(0, totalSessions - c.excused);
        const rate = denom > 0 ? site / denom : 0;
        const memRate = site > 0 ? c.mem / site : 0;
        const streak = computeAbsentStreak(m, regularSessionsAsc, byMember);

        return {
            ...m,
            on_time: c.on_time,
            late: c.late,
            site,
            excused: c.excused,
            absent: c.absent,
            mem: c.mem,
            denom,
            rate,
            memRate,
            streak
        };
    });

    return { totalSessions, rows };
}

function sortPersonalRows(rows, sortKey) {
    if (sortKey === 'grade_desc' || sortKey === 'name_asc') {
        return sortMembers(rows, sortKey);
    }
    const copied = [...rows];
    return copied.sort((a, b) => {
        if (sortKey === 'ontime_desc') {
            if (b.on_time !== a.on_time) return b.on_time - a.on_time;
            if (a.late !== b.late) return a.late - b.late;
            if (b.mem !== a.mem) return b.mem - a.mem;
        } else if (sortKey === 'mem_desc') {
            if (b.mem !== a.mem) return b.mem - a.mem;
            if (b.site !== a.site) return b.site - a.site;
            if (b.on_time !== a.on_time) return b.on_time - a.on_time;
        } else if (sortKey === 'rate_desc') {
            if (Math.abs(b.rate - a.rate) > 1e-9) return b.rate - a.rate;
            if (b.site !== a.site) return b.site - a.site;
            if (b.on_time !== a.on_time) return b.on_time - a.on_time;
        } else if (sortKey === 'excused_desc') {
            if (b.excused !== a.excused) return b.excused - a.excused;
            if (b.site !== a.site) return b.site - a.site;
        } else if (sortKey === 'late_desc') {
            if (b.late !== a.late) return b.late - a.late;
            if (b.site !== a.site) return b.site - a.site;
        } else {
            if (b.site !== a.site) return b.site - a.site;
            if (b.on_time !== a.on_time) return b.on_time - a.on_time;
            if (a.late !== b.late) return a.late - b.late;
            if (b.excused !== a.excused) return b.excused - a.excused;
        }
        return a.name.localeCompare(b.name, 'ko');
    });
}

function getAwardTop(rows, field) {
    const maxVal = rows.reduce((mx, r) => Math.max(mx, r[field] || 0), 0);
    if (maxVal <= 0) return { value: 0, names: [] };
    const names = rows
        .filter((r) => (r[field] || 0) === maxVal)
        .map((r) => r.name)
        .sort((a, b) => a.localeCompare(b, 'ko'));
    return { value: maxVal, names };
}

function renderPersonalStatsView() {
    const periodLabel = renderPersonalPeriodControls();

    const warnEl = document.getElementById('personalBackendWarn');
    const hasCompactData = Array.isArray(state.allLogsCompact);
    if (warnEl) warnEl.classList.toggle('hidden', hasCompactData);

    const sortEl = document.getElementById('personalSortSelect');
    if (sortEl) sortEl.value = state.personalSort || 'site_desc';

    const { totalSessions, rows } = computePersonalStats();
    lastPersonalTotalSessions = totalSessions;

    const badgeEl = document.getElementById('personalSessionCountBadge');
    if (badgeEl) badgeEl.textContent = `기준 ${totalSessions}회`;

    const infoEl = document.getElementById('personalSessionInfo');
    if (infoEl) {
        infoEl.textContent = `${periodLabel} · 행을 누르면 개인 출결 타임라인 열림 · 출석률 = (정시+지각) ÷ (정규 ${totalSessions}회 − 공결)`;
    }

    const awardPool = rows.filter((m) => state.personalShowInactive || (m.active && m.group_status === '활동'));
    const topSite = getAwardTop(awardPool, 'site');
    const topOnTime = getAwardTop(awardPool, 'on_time');
    const topMem = getAwardTop(awardPool, 'mem');

    const awardEl = document.getElementById('personalAwardCards');
    if (awardEl) {
        awardEl.innerHTML = `
      <div class="award-card">
        <div class="award-card-head">
          <span class="award-title">최다 출석 (정시+지각)</span>
          <span class="award-score score-site">${topSite.value}회</span>
        </div>
        <div class="award-names">${topSite.names.length ? esc(topSite.names.join(', ')) : '<span class="muted">기록 없음</span>'}</div>
      </div>
      <div class="award-card">
        <div class="award-card-head">
          <span class="award-title">최다 정시 출석 (지각 제외)</span>
          <span class="award-score score-ontime">${topOnTime.value}회</span>
        </div>
        <div class="award-names">${topOnTime.names.length ? esc(topOnTime.names.join(', ')) : '<span class="muted">기록 없음</span>'}</div>
      </div>
      <div class="award-card">
        <div class="award-card-head">
          <span class="award-title">최다 암송</span>
          <span class="award-score score-mem">${topMem.value}회</span>
        </div>
        <div class="award-names">${topMem.names.length ? esc(topMem.names.join(', ')) : '<span class="muted">기록 없음</span>'}</div>
      </div>
    `;
    }

    const filtered = rows.filter((m) => {
        if (!state.personalShowInactive && (!m.active || m.group_status !== '활동')) return false;
        if (state.personalGender !== '전체' && m.gender !== state.personalGender) return false;
        if (!matchesKoreanQuery(m.name, state.personalSearch)) return false;
        return true;
    });

    const sorted = sortPersonalRows(filtered, state.personalSort || 'site_desc');
    lastPersonalRows = sorted;

    const listEl = document.getElementById('personalStatsList');
    if (!listEl) return;

    if (sorted.length === 0) {
        listEl.innerHTML = '<div class="muted">조건에 맞는 인원이 없습니다.</div>';
        return;
    }

    const headerHtml = `
    <div class="pstat-header">
      <span>순위</span>
      <span class="pstat-col-name">이름 · 구분</span>
      <span>정시</span>
      <span>지각</span>
      <span>출석합</span>
      <span>공결</span>
      <span>결석</span>
      <span>암송</span>
      <span style="text-align:right;">출석률</span>
    </div>
  `;

    const rowsHtml = sorted.map((m, idx) => {
        const rank = idx + 1;
        const rateStr = `${(m.rate * 100).toFixed(1)}%`;
        return `
      <div class="pstat-row is-clickable ${m.active ? '' : 'is-inactive'}" data-history-member-id="${esc(m.member_id)}" title="클릭하여 ${esc(m.name)} 출결 타임라인 보기">
        <div class="pstat-top-mobile">
          <span class="pstat-rank ${rank <= 3 ? 'rank-top' : ''}">${rank}</span>
          <div class="pstat-identity">
            <strong>${esc(m.name)}</strong>
            <span class="tag ${m.gender === '형제' ? 'tag-bro' : 'tag-sis'}">${esc(m.gender)}</span>
            ${m.grade ? `<span class="tag">${esc(m.grade)}</span>` : ''}
            ${m.streak >= 2 ? `<span class="tag tag-streak">${m.streak}주 연속결석</span>` : ''}
            ${m.group_status !== '활동' ? `<span class="tag tag-sub">${esc(m.group_status)}</span>` : ''}
          </div>
          <span class="pstat-rate">${rateStr}</span>
        </div>
        <div class="pstat-metrics">
          <div class="pstat-metric c-ontime"><span class="pstat-metric-label">정시</span>${m.on_time}</div>
          <div class="pstat-metric c-late"><span class="pstat-metric-label">지각</span>${m.late}</div>
          <div class="pstat-metric c-site"><span class="pstat-metric-label">출석합</span>${m.site}</div>
          <div class="pstat-metric c-excused"><span class="pstat-metric-label">공결</span>${m.excused}</div>
          <div class="pstat-metric c-absent"><span class="pstat-metric-label">결석</span>${m.absent}</div>
          <div class="pstat-metric c-mem"><span class="pstat-metric-label">암송</span>${m.mem}</div>
        </div>
      </div>
    `;
    }).join('');

    listEl.innerHTML = headerHtml + rowsHtml;
}

function getCurrentPeriodLabel() {
    const options = getPeriodOptionsForUnit(state.personalPeriodUnit || 'year');
    const found = options.find((o) => o.value === state.personalPeriodValue);
    return found ? found.label : String(state.personalPeriodValue || '2027');
}

function copyPersonalStatsText() {
    if (!lastPersonalRows.length) {
        if (callbacks.onToast) callbacks.onToast('복사할 개인별 집계 데이터가 없습니다.');
        return;
    }
    const periodLabel = getCurrentPeriodLabel();

    const lines = [
        `[대학부 개인별 누적 출석·암송 집계 | ${periodLabel}]`,
        `기준: 정규 교제 ${lastPersonalTotalSessions}회 (출석률 = 출석합 ÷ (기준 − 공결))`,
        ''
    ];

    lastPersonalRows.forEach((m, i) => {
        const rateStr = `${(m.rate * 100).toFixed(1)}%`;
        const streakNote = m.streak >= 2 ? ` [최근 ${m.streak}주 연속결석]` : '';
        lines.push(
            `${i + 1}. ${m.name}(${m.gender}${m.grade ? '/' + m.grade : ''})${streakNote} - 출석 ${m.site}회(정시 ${m.on_time}·지각 ${m.late}) / 공결 ${m.excused} / 결석 ${m.absent} / 암송 ${m.mem} / 출석률 ${rateStr}`
        );
    });

    copyText(lines.join('\n'), '개인별 누적 집계 텍스트가 복사되었습니다.');
}

function exportPersonalStatsCsv() {
    if (!lastPersonalRows.length) {
        if (callbacks.onToast) callbacks.onToast('내보낼 데이터가 없습니다.');
        return;
    }

    const headers = ['순위', 'ID', '이름', '성별', '학년', '상태', '정시', '지각', '출석합', '공결', '결석', '암송', '연속결석(공결제외)', '출석률(%)'];
    const csvRows = [headers.join(',')];

    lastPersonalRows.forEach((m, i) => {
        const cols = [
            i + 1,
            m.member_id,
            m.name,
            m.gender,
            m.grade || '',
            m.group_status,
            m.on_time,
            m.late,
            m.site,
            m.excused,
            m.absent,
            m.mem,
            m.streak,
            (m.rate * 100).toFixed(1)
        ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
        csvRows.push(cols.join(','));
    });

    const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const periodSlug = `${state.personalPeriodUnit || 'year'}_${state.personalPeriodValue || '2027'}`;
    link.download = `대학부_개인별누적집계_${periodSlug}.csv`;
    link.href = URL.createObjectURL(blob);
    link.click();
    URL.revokeObjectURL(link.href);

    if (callbacks.onToast) callbacks.onToast('개인별 누적 집계 CSV 파일이 저장되었습니다.');
}

/* ============================================================================
 * E. 공통 유틸 (클립보드 복사 · PNG 저장)
 * ========================================================================== */

async function copyText(text, successMsg) {
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
        if (callbacks.onToast) callbacks.onToast(successMsg);
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        if (callbacks.onToast) callbacks.onToast(successMsg);
    }
}

async function downloadReportPng() {
    if (typeof window.html2canvas === 'undefined') {
        if (callbacks.onToast) callbacks.onToast('이미지 캡처 라이브러리를 불러오지 못했습니다.');
        return;
    }

    const el = document.getElementById('reportCaptureArea');
    const prevTheme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const needTempLight = state.pngForceLight && prevTheme === 'dark';

    try {
        if (needTempLight) {
            document.documentElement.setAttribute('data-theme', 'light');
            renderAllCharts(state.report, { forceTheme: 'light', noAnim: true });
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }

        const bgColor = (needTempLight || prevTheme === 'light') ? '#ffffff' : '#151e31';
        const canvas = await window.html2canvas(el, {
            scale: 2,
            backgroundColor: bgColor,
            useCORS: true
        });

        const link = document.createElement('a');
        link.download = `${state.date}_대학부_출석보고서.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        if (callbacks.onToast) callbacks.onToast('보고서 PNG 이미지가 저장되었습니다.');
    } finally {
        if (needTempLight) {
            document.documentElement.setAttribute('data-theme', prevTheme);
            renderAllCharts(state.report, { forceTheme: prevTheme, noAnim: true });
        }
    }
}