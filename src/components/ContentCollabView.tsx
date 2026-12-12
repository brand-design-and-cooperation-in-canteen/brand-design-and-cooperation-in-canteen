import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChefHat,
  Feather,
  Flame,
  Megaphone,
  Monitor,
  Plus,
  Quote,
  Sparkles,
  X,
} from 'lucide-react';
import { OFFICIAL_BRAND_SPEC } from '../data/officialBrandSpec';
import { COLLAB_STAGES, getNextCollabStage } from '../lib/adminLogic';
import { resolveAssetUrl } from '../lib/assetUrl';
import type {
  CollabStage,
  CollabTask,
  SignageBoard,
  SignageTone,
  StoreId,
  StoreProfile,
} from '../types/admin';
import { HeShiLiuSeal } from './HeShiLiuSeal';

interface ContentCollabViewProps {
  stores: StoreProfile[];
  signageBoards: SignageBoard[];
  collabTasks: CollabTask[];
  storeFilter: StoreId | 'all';
  onGenerateSignage: (payload: {
    storeId: StoreId;
    tone: SignageTone;
    spokenInput: string;
  }) => Promise<SignageBoard>;
  onToggleSignage: (id: string, activeOnScreen: boolean) => Promise<void>;
  onCreateCollabTask: (payload: {
    storeId: StoreId;
    dishName: string;
    owner: string;
    targetDate: string;
    visualBrief: string;
    storyboardHook: string;
    photo: string;
  }) => Promise<void>;
  onUpdateCollabTask: (
    id: string,
    patch: { stage?: CollabStage; bohNotes?: string; fohScript?: string; visualBrief?: string },
  ) => Promise<void>;
}

const SPOKEN_SAMPLES = [
  '今天温江拾六井嫩仔姜刚到，自贡鲜锅兔特别脆，顺带提醒客人现炒要等十分钟',
  ...OFFICIAL_BRAND_SPEC.provenanceNotes.map((note) => note.spokenSample),
];

function getSignageEnglishCategory(tone: SignageTone): string {
  switch (tone) {
    case '今日灶头推荐':
      return 'Chef Recommendation';
    case '暖心生活告示':
      return 'Hospitality Note';
    case '宴席预约提示':
      return 'Banquet Reservation';
  }
}

function getStageTopAccent(stage: CollabStage): string {
  switch (stage) {
    case 'design':
      return 'from-gold to-gold-soft';
    case 'kitchen_trial':
      return 'from-[#C87A32] to-[#E5A95E]';
    case 'foh_tasting':
      return 'from-[#9A4E2C] to-[#C98653]';
    case 'published':
      return 'from-jade to-[#56A883]';
  }
}

function getSignageSealText(tone: SignageTone): string {
  switch (tone) {
    case '今日灶头推荐':
      return '灶头鲜荐';
    case '暖心生活告示':
      return '雅席暖语';
    case '宴席预约提示':
      return '盐宴留席';
  }
}

export const ContentCollabView: React.FC<ContentCollabViewProps> = React.memo(({
  stores,
  signageBoards,
  collabTasks,
  storeFilter,
  onGenerateSignage,
  onToggleSignage,
  onCreateCollabTask,
  onUpdateCollabTask,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'signage' | 'collab'>('signage');

  // Spoken-to-signage state
  const [targetStoreId, setTargetStoreId] = useState<StoreId>(
    storeFilter === 'all' ? 'wenjiang-shiliujing' : storeFilter,
  );
  const [tone, setTone] = useState<SignageTone>('今日灶头推荐');
  const [spokenInput, setSpokenInput] = useState('');
  const [signageError, setSignageError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(signageBoards[0]?.id ?? null);
  const [placardTheme, setPlacardTheme] = useState<'xuan' | 'black-gold'>('xuan');

  // New collab task modal
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [taskStoreId, setTaskStoreId] = useState<StoreId>(
    storeFilter === 'all' ? 'zigong-yan' : storeFilter,
  );
  const [taskDishName, setTaskDishName] = useState('');
  const [taskOwner, setTaskOwner] = useState('');
  const [taskDate, setTaskDate] = useState('2026-12-15');
  const [taskBrief, setTaskBrief] = useState('');
  const [taskHook, setTaskHook] = useState('');
  const [taskError, setTaskError] = useState('');

  const storeMap = useMemo(
    () => Object.fromEntries(stores.map((s) => [s.id, s.shortName])) as Record<StoreId, string>,
    [stores],
  );

  const scopedBoards = useMemo(
    () =>
      storeFilter === 'all'
        ? signageBoards
        : signageBoards.filter((b) => b.storeId === storeFilter),
    [signageBoards, storeFilter],
  );

  const activeBoard =
    scopedBoards.find((b) => b.id === selectedBoardId) ?? scopedBoards[0] ?? null;

  const scopedTasks = useMemo(
    () =>
      storeFilter === 'all'
        ? collabTasks
        : collabTasks.filter((t) => t.storeId === storeFilter),
    [collabTasks, storeFilter],
  );

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignageError('');
    if (spokenInput.trim().length < 4) {
      setSignageError('请用大白话输入至少 4 个字，例如今日到货、现炒提醒或天气问候');
      return;
    }
    try {
      setGenerating(true);
      const created = await onGenerateSignage({
        storeId: targetStoreId,
        tone,
        spokenInput: spokenInput.trim(),
      });
      setSelectedBoardId(created.id);
      setSpokenInput('');
    } catch (err) {
      setSignageError(err instanceof Error ? err.message : '生成门店水牌失败');
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setTaskError('');
    if (taskDishName.trim().length < 2) {
      setTaskError('请填写新品菜名或拍摄主题');
      return;
    }
    if (!taskOwner.trim()) {
      setTaskError('请填写当前负责人');
      return;
    }
    try {
      await onCreateCollabTask({
        storeId: taskStoreId,
        dishName: taskDishName.trim(),
        owner: taskOwner.trim(),
        targetDate: taskDate,
        visualBrief: taskBrief.trim(),
        storyboardHook: taskHook.trim(),
        photo: '/assets/dishes/hsl-08.webp',
      });
      setShowTaskModal(false);
      setTaskDishName('');
      setTaskOwner('');
      setTaskBrief('');
      setTaskHook('');
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : '创建协同单失败');
    }
  };

  return (
    <div className="space-y-5">
      {/* Unified Editorial Header */}
      <div className="yb-card-elevated yb-paper-sheen relative overflow-hidden px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
            水牌与协同
          </h1>
          <span className="yb-seal-gold text-[11px]">
            <Feather className="w-3 h-3" strokeWidth={1.85} />
            宣纸水牌 · 灶台联发
          </span>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto relative z-10">
          <div
            role="tablist"
            aria-label="水牌与协同切换"
            className="flex items-center gap-1 p-1 bg-xuan-sand border border-xuan-hairline rounded-full shadow-2xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'signage'}
              onClick={() => setActiveSubTab('signage')}
              className={`craft-press px-3.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                activeSubTab === 'signage'
                  ? 'bg-lacquer text-on-lacquer shadow-xs'
                  : 'text-ink-variant hover:text-lacquer'
              }`}
            >
              门店水牌
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'collab'}
              onClick={() => setActiveSubTab('collab')}
              className={`craft-press inline-flex items-center gap-1.5 px-3.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                activeSubTab === 'collab'
                  ? 'bg-lacquer text-on-lacquer shadow-xs'
                  : 'text-ink-variant hover:text-lacquer'
              }`}
            >
              <span>新品协同</span>
              <span
                className={`font-mono-num tabular-nums text-[11px] ${
                  activeSubTab === 'collab' ? 'text-gold-soft' : 'text-ink-faint'
                }`}
              >
                ({scopedTasks.length})
              </span>
            </button>
          </div>

          {activeSubTab === 'collab' && (
            <button
              type="button"
              onClick={() => {
                setTaskStoreId(storeFilter === 'all' ? 'zigong-yan' : storeFilter);
                setTaskError('');
                setShowTaskModal(true);
              }}
              className="craft-press inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              发起协同
            </button>
          )}
        </div>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-35 pointer-events-none" />
      </div>

      {activeSubTab === 'signage' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Plain-speech input & Board list */}
          <div className="lg:col-span-5 space-y-5">
            <section className="yb-card-elevated p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-[8px] bg-lacquer text-gold-soft flex items-center justify-center">
                    <Megaphone className="w-3.5 h-3.5" strokeWidth={1.8} />
                  </span>
                  <h2 className="font-serif-sc text-base font-bold text-lacquer">
                    口述出牌
                  </h2>
                </div>
                <span className="text-[11px] text-ink-muted">大白话直出宣纸牌面</span>
              </div>
              <div className="yb-gold-rule-left opacity-65" />

              <form onSubmit={handleGenerate} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="signage-store"
                      className="block text-xs font-medium text-ink-variant mb-1"
                    >
                      投放门店
                    </label>
                    <select
                      id="signage-store"
                      value={targetStoreId}
                      onChange={(e) => setTargetStoreId(e.target.value as StoreId)}
                      className="w-full px-3 py-2 text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                    >
                      {stores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="signage-tone"
                      className="block text-xs font-medium text-ink-variant mb-1"
                    >
                      水牌用途
                    </label>
                    <select
                      id="signage-tone"
                      value={tone}
                      onChange={(e) => setTone(e.target.value as SignageTone)}
                      className="w-full px-3 py-2 text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                    >
                      <option value="今日灶头推荐">今日灶头推荐</option>
                      <option value="暖心生活告示">暖心生活告示</option>
                      <option value="宴席预约提示">宴席预约提示</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="signage-speech"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    口述原话 *
                  </label>
                  <textarea
                    id="signage-speech"
                    rows={3}
                    value={spokenInput}
                    onChange={(e) => setSpokenInput(e.target.value)}
                    placeholder="例：今天温江拾六井嫩仔姜刚到，自贡鲜锅兔特别脆，顺带提醒客人现炒要等十分钟"
                    className="w-full px-3 py-2.5 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
                    <Sparkles className="w-3 h-3 text-gold" strokeWidth={1.8} />
                    <span>常用灶头例句（点选快速填入）</span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {SPOKEN_SAMPLES.map((sample, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setSpokenInput(sample)}
                        className="craft-press group text-left text-xs text-[#594D40] hover:text-lacquer bg-xuan/80 hover:bg-[#F3EBD9] border border-xuan-border hover:border-gold/50 rounded-[8px] px-3 py-2 flex items-start justify-between gap-2 transition-colors"
                      >
                        <span className="leading-relaxed">{sample}</span>
                        <ArrowRight
                          className="w-3.5 h-3.5 mt-0.5 shrink-0 text-gold opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"
                          strokeWidth={1.75}
                        />
                      </button>
                    ))}
                  </div>
                </div>

                {signageError && (
                  <p
                    role="alert"
                    className="px-3 py-2 rounded-[8px] bg-[#FDECEB] border border-vermilion/25 text-xs text-[var(--status-danger)] font-medium"
                  >
                    {signageError}
                  </p>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={generating}
                    className="craft-press inline-flex items-center gap-1.5 px-5 py-2 text-xs font-serif-sc font-bold tracking-[0.04em] rounded-full yb-btn-vermilion disabled:opacity-60"
                  >
                    <Flame className="w-3.5 h-3.5" strokeWidth={1.9} />
                    {generating ? '排版生成中...' : '生成水牌'}
                  </button>
                </div>
              </form>
            </section>

            {/* Saved signage history */}
            <section className="yb-card-elevated overflow-hidden">
              <div className="px-5 py-3.5 border-b border-xuan-border bg-[#F5EFE3]/75 flex items-center justify-between gap-2">
                <h3 className="font-serif-sc text-sm font-bold text-lacquer">
                  已生成水牌列表（
                  <span className="font-mono-num tabular-nums">{scopedBoards.length}</span>）
                </h3>
                <span className="text-[11px] text-ink-muted">点击切换右侧展牌预览</span>
              </div>
              <ul className="divide-y divide-xuan-border">
                {scopedBoards.map((board) => {
                  const selected = activeBoard?.id === board.id;
                  return (
                    <li
                      key={board.id}
                      className={`px-5 py-3.5 border-l-2 flex items-center justify-between gap-3 transition-colors ${
                        selected
                          ? 'border-l-[#B68B4C] bg-gradient-to-r from-[#F5ECDB]/95 via-[#FAF4E8]/80 to-transparent'
                          : 'border-l-transparent hover:bg-[#F7F2E8]/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedBoardId(board.id)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="font-serif-sc text-sm font-bold text-lacquer truncate">
                          {board.headline}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                          <span>{board.storeName}</span>
                          <span>·</span>
                          <span className="text-[#8A6630]">{board.tone}</span>
                          <span>·</span>
                          <span className="font-mono-num tabular-nums">{board.createdAt}</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleSignage(board.id, !board.activeOnScreen)}
                        className={`craft-press inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded-full whitespace-nowrap shrink-0 ${
                          board.activeOnScreen
                            ? 'yb-seal-jade'
                            : 'bg-xuan-sand border border-xuan-hairline text-ink-muted hover:border-gold'
                        }`}
                      >
                        {board.activeOnScreen && (
                          <span className="yb-live-dot text-jade bg-jade" />
                        )}
                        {board.activeOnScreen ? '电子屏投放中' : '已撤下'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          {/* Right: Breathtaking Museum-Grade Store Signage Placard */}
          <aside className="lg:col-span-7 yb-card-elevated overflow-hidden">
            {activeBoard ? (
              <div>
                {/* Obsidian-Lacquer Live Telemetry Header */}
                <div className="yb-card-lacquer rounded-none border-0 border-b border-gold/25 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-xs text-[#E5DBCC]">
                    <Monitor className="w-3.5 h-3.5 text-gold-soft" strokeWidth={1.8} />
                    <span className="font-serif-sc tracking-[0.04em]">
                      门头电子屏 / 塑封桌牌成品预览 ·{' '}
                      <strong className="text-on-lacquer">{activeBoard.storeName}</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="水牌版式风格"
                      className="inline-flex items-center gap-0.5 rounded-full bg-black/50 border border-gold-soft/25 p-0.5 text-[11px]"
                    >
                      <button
                        type="button"
                        aria-pressed={placardTheme === 'xuan'}
                        onClick={() => setPlacardTheme('xuan')}
                        className={`px-2.5 py-0.5 rounded-full font-serif-sc transition-colors ${
                          placardTheme === 'xuan'
                            ? 'bg-xuan text-lacquer font-bold shadow-xs'
                            : 'bg-transparent text-on-lacquer-faint hover:text-white'
                        }`}
                      >
                        宣纸雅集
                      </button>
                      <button
                        type="button"
                        aria-pressed={placardTheme === 'black-gold'}
                        onClick={() => setPlacardTheme('black-gold')}
                        className={`px-2.5 py-0.5 rounded-full font-serif-sc transition-colors ${
                          placardTheme === 'black-gold'
                            ? 'bg-gold-soft text-lacquer-deep font-bold shadow-xs'
                            : 'bg-transparent text-on-lacquer-faint hover:text-white'
                        }`}
                      >
                        黑金精装
                      </button>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                        activeBoard.activeOnScreen
                          ? 'bg-jade/25 text-jade-bright border border-jade/50'
                          : 'bg-white/10 text-on-lacquer-faint border border-white/10'
                      }`}
                    >
                      {activeBoard.activeOnScreen && (
                        <span className="yb-live-dot text-jade-bright bg-jade-bright" />
                      )}
                      {activeBoard.activeOnScreen ? '正在门店屏幕展示' : '暂未投放'}
                    </span>
                    <span className="yb-badge-ai !text-gold-soft !border-gold-soft/25 !bg-gold-soft/10">
                      AI 辅助排版 · 人工核验后投放
                    </span>
                  </div>
                </div>

                {placardTheme === 'black-gold' ? (
                  /* Official He Shi Liu Print Menu Black-Gold Banquet Placard (PDF P2–P27 style) */
                  <div className="p-4 sm:p-6 bg-[#0B0A09]">
                    <div className="relative rounded-[12px] border border-gold-deep/50 bg-lacquer-deep p-1.5 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.75)]">
                      <div className="relative overflow-hidden rounded-[8px] border border-gold-deep/25 p-5 sm:p-7 space-y-5 text-on-lacquer">
                        {/* Antique-Gold Corner L-Brackets */}
                        <span aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 w-3.5 h-3.5 border-t-2 border-l-2 border-gold-soft/80" />
                        <span aria-hidden="true" className="pointer-events-none absolute top-2.5 right-2.5 w-3.5 h-3.5 border-t-2 border-r-2 border-gold-soft/80" />
                        <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 left-2.5 w-3.5 h-3.5 border-b-2 border-l-2 border-gold-soft/80" />
                        <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 right-2.5 w-3.5 h-3.5 border-b-2 border-r-2 border-gold-soft/80" />

                        {/* Official PDF Category Header: ChefHat + Serif EN + Solid Bronze Tag + Crimson Seal */}
                        <div className="relative z-10 flex items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <ChefHat className="w-4 h-4 text-gold-soft shrink-0" strokeWidth={1.7} />
                            <span className="font-serif-sc text-xs tracking-[0.06em] text-gold-soft">
                              {getSignageEnglishCategory(activeBoard.tone)}
                            </span>
                            <span className="px-2 py-0.5 rounded-[3px] bg-gold-deep text-white font-serif-sc text-[11px] font-bold tracking-[0.06em]">
                              {activeBoard.tone}
                            </span>
                          </div>
                          <div className="inline-flex items-center gap-1.5 shrink-0">
                            <HeShiLiuSeal className="w-7 h-7" color="#EB1D25" />
                            <span className="font-serif-sc text-xs font-bold tracking-[0.14em] text-gold-soft">
                              {OFFICIAL_BRAND_SPEC.brandZh}
                            </span>
                          </div>
                        </div>

                        {/* Foil-Gold Headline & Editorial Subhead */}
                        <div className="relative z-10 space-y-2.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <h2 className="font-serif-sc text-[26px] sm:text-[32px] font-bold tracking-[0.06em] text-gold-soft headline-balance">
                              {activeBoard.headline}
                            </h2>
                            <span className="hidden sm:inline font-serif-sc text-xs tracking-[0.18em] text-gold-deep shrink-0">
                              {OFFICIAL_BRAND_SPEC.editorialSloganZh}
                            </span>
                          </div>
                          <div className="h-px max-w-48 bg-gradient-to-r from-gold-soft via-gold-deep/80 to-transparent" />
                          <p className="text-[14px] text-[#C8B99B] leading-relaxed body-pretty">
                            {activeBoard.subhead}
                          </p>
                        </div>

                        {/* Dark-Stone Framed Dish Photography */}
                        {activeBoard.featuredDishPhoto && (
                          <div className="relative z-10 space-y-2.5">
                            <div className="group rounded-[10px] bg-[#12100E] p-2 border border-gold-deep/25">
                              <div className="aspect-[16/10] w-full overflow-hidden rounded-[7px] bg-[#0B0A09]">
                                <img
                                  src={resolveAssetUrl(activeBoard.featuredDishPhoto)}
                                  alt={activeBoard.featuredDishName || activeBoard.headline}
                                  referrerPolicy="no-referrer"
                                  decoding="async"
                                  className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                                />
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                              <span className="inline-flex items-center gap-1.5 text-[#C8B99B] font-serif-sc">
                                <span className="px-1.5 py-0.5 rounded-[3px] bg-gold-deep text-white text-[10px] font-bold">
                                  主厨推荐
                                </span>
                                <span>{activeBoard.featuredDishName}</span>
                              </span>
                              <span className="font-mono-num tabular-nums font-bold text-gold-soft">
                                {activeBoard.priceNote}
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="h-px bg-gradient-to-r from-transparent via-gold-deep/50 to-transparent" />

                        {/* Life Note & Dark Banquet FOH Script Card */}
                        <div className="relative z-10 space-y-3.5">
                          <div className="flex items-start gap-2.5">
                            <Quote className="w-4 h-4 text-gold-soft shrink-0 mt-0.5" strokeWidth={1.75} />
                            <p className="text-sm text-[#D6C7AA] leading-relaxed body-pretty">
                              {activeBoard.lifeNote}
                            </p>
                          </div>

                          <div className="rounded-[10px] border border-gold-deep/50 bg-[#12100D] px-4 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gold-deep text-white text-[11px] font-serif-sc font-bold">
                                <Megaphone className="w-3 h-3" strokeWidth={1.8} />
                                前厅 3 秒口播
                              </span>
                              <span className="font-serif-sc text-[10px] tracking-[0.06em] text-on-lacquer-faint">
                                {activeBoard.storeName} · {getSignageSealText(activeBoard.tone)}
                              </span>
                            </div>
                            <p className="text-xs sm:text-[13px] font-medium text-[#EFE6D5] leading-relaxed body-pretty">
                              {activeBoard.fohScript}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-[#8E7F62]">
                            <span>{OFFICIAL_BRAND_SPEC.disclaimerZh} · {OFFICIAL_BRAND_SPEC.primarySlogan}</span>
                            {!activeBoard.featuredDishPhoto && (
                              <span className="font-mono-num tabular-nums text-xs font-bold text-gold-soft">
                                {activeBoard.priceNote}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Xuan-Paper Museum Placard Outer Mount */
                  <div className="p-4 sm:p-6 bg-gradient-to-b from-[#F5EFE3] via-xuan-warm to-[#EFE7D8]">
                  {/* Antique-Gold Outer & Inner Double-Border Museum Frame */}
                  <div className="relative rounded-[12px] border border-gold/50 bg-gradient-to-b from-xuan-sheen via-[#FAF6EC] to-[#F5EFE2] p-1.5 shadow-[0_14px_34px_-16px_rgba(43,31,25,0.22)]">
                    <div className="relative overflow-hidden rounded-[8px] border border-gold/25 p-5 sm:p-7 space-y-5">
                      {/* Antique-Gold Corner L-Brackets */}
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-2.5 left-2.5 w-3.5 h-3.5 border-t-2 border-l-2 border-gold/80"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-2.5 right-2.5 w-3.5 h-3.5 border-t-2 border-r-2 border-gold/80"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-2.5 left-2.5 w-3.5 h-3.5 border-b-2 border-l-2 border-gold/80"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-2.5 right-2.5 w-3.5 h-3.5 border-b-2 border-r-2 border-gold/80"
                      />

                      {/* Ultra-subtle Xuan paper pattern watermark */}
                      <img
                        src={resolveAssetUrl('/assets/patterns/keyfret-crest.webp')}
                        alt=""
                        decoding="async"
                        className="pointer-events-none select-none absolute -right-6 -top-6 w-36 opacity-[0.06] mix-blend-multiply"
                      />

                      {/* Placard Top Meta + Traditional Vermilion Chop Seal */}
                      <div className="relative z-10 flex items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-serif-sc font-bold tracking-[0.12em] text-[#5D4B37]">
                            {activeBoard.storeName}
                          </span>
                          <span className="text-gold">◆</span>
                          <span className="yb-seal-gold text-[11px]">{activeBoard.tone}</span>
                        </div>

                        {/* Restrained Traditional Vermilion Chop / Seal Accent */}
                        <span className="yb-seal-badge text-[11px] shrink-0">
                          {getSignageSealText(activeBoard.tone)}
                        </span>
                      </div>

                      {/* Calligraphy / Serif Headline & Editorial Subhead */}
                      <div className="relative z-10 space-y-2.5">
                        <h2 className="font-serif-sc text-[26px] sm:text-[34px] font-bold tracking-[0.05em] text-lacquer headline-balance">
                          {activeBoard.headline}
                        </h2>
                        <div className="yb-gold-rule-left max-w-44 opacity-80" />
                        <p className="text-[15px] text-ink-strong leading-relaxed body-pretty">
                          {activeBoard.subhead}
                        </p>
                      </div>

                      {/* Framed Dish Photography (clean gallery mat, zero text over photo) */}
                      {activeBoard.featuredDishPhoto && (
                        <div className="relative z-10 space-y-2.5">
                          <div className="group rounded-[10px] bg-xuan-paper p-2 border border-[#E2D6C0] shadow-xs">
                            <div className="aspect-[16/10] w-full overflow-hidden rounded-[7px] craft-photo-frame bg-xuan-sand">
                              <img
                                src={resolveAssetUrl(activeBoard.featuredDishPhoto)}
                                alt={activeBoard.featuredDishName || activeBoard.headline}
                                referrerPolicy="no-referrer"
                                decoding="async"
                                className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                            <span className="inline-flex items-center gap-1.5 text-[#5E5143] font-serif-sc">
                              <ChefHat className="w-3.5 h-3.5 text-gold" strokeWidth={1.75} />
                              实拍参考：{activeBoard.featuredDishName}
                            </span>
                            <span className="font-mono-num tabular-nums font-bold text-[var(--brand-primary)]">
                              {activeBoard.priceNote}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="yb-gold-rule relative z-10 opacity-75" />

                      {/* Life Note & Dedicated Crisp FOH 3-Second Script Card */}
                      <div className="relative z-10 space-y-3.5">
                        <div className="flex items-start gap-2.5">
                          <Quote
                            className="w-4 h-4 text-gold shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <p className="text-sm text-ink-strong leading-relaxed body-pretty">
                            {activeBoard.lifeNote}
                          </p>
                        </div>

                        {/* Crisp FOH 3-Second Script Card */}
                        <div className="rounded-[10px] border border-gold/50 bg-gradient-to-r from-[#F6EFE0] via-[#FAF6EC] to-xuan-paper px-4 py-3 shadow-2xs">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-lacquer text-gold-soft text-[11px] font-serif-sc font-bold">
                              <Megaphone className="w-3 h-3" strokeWidth={1.8} />
                              前厅 3 秒口播
                            </span>
                            <span className="font-mono-num tabular-nums text-[10px] text-ink-faint">
                              入席即播 · 统一口径
                            </span>
                          </div>
                          <p className="text-xs sm:text-[13px] font-medium text-lacquer leading-relaxed body-pretty">
                            {activeBoard.fohScript}
                          </p>
                        </div>

                        {!activeBoard.featuredDishPhoto && (
                          <div className="pt-1 text-right font-mono-num tabular-nums text-xs font-bold text-[var(--brand-primary)]">
                            {activeBoard.priceNote}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                )}
              </div>
            ) : (
              <div className="p-12 text-center space-y-2">
                <div className="mx-auto w-10 h-10 rounded-full bg-xuan-sand flex items-center justify-center text-ink-faint">
                  <Feather className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <p className="text-sm text-[var(--on-surface-muted)]">
                  在左侧输入厨师长口述内容，即可即时排版门店水牌。
                </p>
              </div>
            )}
          </aside>
        </div>
      ) : (
        /* Sub-tab B: FOH / BOH 4-Stage Pipeline Board with Visual Progression Connectors */
        <div className="space-y-4">
          {/* Executive 4-Stage Horizontal Progression Connector Strip */}
          <div className="yb-card-elevated px-5 py-3.5 hidden md:block">
            <div className="grid grid-cols-4 gap-3 relative">
              {COLLAB_STAGES.map((stage, idx) => {
                const count = scopedTasks.filter((t) => t.stage === stage.id).length;
                const isLast = idx === COLLAB_STAGES.length - 1;
                const isPublished = stage.id === 'published';
                return (
                  <div key={stage.id} className="relative flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center font-mono-num tabular-nums text-xs font-bold shadow-xs ${
                        isPublished
                          ? 'bg-jade text-on-lacquer'
                          : 'bg-lacquer text-gold-soft ring-1 ring-gold/50'
                      }`}
                    >
                      {stage.index}
                    </div>
                    <div className="min-w-0 flex-1 pr-4">
                      <div className="flex items-center gap-1.5">
                        <span className="font-serif-sc text-xs font-bold text-lacquer truncate">
                          {stage.label}
                        </span>
                        <span className="font-mono-num tabular-nums text-[11px] font-semibold text-[#8A6630]">
                          {count}
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-muted truncate">
                        主责：{stage.ownerRole}
                      </div>
                    </div>
                    {!isLast && (
                      <div
                        aria-hidden="true"
                        className="hidden xl:flex items-center absolute -right-2.5 top-1/2 -translate-y-1/2 text-gold/80"
                      >
                        <span className="w-3 h-[1.5px] bg-gradient-to-r from-gold/50 to-gold" />
                        <ArrowRight className="w-3.5 h-3.5 -ml-1" strokeWidth={1.8} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4-Stage Pipeline Columns */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
            {COLLAB_STAGES.map((stage) => {
              const stageTasks = scopedTasks.filter((t) => t.stage === stage.id);
              const isPublished = stage.id === 'published';
              return (
                <section
                  key={stage.id}
                  className="yb-card-elevated yb-stagger-item overflow-hidden"
                >
                  {/* Top Semantic Accent Ribbon */}
                  <div className={`h-1 w-full bg-gradient-to-r ${getStageTopAccent(stage.id)}`} />

                  <div className="px-4 py-3.5 border-b border-xuan-border bg-[#F5EFE3]/70">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded-[5px] font-mono-num tabular-nums text-[10px] font-bold ${
                            isPublished
                              ? 'bg-jade-soft text-jade-deep border border-jade/25'
                              : 'bg-lacquer text-gold-soft'
                          }`}
                        >
                          {stage.index}
                        </span>
                        <h2 className="font-serif-sc text-sm font-bold text-lacquer truncate">
                          {stage.label}
                        </h2>
                      </div>
                      <span className="font-mono-num tabular-nums text-xs font-bold px-2 py-0.5 rounded-full bg-xuan-paper border border-xuan-hairline text-ink-variant">
                        {stageTasks.length}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11px] text-ink-muted">
                      主责角色：<span className="text-ink-strong font-medium">{stage.ownerRole}</span>
                    </div>
                  </div>

                  {stageTasks.length === 0 ? (
                    <div className="p-8 text-center text-xs text-ink-faint">
                      当前阶段无待办事项
                    </div>
                  ) : (
                    <div className="p-3 space-y-3 bg-xuan-warm/50">
                      {stageTasks.map((task) => {
                        const nextStage = getNextCollabStage(task.stage);
                        const nextMeta = nextStage
                          ? COLLAB_STAGES.find((s) => s.id === nextStage)
                          : null;
                        return (
                          <article
                            key={task.id}
                            className="yb-card-xuan yb-card-interactive p-3.5 space-y-3"
                          >
                            <div className="flex items-start gap-3">
                              <img
                                src={resolveAssetUrl(task.photo)}
                                alt={task.dishName}
                                referrerPolicy="no-referrer"
                                width={52}
                                height={52}
                                loading="lazy"
                                decoding="async"
                                className="w-[52px] h-[52px] rounded-[8px] object-cover shrink-0 craft-photo-frame bg-xuan-sand"
                              />
                              <div className="min-w-0 flex-1">
                                <h3 className="font-serif-sc text-sm font-bold text-lacquer leading-snug">
                                  {task.dishName}
                                </h3>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                                  <span className="px-1.5 py-0.5 rounded-[4px] bg-xuan-sand text-[#5D4B37]">
                                    {storeMap[task.storeId]}
                                  </span>
                                  <span>{task.owner}</span>
                                </div>
                              </div>
                            </div>

                            <div className="space-y-1.5 text-xs">
                              <div className="pl-2.5 border-l-2 border-gold/50">
                                <div className="text-[10px] font-medium text-[#8A6630]">卖相约定</div>
                                <p className="text-[#3C332B] body-pretty">{task.visualBrief}</p>
                              </div>
                              <div className="pl-2.5 border-l-2 border-xuan-hairline">
                                <div className="text-[10px] font-medium text-ink-muted">后厨试菜</div>
                                <p className="text-ink-variant body-pretty">{task.bohNotes}</p>
                              </div>
                              <div className="pl-2.5 border-l-2 border-jade/50">
                                <div className="text-[10px] font-medium text-jade">前厅说菜</div>
                                <p className="text-ink-variant body-pretty">{task.fohScript}</p>
                              </div>
                            </div>

                            <div className="pt-2.5 border-t border-xuan-border flex items-center justify-between gap-2">
                              <span className="font-mono-num tabular-nums text-[11px] text-ink-muted">
                                目标 {task.targetDate}
                              </span>
                              {nextStage && nextMeta ? (
                                <button
                                  type="button"
                                  aria-label={`推进 ${task.dishName} 至 ${nextMeta.label}`}
                                  onClick={() => onUpdateCollabTask(task.id, { stage: nextStage })}
                                  className="craft-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-serif-sc font-bold rounded-full yb-btn-lacquer text-gold-soft whitespace-nowrap"
                                >
                                  推进至 {nextMeta.index}
                                  <ArrowRight className="w-3 h-3" strokeWidth={1.85} />
                                </button>
                              ) : (
                                <span className="yb-seal-jade text-[11px]">
                                  <CheckCircle2 className="w-3 h-3" strokeWidth={2} />
                                  已联发上线
                                </span>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* New Collab Task Modal — Obsidian-Lacquer Header & Xuan-Paper Surface */}
      {showTaskModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-task-title"
          className="yb-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-lacquer-deep/50 backdrop-blur-sm p-4"
        >
          <div className="yb-card-elevated yb-modal-enter w-full max-w-lg rounded-[var(--radius-dialog)] overflow-hidden shadow-2xl">
            <div className="yb-card-lacquer rounded-none border-0 border-b border-gold/25 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-full bg-gold-soft/14 border border-gold-soft/25 flex items-center justify-center text-gold-soft">
                  <ChefHat className="w-3.5 h-3.5" strokeWidth={1.85} />
                </span>
                <div>
                  <h2
                    id="new-task-title"
                    className="font-serif-sc text-lg font-bold tracking-[0.04em] yb-text-gold-foil"
                  >
                    发起前厅后厨新品协同
                  </h2>
                  <p className="text-[11px] text-on-lacquer-faint">卖相定版 · 后厨试菜 · 前厅口播联发</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭发起协同弹窗"
                onClick={() => setShowTaskModal(false)}
                className="craft-press p-1.5 rounded-full text-on-lacquer-muted hover:text-on-lacquer hover:bg-white/10"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-store"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    试点门店
                  </label>
                  <select
                    id="task-store"
                    value={taskStoreId}
                    onChange={(e) => setTaskStoreId(e.target.value as StoreId)}
                    className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="task-date"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    计划上线日期
                  </label>
                  <input
                    id="task-date"
                    type="date"
                    value={taskDate}
                    onChange={(e) => setTaskDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-name"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    新品 / 拍摄主题 *
                  </label>
                  <input
                    id="task-name"
                    type="text"
                    value={taskDishName}
                    onChange={(e) => setTaskDishName(e.target.value)}
                    placeholder="如：鲜椒爆炒黄喉"
                    className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
                <div>
                  <label
                    htmlFor="task-owner"
                    className="block text-xs font-medium text-ink-variant mb-1"
                  >
                    主责人 *
                  </label>
                  <input
                    id="task-owner"
                    type="text"
                    value={taskOwner}
                    onChange={(e) => setTaskOwner(e.target.value)}
                    placeholder="如：张厨师长"
                    className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="task-brief"
                  className="block text-xs font-medium text-ink-variant mb-1"
                >
                  卖相与摆盘约定
                </label>
                <textarea
                  id="task-brief"
                  rows={2}
                  value={taskBrief}
                  onChange={(e) => setTaskBrief(e.target.value)}
                  placeholder="描述器皿、留白与实拍重点"
                  className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="task-hook"
                  className="block text-xs font-medium text-ink-variant mb-1"
                >
                  实拍分镜开场钩子（选填）
                </label>
                <input
                  id="task-hook"
                  type="text"
                  value={taskHook}
                  onChange={(e) => setTaskHook(e.target.value)}
                  placeholder="如：0–3秒起锅颠勺热气特写"
                  className="w-full px-3 py-2 text-base sm:text-sm bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                />
              </div>

              {taskError && (
                <p
                  role="alert"
                  className="px-3 py-2 rounded-[8px] bg-[#FDECEB] border border-vermilion/25 text-xs text-[var(--status-danger)] font-medium"
                >
                  {taskError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-4 border-t border-xuan-border">
                <button
                  type="button"
                  onClick={() => setShowTaskModal(false)}
                  className="craft-press px-4 py-2 text-xs font-medium text-ink-variant bg-xuan border border-xuan-hairline hover:border-gold rounded-full"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="craft-press px-5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
                >
                  确认发起
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
