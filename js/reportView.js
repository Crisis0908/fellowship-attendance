import { esc } from './config.js';
import { state } from './state.js';

const charts = {
  status: null,
  gender: null,
  trend: null,
  reason: null
};

let callbacks = {};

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

  document.getElementById('reportDateSelect').addEventListener('change', (e) => {
    if (e.target.value && callbacks.onDateChange) {
      callbacks.onDateChange(e.target.value);
    }
  });

  document.getElementById('trendRangeSelect').addEventListener('change', (e) => {
    state.trendRange = Number(e.target.value) || 0;
    renderTrendChart();
  });

  const pngLightEl = document.getElementById('pngForceLightToggle');
  pngLightEl.checked = state.pngForceLight;
  pngLightEl.addEventListener('change', () => {
    state.pngForceLight = pngLightEl.checked;
  });

  document.getElementById('btnCopyAdminReport').addEventListener('click', () => {
    copyText(state.report?.report_text_admin, '임원용 전체 보고서가 복사되었습니다.');
  });

  document.getElementById('btnCopyPublicReport').addEventListener('click', () => {
    copyText(state.report?.report_text_public, '공지용 보고서(연락X 제외)가 복사되었습니다.');
  });

  document.getElementById('btnDownloadPng').addEventListener('click', downloadReportPng);
}

export function renderReportView(opts = {}) {
  renderDateDropdown();
  const r = state.report;
  if (!r) return;

  const dateDot = r.session_id.replace(/-/g, '.');
  document.getElementById('reportTitle').textContent = `${dateDot} 대학부 토요교제 출석 보고서`;
  document.getElementById('reportSubtitle').textContent =
    `${r.quarter} · ${r.session_type}${r.event_note ? ` · ${r.event_note}` : ''} · 활동 총원 ${r.active_total}명`;

  document.getElementById('kpiSite').textContent = `${r.site_attended_cnt}명`;
  document.getElementById('kpiExcused').textContent = `${r.excused_cnt}명`;
  document.getElementById('kpiAttRate').textContent = `${(r.attendance_rate * 100).toFixed(1)}%`;
  document.getElementById('kpiMem').textContent = `${r.memorization_cnt}명 (${(r.memorization_rate * 100).toFixed(1)}%)`;

  renderNameCards(r);
  document.getElementById('reportTextPreview').textContent = r.report_text_admin || '';

  renderAllCharts(r, opts);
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
  const dateSet = new Set([state.date]);
  state.weeklySummaries.forEach((s) => dateSet.add(s.session_id));
  state.sessions.forEach((s) => dateSet.add(s.session_id));

  const dates = Array.from(dateSet).sort().reverse();
  select.innerHTML = dates.map((d) => {
    const sum = state.weeklySummaries.find((s) => s.session_id === d);
    const label = sum
      ? `${d} (${sum.session_type} · 출석 ${sum.site_attended_cnt}명)`
      : `${d} (미마감)`;
    return `<option value="${esc(d)}" ${d === state.date ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');
}

function renderNameCards(r) {
  const container = document.getElementById('reportNameCards');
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
  const pal = getChartPalette(opts.forceTheme);
  const ctx = document.getElementById('chartStatusDonut');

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

  const ctx = document.getElementById('chartGenderBar');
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
  const pal = getChartPalette(opts.forceTheme);
  let list = [...state.weeklySummaries];
  if (state.trendRange > 0 && list.length > state.trendRange) {
    list = list.slice(-state.trendRange);
  }

  const labels = list.map((s) => s.session_id.slice(5) + (s.count_in_rate ? '' : `(${s.session_type})`));
  const maxVal = Math.max(
    ...list.map((s) => Math.max((s.brother_cnt || 0) + (s.sister_cnt || 0), s.memorization_cnt || 0)),
    1
  );
  const suggestedMax = Math.ceil(maxVal * 1.25) + 1;

  const ctx = document.getElementById('chartWeeklyTrend');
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
  const pal = getChartPalette(opts.forceTheme);
  const entries = Object.entries(r.reason_counts || {}).sort((a, b) => b[1] - a[1]);
  const colorMap = {};
  state.reasons.forEach((item) => { colorMap[item.label] = item.color_hex; });

  const labels = entries.length ? entries.map(([k]) => k) : ['사유 기록 없음'];
  const values = entries.length ? entries.map(([, v]) => v) : [0];
  const colors = entries.length ? entries.map(([k]) => colorMap[k] || '#64748b') : ['#94a3b8'];

  const maxVal = Math.max(...values, 1);
  const suggestedMax = Math.ceil(maxVal * 1.18) + 1;

  const ctx = document.getElementById('chartReasonBar');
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