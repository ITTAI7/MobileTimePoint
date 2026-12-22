import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CleanUser, CleanTask, CleanRecord, OutboxItem } from '../types';
import { taipeiParts, fromTaipei, todayTaipeiISO, getWeekRange } from '../utils/sheetData';
import { SyncMark } from './SyncMark';
import { themeOf } from '../utils/childTheme';
import {
  Check,
  Plus,
  Minus,
  CheckCircle,
  ChevronDown,
  AlertTriangle,
  BookmarkPlus,
  CloudOff
} from 'lucide-react';
import { motion } from 'motion/react';

interface Props {
  /** 已疊上待送清單的分數（含還在核對中的） */
  users: CleanUser[];
  tasks: CleanTask[];
  selectedUserId: string;
  onSelectUser: (userId: string) => void;
  /** 立刻生效：畫面馬上更新，寫入試算表在背景進行 */
  onSubmitRecord: (record: Omit<CleanRecord, 'id' | 'balanceAfter' | 'isLocal'>) => void;
  onAddTask: (task: {
    category: string;
    name: string;
    points: number;
    note?: string;
  }) => Promise<{ ok: boolean; taskId?: string; message?: string }>;
  /** 被試算表拒絕的登記（沒寫進去）與刪除（沒刪掉） */
  failedItems: OutboxItem[];
  /** 連續好幾輪都送不出去、還在自動重試的筆數 */
  stuckCount: number;
  onRetryFailed: (item: OutboxItem) => void;
  onDiscardFailed: (item: OutboxItem) => void;
}

// 日期一律以台北時間解讀，與試算表、後端的「本週」一致（見 sheetData 的台北時間段落）

/**
 * 把 date input 的 YYYY-MM-DD（台北日期）轉成完整時間戳。
 * 時分秒沿用當下的台北時鐘 —— 補登時連續登記多筆才會保持先後順序。
 */
function toTimestamp(dateStr: string): string {
  const now = new Date();
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return now.toISOString();
  const t = taipeiParts(now);
  return fromTaipei(y, m, d, t.hours, t.minutes, t.seconds).toISOString();
}

/** 這個日期是否落在本週（上週六~這週日，共 9 天）—— 不在的話不會出現在小孩區的本週明細 */
function isThisWeek(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return true;
  const target = fromTaipei(y, m, d).getTime();
  const { start, end } = getWeekRange();
  return target >= start.getTime() && target < end.getTime();
}

/** 分類按鈕選中時的配色，與小孩區的類別標籤一致 */
function getCategoryPillActive(category: string): string {
  if (category.includes('兌換')) return 'bg-purple-600 text-white border-purple-600 shadow-xs';
  if (category.includes('扣分')) return 'bg-rose-600 text-white border-rose-600 shadow-xs';
  if (category.includes('加分')) return 'bg-emerald-600 text-white border-emerald-600 shadow-xs';
  return 'bg-blue-600 text-white border-blue-600 shadow-xs';
}

export const ParentView: React.FC<Props> = ({
  users,
  tasks,
  selectedUserId,
  onSelectUser,
  onSubmitRecord,
  onAddTask,
  failedItems,
  stuckCount,
  onRetryFailed,
  onDiscardFailed,
}) => {
  // Filter only children (exclude admin ADM)
  const childrenList = users.filter((u) => !u.isAdmin && u.id.toUpperCase() !== 'ADM' && u.name !== '家長');
  
  // 依類別分組排序：每日任務 → 加分 → 扣分 → 兌換 → 其他。
  // 兌換項目排最後，避免表單一打開就預設停在扣點的選項。
  const categoryOrder = (category: string): number => {
    if (category.includes('每日')) return 0;
    if (category.includes('加分')) return 1;
    if (category.includes('扣分')) return 2;
    if (category.includes('兌換')) return 4;
    return 3;
  };

  const parentTasks = [...tasks].sort(
    (a, b) => categoryOrder(a.category) - categoryOrder(b.category)
  );

  // 類別清單，供步驟 2 的分類按鈕使用
  const categories = useMemo(() => {
    const seen: string[] = [];
    parentTasks.forEach((t) => {
      if (!seen.includes(t.category)) seen.push(t.category);
    });
    return seen;
  }, [parentTasks]);

  // Form states
  const [isCustom, setIsCustom] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string>(parentTasks[0]?.id || '');
  const [selectedCategory, setSelectedCategory] = useState<string>(parentTasks[0]?.category || '');
  const [customTaskName, setCustomTaskName] = useState('');
  const [customCategory, setCustomCategory] = useState('加分項目');
  const [saveCustomToTaskList, setSaveCustomToTaskList] = useState(true);
  const [pointsChange, setPointsChange] = useState<number>(parentTasks[0]?.points || 2);
  const [note, setNote] = useState('');
  // 家長手動選的補登日期；null 代表「今天」。
  // 不能在打開時就把今天的日期存起來 —— 家長區開著過夜，隔天登記的紀錄會被默默記成前一天。
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  // 只用來讓畫面在跨過午夜後重繪（日期欄、補登提示），送出時一律當場重算今天
  const [today, setToday] = useState(todayTaipeiISO);
  const recordDate = pickedDate ?? today;
  // 剛登記的那一筆，在按鈕下方短暫提示。連續登記時新的蓋掉舊的，計時也重新開始
  const [lastSubmitted, setLastSubmitted] = useState<{
    /** 連續登記時讓提示重新淡入，看得出是新的一筆 */
    at: number;
    name: string;
    points: number;
  } | null>(null);
  const lastSubmittedTimer = useRef<number | null>(null);
  const [taskSavedMessage, setTaskSavedMessage] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (lastSubmittedTimer.current !== null) clearTimeout(lastSubmittedTimer.current);
    },
    []
  );

  useEffect(() => {
    const refresh = () => setToday(todayTaipeiISO());
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // Default to first child if selected is admin or not in children list
  const currentChild = childrenList.find((u) => u.id === selectedUserId) || childrenList[0] || {
    id: 'U01',
    name: '孩子',
    grade: '',
    currentPoints: 0,
  };

  // 任務是非同步載入的，初始 state 可能對不上實際資料，所以這裡都要有退路
  const activeCategory = categories.includes(selectedCategory) ? selectedCategory : categories[0] || '';
  const visibleTasks = parentTasks.filter((t) => t.category === activeCategory);
  const selectedPresetTask = visibleTasks.find((t) => t.id === selectedTaskId) || visibleTasks[0];

  const handleCategoryChange = (category: string) => {
    setSelectedCategory(category);
    setIsCustom(false);
    const first = parentTasks.find((t) => t.category === category);
    if (first) {
      setSelectedTaskId(first.id);
      setPointsChange(first.points);
    }
  };

  // 切到自訂項目時，分數的正負號要跟著類別走。否則從「兌換 −10」切過來，
  // 會變成「加分項目 −10」，而且預設勾選了存進配分表，錯的項目會永久留在試算表裡。
  const pointsForCustomCategory = (category: string, points: number): number => {
    const magnitude = Math.abs(points) || 2;
    return category.includes('扣分') ? -magnitude : magnitude;
  };

  const switchToCustom = () => {
    // 已經在自訂模式就不動，否則會蓋掉家長手動調好的分數
    if (isCustom) return;
    setIsCustom(true);
    setPointsChange((prev) => pointsForCustomCategory(customCategory, prev));
  };

  // Handle Preset Task Selection
  const handleTaskChange = (taskId: string) => {
    if (taskId === '__CUSTOM__') {
      switchToCustom();
      return;
    }
    setIsCustom(false);
    setSelectedTaskId(taskId);
    const task = parentTasks.find((t) => t.id === taskId);
    if (task) {
      setPointsChange(task.points);
    }
  };

  const handlePointAdjust = (delta: number) => {
    setPointsChange((prev) => prev + delta);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // 按鈕已停用，這裡再擋一次以防萬一
    if (insufficientPoints) return;

    const taskName = isCustom
      ? customTaskName.trim() || '自訂項目'
      : selectedPresetTask?.name || '任務';
    const category = isCustom
      ? customCategory
      : selectedPresetTask?.category || '一般任務';

    // If custom and user selected to save to sheet tasks table
    if (isCustom && saveCustomToTaskList) {
      setTaskSavedMessage('正在同步新增項目至「任務與配分表」...');
      onAddTask({
        category,
        name: taskName,
        points: pointsChange,
        note: note.trim() || undefined,
      })
        .then((res) => {
          // onAddTask 成功後會直接更新任務清單，切回「任務選單」就看得到，不用重新載入
          const message = res.ok
            ? `已新增至「任務與配分表」${res.taskId ? `（編號 ${res.taskId}）` : ''}，切到「任務選單」就能重複使用`
            : res.message || '新增項目至試算表失敗';
          setTaskSavedMessage(message);
          // 新增項目要等試算表回覆，跟登記的提示分開計時；期間又存了別的項目就不要清掉新的訊息
          setTimeout(() => setTaskSavedMessage((m) => (m === message ? null : m)), 6000);
        })
        .catch(() => {
          setTaskSavedMessage('新增項目至試算表失敗');
        });
    } else {
      setTaskSavedMessage(null);
    }

    onSubmitRecord({
      userId: currentChild.id,
      userName: currentChild.name,
      taskName,
      category,
      points: pointsChange,
      note: note.trim() || undefined,
      // 當場重算今天：畫面可能是昨晚打開的，不能沿用那時的日期
      timestamp: toTimestamp(pickedDate ?? todayTaipeiISO()),
    });

    setLastSubmitted({ at: Date.now(), name: currentChild.name, points: pointsChange });
    if (lastSubmittedTimer.current !== null) clearTimeout(lastSubmittedTimer.current);
    lastSubmittedTimer.current = window.setTimeout(() => setLastSubmitted(null), 2000);

    setNote('');
    if (isCustom) {
      setCustomTaskName('');
    }

    // 兌換完切回第一個分類。停在兌換項目的話，畫面會拿「已經扣過的新餘額」再算一次，
    // 點數剛好夠換一次時就會立刻跳出紅色「點數不足，無法兌換」，看起來像沒換成、或被記了兩次。
    // 要再換一次就重新點「兌換」，那時點數不夠才出現的提示才是真的。
    if (isRedeem && categories[0]) {
      handleCategoryChange(categories[0]);
    }
  };

  const newBalance = currentChild.currentPoints + pointsChange;

  // 兌換不能透支：點數不夠就擋下來。
  // 扣分項目則允許扣成負分（表現不好扣到欠點是合理的）。
  const isRedeem = isCustom
    ? customCategory.includes('兌換')
    : !!selectedPresetTask?.category.includes('兌換');
  const insufficientPoints = isRedeem && newBalance < 0;

  const failedAdds = failedItems.filter((i) => (i.kind ?? 'add') === 'add');
  const failedDeletes = failedItems.filter((i) => i.kind === 'delete');

  return (
    <div className="space-y-4 pb-24 animate-in fade-in duration-200">
      {/* 被試算表拒絕的登記：不計分，一直留著直到家長處理，不能自己消失 */}
      {failedAdds.length > 0 && (
        <FailedBox
          title={`有 ${failedAdds.length} 筆沒有寫進試算表，不計分`}
          items={failedAdds}
          fallbackReason="試算表拒絕這筆登記"
          retryLabel="再送一次"
          discardLabel="不要這筆"
          strikePoints
          onRetry={onRetryFailed}
          onDiscard={onDiscardFailed}
        />
      )}

      {/* 被試算表拒絕的刪除：那筆還在、照常計分，也是留著直到家長處理 */}
      {failedDeletes.length > 0 && (
        <FailedBox
          title={`有 ${failedDeletes.length} 筆刪除沒成功，仍然計分`}
          items={failedDeletes}
          fallbackReason="試算表拒絕刪除"
          retryLabel="再刪一次"
          discardLabel="不刪了"
          onRetry={onRetryFailed}
          onDiscard={onDiscardFailed}
        />
      )}

      {/* 連續好幾輪都送不出去（多半是沒網路）。分數已經算進畫面，只是試算表還沒有 */}
      {stuckCount > 0 && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
          <CloudOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-amber-800">還有 {stuckCount} 筆沒同步到試算表</p>
            <p className="text-amber-800 mt-0.5">
              網路不穩，會自動再試，不用重登。在同步完成之前，其他手機看不到這幾筆。
            </p>
          </div>
        </div>
      )}

      {/* Main Operation Form */}
      <form onSubmit={handleSubmit} className="p-5 rounded-3xl bg-white border border-slate-200/80 shadow-xs space-y-4">
        {/* Step 1: Select Child */}
        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
            步驟 1：選擇孩子
          </label>
          {/* 跟孩子的分頁同一套配色：選中的用積分大卡片的漸層，沒選中的也看得出是誰 */}
          <div className="grid grid-cols-2 gap-2">
            {childrenList.map((user) => {
              const isSelected = user.id === currentChild.id;
              const theme = themeOf(user);
              return (
                <button
                  type="button"
                  key={user.id}
                  onClick={() => onSelectUser(user.id)}
                  className={`p-3 rounded-2xl border text-left transition-all relative ${
                    isSelected
                      ? `bg-gradient-to-br ${theme.hero} border-transparent text-white shadow-md ${theme.shadow}`
                      : `bg-white ${theme.lineStrong} ${theme.hover} text-slate-700`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                          isSelected ? 'bg-white/25 text-white' : `${theme.avatar} text-white`
                        }`}
                      >
                        {user.name.charAt(0)}
                      </span>
                      <span className={`font-bold text-sm truncate ${isSelected ? '' : theme.text}`}>
                        {user.name}
                      </span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-mono font-bold shrink-0 ${
                        isSelected ? 'bg-white/20 text-white' : `${theme.soft} ${theme.text}`
                      }`}
                    >
                      {user.currentPoints} 點
                      {user.unverified && <SyncMark state="pending" onDark={isSelected} />}
                    </span>
                  </div>
                  <div
                    className={`text-xs mt-1 flex items-center justify-between ${
                      isSelected ? 'text-white/80' : 'text-slate-500'
                    }`}
                  >
                    <span>{user.grade || '學生'}</span>
                    {isSelected && (
                      <span className="text-white text-xs font-semibold flex items-center gap-0.5">
                        <Check className="w-3.5 h-3.5" /> 已選
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Select Task Mode (Preset Tasks excluding 兌換 vs Custom) */}
        <div className="pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              步驟 2：選擇任務項目
            </label>
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsCustom(false);
                  if (visibleTasks[0]) {
                    setSelectedTaskId(visibleTasks[0].id);
                    setPointsChange(visibleTasks[0].points);
                  }
                }}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  !isCustom ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                }`}
              >
                任務選單
              </button>
              <button
                type="button"
                onClick={switchToCustom}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  isCustom ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                }`}
              >
                自訂項目 ✨
              </button>
            </div>
          </div>

          {!isCustom ? (
            /* 先用分類按鈕縮小範圍，下拉只列該分類 —— 手機上 15 個項目一次列完難讀 */
            <div className="space-y-2">
              {categories.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-0.5 px-0.5">
                  {categories.map((cat) => {
                    const active = cat === activeCategory;
                    const count = parentTasks.filter((t) => t.category === cat).length;
                    return (
                      <button
                        type="button"
                        key={cat}
                        onClick={() => handleCategoryChange(cat)}
                        className={`shrink-0 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition active:scale-95 ${
                          active
                            ? getCategoryPillActive(cat)
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {cat}
                        <span className={`ml-1 ${active ? 'opacity-70' : 'text-slate-400'}`}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="relative">
                <select
                  id="preset-task-select"
                  value={selectedPresetTask?.id || ''}
                  onChange={(e) => handleTaskChange(e.target.value)}
                  className="w-full px-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-slate-800 font-medium text-sm appearance-none focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white pr-10"
                >
                  {visibleTasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.name} ({task.points > 0 ? `+${task.points}` : task.points} 點)
                    </option>
                  ))}
                  <option value="__CUSTOM__">➕ 自訂全新項目...</option>
                </select>
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                  <ChevronDown className="w-5 h-5" />
                </div>
              </div>
            </div>
          ) : (
            /* Custom Item Input */
            <div className="space-y-3 p-3.5 rounded-2xl bg-blue-50/50 border border-blue-100">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">自訂項目名稱</label>
                <input
                  type="text"
                  required
                  placeholder="例如：段考數學滿分、主動洗碗、超時玩手機..."
                  value={customTaskName}
                  onChange={(e) => setCustomTaskName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-800 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">類別標籤</label>
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  {['加分項目', '扣分項目', '每日任務'].map((cat) => (
                    <button
                      type="button"
                      key={cat}
                      onClick={() => {
                        setCustomCategory(cat);
                        setPointsChange((prev) => pointsForCustomCategory(cat, prev));
                      }}
                      className={`py-1.5 rounded-lg font-medium transition ${
                        customCategory === cat
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Checkbox: Also save to Google Sheet Tasks & Points table */}
              <div className="pt-2 border-t border-blue-100/80">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveCustomToTaskList}
                    onChange={(e) => setSaveCustomToTaskList(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded-md border-slate-300 focus:ring-blue-500 cursor-pointer"
                  />
                  <div className="flex items-center gap-1">
                    <BookmarkPlus className="w-3.5 h-3.5 text-blue-600" />
                    <span className="font-medium">同時儲存至試算表「任務與配分表」供未來重複使用</span>
                  </div>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Step 3: Adjust Points */}
        <div className="pt-2 border-t border-slate-100">
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
            步驟 3：變動分數 ({pointsChange > 0 ? `+${pointsChange}` : pointsChange} 點)
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => handlePointAdjust(-1)}
              className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 hover:bg-rose-100 active:scale-95 flex items-center justify-center font-bold text-xl border border-rose-100 transition"
              title="扣 1 點"
            >
              <Minus className="w-5 h-5" />
            </button>

            <div className="flex-1 text-center">
              <input
                type="number"
                value={pointsChange}
                onChange={(e) => setPointsChange(parseInt(e.target.value, 10) || 0)}
                className={`w-full text-center text-3xl font-black rounded-2xl py-2 font-mono border focus:outline-none focus:ring-2 ${
                  pointsChange >= 0
                    ? 'text-emerald-600 bg-emerald-50/50 border-emerald-200 focus:ring-emerald-500'
                    : 'text-rose-600 bg-rose-50/50 border-rose-200 focus:ring-rose-500'
                }`}
              />
              <p className="text-[11px] text-slate-400 mt-1">可點擊按鈕或輸入數字</p>
            </div>

            <button
              type="button"
              onClick={() => handlePointAdjust(1)}
              className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 hover:bg-emerald-100 active:scale-95 flex items-center justify-center font-bold text-xl border border-emerald-100 transition"
              title="加 1 點"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>

          {/* Point quick chips */}
          <div className="flex items-center justify-center gap-1.5 mt-2.5 flex-wrap">
            {[-5, -3, -2, -1, 1, 2, 3, 5, 10].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setPointsChange(val)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition border ${
                  pointsChange === val
                    ? val > 0
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-rose-600 text-white border-rose-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {val > 0 ? `+${val}` : val}
              </button>
            ))}
          </div>
        </div>

        {/* Step 4: 登記日期（可補登過去） */}
        <div className="pt-2 border-t border-slate-100">
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">
            步驟 4：登記日期
          </label>
          <input
            type="date"
            value={recordDate}
            max={today}
            onChange={(e) => {
              // 選回今天就恢復「跟著今天走」，不要把今天的日期釘住
              const value = e.target.value;
              setPickedDate(!value || value === todayTaipeiISO() ? null : value);
            }}
            className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white focus:outline-none"
          />

          {recordDate !== today && (
            <div className="mt-2 p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-blue-900">
              <p className="font-semibold">補登過去的紀錄</p>
              {!isThisWeek(recordDate) && (
                <p className="mt-0.5 text-blue-700">
                  這個日期不在本週，分數照算，但<strong className="font-bold">不會</strong>
                  出現在小孩區的「本週積分紀錄」裡。
                </p>
              )}
            </div>
          )}
        </div>

        {/* Step 5: Optional Note */}
        <div className="pt-2 border-t border-slate-100">
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">
            步驟 5：備註說明 (選填)
          </label>
          <input
            type="text"
            placeholder="例如：主動幫忙、段考表現好、時間控制優良..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white focus:outline-none"
          />
        </div>

        {/* Calculation Preview */}
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between text-sm">
          <div>
            <span className="text-slate-500 text-xs block">變動前餘額</span>
            <span className="font-bold text-slate-700">{currentChild.currentPoints} 點</span>
          </div>
          <div className="text-xl text-slate-400 font-mono">➜</div>
          <div>
            <span className="text-slate-500 text-xs block">變動量</span>
            <span
              className={`font-bold font-mono ${
                pointsChange >= 0 ? 'text-emerald-600' : 'text-rose-600'
              }`}
            >
              {pointsChange >= 0 ? `+${pointsChange}` : pointsChange} 點
            </span>
          </div>
          <div className="text-xl text-slate-400 font-mono">➜</div>
          <div className="text-right">
            <span className="text-slate-500 text-xs block">變動後新餘額</span>
            <span
              className={`font-black text-base ${
                newBalance < 0 ? 'text-rose-600' : 'text-blue-700'
              }`}
            >
              {newBalance} 點
            </span>
          </div>
        </div>

        {/* 兌換點數不足的阻擋提示 */}
        {insufficientPoints && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-rose-800">點數不足，無法兌換</p>
              <p className="text-rose-700 mt-0.5">
                {currentChild.name}目前 {currentChild.currentPoints} 點，這項需要{' '}
                {Math.abs(pointsChange)} 點，還差 {Math.abs(newBalance)} 點。
              </p>
            </div>
          </div>
        )}

        {/* Submit Button —— 按下立刻生效，不用等試算表，可以接著登記下一筆 */}
        <button
          type="submit"
          disabled={(pointsChange === 0 && !isCustom) || insufficientPoints}
          className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold text-base shadow-md shadow-blue-500/25 hover:opacity-95 active:scale-98 transition flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <CheckCircle className="w-5 h-5" />
          <span>確認登記積分 ({pointsChange >= 0 ? `+${pointsChange}` : pointsChange} 點)</span>
        </button>

        {/* 只簡短告知「已登記」。寫入試算表在背景進行，這裡不提寫入狀態 ——
            一般使用者用不到，只會疑惑（真的沒寫進去時，最上方會有紅色的處理區） */}
        {lastSubmitted && (
          <motion.div
            key={lastSubmitted.at}
            initial={{ opacity: 0, y: -5 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-bold flex items-center gap-2"
          >
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              已登記：{lastSubmitted.name}{' '}
              {lastSubmitted.points >= 0 ? `+${lastSubmitted.points}` : lastSubmitted.points} 點
            </span>
          </motion.div>
        )}

        {/* 自訂項目存進配分表的結果，要等試算表回覆，與上面分開顯示 */}
        {taskSavedMessage && (
          <p className="px-1 text-xs text-blue-700 font-medium flex items-center gap-1">
            <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
            <span>{taskSavedMessage}</span>
          </p>
        )}
      </form>
    </div>
  );
};

/** 被試算表拒絕、要家長決定怎麼處理的那幾項（登記與刪除共用） */
const FailedBox: React.FC<{
  title: string;
  items: OutboxItem[];
  fallbackReason: string;
  retryLabel: string;
  discardLabel: string;
  /** 登記沒寫進去 = 不計分，分數劃掉；刪除沒成功的照常計分，不劃 */
  strikePoints?: boolean;
  onRetry: (item: OutboxItem) => void;
  onDiscard: (item: OutboxItem) => void;
}> = ({ title, items, fallbackReason, retryLabel, discardLabel, strikePoints = false, onRetry, onDiscard }) => (
  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-2.5">
    <div className="flex items-center gap-2">
      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
      <p className="font-bold text-rose-800">{title}</p>
    </div>
    {items.map((item) => (
      <div key={item.record.id} className="p-2.5 rounded-xl bg-white border border-rose-100">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-slate-800 min-w-0 truncate">
            {item.record.userName}｜{item.record.taskName}
          </span>
          <span className={`font-mono font-bold text-rose-600 shrink-0 ${strikePoints ? 'line-through' : ''}`}>
            {item.record.points > 0 ? `+${item.record.points}` : item.record.points} 點
          </span>
        </div>
        <p className="mt-1 text-rose-700">原因：{item.message || fallbackReason}</p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={() => onRetry(item)}
            className="flex-1 py-1.5 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-700 active:scale-98 transition"
          >
            {retryLabel}
          </button>
          <button
            type="button"
            onClick={() => onDiscard(item)}
            className="flex-1 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-800 font-medium hover:bg-rose-50 transition"
          >
            {discardLabel}
          </button>
        </div>
      </div>
    ))}
  </div>
);
