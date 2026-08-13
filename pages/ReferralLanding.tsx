import React, { useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { storeReferral, normalizeReferralCode } from '../lib/referral';
import { logReferralClick, validateReferralCode, attachReferral } from '../lib/api-referral';
import { useAuth } from '../contexts/AuthContext';
import { LoadingScreen } from '../components/LoadingScreen';

/**
 * `/r/:code` — 레퍼럴 링크 진입점.
 *
 * 코드를 로컬에 저장하고(30일 어트리뷰션), 클릭을 기록한 뒤 목적지로 보낸다.
 * 이미 로그인된 사용자는 즉시 코드가 계정에 연결되므로 결제 시 자동 적용된다.
 */
export const ReferralLanding: React.FC = () => {
    const { code } = useParams<{ code: string }>();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { user, loading } = useAuth();
    const handled = useRef(false);

    useEffect(() => {
        if (handled.current || loading) return;
        handled.current = true;

        const normalized = normalizeReferralCode(code);
        const next = searchParams.get('next') || '/pricing';

        const run = async () => {
            if (!normalized) {
                navigate('/pricing', { replace: true });
                return;
            }

            storeReferral(normalized, 'link', next);

            // 클릭 로깅과 유효성 검사는 병렬로 (실패해도 진행)
            const [validation] = await Promise.all([
                validateReferralCode(normalized).catch(() => null),
                logReferralClick(normalized, next),
            ]);

            // 로그인 상태면 바로 계정에 연결
            if (user?.id && validation?.valid) {
                await attachReferral(normalized, 'link').catch(() => null);
            }

            navigate(next, {
                replace: true,
                state: {
                    referralCode: normalized,
                    referralProgram: validation?.program,
                    referralOwnerName: validation?.owner_name,
                },
            });
        };

        run();
    }, [code, loading, user?.id, navigate, searchParams]);

    return <LoadingScreen message="추천 코드를 확인하고 있습니다..." />;
};

export default ReferralLanding;
