import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Plus,
    Link2,
    Check,
    Power,
    TrendingUp,
    Users,
    Wallet,
    MousePointerClick,
    RefreshCw,
} from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import { supabase } from '../../lib/supabase';
import { Button } from '../Button';
import {
    getReferralCodesAdmin,
    createInfluencerCode,
    updateReferralCode,
    getReferralConversionsAdmin,
    updateConversionStatus,
    type AdminReferralCode,
    type ReferralConversion,
    type ReferralConversionStatus,
} from '../../lib/api-referral';
import { buildReferralLink } from '../../lib/referral';

type Tab = 'influencer' | 'conversions' | 'friend';

interface UserOption {
    id: string;
    name: string | null;
    email: string | null;
}

const STATUS_LABEL: Record<ReferralConversionStatus, string> = {
    pending: '정산 대기',
    approved: '지급 승인',
    paid: '지급 완료',
    void: '취소',
    rewarded: '보상 지급',
};

const STATUS_STYLE: Record<ReferralConversionStatus, string> = {
    pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    approved: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    paid: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    void: 'bg-zinc-700/20 text-zinc-500 border-zinc-700/40',
    rewarded: 'bg-violet-500/10 text-violet-400 border-violet-500/20',
};

export const AdminReferralsTab: React.FC = () => {
    const { success, error: toastError } = useToast();

    const [tab, setTab] = useState<Tab>('influencer');
    const [codes, setCodes] = useState<AdminReferralCode[]>([]);
    const [conversions, setConversions] = useState<
        (ReferralConversion & { referral_codes?: { code: string; display_name: string | null } })[]
    >([]);
    const [loading, setLoading] = useState(true);
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [selected, setSelected] = useState<string[]>([]);

    // 발급 폼
    const [showForm, setShowForm] = useState(false);
    const [userQuery, setUserQuery] = useState('');
    const [userResults, setUserResults] = useState<UserOption[]>([]);
    const [ownerUser, setOwnerUser] = useState<UserOption | null>(null);
    const [customCode, setCustomCode] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [commissionRate, setCommissionRate] = useState('30');
    const [commissionScope, setCommissionScope] = useState<'first' | 'recurring'>('first');
    const [maxUses, setMaxUses] = useState('');
    const [expiresAt, setExpiresAt] = useState('');
    const [notes, setNotes] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const loadData = useCallback(async () => {
        setLoading(true);
        const [codeData, conversionData] = await Promise.all([
            getReferralCodesAdmin(),
            getReferralConversionsAdmin({ program: 'influencer' }),
        ]);
        setCodes(codeData);
        setConversions(conversionData);
        setLoading(false);
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    // 코드 소유자로 지정할 회원 검색
    useEffect(() => {
        const query = userQuery.trim();
        if (query.length < 2) {
            setUserResults([]);
            return;
        }

        let cancelled = false;
        const timer = setTimeout(async () => {
            const { data } = await supabase
                .from('users')
                .select('id, name, email')
                .or(`name.ilike.%${query}%,email.ilike.%${query}%`)
                .limit(8);

            if (!cancelled) setUserResults((data as UserOption[]) ?? []);
        }, 250);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [userQuery]);

    const influencerCodes = useMemo(() => codes.filter((c) => c.program === 'influencer'), [codes]);
    const friendCodes = useMemo(
        () => codes.filter((c) => c.program === 'friend' && (c.signups > 0 || c.conversions > 0)),
        [codes]
    );

    const totals = useMemo(() => {
        const pending = conversions
            .filter((c) => c.status === 'pending' || c.status === 'approved')
            .reduce((sum, c) => sum + Number(c.commission_amount), 0);
        const paid = conversions.filter((c) => c.status === 'paid').reduce((sum, c) => sum + Number(c.commission_amount), 0);
        const revenue = conversions
            .filter((c) => c.status !== 'void')
            .reduce((sum, c) => sum + Number(c.payment_amount), 0);
        const clicks = influencerCodes.reduce((sum, c) => sum + Number(c.clicks), 0);

        return { pending, paid, revenue, clicks };
    }, [conversions, influencerCodes]);

    const resetForm = () => {
        setOwnerUser(null);
        setUserQuery('');
        setUserResults([]);
        setCustomCode('');
        setDisplayName('');
        setCommissionRate('30');
        setCommissionScope('first');
        setMaxUses('');
        setExpiresAt('');
        setNotes('');
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!ownerUser) {
            toastError('코드를 지급할 회원을 선택해주세요.');
            return;
        }

        const rate = parseFloat(commissionRate);
        if (Number.isNaN(rate) || rate < 0 || rate > 100) {
            toastError('커미션 비율은 0~100 사이여야 합니다.');
            return;
        }

        setSubmitting(true);
        const { error } = await createInfluencerCode({
            ownerUserId: ownerUser.id,
            code: customCode || undefined,
            displayName: displayName || ownerUser.name || undefined,
            commissionRate: rate / 100,
            commissionScope,
            maxUses: maxUses ? parseInt(maxUses, 10) : null,
            expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
            notes: notes || null,
        });
        setSubmitting(false);

        if (error) {
            toastError(error.message || '코드 생성에 실패했습니다.');
            return;
        }

        success('인플루언서 코드를 발급했습니다.');
        resetForm();
        setShowForm(false);
        loadData();
    };

    const handleToggleActive = async (code: AdminReferralCode) => {
        const { error } = await updateReferralCode(code.id, { is_active: !code.is_active });
        if (error) {
            toastError('상태 변경에 실패했습니다.');
            return;
        }
        success(code.is_active ? '코드를 비활성화했습니다.' : '코드를 활성화했습니다.');
        loadData();
    };

    const handleCopyLink = async (code: AdminReferralCode) => {
        try {
            await navigator.clipboard.writeText(buildReferralLink(code.code));
            setCopiedId(code.id);
            success('초대 링크를 복사했습니다.');
            setTimeout(() => setCopiedId(null), 2000);
        } catch {
            toastError('복사에 실패했습니다.');
        }
    };

    const handleBulkStatus = async (status: 'approved' | 'paid' | 'void') => {
        if (selected.length === 0) return;

        const { count, error } = await updateConversionStatus(selected, status);
        if (error) {
            toastError(error.message || '상태 변경에 실패했습니다.');
            return;
        }

        success(`${count}건을 "${STATUS_LABEL[status]}" 상태로 변경했습니다.`);
        setSelected([]);
        loadData();
    };

    const toggleSelect = (id: string) => {
        setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-24">
                <RefreshCw className="w-6 h-6 text-violet-500 animate-spin" />
            </div>
        );
    }

    return (
        <div className="space-y-8">
            {/* Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6">
                    <MousePointerClick className="w-5 h-5 text-blue-400 mb-4" />
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-1">링크 클릭</p>
                    <p className="text-2xl font-black text-white">{totals.clicks.toLocaleString()}</p>
                </div>
                <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6">
                    <TrendingUp className="w-5 h-5 text-emerald-400 mb-4" />
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-1">전환 매출</p>
                    <p className="text-2xl font-black text-white">₩{totals.revenue.toLocaleString()}</p>
                </div>
                <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6">
                    <Wallet className="w-5 h-5 text-amber-400 mb-4" />
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-1">정산 대기</p>
                    <p className="text-2xl font-black text-amber-400">₩{totals.pending.toLocaleString()}</p>
                </div>
                <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6">
                    <Check className="w-5 h-5 text-emerald-400 mb-4" />
                    <p className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.2em] mb-1">지급 완료</p>
                    <p className="text-2xl font-black text-emerald-400">₩{totals.paid.toLocaleString()}</p>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex bg-zinc-950 p-1.5 rounded-2xl border border-zinc-800/50 max-w-xl">
                {(
                    [
                        ['influencer', '인플루언서 코드'],
                        ['conversions', '커미션 정산'],
                        ['friend', '친구 추천'],
                    ] as [Tab, string][]
                ).map(([key, label]) => (
                    <button
                        key={key}
                        onClick={() => setTab(key)}
                        className={`flex-1 py-3 rounded-xl text-xs font-black uppercase tracking-widest transition-all duration-300 ${
                            tab === key ? 'bg-violet-500/10 text-violet-400' : 'text-zinc-600 hover:text-zinc-400'
                        }`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {/* Influencer codes */}
            {tab === 'influencer' && (
                <div className="space-y-6">
                    <div className="flex justify-between items-center">
                        <div>
                            <h2 className="text-xl font-black text-white">인플루언서 코드</h2>
                            <p className="text-sm text-zinc-500 font-medium">
                                코드로 결제가 발생하면 설정한 비율만큼 커미션이 자동 적립됩니다.
                            </p>
                        </div>
                        <Button
                            onClick={() => setShowForm((v) => !v)}
                            className="rounded-2xl px-5 bg-violet-600 hover:bg-violet-500 text-white border-none font-bold"
                        >
                            <Plus className="w-4 h-4 mr-1.5" />
                            코드 발급
                        </Button>
                    </div>

                    {showForm && (
                        <form onSubmit={handleCreate} className="bg-zinc-900 border border-zinc-800 rounded-3xl p-8 space-y-5">
                            <div className="space-y-2 relative">
                                <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                    코드 소유자 *
                                </label>
                                {ownerUser ? (
                                    <div className="flex items-center justify-between bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3">
                                        <span className="font-bold text-white text-sm">
                                            {ownerUser.name || '이름 없음'}{' '}
                                            <span className="text-zinc-500 font-medium">{ownerUser.email}</span>
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setOwnerUser(null)}
                                            className="text-xs font-black text-zinc-500 hover:text-white underline underline-offset-4"
                                        >
                                            변경
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <input
                                            type="text"
                                            value={userQuery}
                                            onChange={(e) => setUserQuery(e.target.value)}
                                            placeholder="이름 또는 이메일로 검색"
                                            className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                        />
                                        {userResults.length > 0 && (
                                            <div className="absolute z-20 left-0 right-0 mt-1 bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
                                                {userResults.map((u) => (
                                                    <button
                                                        key={u.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setOwnerUser(u);
                                                            setUserResults([]);
                                                            setUserQuery('');
                                                        }}
                                                        className="w-full text-left px-4 py-3 hover:bg-zinc-800 transition-colors"
                                                    >
                                                        <span className="text-sm font-bold text-white">{u.name || '이름 없음'}</span>
                                                        <span className="text-xs text-zinc-500 ml-2">{u.email}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        코드 (비우면 자동 생성)
                                    </label>
                                    <input
                                        type="text"
                                        value={customCode}
                                        onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                                        placeholder="예: COACHKIM"
                                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        노출 이름
                                    </label>
                                    <input
                                        type="text"
                                        value={displayName}
                                        onChange={(e) => setDisplayName(e.target.value)}
                                        placeholder="체크아웃에 표시될 이름"
                                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        커미션 비율 (%)
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="1"
                                        value={commissionRate}
                                        onChange={(e) => setCommissionRate(e.target.value)}
                                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        적용 범위
                                    </label>
                                    <select
                                        value={commissionScope}
                                        onChange={(e) => setCommissionScope(e.target.value as 'first' | 'recurring')}
                                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                    >
                                        <option value="first">첫 결제만</option>
                                        <option value="recurring">구독 갱신 포함</option>
                                    </select>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        최대 사용 횟수
                                    </label>
                                    <input
                                        type="number"
                                        min="1"
                                        value={maxUses}
                                        onChange={(e) => setMaxUses(e.target.value)}
                                        placeholder="비우면 무제한"
                                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        만료일
                                    </label>
                                    <input
                                        type="date"
                                        value={expiresAt}
                                        onChange={(e) => setExpiresAt(e.target.value)}
                                        className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-violet-500 font-bold"
                                    />
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                    계약 메모
                                </label>
                                <textarea
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    rows={2}
                                    placeholder="정산 주기, 계약 조건 등"
                                    className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-white placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-violet-500 font-medium"
                                />
                            </div>

                            <div className="flex gap-3">
                                <Button
                                    type="submit"
                                    disabled={submitting}
                                    className="rounded-2xl px-6 bg-violet-600 hover:bg-violet-500 text-white border-none font-bold"
                                >
                                    {submitting ? '생성 중...' : '발급하기'}
                                </Button>
                                <Button
                                    type="button"
                                    onClick={() => {
                                        resetForm();
                                        setShowForm(false);
                                    }}
                                    className="rounded-2xl px-6 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-none font-bold"
                                >
                                    취소
                                </Button>
                            </div>
                        </form>
                    )}

                    {influencerCodes.length === 0 ? (
                        <div className="bg-zinc-900/50 border border-zinc-800 rounded-3xl p-12 text-center">
                            <p className="text-zinc-500 font-bold">아직 발급된 인플루언서 코드가 없습니다.</p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-3xl border border-zinc-800">
                            <table className="w-full min-w-[900px]">
                                <thead className="bg-zinc-900">
                                    <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        <th className="text-left px-6 py-4">코드</th>
                                        <th className="text-left px-6 py-4">소유자</th>
                                        <th className="text-right px-6 py-4">커미션</th>
                                        <th className="text-right px-6 py-4">클릭</th>
                                        <th className="text-right px-6 py-4">전환</th>
                                        <th className="text-right px-6 py-4">매출</th>
                                        <th className="text-right px-6 py-4">정산 대기</th>
                                        <th className="text-right px-6 py-4">관리</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-800/60">
                                    {influencerCodes.map((code) => (
                                        <tr key={code.id} className="bg-zinc-950/40 hover:bg-zinc-900/40 transition-colors">
                                            <td className="px-6 py-4">
                                                <span className="font-black text-white tracking-wider">{code.code}</span>
                                                {!code.is_active && (
                                                    <span className="ml-2 text-[9px] font-black text-zinc-600 uppercase">비활성</span>
                                                )}
                                            </td>
                                            <td className="px-6 py-4">
                                                <p className="text-sm font-bold text-zinc-300">
                                                    {code.display_name || code.owner_name || '—'}
                                                </p>
                                                <p className="text-[11px] text-zinc-600 font-medium">{code.owner_email}</p>
                                            </td>
                                            <td className="px-6 py-4 text-right">
                                                <span className="font-black text-amber-400">
                                                    {Math.round(code.commission_rate * 100)}%
                                                </span>
                                                <p className="text-[10px] text-zinc-600 font-bold uppercase">
                                                    {code.commission_scope === 'recurring' ? '갱신 포함' : '첫 결제'}
                                                </p>
                                            </td>
                                            <td className="px-6 py-4 text-right text-zinc-400 font-bold">{code.clicks}</td>
                                            <td className="px-6 py-4 text-right text-zinc-400 font-bold">{code.conversions}</td>
                                            <td className="px-6 py-4 text-right text-zinc-300 font-bold">
                                                ₩{Number(code.gross_revenue).toLocaleString()}
                                            </td>
                                            <td className="px-6 py-4 text-right text-amber-400 font-black">
                                                ₩{Number(code.pending_commission).toLocaleString()}
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="flex items-center justify-end gap-2">
                                                    <button
                                                        onClick={() => handleCopyLink(code)}
                                                        className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-colors"
                                                        title="초대 링크 복사"
                                                    >
                                                        {copiedId === code.id ? (
                                                            <Check className="w-4 h-4 text-emerald-400" />
                                                        ) : (
                                                            <Link2 className="w-4 h-4" />
                                                        )}
                                                    </button>
                                                    <button
                                                        onClick={() => handleToggleActive(code)}
                                                        className={`p-2 rounded-xl transition-colors ${
                                                            code.is_active
                                                                ? 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                                                                : 'bg-zinc-800 text-zinc-500 hover:bg-zinc-700'
                                                        }`}
                                                        title={code.is_active ? '비활성화' : '활성화'}
                                                    >
                                                        <Power className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {/* Conversions */}
            {tab === 'conversions' && (
                <div className="space-y-6">
                    <div className="flex flex-wrap justify-between items-center gap-4">
                        <div>
                            <h2 className="text-xl font-black text-white">커미션 정산</h2>
                            <p className="text-sm text-zinc-500 font-medium">
                                환불·취소 여부를 확인한 뒤 승인하고, 송금 후 지급 완료로 변경하세요.
                            </p>
                        </div>
                        {selected.length > 0 && (
                            <div className="flex gap-2">
                                <Button
                                    onClick={() => handleBulkStatus('approved')}
                                    className="rounded-2xl px-4 bg-blue-600 hover:bg-blue-500 text-white border-none font-bold text-xs"
                                >
                                    승인 ({selected.length})
                                </Button>
                                <Button
                                    onClick={() => handleBulkStatus('paid')}
                                    className="rounded-2xl px-4 bg-emerald-600 hover:bg-emerald-500 text-white border-none font-bold text-xs"
                                >
                                    지급 완료
                                </Button>
                                <Button
                                    onClick={() => handleBulkStatus('void')}
                                    className="rounded-2xl px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-none font-bold text-xs"
                                >
                                    취소 처리
                                </Button>
                            </div>
                        )}
                    </div>

                    {conversions.length === 0 ? (
                        <div className="bg-zinc-900/50 border border-zinc-800 rounded-3xl p-12 text-center">
                            <p className="text-zinc-500 font-bold">아직 발생한 커미션이 없습니다.</p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-3xl border border-zinc-800">
                            <table className="w-full min-w-[800px]">
                                <thead className="bg-zinc-900">
                                    <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        <th className="px-4 py-4 w-10" />
                                        <th className="text-left px-6 py-4">일시</th>
                                        <th className="text-left px-6 py-4">코드</th>
                                        <th className="text-left px-6 py-4">상품</th>
                                        <th className="text-right px-6 py-4">결제액</th>
                                        <th className="text-right px-6 py-4">커미션</th>
                                        <th className="text-left px-6 py-4">상태</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-800/60">
                                    {conversions.map((conv) => (
                                        <tr key={conv.id} className="bg-zinc-950/40 hover:bg-zinc-900/40 transition-colors">
                                            <td className="px-4 py-4">
                                                <input
                                                    type="checkbox"
                                                    checked={selected.includes(conv.id)}
                                                    onChange={() => toggleSelect(conv.id)}
                                                    className="w-4 h-4 rounded accent-violet-500"
                                                />
                                            </td>
                                            <td className="px-6 py-4 text-sm text-zinc-400 font-medium">
                                                {new Date(conv.created_at).toLocaleDateString('ko-KR')}
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className="font-black text-white tracking-wider text-sm">
                                                    {conv.referral_codes?.code || '—'}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 text-sm text-zinc-400 font-medium">
                                                {conv.payment_mode}
                                                {conv.is_renewal && (
                                                    <span className="ml-2 text-[9px] font-black text-blue-400 uppercase">갱신</span>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 text-right text-zinc-300 font-bold">
                                                ₩{Number(conv.payment_amount).toLocaleString()}
                                            </td>
                                            <td className="px-6 py-4 text-right text-amber-400 font-black">
                                                ₩{Number(conv.commission_amount).toLocaleString()}
                                            </td>
                                            <td className="px-6 py-4">
                                                <span
                                                    className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                                                        STATUS_STYLE[conv.status]
                                                    }`}
                                                >
                                                    {STATUS_LABEL[conv.status]}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {/* Friend program */}
            {tab === 'friend' && (
                <div className="space-y-6">
                    <div>
                        <h2 className="text-xl font-black text-white">친구 추천 현황</h2>
                        <p className="text-sm text-zinc-500 font-medium">
                            모든 회원에게 자동 발급되는 코드입니다. 실제로 초대가 발생한 코드만 표시됩니다.
                        </p>
                    </div>

                    {friendCodes.length === 0 ? (
                        <div className="bg-zinc-900/50 border border-zinc-800 rounded-3xl p-12 text-center">
                            <Users className="w-8 h-8 text-zinc-700 mx-auto mb-3" />
                            <p className="text-zinc-500 font-bold">아직 친구 추천 활동이 없습니다.</p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-3xl border border-zinc-800">
                            <table className="w-full min-w-[700px]">
                                <thead className="bg-zinc-900">
                                    <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                                        <th className="text-left px-6 py-4">코드</th>
                                        <th className="text-left px-6 py-4">회원</th>
                                        <th className="text-right px-6 py-4">초대</th>
                                        <th className="text-right px-6 py-4">구독 전환</th>
                                        <th className="text-right px-6 py-4">전환 매출</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-800/60">
                                    {friendCodes.map((code) => (
                                        <tr key={code.id} className="bg-zinc-950/40 hover:bg-zinc-900/40 transition-colors">
                                            <td className="px-6 py-4 font-black text-white tracking-wider">{code.code}</td>
                                            <td className="px-6 py-4">
                                                <p className="text-sm font-bold text-zinc-300">{code.owner_name || '—'}</p>
                                                <p className="text-[11px] text-zinc-600 font-medium">{code.owner_email}</p>
                                            </td>
                                            <td className="px-6 py-4 text-right text-zinc-400 font-bold">{code.signups}</td>
                                            <td className="px-6 py-4 text-right text-violet-400 font-black">{code.conversions}</td>
                                            <td className="px-6 py-4 text-right text-zinc-300 font-bold">
                                                ₩{Number(code.gross_revenue).toLocaleString()}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
