/**
 * 레퍼럴 시스템 API
 *
 *  · 인플루언서 프로그램: 코드로 결제 발생 시 결제액의 30%(기본) 커미션 적립
 *  · 친구 추천 프로그램: 첫 구독 결제 시 추천인/피추천인 각 1개월 무료
 *
 * 새 테이블은 아직 database.types.ts 에 반영되지 않았으므로 rpc/from 호출에
 * `as any` 캐스팅을 사용한다 (프로젝트 내 다른 신규 테이블과 동일한 방식).
 */
import { supabase } from './supabase';
import { getVisitorId, normalizeReferralCode } from './referral';

export type ReferralProgram = 'influencer' | 'friend';
export type ReferralConversionStatus = 'pending' | 'approved' | 'paid' | 'void' | 'rewarded';

export interface ReferralValidation {
    valid: boolean;
    code?: string;
    program?: ReferralProgram;
    owner_name?: string | null;
    reward_months?: number;
    commission_rate?: number;
    reason?: string;
    message?: string;
}

export interface ReferralSummary {
    friend: {
        code: string | null;
        reward_months: number;
        invited_count: number;
        converted_count: number;
        months_earned: number;
    };
    influencer?: {
        code: string;
        commission_rate: number;
        commission_scope: 'first' | 'recurring';
        clicks: number;
        conversions: number;
        pending_amount: number;
        paid_amount: number;
    };
}

export interface AdminReferralCode {
    id: string;
    code: string;
    program: ReferralProgram;
    display_name: string | null;
    owner_user_id: string | null;
    owner_name: string | null;
    owner_email: string | null;
    commission_rate: number;
    commission_scope: 'first' | 'recurring';
    reward_months: number;
    is_active: boolean;
    max_uses: number | null;
    used_count: number;
    expires_at: string | null;
    notes: string | null;
    clicks: number;
    signups: number;
    conversions: number;
    gross_revenue: number;
    pending_commission: number;
    paid_commission: number;
    created_at: string;
}

export interface ReferralConversion {
    id: string;
    referral_code_id: string;
    referrer_user_id: string | null;
    referred_user_id: string;
    program: ReferralProgram;
    payment_mode: string | null;
    payment_amount: number;
    currency: string;
    commission_rate: number;
    commission_amount: number;
    status: ReferralConversionStatus;
    external_payment_id: string | null;
    payment_method: string | null;
    is_renewal: boolean;
    admin_note: string | null;
    paid_at: string | null;
    created_at: string;
}

/** 코드 유효성 검사 (비로그인 상태에서도 호출 가능) */
export async function validateReferralCode(code: string): Promise<ReferralValidation> {
    const normalized = normalizeReferralCode(code);
    if (!normalized) {
        return { valid: false, reason: 'empty', message: '코드를 입력해주세요.' };
    }

    const { data, error } = await (supabase.rpc as any)('validate_referral_code', { p_code: normalized });

    if (error) {
        console.error('[referral] validate failed:', error);
        return { valid: false, reason: 'error', message: '코드 확인 중 오류가 발생했습니다.' };
    }

    return (data ?? { valid: false, reason: 'error' }) as ReferralValidation;
}

/** 레퍼럴 링크 클릭 로깅 (실패해도 사용자 흐름을 막지 않는다) */
export async function logReferralClick(code: string, landingPath?: string): Promise<void> {
    const normalized = normalizeReferralCode(code);
    if (!normalized) return;

    try {
        await (supabase.rpc as any)('log_referral_click', {
            p_code: normalized,
            p_visitor_id: getVisitorId(),
            p_landing_path: landingPath ?? (typeof window !== 'undefined' ? window.location.pathname : null),
            p_referrer_url: typeof document !== 'undefined' ? document.referrer || null : null,
            p_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
        });
    } catch (err) {
        console.warn('[referral] click log failed:', err);
    }
}

/** 로그인한 사용자에게 코드를 연결 (first-touch) */
export async function attachReferral(
    code: string,
    source: 'link' | 'manual' = 'link'
): Promise<{ attached: boolean; program?: ReferralProgram; reason?: string; message?: string }> {
    const normalized = normalizeReferralCode(code);
    if (!normalized) return { attached: false, reason: 'empty' };

    const { data, error } = await (supabase.rpc as any)('attach_referral', {
        p_code: normalized,
        p_source: source,
    });

    if (error) {
        console.error('[referral] attach failed:', error);
        return { attached: false, reason: 'error', message: error.message };
    }

    return data as { attached: boolean; program?: ReferralProgram; reason?: string; message?: string };
}

/** 내 추천 코드 (없으면 발급) */
export async function ensureMyReferralCode(): Promise<{ code: string | null; reward_months: number }> {
    const { data, error } = await (supabase.rpc as any)('ensure_friend_referral_code', {});

    if (error) {
        console.error('[referral] ensure code failed:', error);
        return { code: null, reward_months: 1 };
    }

    return data as { code: string | null; reward_months: number };
}

/** 초대 페이지용 요약 */
export async function getMyReferralSummary(): Promise<ReferralSummary | null> {
    const { data, error } = await (supabase.rpc as any)('get_my_referral_summary', {});

    if (error) {
        console.error('[referral] summary failed:', error);
        return null;
    }

    return data as ReferralSummary;
}

/** 내가 초대해서 보상을 받은 내역 */
export async function getMyReferralRewards(): Promise<
    { id: string; role: 'referrer' | 'referee'; months: number; subscription_end_after: string | null; created_at: string }[]
> {
    const { data, error } = await (supabase.from as any)('referral_rewards')
        .select('id, role, months, subscription_end_after, created_at')
        .order('created_at', { ascending: false })
        .limit(50);

    if (error) {
        console.error('[referral] rewards failed:', error);
        return [];
    }

    return data ?? [];
}

// ---------------------------------------------------------------------------
// 관리자
// ---------------------------------------------------------------------------

export async function getReferralCodesAdmin(program?: ReferralProgram): Promise<AdminReferralCode[]> {
    const { data, error } = await (supabase.rpc as any)('get_referral_codes_admin', {
        p_program: program ?? null,
    });

    if (error) {
        console.error('[referral] admin codes failed:', error);
        return [];
    }

    return (data ?? []) as AdminReferralCode[];
}

export async function createInfluencerCode(params: {
    ownerUserId: string;
    code?: string;
    displayName?: string;
    commissionRate?: number;
    commissionScope?: 'first' | 'recurring';
    maxUses?: number | null;
    expiresAt?: string | null;
    notes?: string | null;
}): Promise<{ data: any; error: any }> {
    const { data, error } = await (supabase.rpc as any)('create_influencer_code', {
        p_owner_user_id: params.ownerUserId,
        p_code: params.code ? normalizeReferralCode(params.code) : null,
        p_display_name: params.displayName || null,
        p_commission_rate: params.commissionRate ?? 0.3,
        p_commission_scope: params.commissionScope ?? 'first',
        p_max_uses: params.maxUses ?? null,
        p_expires_at: params.expiresAt || null,
        p_notes: params.notes || null,
    });

    return { data, error };
}

export async function updateReferralCode(
    id: string,
    updates: Partial<{
        is_active: boolean;
        commission_rate: number;
        commission_scope: 'first' | 'recurring';
        display_name: string | null;
        max_uses: number | null;
        expires_at: string | null;
        notes: string | null;
    }>
): Promise<{ error: any }> {
    const { error } = await (supabase.from as any)('referral_codes')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', id);

    return { error };
}

export async function getReferralConversionsAdmin(filters?: {
    codeId?: string;
    status?: ReferralConversionStatus;
    program?: ReferralProgram;
    limit?: number;
}): Promise<(ReferralConversion & { referral_codes?: { code: string; display_name: string | null } })[]> {
    let query = (supabase.from as any)('referral_conversions')
        .select('*, referral_codes(code, display_name)')
        .order('created_at', { ascending: false })
        .limit(filters?.limit ?? 200);

    if (filters?.codeId) query = query.eq('referral_code_id', filters.codeId);
    if (filters?.status) query = query.eq('status', filters.status);
    if (filters?.program) query = query.eq('program', filters.program);

    const { data, error } = await query;

    if (error) {
        console.error('[referral] admin conversions failed:', error);
        return [];
    }

    return data ?? [];
}

export async function updateConversionStatus(
    conversionIds: string[],
    status: Exclude<ReferralConversionStatus, 'rewarded'>,
    adminNote?: string
): Promise<{ count: number; error: any }> {
    const { data, error } = await (supabase.rpc as any)('update_referral_conversion_status', {
        p_conversion_ids: conversionIds,
        p_status: status,
        p_admin_note: adminNote || null,
    });

    return { count: (data as number) ?? 0, error };
}
