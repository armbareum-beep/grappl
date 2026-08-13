import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Users, Check, AlertCircle, Sparkles, X } from 'lucide-react';
import { Button } from '../Button';
import { validateReferralCode, attachReferral, type ReferralValidation } from '../../lib/api-referral';
import { getStoredReferralCode, storeReferral, clearStoredReferral, normalizeReferralCode } from '../../lib/referral';

interface ReferralCodeInputProps {
    /** 구독 결제 여부 — 친구 추천 보상은 구독 결제에만 적용된다 */
    isSubscription: boolean;
    /** 적용된 코드가 바뀔 때마다 호출 (결제 검증 요청에 함께 전달) */
    onChange: (code: string | null, validation: ReferralValidation | null) => void;
    disabled?: boolean;
}

/**
 * 체크아웃 추천 코드 입력란.
 *
 * 레퍼럴 링크로 들어온 방문자는 저장된 코드가 자동으로 채워지고 즉시 검증된다.
 * 직접 입력도 가능하며, 검증에 성공하면 계정에 어트리뷰션을 연결한다.
 */
export const ReferralCodeInput: React.FC<ReferralCodeInputProps> = ({ isSubscription, onChange, disabled }) => {
    const [input, setInput] = useState('');
    const [applied, setApplied] = useState<ReferralValidation | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const [autoApplied, setAutoApplied] = useState(false);
    const autoTried = useRef(false);

    const apply = useCallback(
        async (rawCode: string, source: 'link' | 'manual') => {
            const code = normalizeReferralCode(rawCode);
            if (!code) return false;

            setChecking(true);
            setError(null);

            try {
                const validation = await validateReferralCode(code);

                if (!validation.valid) {
                    setApplied(null);
                    onChange(null, null);
                    // 링크로 자동 적용을 시도한 코드가 무효라면 조용히 버린다
                    if (source === 'manual') {
                        setError(validation.message || '사용할 수 없는 코드입니다.');
                    } else {
                        clearStoredReferral();
                    }
                    return false;
                }

                setApplied(validation);
                storeReferral(code, source);
                onChange(code, validation);

                // 결제 전에 미리 연결해두면 결제 중단/재시도에도 어트리뷰션이 유지된다
                await attachReferral(code, source).catch(() => null);
                return true;
            } catch (err) {
                console.error('[referral] apply failed:', err);
                if (source === 'manual') setError('코드 확인 중 오류가 발생했습니다.');
                return false;
            } finally {
                setChecking(false);
            }
        },
        [onChange]
    );

    // 레퍼럴 링크로 들어온 코드 자동 적용
    useEffect(() => {
        if (autoTried.current) return;
        autoTried.current = true;

        const stored = getStoredReferralCode();
        if (!stored) return;

        setInput(stored);
        apply(stored, 'link').then((ok) => setAutoApplied(ok));
    }, [apply]);

    const handleRemove = () => {
        setApplied(null);
        setInput('');
        setError(null);
        setAutoApplied(false);
        clearStoredReferral();
        onChange(null, null);
    };

    if (applied) {
        const isFriend = applied.program === 'friend';

        return (
            <div className="space-y-3">
                <label className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] pl-1">
                    Referral Code
                </label>
                <div
                    className={`rounded-2xl p-5 border flex items-center justify-between gap-4 ${
                        isFriend ? 'bg-violet-500/10 border-violet-500/20' : 'bg-amber-500/10 border-amber-500/20'
                    }`}
                >
                    <div className="flex items-center gap-4 min-w-0">
                        <div
                            className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                                isFriend ? 'bg-violet-500/20' : 'bg-amber-500/20'
                            }`}
                        >
                            {isFriend ? (
                                <Users className="w-5 h-5 text-violet-400" />
                            ) : (
                                <Sparkles className="w-5 h-5 text-amber-400" />
                            )}
                        </div>
                        <div className="min-w-0">
                            <p
                                className={`text-sm font-black uppercase tracking-wider ${
                                    isFriend ? 'text-violet-400' : 'text-amber-400'
                                }`}
                            >
                                {applied.code}
                                {autoApplied && (
                                    <span className="ml-2 text-[9px] font-bold text-zinc-500 tracking-normal normal-case">
                                        링크로 자동 적용됨
                                    </span>
                                )}
                            </p>
                            <p className="text-xs font-bold text-zinc-400 truncate">
                                {isFriend
                                    ? isSubscription
                                        ? `결제 완료 시 두 분 모두 ${applied.reward_months ?? 1}개월 무료`
                                        : '구독 결제에만 무료 개월이 지급됩니다'
                                    : `${applied.owner_name || '파트너'}님의 추천 코드`}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleRemove}
                        disabled={disabled}
                        className="text-zinc-500 hover:text-white transition-colors flex-shrink-0"
                        aria-label="추천 코드 제거"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <label className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] pl-1">
                Referral Code
            </label>
            <div className="flex gap-2">
                <div className="relative flex-1">
                    <Users className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
                    <input
                        type="text"
                        value={input}
                        onChange={(e) => setInput(e.target.value.toUpperCase())}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                apply(input, 'manual');
                            }
                        }}
                        placeholder="추천인 코드를 입력하세요"
                        disabled={disabled || checking}
                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl pl-11 pr-4 py-3.5 text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500 transition-all font-bold disabled:opacity-50"
                    />
                </div>
                <Button
                    onClick={() => apply(input, 'manual')}
                    disabled={!input || checking || disabled}
                    className="rounded-2xl px-6 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-none font-bold"
                >
                    {checking ? '...' : '적용'}
                </Button>
            </div>
            {error ? (
                <p className="text-xs text-rose-500 font-medium pl-1 flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" /> {error}
                </p>
            ) : (
                isSubscription && (
                    <p className="text-[11px] text-zinc-500 font-medium pl-1 flex items-center gap-1.5">
                        <Check className="w-3 h-3 text-violet-500" />
                        친구 코드를 입력하면 결제 후 나와 친구 모두 1개월 무료 이용권을 받습니다.
                    </p>
                )
            )}
        </div>
    );
};
