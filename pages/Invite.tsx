import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Check, Gift, Users, Link2, ArrowLeft, Share2, TrendingUp, Wallet, MousePointerClick } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { getMyReferralSummary, getMyReferralRewards, type ReferralSummary } from '../lib/api-referral';
import { buildReferralLink } from '../lib/referral';
import { LoadingScreen } from '../components/LoadingScreen';

const StatCard: React.FC<{ icon: React.ReactNode; label: string; value: string; accent: string }> = ({
    icon,
    label,
    value,
    accent,
}) => (
    <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6">
        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center mb-4 ${accent}`}>{icon}</div>
        <p className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-1">{label}</p>
        <p className="text-3xl font-black text-white leading-none">{value}</p>
    </div>
);

export const Invite: React.FC = () => {
    const { user, loading: authLoading } = useAuth();
    const { success, error: toastError } = useToast();
    const navigate = useNavigate();

    const [summary, setSummary] = useState<ReferralSummary | null>(null);
    const [rewards, setRewards] = useState<Awaited<ReturnType<typeof getMyReferralRewards>>>([]);
    const [loading, setLoading] = useState(true);
    const [copied, setCopied] = useState<'code' | 'link' | null>(null);

    useEffect(() => {
        if (authLoading) return;

        if (!user) {
            navigate('/login', { state: { from: { pathname: '/invite' } } });
            return;
        }

        const load = async () => {
            setLoading(true);
            const [summaryData, rewardData] = await Promise.all([getMyReferralSummary(), getMyReferralRewards()]);
            setSummary(summaryData);
            setRewards(rewardData);
            setLoading(false);
        };

        load();
    }, [user?.id, authLoading, navigate]);

    const code = summary?.friend?.code ?? '';
    const rewardMonths = summary?.friend?.reward_months ?? 1;
    const inviteLink = code ? buildReferralLink(code) : '';

    const copy = async (value: string, kind: 'code' | 'link') => {
        try {
            await navigator.clipboard.writeText(value);
            setCopied(kind);
            success(kind === 'code' ? '추천 코드를 복사했습니다.' : '초대 링크를 복사했습니다.');
            setTimeout(() => setCopied(null), 2000);
        } catch {
            toastError('복사에 실패했습니다. 직접 선택해서 복사해주세요.');
        }
    };

    const share = async () => {
        if (!inviteLink) return;

        const shareData = {
            title: '그래플레이 초대',
            text: `그래플레이에서 함께 훈련해요! 제 추천 코드로 구독하면 두 사람 모두 ${rewardMonths}개월 무료입니다.`,
            url: inviteLink,
        };

        if (typeof navigator !== 'undefined' && navigator.share) {
            try {
                await navigator.share(shareData);
                return;
            } catch {
                // 사용자가 공유를 취소한 경우 → 링크 복사로 대체
            }
        }

        copy(inviteLink, 'link');
    };

    if (authLoading || loading) {
        return <LoadingScreen message="추천 정보를 불러오는 중입니다..." />;
    }

    const influencer = summary?.influencer;

    return (
        <div className="min-h-screen bg-zinc-950 py-12 md:py-16 selection:bg-violet-500/30">
            <div className="max-w-4xl mx-auto px-4">
                <button
                    onClick={() => navigate(-1)}
                    className="flex items-center gap-2 text-zinc-500 hover:text-white transition-colors mb-8 group"
                >
                    <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
                    <span className="font-bold text-sm">뒤로 가기</span>
                </button>

                {/* Hero */}
                <div className="relative bg-zinc-900 border border-zinc-800 rounded-[32px] p-8 md:p-10 mb-6 overflow-hidden">
                    <div className="absolute top-0 right-0 w-48 h-48 bg-violet-600/10 blur-[80px] rounded-full pointer-events-none" />

                    <div className="relative">
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold mb-6 bg-violet-500/10 text-violet-400 border border-violet-500/20">
                            <Gift className="w-3.5 h-3.5" />
                            <span>친구 초대 리워드</span>
                        </div>

                        <h1 className="text-3xl md:text-4xl font-black text-white mb-3 tracking-tight leading-tight">
                            친구도 {rewardMonths}개월,
                            <br />
                            나도 {rewardMonths}개월 무료
                        </h1>
                        <p className="text-zinc-400 font-medium leading-relaxed mb-8 max-w-xl">
                            내 추천 코드로 친구가 구독을 시작하면, 두 사람 모두에게 {rewardMonths}개월 무료 이용 기간이
                            자동으로 추가됩니다. 초대 인원 제한은 없습니다.
                        </p>

                        {/* Code */}
                        <div className="space-y-3">
                            <label className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] pl-1 block">
                                My Referral Code
                            </label>
                            <div className="flex flex-col sm:flex-row gap-2">
                                <div className="flex-1 bg-zinc-950 border border-zinc-800 rounded-2xl px-5 py-4 flex items-center justify-between">
                                    <span className="text-2xl font-black text-white tracking-[0.2em]">{code || '—'}</span>
                                    <button
                                        onClick={() => code && copy(code, 'code')}
                                        disabled={!code}
                                        className="text-zinc-500 hover:text-white transition-colors disabled:opacity-40"
                                        aria-label="추천 코드 복사"
                                    >
                                        {copied === 'code' ? (
                                            <Check className="w-5 h-5 text-emerald-400" />
                                        ) : (
                                            <Copy className="w-5 h-5" />
                                        )}
                                    </button>
                                </div>
                                <button
                                    onClick={share}
                                    disabled={!code}
                                    className="bg-violet-600 hover:bg-violet-500 text-white font-black py-4 px-8 rounded-2xl transition-all duration-300 active:scale-95 uppercase tracking-tighter italic disabled:opacity-40 flex items-center justify-center gap-2"
                                >
                                    <Share2 className="w-4 h-4" />
                                    초대하기
                                </button>
                            </div>

                            {inviteLink && (
                                <button
                                    onClick={() => copy(inviteLink, 'link')}
                                    className="w-full text-left bg-zinc-950/60 border border-zinc-800/70 rounded-2xl px-5 py-3.5 flex items-center gap-3 hover:border-zinc-700 transition-colors group"
                                >
                                    <Link2 className="w-4 h-4 text-zinc-500 flex-shrink-0" />
                                    <span className="text-xs font-bold text-zinc-400 truncate flex-1">{inviteLink}</span>
                                    <span className="text-[10px] font-black text-zinc-500 uppercase tracking-widest group-hover:text-white transition-colors flex-shrink-0">
                                        {copied === 'link' ? '복사됨' : '링크 복사'}
                                    </span>
                                </button>
                            )}
                            <p className="text-[11px] text-zinc-500 font-medium pl-1">
                                링크로 접속하면 결제 화면에 코드가 자동으로 입력됩니다.
                            </p>
                        </div>
                    </div>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                    <StatCard
                        icon={<Users className="w-5 h-5 text-blue-400" />}
                        label="초대한 친구"
                        value={`${summary?.friend?.invited_count ?? 0}명`}
                        accent="bg-blue-500/10"
                    />
                    <StatCard
                        icon={<Check className="w-5 h-5 text-emerald-400" />}
                        label="구독 전환"
                        value={`${summary?.friend?.converted_count ?? 0}명`}
                        accent="bg-emerald-500/10"
                    />
                    <StatCard
                        icon={<Gift className="w-5 h-5 text-violet-400" />}
                        label="받은 무료 기간"
                        value={`${summary?.friend?.months_earned ?? 0}개월`}
                        accent="bg-violet-500/10"
                    />
                </div>

                {/* Influencer panel */}
                {influencer && (
                    <div className="bg-zinc-900 border border-amber-500/20 rounded-[32px] p-8 mb-6">
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold mb-6 bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            <TrendingUp className="w-3.5 h-3.5" />
                            <span>파트너 커미션</span>
                        </div>

                        <div className="flex flex-wrap items-baseline gap-3 mb-6">
                            <span className="text-2xl font-black text-white tracking-[0.15em]">{influencer.code}</span>
                            <span className="text-sm font-black text-amber-400">
                                커미션 {Math.round(influencer.commission_rate * 100)}%
                            </span>
                            <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest">
                                {influencer.commission_scope === 'recurring' ? '갱신 결제 포함' : '첫 결제 기준'}
                            </span>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            <div>
                                <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1 flex items-center gap-1">
                                    <MousePointerClick className="w-3 h-3" /> 클릭
                                </p>
                                <p className="text-xl font-black text-white">{influencer.clicks.toLocaleString()}</p>
                            </div>
                            <div>
                                <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">전환</p>
                                <p className="text-xl font-black text-white">{influencer.conversions.toLocaleString()}</p>
                            </div>
                            <div>
                                <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1 flex items-center gap-1">
                                    <Wallet className="w-3 h-3" /> 정산 대기
                                </p>
                                <p className="text-xl font-black text-amber-400">
                                    ₩{Number(influencer.pending_amount).toLocaleString()}
                                </p>
                            </div>
                            <div>
                                <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mb-1">지급 완료</p>
                                <p className="text-xl font-black text-emerald-400">
                                    ₩{Number(influencer.paid_amount).toLocaleString()}
                                </p>
                            </div>
                        </div>

                        <p className="text-[11px] text-zinc-500 font-medium mt-6">
                            커미션은 결제 취소·환불 검토 후 관리자가 지급합니다. 정산 문의는 고객센터를 이용해 주세요.
                        </p>
                    </div>
                )}

                {/* Reward history */}
                {rewards.length > 0 && (
                    <div className="bg-zinc-900 border border-zinc-800 rounded-[32px] p-8">
                        <h2 className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-5">
                            Reward History
                        </h2>
                        <div className="space-y-3">
                            {rewards.map((reward) => (
                                <div
                                    key={reward.id}
                                    className="flex items-center justify-between py-3 border-b border-zinc-800/60 last:border-0"
                                >
                                    <div>
                                        <p className="text-sm font-bold text-white">
                                            {reward.role === 'referrer' ? '친구 초대 보상' : '추천 코드 사용 보상'}
                                        </p>
                                        <p className="text-[11px] text-zinc-500 font-medium">
                                            {new Date(reward.created_at).toLocaleDateString('ko-KR')}
                                            {reward.subscription_end_after && ` · 이용 만료일 ${reward.subscription_end_after}`}
                                        </p>
                                    </div>
                                    <span className="text-sm font-black text-violet-400 flex-shrink-0">
                                        +{reward.months}개월
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Terms */}
                <div className="mt-6 p-6 bg-zinc-900/50 rounded-3xl border border-zinc-800/50">
                    <h3 className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-4">유의사항</h3>
                    <div className="space-y-2 text-[11px] text-zinc-500 leading-relaxed font-medium">
                        <p>• 무료 개월은 친구가 <span className="text-zinc-400">첫 구독 결제</span>를 완료한 시점에 양쪽 모두에게 지급됩니다.</p>
                        <p>• 한 계정은 하나의 추천 코드만 사용할 수 있고, 본인 코드는 사용할 수 없습니다.</p>
                        <p>• 무료 기간은 현재 이용 기간이 끝난 다음 날부터 이어서 적용됩니다.</p>
                        <p>• 부정 사용(중복 계정 생성 등)이 확인되면 혜택이 회수될 수 있습니다.</p>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Invite;
