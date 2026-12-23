import { esc, getKoreanWeekday, matchesKoreanQuery, sortMembers } from './config.js?v=2.6.0';
import { state } from './state.js?v=2.6.0';

// 2027년 체제 기준일: 새 임원진 첫 교제(2026-12-26)부터 2027년 1분기(2027-Q1)에 귀속
const TERM_2027_START = '2026-12-26';

const charts = {
    status: null,
    gender: null,
    trend: null,
    reason: null
};

let callbacks = {};
let lastPersonalRows = [];
let lastPersonalTotalSessions = 0;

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
        const { ctx } = chart;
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

        const totalLabelY = {};
        if (isStackedBar) {
            const firstBarMeta = chart.getDatasetMeta(0);
            ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif';
            ctx.fillStyle = textColor;
            Object.entries(stackedTotals).forEach(([idxStr, total]) => {
                const i = Number(idxStr);
                const barEl = firstBarMeta.data[i];
                if (!barEl || total <= 0) return;
                const labelY = stackedTopY[i] - 11;
                totalLabelY[i] = labelY;
                ctx.fillText(`${total}명`, barEl.x, labelY);
            });
        }

        lineLabels.forEach((item) => {
            let cy = item.y - 14;
            if (totalLabelY[item.i] !== undefined && Math.abs(cy - totalLabelY[item.i]) < 18) {
                cy = item.y + 15;
            }
            drawRoundedPill(ctx, item.x, cy, String(item.val), surfaceBg, item.color, item.color);
        });

        ctx.restore();
    }
};

export function initReportView(handlers) {
    callbacks = handlers || {};

    document.getElementById('reportSubTabBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.subtab-btn');
        if (!btn) return;
        state.reportSubTab = btn.dataset.subtab;
        renderReportView();
    });

    document.getElementById('reportDateSelect')?.addEventListener('change', (e) => {
        if (e.target.value && callbacks.onDateChange) {
            callbacks.onDateChange(e.target.value);
        }
    });

    document.getElementById('trendRangeSelect')?.addEventListener('change', (e) => {
        state.trendRange = Number(e.target.value) || 0;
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

    document.getElementById('btnCopyPersonalStats')?.addEventListener('click', copyPersonalStatsText);
    document.getElementById('btnExportPersonalCsv')?.addEventListener('click', exportPersonalStatsCsv);
}

export function renderReportView(opts = {}) {
    const activeSub = state.reportSubTab || 'weekly';

    document.querySelectorAll('#reportSubTabBar .subtab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.subtab === activeSub);
    });
    document.getElementById('reportPanelWeekly')?.classList.toggle('hidden', activeSub !== 'weekly');
    document.getElementById('reportPanelPersonal')?.classList.toggle('hidden', activeSub !== 'personal');

    renderWeeklyPanel(opts);
    renderPersonalStatsView();
}

/* ============================================================================
 * A. 주간 보고서 · 4종 그래프 (통일형 문구 + 요일 자동 표기)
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
    const dateSet = new Set([state.date]);
    state.weeklySummaries.forEach((s) => dateSet.add(s.session_id));
    state.sessions.forEach((s) => dateSet.add(s.session_id));

    const dates = Array.from(dateSet).sort().reverse();
    select.innerHTML = dates.map((d) => {
        const wd = getKoreanWeekday(d);
        const dayTag = wd ? ` (${wd})` : '';
        const sum = state.weeklySummaries.find((s) => s.session_id === d);
        const label = sum
            ? `${d}${dayTag} (${sum.session_type} · 출석 ${sum.site_attended_cnt}명)`
            : `${d}${dayTag} (미마감)`;
        return `<option value="${esc(d)}" ${d === state.date ? 'selected' : ''}>${esc(label)}</option>`;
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
      <h4>형제 현장 출석 (${r.brother_cnt}명)</h4>
      <div class="name-list">${r.attended_brothers.length ? esc(r.attended_brothers.join(', ')) : '<span class="muted">없음</span>'}</div>
    </div>
    <div class="name-card">
      <h4>자매 현장 출석 (${r.sister_cnt}명)</h4>
      <div class="name-list">${r.attended_sisters.length ? esc(r.attended_sisters.join(', ')) : '<span class="muted">없음</span>'}</div>
    </div>
    <div class="name-card">
      <h4>말씀 암송 (${r.memorization_cnt}명)</h4>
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
            labels: ['정시 출석', '지각', '공결', '결석'],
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
                legend: { position: 'bottom', labels: { color: pal.text, padding: 14 } },
                valueLabelPlugin: {
                    textColor: pal.text,
                    mutedColor: pal.muted,
                    surfaceBg: pal.surfaceBg,
                    centerTitle: `${r.site_attended_cnt}명`,
                    centerSub: `현장 출석 (${(r.attendance_rate * 100).toFixed(1)}%)`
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
                { label: '현장 출석', data: [r.brother_cnt, r.sister_cnt], backgroundColor: '#2563eb', borderRadius: 4 },
                { label: '말씀 암송', data: [broMem, sisMem], backgroundColor: '#7c3aed', borderRadius: 4 }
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
                legend: { position: 'bottom', labels: { color: pal.text, padding: 14 } },
                valueLabelPlugin: { textColor: pal.text, surfaceBg: pal.surfaceBg }
            }
        }
    });
}

function renderTrendChart(opts = {}) {
    destroyChart('trend');
    const ctx = document.getElementById('chartWeeklyTrend');
    if (!ctx) return;
    const pal = getChartPalette(opts.forceTheme);
    let list = [...state.weeklySummaries];
    if (state.trendRange > 0 && list.length > state.trendRange) {
        list = list.slice(-state.trendRange);
    }

    const labels = list.map((s) => {
        const wd = getKoreanWeekday(s.session_id);
        const dayTag = wd ? `(${wd})` : '';
        const extra = s.count_in_rate ? '' : `·${s.session_type}`;
        return `${s.session_id.slice(5)}${dayTag}${extra}`;
    });

    const maxVal = Math.max(
        ...list.map((s) => Math.max((s.brother_cnt || 0) + (s.sister_cnt || 0), s.memorization_cnt || 0)),
        1
    );
    const suggestedMax = Math.ceil(maxVal * 1.25) + 1;

    charts.trend = new window.Chart(ctx, {
        type: 'bar',
        plugins: [valueLabelPlugin],
        data: {
            labels,
            datasets: [
                {
                    label: '형제 출석',
                    data: list.map((s) => s.brother_cnt),
                    backgroundColor: '#3b82f6',
                    stack: 'att',
                    order: 2,
                    maxBarThickness: 54,
                    borderRadius: 4
                },
                {
                    label: '자매 출석',
                    data: list.map((s) => s.sister_cnt),
                    backgroundColor: '#f472b6',
                    stack: 'att',
                    order: 2,
                    maxBarThickness: 54,
                    borderRadius: 4
                },
                {
                    type: 'line',
                    label: '암송 인원',
                    data: list.map((s) => s.memorization_cnt),
                    borderColor: '#10b981',
                    backgroundColor: '#10b981',
                    borderWidth: 2.5,
                    tension: 0.25,
                    pointRadius: 4,
                    stack: 'mem',
                    order: 1
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: opts.noAnim ? false : { duration: 220 },
            layout: { padding: { top: 24, bottom: 4 } },
            scales: {
                x: { stacked: true, ticks: { color: pal.text }, grid: { display: false } },
                y: {
                    stacked: true,
                    beginAtZero: true,
                    suggestedMax,
                    ticks: { precision: 0, color: pal.muted },
                    grid: { color: pal.grid }
                }
            },
            plugins: {
                legend: { position: 'bottom', labels: { color: pal.text, padding: 14 } },
                valueLabelPlugin: {
                    textColor: pal.text,
                    surfaceBg: pal.surfaceBg,
                    showStackTotal: true
                }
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
 * B. 개인별 누적 출석 · 지각 · 공결 · 암송 (2027 체제 · 년/분기/월)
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

    // 2027년 체제(2026-12-26 이후) 중 출석률 분모 반영(count_in_rate = TRUE) 교제 기준
    const matchedSessions = (state.sessions || []).filter((s) => {
        if (!isIn2027Regime(s.session_id)) return false;
        if (!s.count_in_rate) return false;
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
            memRate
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
        infoEl.textContent = `${periodLabel} · 출석률 = (정시+지각) ÷ (정규 교제 ${totalSessions}회 − 공결)`;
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
          <span class="award-title">최다 현장 출석 (정시+지각)</span>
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
          <span class="award-title">최다 말씀 암송</span>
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
      <div class="pstat-row ${m.active ? '' : 'is-inactive'}">
        <div class="pstat-top-mobile">
          <span class="pstat-rank ${rank <= 3 ? 'rank-top' : ''}">${rank}</span>
          <div class="pstat-identity">
            <strong>${esc(m.name)}</strong>
            <span class="tag ${m.gender === '형제' ? 'tag-bro' : 'tag-sis'}">${esc(m.gender)}</span>
            ${m.grade ? `<span class="tag">${esc(m.grade)}</span>` : ''}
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
        lines.push(
            `${i + 1}. ${m.name}(${m.gender}${m.grade ? '/' + m.grade : ''}) - 출석 ${m.site}회(정시 ${m.on_time}·지각 ${m.late}) / 공결 ${m.excused} / 결석 ${m.absent} / 암송 ${m.mem} / 출석률 ${rateStr}`
        );
    });

    copyText(lines.join('\n'), '개인별 누적 집계 텍스트가 복사되었습니다.');
}

function exportPersonalStatsCsv() {
    if (!lastPersonalRows.length) {
        if (callbacks.onToast) callbacks.onToast('내보낼 데이터가 없습니다.');
        return;
    }

    const headers = ['순위', 'ID', '이름', '성별', '학년', '상태', '정시', '지각', '현장출석합', '공결', '결석', '암송', '출석률(%)'];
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
 * C. 공통 유틸 (클립보드 복사 · PNG 저장)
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