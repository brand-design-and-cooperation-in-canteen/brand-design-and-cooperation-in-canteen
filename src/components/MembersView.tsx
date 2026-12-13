import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Coins,
  Crown,
  Gift,
  Plus,
  Search,
  Sparkles,
  Ticket,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { computeMemberTier } from '../lib/adminLogic';
import { resolveAssetUrl } from '../lib/assetUrl';
import { useVirtualList } from '../hooks/useVirtualList';
import type {
  MemberDirectorySummary,
  MemberRecord,
  SaltPlanId,
  StoreId,
  StoreProfile,
} from '../types/admin';

const TOPUP_PRESETS = [
  { principal: 200, bonus: 20, label: '¥200 赠 ¥20' },
  { principal: 500, bonus: 60, label: '¥500 赠 ¥60' },
  { principal: 1000, bonus: 150, label: '¥1000 赠 ¥150' },
] as const;

export interface MembersQueryFilters {
  plan: 'all' | 'active' | 'none';
  q: string;
}

interface MembersViewProps {
  stores: StoreProfile[];
  members: MemberRecord[];
  membersTotalCount?: number;
  membersHasMore?: boolean;
  loadingMoreMembers?: boolean;
  precomputedSummary?: MemberDirectorySummary | null;
  onLoadMoreMembers?: () => Promise<void> | void;
  onFiltersChange?: (filters: MembersQueryFilters) => void;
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

function getTierBadgeClass(level: 1 | 2 | 3 | 4): string {
  switch (level) {
    case 4:
      return 'bg-lacquer text-gold-soft border border-gold/50 shadow-xs';
    case 3:
      return 'yb-seal-gold';
    case 2:
      return 'bg-xuan-sand text-gold-deep border border-xuan-hairline';
    default:
      return 'bg-xuan-sand text-ink-variant border border-xuan-border';
  }
}

export const MembersView: React.FC<MembersViewProps> = React.memo(({
  stores,
  members,
  membersTotalCount,
  membersHasMore = false,
  loadingMoreMembers = false,
  precomputedSummary,
  onLoadMoreMembers,
  onFiltersChange,
  storeFilter,
  onCreateMember,
  onRecharge,
  onAdjustPoints,
  onIssueCoupon,
  onAssignPlan,
}) => {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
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

  const scopedMembers = useMemo(
    () =>
      storeFilter === 'all'
        ? members
        : members.filter((m) => m.homeStoreId === storeFilter),
    [members, storeFilter],
  );

  const tierSummary = useMemo(() => {
    if (precomputedSummary) {
      return precomputedSummary;
    }
    let totalBalance = 0;
    let totalPrincipal = 0;
    let totalBonus = 0;
    let totalPoints = 0;
    let activePlanCount = 0;
    let highTierCount = 0;
    let unusedCouponCount = 0;

    for (const m of scopedMembers) {
      totalBalance += m.balance;
      totalPrincipal += m.principalBalance;
      totalBonus += m.bonusBalance;
      totalPoints += m.points;
      if (m.activePlan) activePlanCount += 1;
      if (computeMemberTier(m.growth).level >= 3) highTierCount += 1;
      for (const c of m.coupons) {
        if (!c.used) unusedCouponCount += 1;
      }
    }

    const totalCount = scopedMembers.length;
    const planRatePct = totalCount > 0 ? Math.round((activePlanCount / totalCount) * 100) : 0;
    const highTierPct = totalCount > 0 ? Math.round((highTierCount / totalCount) * 100) : 0;

    return {
      totalCount,
      totalBalance,
      totalPrincipal,
      totalBonus,
      totalPoints,
      activePlanCount,
      nonePlanCount: totalCount - activePlanCount,
      highTierCount,
      unusedCouponCount,
      planRatePct,
      highTierPct,
    };
  }, [precomputedSummary, scopedMembers]);

  useEffect(() => {
    onFiltersChange?.({
      plan: planFilter,
      q: deferredQuery.trim(),
    });
  }, [onFiltersChange, planFilter, deferredQuery]);

  const filteredMembers = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return scopedMembers.filter((m) => {
      if (planFilter === 'active' && !m.activePlan) return false;
      if (planFilter === 'none' && m.activePlan) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.phone.includes(q) ||
        m.cardNo.toLowerCase().includes(q)
      );
    });
  }, [scopedMembers, planFilter, deferredQuery]);

  const {
    containerRef: membersListRef,
    range: memberVirtualRange,
    onScroll: handleMembersScroll,
  } = useVirtualList({
    itemCount: filteredMembers.length,
    estimateSize: 68,
    overscan: 5,
    bypassThreshold: 24,
  });

  const visibleMembers = useMemo(
    () => filteredMembers.slice(memberVirtualRange.startIndex, memberVirtualRange.endIndex),
    [filteredMembers, memberVirtualRange.startIndex, memberVirtualRange.endIndex],
  );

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
      {/* Unified He Shi Liu Editorial Banner Header */}
      <div className="yb-card-elevated yb-paper-sheen relative overflow-hidden px-5 py-4 flex items-center justify-between gap-3">
        <img
          src={resolveAssetUrl('/assets/cloud-arch-left.webp')}
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -left-3 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <img
          src={resolveAssetUrl('/assets/cloud-arch-right.webp')}
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -right-3 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <div className="relative z-10 flex flex-wrap items-center gap-3">
          <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-lacquer">
            盐引会员
          </h1>
          <span className="yb-seal-gold text-[11px]">
            <Crown className="w-3 h-3" strokeWidth={1.9} />
            乌漆盐引账簿
          </span>
        </div>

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
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-35 pointer-events-none" />
      </div>

      {/* Executive Member Tier & Vault Summary Band */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Hero Obsidian-Lacquer Vault Anchor */}
        <div className="yb-card-lacquer yb-shimmer-accent yb-stagger-item relative overflow-hidden px-4 py-3.5">
          <img
            src={resolveAssetUrl('/assets/patterns/pomegranate-line.webp')}
            alt=""
            decoding="async"
            className="pointer-events-none select-none absolute -right-3 -bottom-3 w-20 opacity-[0.11] invert"
          />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-[0.04em] text-on-lacquer-muted">
              储值沉淀总池
            </span>
            <Wallet className="w-3.5 h-3.5 text-gold-soft" strokeWidth={1.75} />
          </div>
          <div className="relative z-10 mt-1.5 font-mono-num tabular-nums text-2xl font-bold yb-text-gold-foil">
            ¥{tierSummary.totalBalance.toLocaleString('zh-CN')}
          </div>
          <div className="relative z-10 mt-1.5 text-[11px] text-on-lacquer-faint font-mono-num tabular-nums truncate">
            本金 ¥{tierSummary.totalPrincipal.toLocaleString('zh-CN')} · 赠金 ¥
            {tierSummary.totalBonus.toLocaleString('zh-CN')}
          </div>
        </div>

        {/* Active Salt Pass & Total Members */}
        <div className="yb-card-elevated yb-stagger-item px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink-variant">在册盐引会员</span>
            <Users className="w-3.5 h-3.5 text-gold" strokeWidth={1.75} />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono-num tabular-nums text-2xl font-bold text-lacquer">
              {tierSummary.totalCount}
            </span>
            <span className="yb-seal-gold text-[10px]">
              持卡 {tierSummary.activePlanCount} 位 ({tierSummary.planRatePct}%)
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full rounded-full bg-xuan-sand overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-gold to-gold-soft"
              style={{ width: `${tierSummary.planRatePct}%` }}
            />
          </div>
        </div>

        {/* High Tier V3-V4 Composition */}
        <div className="yb-card-elevated yb-stagger-item px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink-variant">高阶尊享 (V3–V4)</span>
            <Award className="w-3.5 h-3.5 text-gold" strokeWidth={1.75} />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono-num tabular-nums text-2xl font-bold text-lacquer">
              {tierSummary.highTierCount}
            </span>
            <span className="text-[11px] font-mono-num tabular-nums text-ink-muted">
              占比 {tierSummary.highTierPct}%
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-ink-muted truncate">
            黑金盐引 88 折 · 传世盐督 85 折
          </div>
        </div>

        {/* Points & Coupons Pool */}
        <div className="yb-card-elevated yb-stagger-item px-4 py-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink-variant">盐晶积分 &amp; 礼券</span>
            <Sparkles className="w-3.5 h-3.5 text-gold" strokeWidth={1.75} />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono-num tabular-nums text-2xl font-bold text-lacquer">
              {tierSummary.totalPoints.toLocaleString('zh-CN')}
            </span>
            <span className="text-[11px] text-ink-muted">盐晶</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono-num tabular-nums text-jade font-medium">
            待核销礼券 {tierSummary.unusedCouponCount} 张
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-xuan-sand border border-xuan-hairline rounded-full self-start shadow-2xs">
          {(
            [
              { id: 'all', label: '全部会员', count: tierSummary.totalCount },
              { id: 'active', label: '持盐引卡', count: tierSummary.activePlanCount },
              { id: 'none', label: '未购卡', count: tierSummary.nonePlanCount },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPlanFilter(tab.id)}
              className={`craft-press inline-flex items-center gap-1.5 px-3.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                planFilter === tab.id
                  ? 'bg-lacquer text-on-lacquer shadow-xs'
                  : 'text-ink-variant hover:text-lacquer'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono-num tabular-nums text-[10px] ${
                  planFilter === tab.id ? 'text-gold-soft' : 'text-ink-faint'
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <label className="relative flex items-center w-full sm:w-72">
          <span className="sr-only">搜索会员姓名、手机号或卡号</span>
          <Search
            className="w-3.5 h-3.5 text-ink-faint absolute left-3.5 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜姓名 / 手机号 / 卡号"
            className="w-full h-9 pl-9 pr-3.5 text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-full text-lacquer placeholder:text-ink-ghost shadow-2xs transition-colors"
          />
        </label>
      </div>

      {/* Member Table + Obsidian-Lacquer Salt Pass Card & Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 yb-card-elevated overflow-hidden">
          {filteredMembers.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <div className="mx-auto w-10 h-10 rounded-full bg-xuan-sand flex items-center justify-center text-ink-faint">
                <Users className="w-4 h-4" strokeWidth={1.75} />
              </div>
              <p className="text-sm text-[var(--on-surface-muted)]">暂无符合条件的会员记录。</p>
            </div>
          ) : (
            <div
              ref={membersListRef}
              onScroll={handleMembersScroll}
              className="overflow-x-auto overflow-y-auto max-h-[680px]"
            >
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-xuan-border bg-[#F5EFE3]/95 text-[11px] tracking-[0.04em] text-ink-variant">
                    <th className="py-3 px-4 font-serif-sc font-bold">会员与卡号</th>
                    <th className="py-3 px-3 font-serif-sc font-bold">等级与盐引卡</th>
                    <th className="py-3 px-3 font-serif-sc font-bold text-right">储值余额</th>
                    <th className="py-3 px-3 font-serif-sc font-bold text-right">盐晶积分</th>
                    <th className="py-3 px-4 font-serif-sc font-bold text-right">常去门店</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-xuan-border text-sm">
                  {memberVirtualRange.isVirtualized && memberVirtualRange.paddingTop > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={5} style={{ height: memberVirtualRange.paddingTop, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {visibleMembers.map((member) => {
                    const tier = computeMemberTier(member.growth);
                    const isSelected = selectedMember?.id === member.id;
                    const selectMember = () => {
                      setSelectedId(member.id);
                      setActionNotice('');
                      setActionError('');
                    };
                    return (
                      <tr
                        key={member.id}
                        onClick={selectMember}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-gradient-to-r from-[#F5ECDB]/95 via-[#FAF4E8]/80 to-transparent'
                            : 'hover:bg-[#F7F2E8]/70'
                        }`}
                      >
                        <td
                          className={`py-3.5 px-4 border-l-2 transition-colors ${
                            isSelected ? 'border-l-[#B68B4C]' : 'border-l-transparent'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectMember();
                            }}
                            className="flex items-center gap-3 text-left"
                          >
                            <span
                              aria-hidden="true"
                              className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center font-serif-sc text-sm font-bold ${
                                tier.level >= 3
                                  ? 'bg-lacquer text-gold-soft ring-1 ring-gold/50'
                                  : 'bg-xuan-sand text-ink-strong ring-1 ring-[#D9CCB6]'
                              }`}
                            >
                              {member.name.slice(0, 1)}
                            </span>
                            <div>
                              <div className="font-serif-sc font-bold text-lacquer">
                                {member.name}
                              </div>
                              <div className="font-mono-num tabular-nums text-[11px] text-ink-muted mt-0.5">
                                {member.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')} · {member.cardNo}
                              </div>
                            </div>
                          </button>
                        </td>
                        <td className="py-3.5 px-3 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-serif-sc font-bold whitespace-nowrap ${getTierBadgeClass(tier.level)}`}
                            >
                              <span className="font-mono-num tabular-nums text-[10px]">
                                {tier.code}
                              </span>
                              <span>{tier.name}</span>
                              <span className="opacity-75">· {tier.discountLabel}</span>
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-ink-muted">
                            {member.activePlan ? (
                              <span className="inline-flex items-center gap-1 text-jade font-medium">
                                <span className="w-1.5 h-1.5 rounded-full bg-jade" />
                                {member.activePlan.name}
                                <span className="font-mono-num tabular-nums text-ink-muted font-normal">
                                  至 {member.activePlan.expireAt}
                                </span>
                              </span>
                            ) : (
                              '未开通盐引卡'
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono-num tabular-nums font-bold text-lacquer">
                          ¥{member.balance.toLocaleString('zh-CN')}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono-num tabular-nums font-medium text-gold-deep">
                          {member.points.toLocaleString('zh-CN')}
                        </td>
                        <td className="py-3.5 px-4 text-right text-xs text-ink-variant whitespace-nowrap">
                          <span className="inline-block px-2 py-0.5 rounded-full bg-xuan-sand border border-xuan-border">
                            {storeMap[member.homeStoreId]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {memberVirtualRange.isVirtualized && memberVirtualRange.paddingBottom > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={5} style={{ height: memberVirtualRange.paddingBottom, padding: 0, border: 0 }} />
                    </tr>
                  )}
                </tbody>
              </table>
              {membersHasMore && onLoadMoreMembers && (
                <div className="p-3 border-t border-xuan-border bg-xuan-warm/60 text-center">
                  <button
                    type="button"
                    disabled={loadingMoreMembers}
                    onClick={() => void onLoadMoreMembers()}
                    className="craft-press px-4 py-1.5 rounded-full text-xs font-serif-sc font-bold bg-xuan-paper border border-xuan-hairline text-ink-variant hover:text-lacquer hover:border-gold disabled:opacity-50"
                  >
                    {loadingMoreMembers
                      ? '正在加载更多会员...'
                      : `加载更多会员（已载入 ${filteredMembers.length}${typeof membersTotalCount === 'number' ? ` / ${membersTotalCount}` : ''}）`}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Obsidian-Lacquer Salt Pass Card & Member Operations */}
        <aside className="lg:col-span-5 yb-card-elevated overflow-hidden divide-y divide-xuan-border">
          {selectedMember ? (
            <>
              {(() => {
                const tier = computeMemberTier(selectedMember.growth);
                const unusedCoupons = selectedMember.coupons.filter((c) => !c.used).length;
                return (
                  <div className="p-4 sm:p-5 space-y-4">
                    {/* Authentic He Shi Liu Obsidian-Lacquer & Brushed Salt-Gold Foil Salt Pass Card (No red stamp per UI guidelines) */}
                    <div className="yb-card-lacquer yb-shimmer-accent relative overflow-hidden p-5 ring-1 ring-inset ring-gold-soft/25">
                      {/* Diagonal matte-gold subtle sheen overlay (preserves .yb-card-lacquer dark gradient) */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          backgroundImage:
                            'linear-gradient(135deg, rgba(226, 194, 133, 0.08) 0%, transparent 48%, rgba(182, 139, 76, 0.06) 100%)',
                        }}
                      />
                      {/* Brushed gold inner double hairline frame */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-2 rounded-[10px] border border-gold-soft/10"
                      />
                      <img
                        src={resolveAssetUrl('/assets/patterns/pomegranate-line.webp')}
                        alt=""
                        decoding="async"
                        className="pointer-events-none select-none absolute -right-4 -bottom-5 w-32 opacity-[0.11] invert"
                      />

                      <div className="relative z-10 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gold-soft/10 border border-gold-soft/25 text-[11px] font-serif-sc font-bold text-gold-soft">
                            <Crown className="w-3 h-3 text-gold-soft" strokeWidth={1.9} />
                            <span className="font-mono-num tabular-nums">{tier.code}</span>
                            <span>
                              {tier.name} · {tier.discountLabel}
                            </span>
                          </div>
                          <h2 className="mt-2 font-serif-sc text-2xl font-bold tracking-[0.04em] text-on-lacquer">
                            {selectedMember.name}
                          </h2>
                          <div className="mt-0.5 text-[11px] text-on-lacquer-muted font-mono-num tabular-nums tracking-[0.04em]">
                            {selectedMember.cardNo} · {selectedMember.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')}
                          </div>
                        </div>

                        <div className="text-right space-y-1 shrink-0">
                          <div className="inline-block px-2 py-0.5 rounded-[5px] bg-white/[0.06] border border-gold-soft/25 text-[11px] text-on-lacquer">
                            {storeMap[selectedMember.homeStoreId]}
                          </div>
                          <div className="text-[11px] font-serif-sc text-gold-soft">
                            偏好 · {selectedMember.tastePref}
                          </div>
                        </div>
                      </div>

                      <div className="yb-gold-rule relative z-10 my-4 opacity-70" />

                      <div className="relative z-10 grid grid-cols-3 gap-3 text-xs">
                        <div>
                          <div className="text-[10px] tracking-[0.04em] text-on-lacquer-faint">储值余额</div>
                          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-on-lacquer">
                            ¥{selectedMember.balance.toLocaleString('zh-CN')}
                          </div>
                          <div className="mt-0.5 font-mono-num tabular-nums text-[10px] text-[#A89C8B]">
                            本 ¥{selectedMember.principalBalance} · 赠 ¥{selectedMember.bonusBalance}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] tracking-[0.04em] text-on-lacquer-faint">盐晶积分</div>
                          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold yb-text-gold-foil">
                            {selectedMember.points.toLocaleString('zh-CN')}
                          </div>
                          <div className="mt-0.5 text-[10px] text-[#A89C8B]">
                            消费 {tier.multiplier}x 累计
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] tracking-[0.04em] text-on-lacquer-faint">可用礼券</div>
                          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-on-lacquer">
                            {unusedCoupons}{' '}
                            <span className="text-xs font-normal text-on-lacquer-muted">张</span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-[#A89C8B]">
                            {selectedMember.activePlan ? selectedMember.activePlan.name : '未开通权益卡'}
                          </div>
                        </div>
                      </div>

                      <div className="relative z-10 mt-4 space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] text-[#C2B6A6] font-mono-num tabular-nums">
                          <span>成长值 {selectedMember.growth.toLocaleString('zh-CN')}</span>
                          <span className="text-gold-soft">
                            {tier.nextThreshold
                              ? `距下一级 ${tier.nextThreshold.toLocaleString('zh-CN')} (${tier.progressPct}%)`
                              : '已达最高殿堂等级'}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden ring-1 ring-inset ring-white/5">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#9E7438] via-[#D8B472] to-gold-foil transition-all duration-500"
                            style={{ width: `${tier.progressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Quick Salt Pass Plan assignment */}
                    <div className="yb-card-xuan px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs text-ink-variant">
                        <Sparkles className="w-3.5 h-3.5 text-gold" strokeWidth={1.75} />
                        <span>
                          盐引卡：
                          <strong className="font-serif-sc text-lacquer">
                            {selectedMember.activePlan?.name ?? '未开通'}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'month', label: '月卡 95折' },
                            { id: 'quarter', label: '季卡 92折' },
                            { id: 'year', label: '年卡 88折' },
                          ] as const
                        ).map((plan) => {
                          const isCurrent = selectedMember.activePlan?.id === plan.id;
                          return (
                            <button
                              key={plan.id}
                              type="button"
                              onClick={async () => {
                                await onAssignPlan(selectedMember.id, plan.id);
                                setActionNotice(`已开通${plan.label}`);
                              }}
                              className={`craft-press px-2.5 py-1 text-xs rounded-full whitespace-nowrap transition-all ${
                                isCurrent
                                  ? 'yb-btn-lacquer text-gold-soft font-serif-sc font-bold'
                                  : 'bg-xuan-paper border border-xuan-hairline text-ink-variant hover:border-gold hover:text-lacquer'
                              }`}
                            >
                              {plan.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Member Operations: Recharge / Coupon / Points */}
              <div className="p-4 sm:p-5 space-y-4 bg-xuan-warm/50">
                <div className="flex items-center p-1 bg-xuan-sand border border-xuan-hairline rounded-full">
                  {(
                    [
                      { id: 'recharge', label: '储值入账', icon: Coins },
                      { id: 'coupon', label: '定向发券', icon: Ticket },
                      { id: 'points', label: '盐晶积分', icon: Gift },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setActionTab(t.id);
                          setActionError('');
                          setActionNotice('');
                        }}
                        className={`craft-press flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                          actionTab === t.id
                            ? 'bg-lacquer text-on-lacquer shadow-xs'
                            : 'text-ink-variant hover:text-lacquer'
                        }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 ${
                            actionTab === t.id ? 'text-gold-soft' : 'text-ink-faint'
                          }`}
                          strokeWidth={1.8}
                        />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {actionTab === 'recharge' && (
                  <form onSubmit={handleRechargeSubmit} className="space-y-3.5">
                    {/* 1-click Top-Up Tier Presets */}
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
                            className={`craft-press py-2 px-2 text-center rounded-[10px] border transition-all ${
                              selected
                                ? 'bg-lacquer border-gold text-on-lacquer shadow-sm'
                                : 'bg-xuan-paper border-xuan-border text-ink-strong hover:border-gold'
                            }`}
                          >
                            <div className="font-mono-num tabular-nums text-xs font-bold">
                              ¥{preset.principal}
                            </div>
                            <div
                              className={`mt-0.5 font-mono-num tabular-nums text-[10px] ${
                                selected ? 'text-gold-soft' : 'text-[#9A743B]'
                              }`}
                            >
                              赠 ¥{preset.bonus}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="recharge-principal"
                          className="block text-xs font-medium text-ink-variant mb-1"
                        >
                          实收本金（元）
                        </label>
                        <input
                          id="recharge-principal"
                          type="number"
                          min="1"
                          value={principalInput}
                          onChange={(e) => setPrincipalInput(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="recharge-bonus"
                          className="block text-xs font-medium text-ink-variant mb-1"
                        >
                          赠金（元）
                        </label>
                        <input
                          id="recharge-bonus"
                          type="number"
                          min="0"
                          value={bonusInput}
                          onChange={(e) => setBonusInput(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="craft-press w-full py-2.5 text-xs font-serif-sc font-bold tracking-[0.04em] rounded-full yb-btn-vermilion"
                    >
                      确认储值
                    </button>
                  </form>
                )}

                {actionTab === 'coupon' && (
                  <form onSubmit={handleCouponSubmit} className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="coupon-title"
                        className="block text-xs font-medium text-ink-variant mb-1"
                      >
                        礼券名称
                      </label>
                      <input
                        id="coupon-title"
                        type="text"
                        value={couponTitle}
                        onChange={(e) => setCouponTitle(e.target.value)}
                        className="w-full px-3 py-2 text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="coupon-amount"
                          className="block text-xs font-medium text-ink-variant mb-1"
                        >
                          减免面额（元）
                        </label>
                        <input
                          id="coupon-amount"
                          type="number"
                          min="1"
                          value={couponAmount}
                          onChange={(e) => setCouponAmount(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="coupon-min"
                          className="block text-xs font-medium text-ink-variant mb-1"
                        >
                          使用门槛（元）
                        </label>
                        <input
                          id="coupon-min"
                          type="number"
                          min="0"
                          value={couponMinSpend}
                          onChange={(e) => setCouponMinSpend(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="craft-press w-full py-2.5 text-xs font-serif-sc font-bold tracking-[0.04em] rounded-full yb-btn-vermilion"
                    >
                      立即发放至会员账户
                    </button>
                  </form>
                )}

                {actionTab === 'points' && (
                  <form onSubmit={handlePointsSubmit} className="space-y-3.5">
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label
                          htmlFor="points-delta"
                          className="block text-xs font-medium text-ink-variant mb-1"
                        >
                          增减盐晶
                        </label>
                        <input
                          id="points-delta"
                          type="number"
                          value={pointsDelta}
                          onChange={(e) => setPointsDelta(e.target.value)}
                          className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                        />
                      </div>
                      <div className="col-span-2">
                        <label
                          htmlFor="points-reason"
                          className="block text-xs font-medium text-ink-variant mb-1"
                        >
                          变更事由
                        </label>
                        <input
                          id="points-reason"
                          type="text"
                          value={pointsReason}
                          onChange={(e) => setPointsReason(e.target.value)}
                          className="w-full px-3 py-2 text-base sm:text-xs bg-xuan-paper border border-xuan-hairline focus:border-gold rounded-[8px] transition-colors"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="craft-press w-full py-2.5 text-xs font-serif-sc font-bold tracking-[0.04em] rounded-full yb-btn-vermilion"
                    >
                      提交积分变更
                    </button>
                  </form>
                )}

                {actionError && (
                  <p
                    role="alert"
                    className="px-3 py-2 rounded-[8px] bg-[#FDECEB] border border-vermilion/25 text-xs text-[var(--status-danger)] font-medium"
                  >
                    {actionError}
                  </p>
                )}
                {actionNotice && (
                  <p
                    role="status"
                    className="px-3 py-2 rounded-[8px] bg-jade-soft border border-jade/25 text-xs text-jade-deep font-medium"
                  >
                    {actionNotice}
                  </p>
                )}
              </div>

              {/* Recent member ledger logs */}
              <div className="p-4 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="font-serif-sc text-xs font-bold text-lacquer">
                    近期账户流水
                  </span>
                  <span className="font-mono-num tabular-nums text-[11px] px-2 py-0.5 rounded-full bg-xuan-sand text-ink-variant">
                    {selectedMember.logs.length} 笔
                  </span>
                </div>
                <ul className="space-y-2.5 max-h-48 overflow-y-auto overscroll-contain pr-1">
                  {selectedMember.logs.map((log) => {
                    const dotColor =
                      log.category === 'balance'
                        ? 'bg-vermilion'
                        : log.category === 'points'
                          ? 'bg-gold'
                          : 'bg-jade';
                    return (
                      <li
                        key={log.id}
                        className="flex items-start justify-between gap-3 py-1.5 border-b border-dashed border-[#EAE1D1] last:border-b-0 text-xs"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            aria-hidden="true"
                            className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`}
                          />
                          <div className="min-w-0">
                            <div className="text-lacquer font-medium truncate">{log.title}</div>
                            <div className="font-mono-num tabular-nums text-[11px] text-ink-faint">
                              {log.time}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono-num tabular-nums font-semibold text-gold-deep whitespace-nowrap shrink-0">
                          {log.delta}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </>
          ) : (
            <div className="p-10 text-center text-sm text-[var(--on-surface-muted)]">
              请在左侧选择一位会员查看账户明细。
            </div>
          )}
        </aside>
      </div>

      {/* Add Member Modal — Tactile Obsidian-Lacquer Header & Xuan-Paper Form */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-member-title"
          className="yb-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-lacquer-deep/50 backdrop-blur-sm p-4"
        >
          <div className="yb-card-elevated yb-modal-enter w-full max-w-md rounded-[var(--radius-dialog)] overflow-hidden shadow-2xl">
            <div className="yb-card-lacquer rounded-none border-0 border-b border-gold/25 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-full bg-gold-soft/14 border border-gold-soft/25 flex items-center justify-center text-gold-soft">
                  <Crown className="w-3.5 h-3.5" strokeWidth={1.9} />
                </span>
                <div>
                  <h2
                    id="add-member-title"
                    className="font-serif-sc text-lg font-bold tracking-[0.04em] yb-text-gold-foil"
                  >
                    门店登记新会员
                  </h2>
                  <p className="text-[11px] text-on-lacquer-faint">发放盐引电子卡 · 五店积分通兑</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭登记会员弹窗"
                onClick={() => setShowAddModal(false)}
                className="craft-press p-1.5 rounded-full text-on-lacquer-muted hover:text-on-lacquer hover:bg-white/10"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleCreateMemberSubmit} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="member-name"
                  className="block text-xs font-medium text-ink-variant mb-1"
                >
                  会员姓名 *
                </label>
                <input
                  id="member-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="如：唐先生"
                  className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                />
              </div>
              <div>
                <label
                  htmlFor="member-phone"
                  className="block text-xs font-medium text-ink-variant mb-1"
                >
                  手机号码 *
                </label>
                <input
                  id="member-phone"
                  type="tel"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="11 位手机号"
                  className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="member-store"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    开卡门店
                  </label>
                  <select
                    id="member-store"
                    value={newStoreId}
                    onChange={(e) => setNewStoreId(e.target.value as StoreId)}
                    className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.shortName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="member-taste"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    口味偏好
                  </label>
                  <select
                    id="member-taste"
                    value={newTaste}
                    onChange={(e) => setNewTaste(e.target.value as MemberRecord['tastePref'])}
                    className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  >
                    <option value="清鲜微辛">清鲜微辛</option>
                    <option value="盐商鲜麻">盐商鲜麻</option>
                    <option value="自贡烈焰">自贡烈焰</option>
                  </select>
                </div>
              </div>
              <div>
                <label
                  htmlFor="member-recharge"
                  className="block text-xs font-medium text-ink-variant mb-1"
                >
                  首充储值金额（元，填 0 为仅开卡）
                </label>
                <input
                  id="member-recharge"
                  type="number"
                  min="0"
                  value={newInitialRecharge}
                  onChange={(e) => setNewInitialRecharge(e.target.value)}
                  className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                />
              </div>

              {addError && (
                <p
                  role="alert"
                  className="px-3 py-2 rounded-[8px] bg-[#FDECEB] border border-vermilion/25 text-xs text-[var(--status-danger)] font-medium"
                >
                  {addError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-4 border-t border-xuan-border">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="craft-press px-4 py-2 text-xs font-medium text-ink-variant bg-xuan border border-xuan-hairline hover:border-gold rounded-full"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="craft-press px-5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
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
