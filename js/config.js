export const CONFIG = {
    // 배포한 Apps Script 원본 /exec URL을 여기에 넣어두면 처음 접속하는 임원 폰에도 자동 입력됨
    DEFAULT_GAS_URL: 'https://script.google.com/macros/s/AKfycbwdtvHgWNXFqaoalhCjLhTNJQrw6Gui4yUyXBHhMpEYLyVlPAJLHaZLh3Umy4WCMvnV/exec',
    DEFAULT_LATE_TIME: '15:30',
    STORAGE_KEYS: {
        GAS_URL: 'fa_gas_url_v2',
        CHECKER_NAME: 'fa_checker_name_v2',
        ADMIN_PIN: 'fa_admin_pin_session_v2',
        DRAFT_PREFIX: 'fa_draft_v2_',
        THEME: 'fa_theme_v2'
    }
};

// 2027 연합대학선교부 임원 목록 (체크 담당자 드롭박스 기준)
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

export function getNearestSaturdayKst() {
    const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const y = kst.getUTCFullYear();
    const m = kst.getUTCMonth();
    const dayDate = kst.getUTCDate();
    const dt = new Date(Date.UTC(y, m, dayDate));
    const day = dt.getUTCDay();
    const diff = day === 0 ? -1 : (6 - day + 7) % 7;
    dt.setUTCDate(dt.getUTCDate() + diff);
    return dt.toISOString().slice(0, 10);
}

export function getQuarter(dateStr) {
    const parts = String(dateStr || '').split('-');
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

// 학년 문자열에서 정렬 순위 추출 (미기재는 null 반환)
function parseGradeRank(gradeStr) {
    const s = String(gradeStr || '').trim();
    if (!s || s === '-') return null;
    if (s.includes('대학원')) return 10;
    const match = s.match(/\d+/);
    return match ? Number(match[0]) : null;
}

// 명단 정렬: grade_desc(기본 4→1) | grade_asc(1→4) | name_asc(가나다)
export function sortMembers(list, sortMode = 'grade_desc') {
    const copied = [...list];

    if (sortMode === 'name_asc') {
        return copied.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    }

    const isDesc = sortMode !== 'grade_asc';
    return copied.sort((a, b) => {
        const ra = parseGradeRank(a.grade);
        const rb = parseGradeRank(b.grade);

        // 학년 미기재 인원은 오름차순·내림차순 모두 맨 아래쪽(가나다순)으로 배치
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