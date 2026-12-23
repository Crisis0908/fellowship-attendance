import { CONFIG } from './config.js';

const LOCAL_PIN_KEY = 'fa_admin_pin_local_v2';
const REMEMBER_PIN_KEY = 'fa_remember_pin_v2';

export function getGasUrl() {
    return localStorage.getItem(CONFIG.STORAGE_KEYS.GAS_URL) || CONFIG.DEFAULT_GAS_URL || '';
}

export function setGasUrl(url) {
    localStorage.setItem(CONFIG.STORAGE_KEYS.GAS_URL, String(url || '').trim());
}

export function getRememberPin() {
    const saved = localStorage.getItem(REMEMBER_PIN_KEY);
    return saved === null ? true : saved === 'true';
}

export function getPin() {
    return (
        sessionStorage.getItem(CONFIG.STORAGE_KEYS.ADMIN_PIN) ||
        localStorage.getItem(LOCAL_PIN_KEY) ||
        ''
    );
}

export function setPin(pin, remember = getRememberPin()) {
    const clean = String(pin || '').trim();
    if (!clean) {
        clearPin();
        return;
    }
    sessionStorage.setItem(CONFIG.STORAGE_KEYS.ADMIN_PIN, clean);
    localStorage.setItem(REMEMBER_PIN_KEY, remember ? 'true' : 'false');
    if (remember) {
        localStorage.setItem(LOCAL_PIN_KEY, clean);
    } else {
        localStorage.removeItem(LOCAL_PIN_KEY);
    }
}

export function clearPin() {
    sessionStorage.removeItem(CONFIG.STORAGE_KEYS.ADMIN_PIN);
    localStorage.removeItem(LOCAL_PIN_KEY);
}

export function getCheckerName() {
    return localStorage.getItem(CONFIG.STORAGE_KEYS.CHECKER_NAME) || '임원';
}

export function setCheckerName(name) {
    localStorage.setItem(CONFIG.STORAGE_KEYS.CHECKER_NAME, String(name || '임원').trim());
}

function assertUrl(urlOverride) {
    const url = String(urlOverride || getGasUrl()).trim();
    if (!url) throw new Error('Apps Script 웹 앱 URL(/exec)이 설정되지 않았습니다.');
    if (url.includes('script.googleusercontent.com/macros/echo')) {
        throw new Error('임시 echo 주소가 아닌 원본 /exec 주소를 입력해 주세요.');
    }
    return url;
}

async function requestGet(params, urlOverride) {
    const baseUrl = assertUrl(urlOverride);
    const qs = new URLSearchParams(params).toString();
    const sep = baseUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${baseUrl}${sep}${qs}`, {
        method: 'GET',
        redirect: 'follow'
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '요청 처리에 실패했습니다.');
    return data;
}

async function requestPost(payload) {
    const baseUrl = assertUrl();
    // GAS CORS preflight(OPTIONS) 우회를 위해 text/plain으로 JSON 문자열 전송
    const res = await fetch(baseUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...payload, pin: getPin() })
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '저장에 실패했습니다.');
    return data;
}

export function apiPing(urlOverride) {
    return requestGet({ action: 'ping' }, urlOverride);
}

export function apiBootstrap(date) {
    const params = { action: 'bootstrap', pin: getPin() };
    if (date) params.date = date;
    return requestGet(params);
}

export function apiGetReport(date) {
    return requestGet({ action: 'getReport', pin: getPin(), date });
}

export function apiSaveSession(session) {
    return requestPost({ action: 'saveSession', session });
}

export function apiSaveAttendance({ session_id, checked_by, session_meta, records }) {
    return requestPost({
        action: 'saveAttendance',
        session_id,
        checked_by,
        session_meta,
        records
    });
}

export function apiFinalizeSession({ session_id, checked_by, auto_mark_no_contact, session_meta }) {
    return requestPost({
        action: 'finalizeSession',
        session_id,
        checked_by,
        auto_mark_no_contact,
        session_meta
    });
}

export function apiUpsertMember(member) {
    return requestPost({ action: 'upsertMember', member });
}

export function apiUpsertReason(reason) {
    return requestPost({ action: 'upsertReason', reason });
}

export function apiResetSession(session_id) {
    return requestPost({ action: 'resetSession', session_id });
}