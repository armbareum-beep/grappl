/**
 * 레퍼럴 어트리뷰션 (클라이언트 저장소)
 *
 * 링크(`/r/CODE` 또는 `?ref=CODE`)로 들어온 방문자의 코드를 로컬에 보관했다가
 * 로그인/체크아웃 시점에 자동으로 채워 넣는다. first-touch 기준으로 저장하며,
 * 유효기간(기본 30일)이 지나면 만료된다.
 */

const STORAGE_KEY = 'grapplay_referral';
const VISITOR_KEY = 'grapplay_referral_visitor';

/** 어트리뷰션 유효기간 (일) */
export const REFERRAL_ATTRIBUTION_DAYS = 30;

export type ReferralSource = 'link' | 'manual';

export interface StoredReferral {
    code: string;
    source: ReferralSource;
    /** epoch ms */
    capturedAt: number;
    landingPath?: string;
}

function safeGet(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        // Safari 프라이빗 모드 등에서 localStorage 접근 실패
        return null;
    }
}

function safeSet(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        /* 저장 실패는 무시 (어트리뷰션만 유실) */
    }
}

function safeRemove(key: string): void {
    try {
        localStorage.removeItem(key);
    } catch {
        /* noop */
    }
}

export function normalizeReferralCode(code: string | null | undefined): string {
    return (code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** 익명 방문자 식별자 (클릭 로그 중복 제거용) */
export function getVisitorId(): string {
    let id = safeGet(VISITOR_KEY);
    if (!id) {
        id = (globalThis.crypto?.randomUUID?.() ?? `v_${Date.now()}_${Math.random().toString(36).slice(2)}`);
        safeSet(VISITOR_KEY, id);
    }
    return id;
}

export function getStoredReferral(): StoredReferral | null {
    const raw = safeGet(STORAGE_KEY);
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw) as StoredReferral;
        if (!parsed?.code) return null;

        const ageDays = (Date.now() - (parsed.capturedAt || 0)) / (1000 * 60 * 60 * 24);
        if (ageDays > REFERRAL_ATTRIBUTION_DAYS) {
            safeRemove(STORAGE_KEY);
            return null;
        }

        return parsed;
    } catch {
        safeRemove(STORAGE_KEY);
        return null;
    }
}

export function getStoredReferralCode(): string | null {
    return getStoredReferral()?.code ?? null;
}

/**
 * 코드를 저장한다. first-touch 원칙에 따라 링크로 들어온 기존 코드는 덮어쓰지 않지만,
 * 사용자가 체크아웃에서 직접 입력한 코드(`manual`)는 항상 우선한다.
 */
export function storeReferral(
    code: string,
    source: ReferralSource = 'link',
    landingPath?: string
): StoredReferral | null {
    const normalized = normalizeReferralCode(code);
    if (!normalized) return null;

    const existing = getStoredReferral();
    if (existing && source === 'link' && existing.code !== normalized) {
        // 이미 다른 코드로 유입된 방문자 → 첫 코드 유지
        return existing;
    }

    const record: StoredReferral = {
        code: normalized,
        source,
        capturedAt: Date.now(),
        landingPath,
    };

    safeSet(STORAGE_KEY, JSON.stringify(record));
    return record;
}

export function clearStoredReferral(): void {
    safeRemove(STORAGE_KEY);
}

/**
 * 현재 URL의 `?ref=` / `?referral=` 파라미터를 읽어 저장한다.
 * 저장 후에는 주소창에서 파라미터를 제거해 공유 시 코드가 새어 나가지 않게 한다.
 */
export function captureReferralFromUrl(): string | null {
    if (typeof window === 'undefined') return null;

    const params = new URLSearchParams(window.location.search);
    const raw = params.get('ref') || params.get('referral') || params.get('r');
    const code = normalizeReferralCode(raw);
    if (!code) return null;

    storeReferral(code, 'link', window.location.pathname);

    params.delete('ref');
    params.delete('referral');
    params.delete('r');
    const query = params.toString();
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);

    return code;
}

/** 공유용 초대 링크 */
export function buildReferralLink(code: string, path = '/pricing'): string {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://grapplay.com';
    const normalized = normalizeReferralCode(code);
    return `${origin}/r/${normalized}${path && path !== '/pricing' ? `?next=${encodeURIComponent(path)}` : ''}`;
}
