import React, { useMemo, useState } from 'react';
import { Crown, Plus, Search, X } from 'lucide-react';
import { computeMemberTier } from '../lib/adminLogic';
import type { MemberRecord, SaltPlanId, StoreId, StoreProfile } from '../types/admin';

const TOPUP_PRESETS = [
  { principal: 200, bonus: 20, label: '¥200 赠 ¥20' },
  { principal: 500, bonus: 60, label: '¥500 赠 ¥60' },
  { principal: 1000, bonus: 150, label: '¥1000 赠 ¥150' },
] as const;

interface MembersViewProps {
  stores: StoreProfile[];
  members: MemberRecord[];
  storeFilter: StoreId | 'all';
  onCreateMember: (payload: {
    name: string;
    phone: string;
    homeStoreId: StoreId;
    tastePref: MemberRecord['tastePref'];
    birthday: string;
    initialRecharge: number;
  }) => Promise<void>;
  onRecharge: (id: string, principal: number, bonus: number) => Promise<void>;
  onAdjustPoints: (id: string, delta: number, reason: string) => Promise<void>;
  onIssueCoupon: (
    id: string,
    payload: {
      title: string;
      type: 'cash' | 'dish';
      amount: number;
      minSpend: number;
      scope: string;
      expire: string;
    },
  ) => Promise<void>;
  onAssignPlan: (id: string, planId: SaltPlanId) => Promise<void>;
}

export const MembersView: React.FC<MembersViewProps> = React.memo(({
  stores,
  members,
  storeFilter,
  onCreateMember,
  onRecharge,
  onAdjustPoints,
  onIssueCoupon,
  onAssignPlan,
}) => {
  const [query, setQuery] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | 'active' | 'none'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(members[0]?.id ?? null);
  const [actionTab, setActionTab] = useState<'recharge' | 'coupon' | 'points'>('recharge');

  // Action forms
  const [principalInput, setPrincipalInput] = useState('500');
  const [bonusInput, setBonusInput] = useState('50');
  const [pointsDelta, setPointsDelta] = useState('100');
  const [pointsReason, setPointsReason] = useState('门店回访答谢赠盐晶');
  const [couponTitle, setCouponTitle] = useState('盐引老客专享 ¥30 代金券');
  const [couponAmount, setCouponAmount] = useState('30');
  const [couponMinSpend, setCouponMinSpend] = useState('150');
  const [actionNotice, setActionNotice] = useState('');
  const [actionError, setActionError] = useState('');

  // Create member modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newStoreId, setNewStoreId] = useState<StoreId>(
    storeFilter === 'all' ? 'zigong-yan' : storeFilter,
  );
  const [newTaste, setNewTaste] = useState<MemberRecord['tastePref']>('盐商鲜麻');
  const [newInitialRecharge, setNewInitialRecharge] = useState('0');
  const [addError, setAddError] = useState('');

  const storeMap = useMemo(
    () => Object.fromEntries(stores.map((s) => [s.id, s.shortName])) as Record<StoreId, string>,
    [stores],
  );

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (storeFilter !== 'all' && m.homeStoreId !== storeFilter) return false;
      if (planFilter === 'active' && !m.activePlan) return false;
      if (planFilter === 'none' && m.activePlan) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.phone.includes(q) ||
        m.cardNo.toLowerCase().includes(q)
      );
    });
  }, [members, storeFilter, planFilter, query]);

  const selectedMember =
    filteredMembers.find((m) => m.id === selectedId) ?? filteredMembers[0] ?? null;

  const handleRechargeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember) return;
    setActionError('');
    setActionNotice('');
    const principal = Number(principalInput);
    const bonus = Number(bonusInput || 0);
    if (!Number.isFinite(principal) || principal <= 0) {
      setActionError('储值本金必须大于 0');
      return;
    }
    try {
      await onRecharge(selectedMember.id, principal, Math.max(0, bonus));
      setActionNotice(`已为 ${selectedMember.name} 入账 ¥${principal + Math.max(0, bonus)}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '储值失败');
    }
  };

  const handlePointsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember) return;
    setActionError('');
    setActionNotice('');
    const delta = Math.round(Number(pointsDelta));
    if (!Number.isFinite(delta) || delta === 0) {
      setActionError('请输入非零的盐晶积分调整值');
      return;
    }
    try {
      await onAdjustPoints(selectedMember.id, delta, pointsReason);
      setActionNotice(`已调整盐晶积分 ${delta > 0 ? '+' : ''}${delta}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '积分调整失败');
    }
  };

  const handleCouponSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember) return;
    setActionError('');
    setActionNotice('');
    if (couponTitle.trim().length < 2) {
      setActionError('请填写礼券名称');
      return;
    }
    const amount = Number(couponAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setActionError('请输入大于 0 的代金券面额');
      return;
    }
    try {
      await onIssueCoupon(selectedMember.id, {
        title: couponTitle.trim(),
        type: 'cash',
        amount,
        minSpend: Math.max(0, Number(couponMinSpend || 0)),
        scope: '五店堂食通用',
        expire: '2027-03-31',
      });
      setActionNotice(`已定向发放「${couponTitle.trim()}」`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '发券失败');
    }
  };

  const handleCreateMemberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    if (newName.trim().length < 2) {
      setAddError('请输入至少 2 个字的会员姓名');
      return;
    }
    if (!/^1\d{10}$/.test(newPhone.trim())) {
      setAddError('请输入 11 位有效手机号');
      return;
    }
    try {
      await onCreateMember({
        name: newName.trim(),
        phone: newPhone.trim(),
        homeStoreId: newStoreId,
        tastePref: newTaste,
        birthday: '1990-06-01',
        initialRecharge: Math.max(0, Number(newInitialRecharge || 0)),
      });
      setShowAddModal(false);
      setNewName('');
      setNewPhone('');
      setNewInitialRecharge('0');
    } catch (err) {
      setAddError(err instanceof Error ? err.message : '登记会员失败');
    }
  };

  return (
    <div className="space-y-5">
      {/* Unified He Shi Liu Banner Header */}
      <div className="relative overflow-hidden rounded-t-[6px] bg-[#FAF6EE] border border-[#E5DCCB] px-5 py-4 flex items-center justify-between gap-3">
        <img
          src="/assets/cloud-arch-left.png"
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -left-4 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <img
          src="/assets/cloud-arch-right.png"
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -right-4 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715] relative z-10">
          盐引会员
        </h1>

        <button
          type="button"
          onClick={() => {
            setNewStoreId(storeFilter === 'all' ? 'zigong-yan' : storeFilter);
            setAddError('');
            setShowAddModal(true);
          }}
          className="craft-press relative z-10 inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          登记会员
        </button>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full self-start">
          {(
            [
              { id: 'all', label: '全部会员' },
              { id: 'active', label: '持盐引卡' },
              { id: 'none', label: '未购卡' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPlanFilter(tab.id)}
              className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                planFilter === tab.id
                  ? 'bg-[#1A1715] text-[#FAF7F2]'
                  : 'text-[#6E6050]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <label className="relative flex items-center w-full sm:w-64">
          <span className="sr-only">搜索会员姓名、手机号或卡号</span>
          <Search
            className="w-3.5 h-3.5 text-[#8E8173] absolute left-3 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜姓名 / 手机号 / 卡号"
            className="w-full h-9 pl-8 pr-3 text-base sm:text-xs bg-[#F2ECE0] border border-[#E2D9C8] rounded-full text-[#1A1715] placeholder:text-[#9A8E80]"
          />
        </label>
      </div>

      {/* Member Table + Black-Gold Card & Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-7 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px] overflow-hidden shadow-xs">
          {filteredMembers.length === 0 ? (
            <div className="p-10 text-center text-sm text-[var(--on-surface-muted)]">
              暂无符合条件的会员记录。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--outline-variant)] bg-[var(--surface-low)]/60 text-xs text-[var(--on-surface-variant)]">
                    <th className="py-3 px-4 font-medium">会员与卡号</th>
                    <th className="py-3 px-3 font-medium">等级与盐引卡</th>
                    <th className="py-3 px-3 font-medium text-right">储值余额</th>
                    <th className="py-3 px-3 font-medium text-right">盐晶积分</th>
                    <th className="py-3 px-4 font-medium text-right">常去门店</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--outline-variant)] text-sm">
                  {filteredMembers.map((member) => {
                    const tier = computeMemberTier(member.growth);
                    const isSelected = selectedMember?.id === member.id;
                    return (
                      <tr
                        key={member.id}
                        className={`transition-colors ${
                          isSelected ? 'bg-[var(--brand-primary-soft)]/50' : 'hover:bg-[var(--surface-low)]/40'
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(member.id);
                              setActionNotice('');
                              setActionError('');
                            }}
                            className="text-left"
                          >
                            <div className="font-medium text-[var(--on-surface-strong)]">
                              {member.name}
                            </div>
                            <div className="font-mono-num text-xs text-[var(--on-surface-muted)] mt-0.5">
                              {member.phone} · {member.cardNo}
                            </div>
                          </button>
                        </td>
                        <td className="py-3.5 px-3 text-xs">
                          <div className="font-medium text-[var(--on-surface-strong)]">
                            {tier.name} · {tier.discountLabel}
                          </div>
                          <div className="text-[var(--on-surface-muted)] mt-0.5">
                            {member.activePlan
                              ? `${member.activePlan.name}（至 ${member.activePlan.expireAt}）`
                              : '未开通盐引卡'}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono-num font-semibold text-[var(--on-surface-strong)]">
                          ¥{member.balance.toLocaleString('zh-CN')}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono-num text-[var(--on-surface)]">
                          {member.points.toLocaleString('zh-CN')}
                        </td>
                        <td className="py-3.5 px-4 text-right text-xs text-[var(--on-surface-variant)] whitespace-nowrap">
                          {storeMap[member.homeStoreId]}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Black-Gold Salt Pass Card & Member Operations */}
        <aside className="xl:col-span-5 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px] divide-y divide-[#E5DCCB] shadow-xs">
          {selectedMember ? (
            <>
              {(() => {
                const tier = computeMemberTier(selectedMember.growth);
                return (
                  <div className="p-4 space-y-4">
                    {/* Authentic He Shi Liu Black-Gold Salt Pass Card (No red stamp per UI guidelines) */}
                    <div className="relative overflow-hidden rounded-[8px] bg-gradient-to-br from-[#26201B] via-[#1A1715] to-[#12100E] text-[#FAF7F2] p-4 border border-[#C9A86A]/40 shadow-sm">
                      <img
                        src="/assets/patterns/pomegranate-line.png"
                        alt=""
                        decoding="async"
                        className="pointer-events-none select-none absolute -right-4 -bottom-4 w-28 opacity-[0.12] invert"
                      />
                      <div className="relative z-10 flex items-start justify-between gap-3">
                        <div>
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-serif-sc font-bold text-[#E2C285]">
                            <Crown className="w-3.5 h-3.5" strokeWidth={1.8} />
                            <span>
                              {tier.code} {tier.name} · {tier.discountLabel}
                            </span>
                          </div>
                          <h2 className="mt-1 font-serif-sc text-xl font-bold text-[#FAF7F2]">
                            {selectedMember.name}
                          </h2>
                          <div className="mt-0.5 text-[11px] text-[#C8BEB0] font-mono-num">
                            {selectedMember.cardNo} · {selectedMember.phone}
                          </div>
                        </div>
                        <div className="text-right text-[11px] text-[#C8BEB0]">
                          <div>{storeMap[selectedMember.homeStoreId]}</div>
                          <div className="mt-0.5 text-[#E2C285]">{selectedMember.tastePref}</div>
                        </div>
                      </div>

                      <div className="relative z-10 mt-4 pt-3 border-t border-white/10 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <div className="text-[10px] text-[#B5A999]">储值余额</div>
                          <div className="mt-0.5 font-mono-num text-base font-bold text-[#FAF7F2]">
                            ¥{selectedMember.balance}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-[#B5A999]">盐晶积分</div>
                          <div className="mt-0.5 font-mono-num text-base font-bold text-[#E2C285]">
                            {selectedMember.points}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-[#B5A999]">可用礼券</div>
                          <div className="mt-0.5 font-mono-num text-base font-bold text-[#FAF7F2]">
                            {selectedMember.coupons.filter((c) => !c.used).length} 张
                          </div>
                        </div>
                      </div>

                      <div className="relative z-10 mt-3 space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-[#B5A999] font-mono-num">
                          <span>成长值 {selectedMember.growth}</span>
                          <span>
                            {tier.nextThreshold ? `距下一级 ${tier.nextThreshold}` : '最高等级'}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#B68B4C] to-[#E2C285]"
                            style={{ width: `${tier.progressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Quick Salt Pass Plan assignment */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[#6E6050]">
                        盐引卡：{selectedMember.activePlan?.name ?? '未开通'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'month', label: '月卡 95折' },
                            { id: 'quarter', label: '季卡 92折' },
                            { id: 'year', label: '年卡 88折' },
                          ] as const
                        ).map((plan) => (
                          <button
                            key={plan.id}
                            type="button"
                            onClick={async () => {
                              await onAssignPlan(selectedMember.id, plan.id);
                              setActionNotice(`已开通${plan.label}`);
                            }}
                            className={`craft-press px-2.5 py-1 text-xs rounded-full whitespace-nowrap border ${
                              selectedMember.activePlan?.id === plan.id
                                ? 'border-[var(--brand-primary)] text-[var(--brand-primary)] bg-[var(--brand-primary-soft)] font-bold'
                                : 'border-[#DFD3BD] text-[#6E6050] hover:border-[#B68B4C]'
                            }`}
                          >
                            {plan.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Member Operations: Recharge / Coupon / Points */}
              <div className="p-4 space-y-3.5">
                <div className="flex items-center p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full">
                  {(
                    [
                      { id: 'recharge', label: '储值' },
                      { id: 'coupon', label: '发券' },
                      { id: 'points', label: '积分' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setActionTab(t.id);
                        setActionError('');
                        setActionNotice('');
                      }}
                      className={`flex-1 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                        actionTab === t.id
                          ? 'bg-[#1A1715] text-[#FAF7F2]'
                          : 'text-[#6E6050]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {actionTab === 'recharge' && (
                  <form onSubmit={handleRechargeSubmit} className="space-y-3">
                    {/* 1-click Top-Up Tier Presets matching MemberCenterView.tsx */}
                    <div className="grid grid-cols-3 gap-2">
                      {TOPUP_PRESETS.map((preset) => {
                        const selected =
                          Number(principalInput) === preset.principal &&
                          Number(bonusInput) === preset.bonus;
                        return (
                          <button
                            key={preset.principal}
                            type="button"
                            onClick={() => {
                              setPrincipalInput(String(preset.principal));
                              setBonusInput(String(preset.bonus));
                            }}
                            className={`craft-press py-1.5 px-2 text-xs font-mono-num rounded-[6px] border transition ${
                              selected
                                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-bold'
                                : 'border-[#E2D9C8] bg-[#F7F3EB] text-[#4C3F31] hover:border-[#B68B4C]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="recharge-principal" className="block text-xs text-[#6E6050] mb-1">
                          实收本金（元）
                        </label>
                        <input
                          id="recharge-principal"
                          type="number"
                          min="1"
                          value={principalInput}
                          onChange={(e) => setPrincipalInput(e.target.value)}
                          className="w-full px-3 py-1.5 font-mono-num text-base sm:text-xs bg-[#F7F3EB] border border-[#E2D9C8] rounded-[6px]"
                        />
                      </div>
                      <div>
                        <label htmlFor="recharge-bonus" className="block text-xs text-[#6E6050] mb-1">
                          赠金（元）
                        </label>
                        <input
                          id="recharge-bonus"
                          type="number"
                          min="0"
                          value={bonusInput}
                          onChange={(e) => setBonusInput(e.target.value)}
                          className="w-full px-3 py-1.5 font-mono-num text-base sm:text-xs bg-[#F7F3EB] border border-[#E2D9C8] rounded-[6px]"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="craft-press w-full py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
                    >
                      确认储值
                    </button>
                  </form>
                )}

                {actionTab === 'coupon' && (
                  <form onSubmit={handleCouponSubmit} className="space-y-3">
                    <div>
                      <label htmlFor="coupon-title" className="block text-xs text-[var(--on-surface-variant)] mb-1">
                        礼券名称
                      </label>
                      <input
                        id="coupon-title"
                        type="text"
                        value={couponTitle}
                        onChange={(e) => setCouponTitle(e.target.value)}
                        className="w-full px-3 py-2 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="coupon-amount" className="block text-xs text-[var(--on-surface-variant)] mb-1">
                          减免面额（元）
                        </label>
                        <input
                          id="coupon-amount"
                          type="number"
                          min="1"
                          value={couponAmount}
                          onChange={(e) => setCouponAmount(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                        />
                      </div>
                      <div>
                        <label htmlFor="coupon-min" className="block text-xs text-[var(--on-surface-variant)] mb-1">
                          使用门槛（元）
                        </label>
                        <input
                          id="coupon-min"
                          type="number"
                          min="0"
                          value={couponMinSpend}
                          onChange={(e) => setCouponMinSpend(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="craft-press w-full py-2 text-xs font-medium text-[#FFFDF8] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] rounded-[var(--radius-control)]"
                    >
                      立即发放至会员账户
                    </button>
                  </form>
                )}

                {actionTab === 'points' && (
                  <form onSubmit={handlePointsSubmit} className="space-y-3">
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="points-delta" className="block text-xs text-[var(--on-surface-variant)] mb-1">
                          增减盐晶
                        </label>
                        <input
                          id="points-delta"
                          type="number"
                          value={pointsDelta}
                          onChange={(e) => setPointsDelta(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                        />
                      </div>
                      <div className="col-span-2">
                        <label htmlFor="points-reason" className="block text-xs text-[var(--on-surface-variant)] mb-1">
                          变更事由
                        </label>
                        <input
                          id="points-reason"
                          type="text"
                          value={pointsReason}
                          onChange={(e) => setPointsReason(e.target.value)}
                          className="w-full px-3 py-2 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="craft-press w-full py-2 text-xs font-medium text-[#FFFDF8] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] rounded-[var(--radius-control)]"
                    >
                      提交积分变更
                    </button>
                  </form>
                )}

                {actionError && (
                  <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                    {actionError}
                  </p>
                )}
                {actionNotice && (
                  <p role="status" className="text-xs text-[var(--status-success)] font-medium">
                    {actionNotice}
                  </p>
                )}
              </div>

              {/* Recent member ledger logs */}
              <div className="p-5">
                <div className="text-xs font-medium text-[var(--on-surface-variant)] mb-3">
                  近期账户流水（{selectedMember.logs.length} 笔）
                </div>
                <ul className="space-y-2.5 max-h-48 overflow-y-auto overscroll-contain">
                  {selectedMember.logs.map((log) => (
                    <li key={log.id} className="flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="text-[var(--on-surface-strong)] truncate">{log.title}</div>
                        <div className="font-mono-num text-[11px] text-[var(--on-surface-muted)]">
                          {log.time}
                        </div>
                      </div>
                      <span className="font-mono-num font-medium text-[var(--brand-primary)] whitespace-nowrap shrink-0">
                        {log.delta}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-sm text-[var(--on-surface-muted)]">
              请在左侧选择一位会员查看账户明细。
            </div>
          )}
        </aside>
      </div>

      {/* Add Member Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-member-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-dialog)] p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--outline-variant)]">
              <h2 id="add-member-title" className="font-serif-sc text-xl font-bold text-[var(--on-surface-strong)]">
                门店登记新会员
              </h2>
              <button
                type="button"
                aria-label="关闭登记会员弹窗"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-[var(--on-surface-variant)]"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleCreateMemberSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="member-name" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                  会员姓名 *
                </label>
                <input
                  id="member-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="如：唐先生"
                  className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>
              <div>
                <label htmlFor="member-phone" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                  手机号码 *
                </label>
                <input
                  id="member-phone"
                  type="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="11 位手机号"
                  className="w-full px-3 py-2 font-mono-num text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="member-store" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    开卡门店
                  </label>
                  <select
                    id="member-store"
                    value={newStoreId}
                    onChange={(e) => setNewStoreId(e.target.value as StoreId)}
                    className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.shortName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="member-taste" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    口味偏好
                  </label>
                  <select
                    id="member-taste"
                    value={newTaste}
                    onChange={(e) => setNewTaste(e.target.value as MemberRecord['tastePref'])}
                    className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  >
                    <option value="清鲜微辛">清鲜微辛</option>
                    <option value="盐商鲜麻">盐商鲜麻</option>
                    <option value="自贡烈焰">自贡烈焰</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="member-recharge" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                  首充储值金额（元，填 0 为仅开卡）
                </label>
                <input
                  id="member-recharge"
                  type="number"
                  min="0"
                  value={newInitialRecharge}
                  onChange={(e) => setNewInitialRecharge(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>

              {addError && (
                <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                  {addError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-3 border-t border-[var(--outline-variant)]">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="craft-press px-4 py-2 text-xs font-medium text-[var(--on-surface-variant)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="craft-press px-4 py-2 text-xs font-medium text-[#FFFDF8] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] rounded-[var(--radius-control)]"
                >
                  确认登记
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
