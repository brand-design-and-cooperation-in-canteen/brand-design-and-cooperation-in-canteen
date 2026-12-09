import React, { useMemo, useState } from 'react';
import { ArrowRight, Plus, X } from 'lucide-react';
import { COLLAB_STAGES, getNextCollabStage } from '../lib/adminLogic';
import type {
  CollabStage,
  CollabTask,
  SignageBoard,
  SignageTone,
  StoreId,
  StoreProfile,
} from '../types/admin';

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
  '今早降温下雨，进店先喝一碗热鸡汤，今晚包间办寿宴，散台现炒稍候',
  '自贡宴老火松茸鸡汤刚熬好，今晚雅席还有两间包厢可留位',
];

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
        photo: '/assets/dishes/hsl-08.jpg',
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
      <div className="relative overflow-hidden rounded-t-[6px] bg-[#FAF6EE] border border-[#E5DCCB] px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
          水牌与协同
        </h1>

        <div className="flex items-center gap-2.5 self-start sm:self-auto relative z-10">
          <div
            role="tablist"
            aria-label="水牌与协同切换"
            className="flex items-center gap-1 p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'signage'}
              onClick={() => setActiveSubTab('signage')}
              className={`px-3.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                activeSubTab === 'signage'
                  ? 'bg-[#1A1715] text-[#FAF7F2]'
                  : 'text-[#6E6050]'
              }`}
            >
              门店水牌
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'collab'}
              onClick={() => setActiveSubTab('collab')}
              className={`px-3.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                activeSubTab === 'collab'
                  ? 'bg-[#1A1715] text-[#FAF7F2]'
                  : 'text-[#6E6050]'
              }`}
            >
              新品协同 ({scopedTasks.length})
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
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

      {activeSubTab === 'signage' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Plain-speech input & Board list */}
          <div className="xl:col-span-6 space-y-6">
            <section className="bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-t-[6px] p-5">
              <h2 className="font-serif-sc text-base font-bold text-[var(--on-surface-strong)]">
                口述出牌
              </h2>

              <form onSubmit={handleGenerate} className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="signage-store" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                      投放门店
                    </label>
                    <select
                      id="signage-store"
                      value={targetStoreId}
                      onChange={(e) => setTargetStoreId(e.target.value as StoreId)}
                      className="w-full px-3 py-2 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                    >
                      {stores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="signage-tone" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                      水牌用途
                    </label>
                    <select
                      id="signage-tone"
                      value={tone}
                      onChange={(e) => setTone(e.target.value as SignageTone)}
                      className="w-full px-3 py-2 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                    >
                      <option value="今日灶头推荐">今日灶头推荐</option>
                      <option value="暖心生活告示">暖心生活告示</option>
                      <option value="宴席预约提示">宴席预约提示</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="signage-speech" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    口述原话 *
                  </label>
                  <textarea
                    id="signage-speech"
                    rows={3}
                    value={spokenInput}
                    onChange={(e) => setSpokenInput(e.target.value)}
                    placeholder="例：今天温江拾六井嫩仔姜刚到，自贡鲜锅兔特别脆，顺带提醒客人现炒要等十分钟"
                    className="w-full px-3 py-2.5 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs text-[var(--on-surface-muted)]">常用灶头例句（点击填入）：</div>
                  <div className="flex flex-col gap-1.5">
                    {SPOKEN_SAMPLES.map((sample, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setSpokenInput(sample)}
                        className="text-left text-xs text-[var(--on-surface-variant)] hover:text-[var(--brand-primary)] py-1 border-b border-dashed border-[var(--outline-variant)] last:border-b-0"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>

                {signageError && (
                  <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                    {signageError}
                  </p>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={generating}
                    className="craft-press px-5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
                  >
                    {generating ? '生成中...' : '生成水牌'}
                  </button>
                </div>
              </form>
            </section>

            {/* Saved signage history */}
            <section className="bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-card)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--outline-variant)] flex items-center justify-between">
                <h3 className="font-serif-sc text-base font-semibold text-[var(--on-surface-strong)]">
                  已生成水牌列表（{scopedBoards.length}）
                </h3>
                <span className="text-xs text-[var(--on-surface-muted)]">点击切换右侧预览</span>
              </div>
              <ul className="divide-y divide-[var(--outline-variant)]">
                {scopedBoards.map((board) => {
                  const selected = activeBoard?.id === board.id;
                  return (
                    <li
                      key={board.id}
                      className={`px-5 py-3.5 flex items-center justify-between gap-3 ${
                        selected ? 'bg-[var(--brand-primary-soft)]/50' : 'hover:bg-[var(--surface-low)]/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedBoardId(board.id)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-sm font-medium text-[var(--on-surface-strong)] truncate">
                          {board.headline}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--on-surface-muted)]">
                          {board.storeName} · {board.tone} · {board.createdAt}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleSignage(board.id, !board.activeOnScreen)}
                        className={`craft-press px-2.5 py-1 text-xs border rounded-[var(--radius-control)] whitespace-nowrap shrink-0 ${
                          board.activeOnScreen
                            ? 'border-[var(--status-success)] text-[var(--status-success)] bg-[var(--status-success-bg)]'
                            : 'border-[var(--outline-variant)] text-[var(--on-surface-muted)]'
                        }`}
                      >
                        {board.activeOnScreen ? '电子屏投放中' : '已撤下'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          {/* Right: Clean paper signage board preview (no nested cards, no text over dish photo) */}
          <aside className="xl:col-span-6 bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-card)] overflow-hidden">
            {activeBoard ? (
              <div className="divide-y divide-[var(--outline-variant)]">
                <div className="px-6 py-4 flex items-center justify-between bg-[var(--surface-low)]/60">
                  <div className="text-xs text-[var(--on-surface-variant)]">
                    门头电子屏 / 塑封桌牌成品预览 · {activeBoard.storeName}
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      activeBoard.activeOnScreen
                        ? 'text-[var(--status-success)]'
                        : 'text-[var(--on-surface-muted)]'
                    }`}
                  >
                    {activeBoard.activeOnScreen ? '正在门店屏幕展示' : '暂未投放'}
                  </span>
                </div>

                {/* Actual Signage Canvas */}
                <div className="p-6 sm:p-8 bg-[var(--surface)] space-y-6">
                  <div className="flex items-center justify-between text-xs text-[var(--on-surface-muted)]">
                    <span>{activeBoard.storeName}</span>
                    <span>{activeBoard.tone}</span>
                  </div>

                  <h2 className="font-serif-sc text-[28px] sm:text-[32px] font-bold text-[var(--on-surface-strong)] headline-balance">
                    {activeBoard.headline}
                  </h2>

                  <p className="text-base text-[var(--on-surface)] body-pretty">
                    {activeBoard.subhead}
                  </p>

                  {activeBoard.featuredDishPhoto && (
                    <div className="space-y-2.5">
                      <div className="aspect-[16/10] w-full overflow-hidden rounded-[var(--radius-card)] craft-photo-frame bg-[var(--surface-low)]">
                        <img
                          src={activeBoard.featuredDishPhoto}
                          alt={activeBoard.featuredDishName || activeBoard.headline}
                          referrerPolicy="no-referrer"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-[var(--on-surface-variant)]">
                        <span>实拍参考：{activeBoard.featuredDishName}</span>
                        <span className="font-mono-num font-medium text-[var(--brand-primary)]">
                          {activeBoard.priceNote}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="pt-5 border-t border-[var(--outline-variant)] space-y-3">
                    <p className="text-sm text-[var(--on-surface-variant)] body-pretty">
                      {activeBoard.lifeNote}
                    </p>
                    <div className="text-xs text-[var(--on-surface-muted)]">
                      前厅 3 秒口播：{activeBoard.fohScript}
                    </div>
                    {!activeBoard.featuredDishPhoto && (
                      <div className="font-mono-num text-xs font-medium text-[var(--brand-primary)]">
                        {activeBoard.priceNote}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-10 text-center text-sm text-[var(--on-surface-muted)]">
                在左侧输入厨师长口述内容，即可即时排版门店水牌。
              </div>
            )}
          </aside>
        </div>
      ) : (
        /* Sub-tab B: FOH / BOH 4-Stage Pipeline Board */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {COLLAB_STAGES.map((stage) => {
            const stageTasks = scopedTasks.filter((t) => t.stage === stage.id);
            return (
              <section
                key={stage.id}
                className="bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-card)] overflow-hidden"
              >
                <div className="px-4 py-3.5 border-b border-[var(--outline-variant)] bg-[var(--surface-low)]/60">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-serif-sc text-base font-semibold text-[var(--on-surface-strong)]">
                      {stage.index}. {stage.label}
                    </h2>
                    <span className="font-mono-num text-xs text-[var(--on-surface-muted)]">
                      {stageTasks.length}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--on-surface-muted)]">
                    主责角色：{stage.ownerRole}
                  </div>
                </div>

                {stageTasks.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--on-surface-muted)]">
                    当前阶段无待办事项
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--outline-variant)]">
                    {stageTasks.map((task) => {
                      const nextStage = getNextCollabStage(task.stage);
                      const nextMeta = nextStage
                        ? COLLAB_STAGES.find((s) => s.id === nextStage)
                        : null;
                      return (
                        <article key={task.id} className="p-4 space-y-3">
                          <div className="flex items-start gap-3">
                            <img
                              src={task.photo}
                              alt={task.dishName}
                              referrerPolicy="no-referrer"
                              width={48}
                              height={48}
                              loading="lazy"
                              decoding="async"
                              className="w-12 h-12 rounded-[var(--radius-control)] object-cover shrink-0 craft-photo-frame bg-[var(--surface-low)]"
                            />
                            <div className="min-w-0 flex-1">
                              <h3 className="text-sm font-semibold text-[var(--on-surface-strong)] leading-snug">
                                {task.dishName}
                              </h3>
                              <div className="mt-1 text-xs text-[var(--on-surface-muted)]">
                                {storeMap[task.storeId]} · {task.owner}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1.5 text-xs text-[var(--on-surface-variant)]">
                            <p className="body-pretty">卖相约定：{task.visualBrief}</p>
                            <p className="body-pretty text-[var(--on-surface-muted)]">
                              后厨试菜：{task.bohNotes}
                            </p>
                            <p className="body-pretty text-[var(--on-surface-muted)]">
                              前厅说菜：{task.fohScript}
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-[var(--outline-variant)] flex items-center justify-between gap-2">
                            <span className="font-mono-num text-[11px] text-[var(--on-surface-muted)]">
                              目标 {task.targetDate}
                            </span>
                            {nextStage && nextMeta ? (
                              <button
                                type="button"
                                aria-label={`推进 ${task.dishName} 至 ${nextMeta.label}`}
                                onClick={() => onUpdateCollabTask(task.id, { stage: nextStage })}
                                className="craft-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--brand-primary)] border border-[var(--brand-primary)]/40 hover:bg-[var(--brand-primary-soft)] rounded-[var(--radius-control)] whitespace-nowrap"
                              >
                                推进至 {nextMeta.index}
                                <ArrowRight className="w-3 h-3" strokeWidth={1.75} />
                              </button>
                            ) : (
                              <span className="text-xs font-medium text-[var(--status-success)]">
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
      )}

      {/* New Collab Task Modal */}
      {showTaskModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-task-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-lg bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-dialog)] p-6">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--outline-variant)]">
              <h2 id="new-task-title" className="font-serif-sc text-xl font-bold text-[var(--on-surface-strong)]">
                发起前厅后厨新品协同
              </h2>
              <button
                type="button"
                aria-label="关闭发起协同弹窗"
                onClick={() => setShowTaskModal(false)}
                className="p-1.5 text-[var(--on-surface-variant)]"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="task-store" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    试点门店
                  </label>
                  <select
                    id="task-store"
                    value={taskStoreId}
                    onChange={(e) => setTaskStoreId(e.target.value as StoreId)}
                    className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="task-date" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    计划上线日期
                  </label>
                  <input
                    id="task-date"
                    type="date"
                    value={taskDate}
                    onChange={(e) => setTaskDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono-num text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="task-name" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    新品 / 拍摄主题 *
                  </label>
                  <input
                    id="task-name"
                    type="text"
                    value={taskDishName}
                    onChange={(e) => setTaskDishName(e.target.value)}
                    placeholder="如：鲜椒爆炒黄喉"
                    className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  />
                </div>
                <div>
                  <label htmlFor="task-owner" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                    主责人 *
                  </label>
                  <input
                    id="task-owner"
                    type="text"
                    value={taskOwner}
                    onChange={(e) => setTaskOwner(e.target.value)}
                    placeholder="如：张厨师长"
                    className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="task-brief" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                  卖相与摆盘约定
                </label>
                <textarea
                  id="task-brief"
                  rows={2}
                  value={taskBrief}
                  onChange={(e) => setTaskBrief(e.target.value)}
                  placeholder="描述器皿、留白与实拍重点"
                  className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>

              <div>
                <label htmlFor="task-hook" className="block text-xs font-medium text-[var(--on-surface-variant)] mb-1">
                  实拍分镜开场钩子（选填）
                </label>
                <input
                  id="task-hook"
                  type="text"
                  value={taskHook}
                  onChange={(e) => setTaskHook(e.target.value)}
                  placeholder="如：0–3秒起锅颠勺热气特写"
                  className="w-full px-3 py-2 text-base sm:text-sm bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>

              {taskError && (
                <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                  {taskError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-3 border-t border-[var(--outline-variant)]">
                <button
                  type="button"
                  onClick={() => setShowTaskModal(false)}
                  className="craft-press px-4 py-2 text-xs font-medium text-[var(--on-surface-variant)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="craft-press px-4 py-2 text-xs font-medium text-[#FFFDF8] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] rounded-[var(--radius-control)]"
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
