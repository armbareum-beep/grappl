-- ==============================================================================
-- 그래플레이 레퍼럴(추천) 시스템
--
--  프로그램 1) influencer : 지정된 인플루언서 전용 코드.
--                           링크 클릭(자동 입력) 또는 직접 입력 후 결제가 완료되면
--                           결제 금액의 30%(기본값)를 코드 소유자 커미션으로 적립.
--
--  프로그램 2) friend     : 모든 회원에게 자동 발급되는 추천인 코드.
--                           피추천인이 첫 구독 결제를 완료하면
--                           추천인 1개월 + 피추천인 1개월 무료를 각각 지급.
--
--  두 프로그램 모두 동일한 코드/어트리뷰션/전환 테이블을 사용하고,
--  결제 검증 엣지 함수에서 process_referral_conversion() 하나만 호출하면 된다.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 레퍼럴 코드
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_codes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code TEXT NOT NULL UNIQUE CHECK (code = upper(code) AND char_length(code) BETWEEN 4 AND 24),
    owner_user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
    program TEXT NOT NULL CHECK (program IN ('influencer', 'friend')),
    -- 인플루언서 표시용 이름 (랜딩/체크아웃에 "OOO님의 추천 코드"로 노출)
    display_name TEXT,
    -- 인플루언서 커미션 비율 (0.30 = 30%)
    commission_rate NUMERIC NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 1),
    -- first: 피추천인의 첫 결제만 / recurring: 구독 갱신 결제마다 커미션 지급
    commission_scope TEXT NOT NULL DEFAULT 'first' CHECK (commission_scope IN ('first', 'recurring')),
    -- 친구 추천 보상 개월 수 (양쪽 각각)
    reward_months INTEGER NOT NULL DEFAULT 0 CHECK (reward_months >= 0),
    -- 보상으로 지급할 구독 등급 (이미 구독 중이면 기존 등급 유지)
    reward_tier TEXT NOT NULL DEFAULT 'basic',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
    used_count INTEGER NOT NULL DEFAULT 0,
    -- 친구 추천에서 한 사람이 받을 수 있는 최대 보상 횟수 (NULL = 무제한)
    max_rewards_per_owner INTEGER CHECK (max_rewards_per_owner IS NULL OR max_rewards_per_owner > 0),
    expires_at TIMESTAMPTZ,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 회원 1인당 친구 추천 코드는 1개만
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_codes_one_friend_per_owner
    ON public.referral_codes (owner_user_id)
    WHERE program = 'friend';

CREATE INDEX IF NOT EXISTS idx_referral_codes_owner ON public.referral_codes (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_referral_codes_program ON public.referral_codes (program, is_active);

COMMENT ON TABLE public.referral_codes IS '인플루언서 커미션 코드 + 회원 친구추천 코드 통합 테이블';

-- ------------------------------------------------------------------------------
-- 2. 링크 클릭 로그 (인플루언서 성과 분석용)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_clicks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    referral_code_id UUID NOT NULL REFERENCES public.referral_codes(id) ON DELETE CASCADE,
    visitor_id TEXT,
    landing_path TEXT,
    referrer_url TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_referral_clicks_code ON public.referral_clicks (referral_code_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 3. 어트리뷰션 (회원 ↔ 코드 연결, first-touch / 회원당 1개)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_attributions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    referred_user_id UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
    referral_code_id UUID NOT NULL REFERENCES public.referral_codes(id) ON DELETE CASCADE,
    referrer_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    program TEXT NOT NULL,
    -- link: 레퍼럴 링크 클릭으로 자동 입력 / manual: 체크아웃에서 직접 입력
    source TEXT NOT NULL DEFAULT 'link' CHECK (source IN ('link', 'manual', 'admin')),
    attributed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    converted_at TIMESTAMPTZ,
    rewarded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_referral_attributions_code ON public.referral_attributions (referral_code_id);
CREATE INDEX IF NOT EXISTS idx_referral_attributions_referrer ON public.referral_attributions (referrer_user_id);

-- ------------------------------------------------------------------------------
-- 4. 전환 (결제 발생 기록 + 커미션 원장)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_conversions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    referral_code_id UUID NOT NULL REFERENCES public.referral_codes(id) ON DELETE CASCADE,
    referrer_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    referred_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    program TEXT NOT NULL,
    payment_mode TEXT,
    payment_amount NUMERIC NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'KRW',
    commission_rate NUMERIC NOT NULL DEFAULT 0,
    commission_amount NUMERIC NOT NULL DEFAULT 0,
    -- pending: 정산 대기 / approved: 지급 승인 / paid: 지급 완료 / void: 취소·환불
    -- rewarded: 친구추천 무료 개월 지급 완료
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'paid', 'void', 'rewarded')),
    external_payment_id TEXT,
    payment_method TEXT,
    is_renewal BOOLEAN NOT NULL DEFAULT FALSE,
    admin_note TEXT,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 동일 결제건 중복 적립 방지 (엣지 함수 재시도 대비)
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_conversions_payment
    ON public.referral_conversions (external_payment_id)
    WHERE external_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_referral_conversions_code ON public.referral_conversions (referral_code_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referral_conversions_referrer ON public.referral_conversions (referrer_user_id, status);
CREATE INDEX IF NOT EXISTS idx_referral_conversions_referred ON public.referral_conversions (referred_user_id);

-- ------------------------------------------------------------------------------
-- 5. 무료 개월 보상 지급 이력 (친구 추천)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_rewards (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    conversion_id UUID REFERENCES public.referral_conversions(id) ON DELETE CASCADE,
    referral_code_id UUID REFERENCES public.referral_codes(id) ON DELETE SET NULL,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('referrer', 'referee')),
    months INTEGER NOT NULL DEFAULT 1,
    subscription_end_after DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_referral_rewards_user ON public.referral_rewards (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_conversion ON public.referral_rewards (conversion_id);

-- ==============================================================================
-- 함수
-- ==============================================================================

-- 헷갈리는 문자(0/O, 1/I) 제외한 코드 생성기
CREATE OR REPLACE FUNCTION public.generate_referral_code(p_prefix TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
    v_alphabet TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    v_code TEXT;
    v_attempt INTEGER := 0;
BEGIN
    LOOP
        v_code := upper(COALESCE(p_prefix, ''));
        FOR i IN 1..8 LOOP
            v_code := v_code || substr(v_alphabet, floor(random() * length(v_alphabet))::INT + 1, 1);
        END LOOP;

        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.referral_codes WHERE code = v_code);

        v_attempt := v_attempt + 1;
        IF v_attempt > 20 THEN
            RAISE EXCEPTION 'Failed to generate a unique referral code';
        END IF;
    END LOOP;

    RETURN v_code;
END;
$$;

-- ------------------------------------------------------------------------------
-- 내 친구추천 코드 조회 (없으면 발급)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_friend_referral_code(p_user_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller UUID := auth.uid();
    v_user_id UUID := COALESCE(p_user_id, auth.uid());
    v_row referral_codes;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    -- 다른 사람의 코드를 발급받으려면 관리자여야 한다
    IF v_caller IS DISTINCT FROM v_user_id
       AND NOT EXISTS (SELECT 1 FROM users WHERE id = v_caller AND is_admin = TRUE) THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    SELECT * INTO v_row
    FROM referral_codes rc
    WHERE rc.owner_user_id = v_user_id AND rc.program = 'friend';

    IF v_row.id IS NULL THEN
        INSERT INTO referral_codes (code, owner_user_id, program, reward_months, reward_tier)
        VALUES (generate_referral_code(), v_user_id, 'friend', 1, 'basic')
        ON CONFLICT (owner_user_id) WHERE program = 'friend' DO NOTHING
        RETURNING * INTO v_row;

        -- 동시 요청으로 이미 생성됐다면 다시 조회
        IF v_row.id IS NULL THEN
            SELECT * INTO v_row
            FROM referral_codes rc
            WHERE rc.owner_user_id = v_user_id AND rc.program = 'friend';
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'code', v_row.code,
        'reward_months', v_row.reward_months,
        'is_active', v_row.is_active
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 코드 유효성 검사 (비로그인 상태에서도 호출 가능, 소유자 개인정보는 노출하지 않음)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_referral_code(p_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
    v_owner_name TEXT;
BEGIN
    IF p_code IS NULL OR btrim(p_code) = '' THEN
        RETURN jsonb_build_object('valid', false, 'reason', 'empty', 'message', '코드를 입력해주세요.');
    END IF;

    SELECT * INTO v_rec
    FROM referral_codes
    WHERE code = upper(btrim(p_code));

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'reason', 'not_found', 'message', '존재하지 않는 코드입니다.');
    END IF;

    IF NOT v_rec.is_active THEN
        RETURN jsonb_build_object('valid', false, 'reason', 'inactive', 'message', '사용이 중지된 코드입니다.');
    END IF;

    IF v_rec.expires_at IS NOT NULL AND v_rec.expires_at < NOW() THEN
        RETURN jsonb_build_object('valid', false, 'reason', 'expired', 'message', '만료된 코드입니다.');
    END IF;

    IF v_rec.max_uses IS NOT NULL AND v_rec.used_count >= v_rec.max_uses THEN
        RETURN jsonb_build_object('valid', false, 'reason', 'exhausted', 'message', '사용 한도가 모두 소진된 코드입니다.');
    END IF;

    IF auth.uid() IS NOT NULL AND v_rec.owner_user_id = auth.uid() THEN
        RETURN jsonb_build_object('valid', false, 'reason', 'self', 'message', '본인의 코드는 사용할 수 없습니다.');
    END IF;

    SELECT COALESCE(v_rec.display_name, u.name) INTO v_owner_name
    FROM users u WHERE u.id = v_rec.owner_user_id;

    RETURN jsonb_build_object(
        'valid', true,
        'code', v_rec.code,
        'program', v_rec.program,
        'owner_name', COALESCE(v_owner_name, v_rec.display_name),
        'reward_months', v_rec.reward_months,
        'commission_rate', v_rec.commission_rate,
        'message', CASE
            WHEN v_rec.program = 'friend'
                THEN '결제를 완료하면 두 분 모두 ' || v_rec.reward_months || '개월 무료 이용권을 받습니다.'
            ELSE '추천 코드가 적용되었습니다.'
        END
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 링크 클릭 로깅 (비로그인 허용)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_referral_click(
    p_code TEXT,
    p_visitor_id TEXT DEFAULT NULL,
    p_landing_path TEXT DEFAULT NULL,
    p_referrer_url TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_code_id UUID;
BEGIN
    SELECT id INTO v_code_id
    FROM referral_codes
    WHERE code = upper(btrim(COALESCE(p_code, ''))) AND is_active = TRUE;

    IF v_code_id IS NULL THEN
        RETURN;
    END IF;

    INSERT INTO referral_clicks (referral_code_id, visitor_id, landing_path, referrer_url, user_agent)
    VALUES (v_code_id, p_visitor_id, p_landing_path, p_referrer_url, left(COALESCE(p_user_agent, ''), 500));
END;
$$;

-- ------------------------------------------------------------------------------
-- 어트리뷰션 연결 (로그인 직후 / 체크아웃에서 코드 입력 시)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attach_referral(
    p_code TEXT,
    p_source TEXT DEFAULT 'link'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_code RECORD;
    v_existing RECORD;
    v_validation JSONB;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('attached', false, 'reason', 'not_authenticated');
    END IF;

    v_validation := validate_referral_code(p_code);
    IF NOT (v_validation->>'valid')::BOOLEAN THEN
        RETURN jsonb_build_object('attached', false, 'reason', v_validation->>'reason', 'message', v_validation->>'message');
    END IF;

    SELECT * INTO v_code FROM referral_codes WHERE code = upper(btrim(p_code));

    SELECT * INTO v_existing FROM referral_attributions WHERE referred_user_id = v_user_id;

    IF FOUND THEN
        -- 이미 같은 코드면 성공으로 간주
        IF v_existing.referral_code_id = v_code.id THEN
            RETURN jsonb_build_object('attached', true, 'program', v_code.program, 'code', v_code.code);
        END IF;

        -- 이미 보상/커미션이 확정된 뒤에는 코드를 바꿀 수 없다
        IF v_existing.converted_at IS NOT NULL THEN
            RETURN jsonb_build_object(
                'attached', false,
                'reason', 'already_converted',
                'message', '이미 다른 추천 코드로 혜택이 적용된 계정입니다.'
            );
        END IF;

        UPDATE referral_attributions
        SET referral_code_id = v_code.id,
            referrer_user_id = v_code.owner_user_id,
            program = v_code.program,
            source = p_source,
            attributed_at = NOW()
        WHERE referred_user_id = v_user_id;

        RETURN jsonb_build_object('attached', true, 'program', v_code.program, 'code', v_code.code);
    END IF;

    INSERT INTO referral_attributions (referred_user_id, referral_code_id, referrer_user_id, program, source)
    VALUES (v_user_id, v_code.id, v_code.owner_user_id, v_code.program, p_source);

    RETURN jsonb_build_object('attached', true, 'program', v_code.program, 'code', v_code.code);
END;
$$;

-- ------------------------------------------------------------------------------
-- 무료 개월 지급
--   · 유료 기간이 남아 있으면 그 뒤에 무료 기간을 이어 붙인다.
--   · complimentary_* 구간은 정산(창작자 수익 분배)에서 제외되는 구간이므로
--     유료 구간을 삼키지 않도록 인접/중첩할 때만 병합한다.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.grant_referral_free_months(
    p_user_id UUID,
    p_months INTEGER,
    p_tier TEXT DEFAULT 'basic'
)
RETURNS DATE
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := NOW();
    v_user RECORD;
    v_free_start DATE;
    v_new_end TIMESTAMPTZ;
    v_comp_start DATE;
BEGIN
    IF p_months IS NULL OR p_months <= 0 THEN
        RETURN NULL;
    END IF;

    SELECT id, subscription_end_date, subscription_tier, complimentary_start_date, complimentary_end_date
    INTO v_user
    FROM users
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'User % not found', p_user_id;
    END IF;

    IF v_user.subscription_end_date IS NULL OR v_user.subscription_end_date < v_now THEN
        v_free_start := v_now::DATE;
        v_new_end := v_now + (p_months || ' months')::INTERVAL;
    ELSE
        v_free_start := v_user.subscription_end_date::DATE;
        v_new_end := v_user.subscription_end_date + (p_months || ' months')::INTERVAL;
    END IF;

    -- 기존 무료 구간이 새 구간과 떨어져 있으면 병합하지 않고 교체한다
    IF v_user.complimentary_start_date IS NULL
       OR v_user.complimentary_end_date IS NULL
       OR v_user.complimentary_end_date < v_free_start - 1 THEN
        v_comp_start := v_free_start;
    ELSE
        v_comp_start := LEAST(v_user.complimentary_start_date, v_free_start);
    END IF;

    UPDATE users
    SET is_subscriber = TRUE,
        subscription_tier = COALESCE(NULLIF(v_user.subscription_tier, ''), p_tier),
        subscription_end_date = v_new_end,
        complimentary_start_date = v_comp_start,
        complimentary_end_date = v_new_end::DATE,
        updated_at = NOW()
    WHERE id = p_user_id;

    RETURN v_new_end::DATE;
END;
$$;

-- ------------------------------------------------------------------------------
-- 결제 완료 후 레퍼럴 처리 (엣지 함수에서 service_role 로만 호출)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_referral_conversion(
    p_user_id UUID,
    p_code TEXT DEFAULT NULL,
    p_mode TEXT DEFAULT NULL,
    p_amount NUMERIC DEFAULT 0,
    p_currency TEXT DEFAULT 'KRW',
    p_payment_id TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL,
    p_is_renewal BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_code RECORD;
    v_attr RECORD;
    v_existing RECORD;
    v_conversion_id UUID;
    v_commission NUMERIC := 0;
    v_prior_paid_count INTEGER;
    v_owner_reward_count INTEGER;
    v_referrer_end DATE;
    v_referee_end DATE;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'no_user');
    END IF;

    -- 같은 결제건이 이미 처리됐으면 그대로 반환 (엣지 함수 재시도 대비)
    IF p_payment_id IS NOT NULL THEN
        SELECT * INTO v_existing FROM referral_conversions WHERE external_payment_id = p_payment_id;
        IF FOUND THEN
            RETURN jsonb_build_object('applied', true, 'duplicate', true, 'conversion_id', v_existing.id);
        END IF;
    END IF;

    -- 1. 코드 결정: 이번 결제에 입력된 코드 > 기존 어트리뷰션
    IF p_code IS NOT NULL AND btrim(p_code) <> '' THEN
        SELECT * INTO v_code FROM referral_codes WHERE code = upper(btrim(p_code));
    ELSE
        SELECT rc.* INTO v_code
        FROM referral_attributions ra
        JOIN referral_codes rc ON rc.id = ra.referral_code_id
        WHERE ra.referred_user_id = p_user_id;
    END IF;

    IF v_code.id IS NULL THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'no_referral');
    END IF;

    -- 2. 코드 상태 검사
    IF NOT v_code.is_active THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'inactive');
    END IF;
    IF v_code.expires_at IS NOT NULL AND v_code.expires_at < NOW() THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'expired');
    END IF;
    IF v_code.owner_user_id = p_user_id THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'self_referral');
    END IF;
    IF v_code.max_uses IS NOT NULL AND v_code.used_count >= v_code.max_uses THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'exhausted');
    END IF;

    -- 3. 어트리뷰션 보정/생성
    SELECT * INTO v_attr FROM referral_attributions WHERE referred_user_id = p_user_id;

    IF NOT FOUND THEN
        INSERT INTO referral_attributions (referred_user_id, referral_code_id, referrer_user_id, program, source)
        VALUES (p_user_id, v_code.id, v_code.owner_user_id, v_code.program, 'manual')
        RETURNING * INTO v_attr;
    ELSIF v_attr.referral_code_id <> v_code.id THEN
        -- 이미 혜택이 확정된 계정은 코드를 바꿀 수 없다
        IF v_attr.converted_at IS NOT NULL THEN
            RETURN jsonb_build_object('applied', false, 'reason', 'already_converted');
        END IF;

        UPDATE referral_attributions
        SET referral_code_id = v_code.id,
            referrer_user_id = v_code.owner_user_id,
            program = v_code.program,
            source = 'manual',
            attributed_at = NOW()
        WHERE referred_user_id = p_user_id
        RETURNING * INTO v_attr;
    END IF;

    -- 4. 프로그램별 처리
    IF v_code.program = 'influencer' THEN
        -- 첫 결제 전용 코드인데 이미 이 사용자의 전환이 있으면 스킵
        IF v_code.commission_scope = 'first' THEN
            SELECT COUNT(*) INTO v_prior_paid_count
            FROM referral_conversions
            WHERE referral_code_id = v_code.id
              AND referred_user_id = p_user_id
              AND status <> 'void';

            IF v_prior_paid_count > 0 THEN
                RETURN jsonb_build_object('applied', false, 'reason', 'first_payment_only');
            END IF;
        END IF;

        v_commission := floor(COALESCE(p_amount, 0) * v_code.commission_rate);

        INSERT INTO referral_conversions (
            referral_code_id, referrer_user_id, referred_user_id, program,
            payment_mode, payment_amount, currency,
            commission_rate, commission_amount, status,
            external_payment_id, payment_method, is_renewal
        ) VALUES (
            v_code.id, v_code.owner_user_id, p_user_id, 'influencer',
            p_mode, COALESCE(p_amount, 0), COALESCE(p_currency, 'KRW'),
            v_code.commission_rate, v_commission, 'pending',
            p_payment_id, p_payment_method, COALESCE(p_is_renewal, FALSE)
        )
        RETURNING id INTO v_conversion_id;

        IF NOT COALESCE(p_is_renewal, FALSE) THEN
            UPDATE referral_codes SET used_count = used_count + 1, updated_at = NOW() WHERE id = v_code.id;
        END IF;

        UPDATE referral_attributions
        SET converted_at = COALESCE(converted_at, NOW())
        WHERE referred_user_id = p_user_id;

        RETURN jsonb_build_object(
            'applied', true,
            'program', 'influencer',
            'conversion_id', v_conversion_id,
            'commission_amount', v_commission
        );
    END IF;

    -- friend 프로그램: 구독 결제에만 적용
    IF p_mode IS DISTINCT FROM 'subscription' AND p_mode IS DISTINCT FROM 'subscription_upgrade' THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'subscription_only');
    END IF;

    IF COALESCE(p_is_renewal, FALSE) THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'first_payment_only');
    END IF;

    IF v_attr.rewarded_at IS NOT NULL THEN
        RETURN jsonb_build_object('applied', false, 'reason', 'already_rewarded');
    END IF;

    -- 추천인 1인당 보상 상한
    IF v_code.max_rewards_per_owner IS NOT NULL THEN
        SELECT COUNT(*) INTO v_owner_reward_count
        FROM referral_rewards
        WHERE referral_code_id = v_code.id AND role = 'referrer';

        IF v_owner_reward_count >= v_code.max_rewards_per_owner THEN
            RETURN jsonb_build_object('applied', false, 'reason', 'owner_cap_reached');
        END IF;
    END IF;

    INSERT INTO referral_conversions (
        referral_code_id, referrer_user_id, referred_user_id, program,
        payment_mode, payment_amount, currency,
        commission_rate, commission_amount, status,
        external_payment_id, payment_method, is_renewal
    ) VALUES (
        v_code.id, v_code.owner_user_id, p_user_id, 'friend',
        p_mode, COALESCE(p_amount, 0), COALESCE(p_currency, 'KRW'),
        0, 0, 'rewarded',
        p_payment_id, p_payment_method, FALSE
    )
    RETURNING id INTO v_conversion_id;

    v_referee_end := grant_referral_free_months(p_user_id, v_code.reward_months, v_code.reward_tier);

    INSERT INTO referral_rewards (conversion_id, referral_code_id, user_id, role, months, subscription_end_after)
    VALUES (v_conversion_id, v_code.id, p_user_id, 'referee', v_code.reward_months, v_referee_end);

    -- 알림 발송 실패가 보상 지급 트랜잭션을 되돌리지 않도록 격리한다
    BEGIN
        INSERT INTO notifications (user_id, type, title, message, link, is_read)
        VALUES (
            p_user_id,
            'info',
            '추천 코드 혜택 적용',
            '추천 코드 혜택으로 ' || v_code.reward_months || '개월 무료 이용권이 추가되었습니다. (이용 만료일 ' || v_referee_end || ')',
            '/invite',
            FALSE
        );
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Referral notification failed for referee %: %', p_user_id, SQLERRM;
    END;

    IF v_code.owner_user_id IS NOT NULL THEN
        v_referrer_end := grant_referral_free_months(v_code.owner_user_id, v_code.reward_months, v_code.reward_tier);

        INSERT INTO referral_rewards (conversion_id, referral_code_id, user_id, role, months, subscription_end_after)
        VALUES (v_conversion_id, v_code.id, v_code.owner_user_id, 'referrer', v_code.reward_months, v_referrer_end);

        BEGIN
            INSERT INTO notifications (user_id, type, title, message, link, is_read)
            VALUES (
                v_code.owner_user_id,
                'info',
                '추천 보상 지급',
                '초대하신 친구가 구독을 시작해서 ' || v_code.reward_months || '개월 무료 이용권이 지급되었습니다.',
                '/invite',
                FALSE
            );
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'Referral notification failed for referrer %: %', v_code.owner_user_id, SQLERRM;
        END;
    END IF;

    UPDATE referral_codes SET used_count = used_count + 1, updated_at = NOW() WHERE id = v_code.id;

    UPDATE referral_attributions
    SET converted_at = COALESCE(converted_at, NOW()),
        rewarded_at = NOW()
    WHERE referred_user_id = p_user_id;

    RETURN jsonb_build_object(
        'applied', true,
        'program', 'friend',
        'conversion_id', v_conversion_id,
        'reward_months', v_code.reward_months,
        'referee_subscription_end', v_referee_end,
        'referrer_subscription_end', v_referrer_end
    );
END;
$$;

-- 결제 검증 엣지 함수(service_role)만 호출할 수 있도록 잠근다
REVOKE ALL ON FUNCTION public.process_referral_conversion(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_referral_free_months(UUID, INTEGER, TEXT) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON FUNCTION public.process_referral_conversion(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, BOOLEAN) FROM anon;
        REVOKE ALL ON FUNCTION public.grant_referral_free_months(UUID, INTEGER, TEXT) FROM anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON FUNCTION public.process_referral_conversion(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, BOOLEAN) FROM authenticated;
        REVOKE ALL ON FUNCTION public.grant_referral_free_months(UUID, INTEGER, TEXT) FROM authenticated;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 내 추천 현황 요약 (초대 페이지용)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_referral_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_friend RECORD;
    v_influencer RECORD;
    v_result JSONB;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    PERFORM ensure_friend_referral_code(v_user_id);

    SELECT rc.code,
           rc.reward_months,
           rc.used_count,
           (SELECT COUNT(*) FROM referral_attributions ra WHERE ra.referral_code_id = rc.id) AS invited_count,
           (SELECT COALESCE(SUM(rr.months), 0) FROM referral_rewards rr
             WHERE rr.user_id = v_user_id AND rr.role = 'referrer') AS months_earned
    INTO v_friend
    FROM referral_codes rc
    WHERE rc.owner_user_id = v_user_id AND rc.program = 'friend';

    v_result := jsonb_build_object(
        'friend', jsonb_build_object(
            'code', v_friend.code,
            'reward_months', v_friend.reward_months,
            'invited_count', COALESCE(v_friend.invited_count, 0),
            'converted_count', COALESCE(v_friend.used_count, 0),
            'months_earned', COALESCE(v_friend.months_earned, 0)
        )
    );

    -- 인플루언서 코드를 보유한 사용자에게는 커미션 현황도 함께 반환
    SELECT rc.code,
           rc.commission_rate,
           rc.commission_scope,
           (SELECT COUNT(*) FROM referral_conversions c WHERE c.referral_code_id = rc.id AND c.status <> 'void') AS conversions,
           (SELECT COALESCE(SUM(c.commission_amount), 0) FROM referral_conversions c
             WHERE c.referral_code_id = rc.id AND c.status IN ('pending', 'approved')) AS pending_amount,
           (SELECT COALESCE(SUM(c.commission_amount), 0) FROM referral_conversions c
             WHERE c.referral_code_id = rc.id AND c.status = 'paid') AS paid_amount,
           (SELECT COUNT(*) FROM referral_clicks cl WHERE cl.referral_code_id = rc.id) AS clicks
    INTO v_influencer
    FROM referral_codes rc
    WHERE rc.owner_user_id = v_user_id AND rc.program = 'influencer' AND rc.is_active = TRUE
    ORDER BY rc.created_at
    LIMIT 1;

    IF v_influencer.code IS NOT NULL THEN
        v_result := v_result || jsonb_build_object(
            'influencer', jsonb_build_object(
                'code', v_influencer.code,
                'commission_rate', v_influencer.commission_rate,
                'commission_scope', v_influencer.commission_scope,
                'clicks', COALESCE(v_influencer.clicks, 0),
                'conversions', COALESCE(v_influencer.conversions, 0),
                'pending_amount', COALESCE(v_influencer.pending_amount, 0),
                'paid_amount', COALESCE(v_influencer.paid_amount, 0)
            )
        );
    END IF;

    RETURN v_result;
END;
$$;

-- ------------------------------------------------------------------------------
-- 관리자: 인플루언서 코드 성과 목록
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_referral_codes_admin(p_program TEXT DEFAULT NULL)
RETURNS TABLE (
    id UUID,
    code TEXT,
    program TEXT,
    display_name TEXT,
    owner_user_id UUID,
    owner_name TEXT,
    owner_email TEXT,
    commission_rate NUMERIC,
    commission_scope TEXT,
    reward_months INTEGER,
    is_active BOOLEAN,
    max_uses INTEGER,
    used_count INTEGER,
    expires_at TIMESTAMPTZ,
    notes TEXT,
    clicks BIGINT,
    signups BIGINT,
    conversions BIGINT,
    gross_revenue NUMERIC,
    pending_commission NUMERIC,
    paid_commission NUMERIC,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.is_admin = TRUE) THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    RETURN QUERY
    SELECT
        rc.id,
        rc.code,
        rc.program,
        rc.display_name,
        rc.owner_user_id,
        u.name AS owner_name,
        u.email AS owner_email,
        rc.commission_rate,
        rc.commission_scope,
        rc.reward_months,
        rc.is_active,
        rc.max_uses,
        rc.used_count,
        rc.expires_at,
        rc.notes,
        (SELECT COUNT(*) FROM referral_clicks cl WHERE cl.referral_code_id = rc.id) AS clicks,
        (SELECT COUNT(*) FROM referral_attributions ra WHERE ra.referral_code_id = rc.id) AS signups,
        (SELECT COUNT(*) FROM referral_conversions c WHERE c.referral_code_id = rc.id AND c.status <> 'void') AS conversions,
        (SELECT COALESCE(SUM(c.payment_amount), 0) FROM referral_conversions c WHERE c.referral_code_id = rc.id AND c.status <> 'void') AS gross_revenue,
        (SELECT COALESCE(SUM(c.commission_amount), 0) FROM referral_conversions c WHERE c.referral_code_id = rc.id AND c.status IN ('pending', 'approved')) AS pending_commission,
        (SELECT COALESCE(SUM(c.commission_amount), 0) FROM referral_conversions c WHERE c.referral_code_id = rc.id AND c.status = 'paid') AS paid_commission,
        rc.created_at
    FROM referral_codes rc
    LEFT JOIN users u ON u.id = rc.owner_user_id
    WHERE (p_program IS NULL OR rc.program = p_program)
    ORDER BY rc.created_at DESC;
END;
$$;

-- ------------------------------------------------------------------------------
-- 관리자: 인플루언서 코드 발급
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_influencer_code(
    p_owner_user_id UUID,
    p_code TEXT DEFAULT NULL,
    p_display_name TEXT DEFAULT NULL,
    p_commission_rate NUMERIC DEFAULT 0.30,
    p_commission_scope TEXT DEFAULT 'first',
    p_max_uses INTEGER DEFAULT NULL,
    p_expires_at TIMESTAMPTZ DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS referral_codes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row referral_codes;
    v_code TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.is_admin = TRUE) THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    v_code := upper(btrim(COALESCE(NULLIF(p_code, ''), generate_referral_code())));

    IF EXISTS (SELECT 1 FROM referral_codes WHERE code = v_code) THEN
        RAISE EXCEPTION '이미 사용 중인 코드입니다: %', v_code;
    END IF;

    INSERT INTO referral_codes (
        code, owner_user_id, program, display_name,
        commission_rate, commission_scope, reward_months,
        max_uses, expires_at, notes
    ) VALUES (
        v_code, p_owner_user_id, 'influencer', p_display_name,
        p_commission_rate, p_commission_scope, 0,
        p_max_uses, p_expires_at, p_notes
    )
    RETURNING * INTO v_row;

    RETURN v_row;
END;
$$;

-- ------------------------------------------------------------------------------
-- 관리자: 커미션 상태 변경
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_referral_conversion_status(
    p_conversion_ids UUID[],
    p_status TEXT,
    p_admin_note TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.is_admin = TRUE) THEN
        RAISE EXCEPTION 'Not authorized';
    END IF;

    IF p_status NOT IN ('pending', 'approved', 'paid', 'void') THEN
        RAISE EXCEPTION 'Invalid status: %', p_status;
    END IF;

    UPDATE referral_conversions
    SET status = p_status,
        admin_note = COALESCE(p_admin_note, admin_note),
        paid_at = CASE WHEN p_status = 'paid' THEN NOW() ELSE paid_at END
    WHERE id = ANY(p_conversion_ids)
      AND program = 'influencer';

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- ==============================================================================
-- RLS
-- ==============================================================================
ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_clicks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_rewards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners can view their referral codes" ON public.referral_codes;
CREATE POLICY "Owners can view their referral codes" ON public.referral_codes FOR SELECT
    USING (owner_user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE));

DROP POLICY IF EXISTS "Admins can manage referral codes" ON public.referral_codes;
CREATE POLICY "Admins can manage referral codes" ON public.referral_codes FOR ALL
    USING (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE))
    WITH CHECK (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE));

DROP POLICY IF EXISTS "Admins can view referral clicks" ON public.referral_clicks;
CREATE POLICY "Admins can view referral clicks" ON public.referral_clicks FOR SELECT
    USING (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE)
        OR EXISTS (SELECT 1 FROM public.referral_codes rc WHERE rc.id = referral_code_id AND rc.owner_user_id = auth.uid()));

DROP POLICY IF EXISTS "Participants can view attributions" ON public.referral_attributions;
CREATE POLICY "Participants can view attributions" ON public.referral_attributions FOR SELECT
    USING (referred_user_id = auth.uid() OR referrer_user_id = auth.uid()
        OR EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE));

DROP POLICY IF EXISTS "Participants can view conversions" ON public.referral_conversions;
CREATE POLICY "Participants can view conversions" ON public.referral_conversions FOR SELECT
    USING (referrer_user_id = auth.uid() OR referred_user_id = auth.uid()
        OR EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE));

DROP POLICY IF EXISTS "Admins can manage conversions" ON public.referral_conversions;
CREATE POLICY "Admins can manage conversions" ON public.referral_conversions FOR ALL
    USING (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE))
    WITH CHECK (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE));

DROP POLICY IF EXISTS "Users can view their rewards" ON public.referral_rewards;
CREATE POLICY "Users can view their rewards" ON public.referral_rewards FOR SELECT
    USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin = TRUE));

-- ==============================================================================
-- 기존 회원 전원에게 친구추천 코드 백필
-- ==============================================================================
INSERT INTO public.referral_codes (code, owner_user_id, program, reward_months, reward_tier)
SELECT public.generate_referral_code(), u.id, 'friend', 1, 'basic'
FROM public.users u
WHERE NOT EXISTS (
    SELECT 1 FROM public.referral_codes rc
    WHERE rc.owner_user_id = u.id AND rc.program = 'friend'
);

-- 신규 가입자에게 자동 발급
CREATE OR REPLACE FUNCTION public.create_friend_referral_code_for_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO referral_codes (code, owner_user_id, program, reward_months, reward_tier)
    VALUES (generate_referral_code(), NEW.id, 'friend', 1, 'basic')
    ON CONFLICT DO NOTHING;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    -- 코드 발급 실패가 회원 가입을 막지 않도록 한다
    RAISE WARNING 'Failed to create friend referral code for %: %', NEW.id, SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_user_created_referral_code ON public.users;
CREATE TRIGGER on_user_created_referral_code
AFTER INSERT ON public.users
FOR EACH ROW EXECUTE FUNCTION public.create_friend_referral_code_for_new_user();
