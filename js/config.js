export const CONFIG = {
    // 배포한 Apps Script 원본 /exec URL을 여기에 입력
    DEFAULT_GAS_URL: 'https://script.google.com/macros/s/AKfycbwdtvHgWNXFqaoalhCjLhTNJQrw6Gui4yUyXBHhMpEYLyVlPAJLHaZLh3Umy4WCMvnV/exec',
    DEFAULT_LATE_TIME: '15:30',
    DEFAULT_LATE_TIME_SAT: '15:30', // 방학 토요일 교제 지각 기준
    DEFAULT_LATE_TIME_MON: '19:50', // 학기 월요일 교제 지각 기준
    STORAGE_KEYS: {
        GAS_URL: 'fa_gas_url_v2',
        CHECKER_NAME: 'fa_checker_name_v2',
        ADMIN_PIN: 'fa_admin_pin_session_v2',
        DRAFT_PREFIX: 'fa_draft_v2_',
        THEME: 'fa_theme_v2'
    }
};

export const OFFICER_OPTIONS = [
    '연합장 권진호',
    '대학부장 김성진',
    '총무 권보승',
    '부총무 최우빈',
    '자매부장 김환희',
    '자매차장 이주원',
    '회계 조예은',
    '서기 김은진'
];

export function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function nowKstStr() {
    const d = new Date(Date.now() + 9 * 60 * 60 * 1000);
    return d.toISOString().replace('T', ' ').slice(0, 19);
}

// 방학 구간(토요일 교제): 1·2·7·8월 및 12월 21일 이후
export function isVacationDate(y, m, d) {
    return m === 1 || m === 2 || m === 7 || m === 8 || (m === 12 && d >= 21);
}

export function getKoreanWeekday(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
    const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
    return ['일', '월', '화', '수', '목', '금', '토'][day] || '';
}

// 선택한 날짜의 요일/시즌에 따라 자동지각 기준 시각 반환 (토=15:30, 월=19:50)
export function getDefaultLateTimeForDate(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) {
        return CONFIG.DEFAULT_LATE_TIME_SAT;
    }
    const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
    if (day === 6) return CONFIG.DEFAULT_LATE_TIME_SAT;
    if (day === 1) return CONFIG.DEFAULT_LATE_TIME_MON;
    return isVacationDate(parts[0], parts[1], parts[2])
        ? CONFIG.DEFAULT_LATE_TIME_SAT
        : CONFIG.DEFAULT_LATE_TIME_MON;
}

// 앱 실행 시 기본 교제 날짜 자동 선택 (방학=토요일, 학기=월요일)
export function getDefaultFellowshipDateKst() {
    const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const baseUtc = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
    const dayMs = 24 * 60 * 60 * 1000;

    // 어제가 교제 당일(방학 토요일 또는 학기 월요일)이면 어제 날짜 유지
    const yest = new Date(baseUtc - dayMs);
    const yDay = yest.getUTCDay();
    const yVac = isVacationDate(yest.getUTCFullYear(), yest.getUTCMonth() + 1, yest.getUTCDate());
    if ((yVac && yDay === 6) || (!yVac && yDay === 1)) {
        return yest.toISOString().slice(0, 10);
    }

    // 오늘부터 최대 7일 이내 해당 시즌 요일(방학=토, 학기=월) 탐색
    for (let offset = 0; offset <= 7; offset++) {
        const cand = new Date(baseUtc + offset * dayMs);
        const cVac = isVacationDate(cand.getUTCFullYear(), cand.getUTCMonth() + 1, cand.getUTCDate());
        const targetDay = cVac ? 6 : 1;
        if (cand.getUTCDay() === targetDay) {
            return cand.toISOString().slice(0, 10);
        }
    }
    return new Date(baseUtc).toISOString().slice(0, 10);
}

// 구버전 참조 호환용 별칭
export const getNearestSaturdayKst = getDefaultFellowshipDateKst;

export function getQuarter(dateStr) {
    const s = String(dateStr || '');
    if (s >= '2026-12-26' && s <= '2026-12-31') return '2027-Q1';
    const parts = s.split('-');
    if (parts.length !== 3) return '';
    return `${parts[0]}-Q${Math.ceil(Number(parts[1]) / 3)}`;
}

export function isAfterLateTime(lateTimeHHMM) {
    if (!lateTimeHHMM || !lateTimeHHMM.includes(':')) return false;
    const [hh, mm] = lateTimeHHMM.split(':').map(Number);
    const now = new Date();
    const curMinutes = now.getHours() * 60 + now.getMinutes();
    return curMinutes > hh * 60 + mm;
}

const CHOSEONG = [
    'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
    'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'
];

function extractChoseong(text) {
    let out = '';
    for (const ch of String(text || '')) {
        const code = ch.charCodeAt(0) - 0xac00;
        if (code >= 0 && code <= 11171) {
            out += CHOSEONG[Math.floor(code / 588)];
        } else {
            out += ch;
        }
    }
    return out;
}

export function matchesKoreanQuery(target, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const t = String(target || '').toLowerCase();
    if (t.includes(q)) return true;
    return extractChoseong(target).includes(q);
}

function parseGradeRank(gradeStr) {
    const s = String(gradeStr || '').trim();
    if (!s || s === '-') return null;
    if (s.includes('대학원')) return 10;
    const match = s.match(/\d+/);
    return match ? Number(match[0]) : null;
}

export function sortMembers(list, sortMode = 'grade_desc') {
    const copied = [...list];

    if (sortMode === 'name_asc') {
        return copied.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    }

    const isDesc = sortMode !== 'grade_asc';
    return copied.sort((a, b) => {
        const ra = parseGradeRank(a.grade);
        const rb = parseGradeRank(b.grade);

        if (ra === null && rb === null) return a.name.localeCompare(b.name, 'ko');
        if (ra === null) return 1;
        if (rb === null) return -1;

        if (ra !== rb) return isDesc ? (rb - ra) : (ra - rb);
        return a.name.localeCompare(b.name, 'ko');
    });
}

export function getEffectiveTheme() {
    const saved = localStorage.getItem(CONFIG.STORAGE_KEYS.THEME);
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
}

export function applyTheme(theme) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);
    const btn = document.getElementById('btnToggleTheme');
    if (btn) {
        btn.textContent = normalized === 'dark' ? '라이트 모드' : '다크 모드';
    }
    return normalized;
}

export function initTheme() {
    return applyTheme(getEffectiveTheme());
}

export function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    localStorage.setItem(CONFIG.STORAGE_KEYS.THEME, next);
    return applyTheme(next);
}