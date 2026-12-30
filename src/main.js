import {
  createApp,
  reactive,
  ref,
  computed,
  onMounted,
  onBeforeUnmount,
  watch,
  markRaw,
  nextTick,
} from 'vue'
import './style.css'
import { sample, shuffle } from './lib/random.js'
import {
  parseParticipants,
  isLegacyTwoColumn,
  upgradeLegacyList,
  LEGACY_DEPT,
} from './lib/participants.js'
import { parsePrizesCSV, buildSamplePrizeCsv } from './lib/prizes.js'
import { toImageUrl, cssImageUrl } from './lib/image-url.js'
import { sfx, setSoundEnabled } from './lib/sound.js'
import { loadBgmList, playBgm, stopBgm, awardPlayer, loadAwardBgm } from './lib/bgm.js'
import { BxIcon } from './lib/icons.js'
import { confetti, clearConfetti } from './lib/confetti.js'
import {
  STAGES,
  DEFAULT_STAGE,
  stageOf,
  normalizeStageKey,
  isSingleOnlyStage,
  isTimedStage,
  hasReelGap,
  clampSeconds,
  AUTO_STOP,
  REEL_GAP,
} from './stages/index.js'

const STORAGE_KEY = 'lottery_app_v2026_data'

// 老虎機轉輪上的員編：轉成大寫，長度不足時前面補 0
const padSlotId = (id, len) =>
  String(id ?? '')
    .toUpperCase()
    .padStart(len, '0')

// 使用手冊：各抽獎動畫截圖（1024×768，由 scripts/capture-manual.mjs 產生）與說明
const MANUAL_SHOTS = import.meta.glob('./assets/manual/*.webp', { eager: true, import: 'default' })
const MANUAL_STAGE_NOTES = {
  classic:
    '名字老虎機。按一下開始轉動，經過獎項設定的秒數自動停在中獎者名字上。單抽為一台老虎機、每局抽一位；一次抽時剩餘名額有幾位就排出幾台，依獎項設定的間隔由左到右輪流停下。',
  slot: '員編轉輪，轉輪數 = 員編長度。按一下轉動，經過獎項設定的秒數自動依獎項設定的間隔由左到右逐碼停下（每停一碼顯示還有幾人符合），全部停下才帶出人名。一次抽時自動連續轉到抽滿。',
  'dept-slot':
    '左右並排「部門轉盤」與「員編轉輪」。按一下同時轉動；經過獎項設定的秒數先鎖定左邊的中獎部門，接著右邊員編轉輪依獎項設定的間隔由左到右逐碼停下，最後帶出人名。一次抽時自動連續轉到抽滿。',
  wheel:
    '按一下轉動，經過獎項設定的秒數自動減速停止。盤面放上所有可抽人員（每人一格、大小相同）；人數多時字體縮小，多到看不清時只顯示色塊，中獎者另以大字揭曉。一次抽時自動連續轉到抽滿。',
  pile: '蓋牌洗牌後分成 3～5 堆，由來賓點選牌堆（或按數字鍵、空白鍵隨機）留下一堆，重複分堆直到剩少量牌，再一張張攤開挑選。約 3 輪選出，每局抽一位。',
  elimination:
    '適合一次抽多人。第一下列出所有可抽人員，之後每按一下淘汰一批，上方顯示每輪目標人數，剩「名額 + 2」人時再按一下揭曉。輪數可在獎項設定 1～6 輪（含揭曉）。',
  lights:
    '所有人員以暗色排列，「剩餘名額」盞亮燈在名字間隨機跳動；按下後亮燈減速停在中獎者名字上。一次抽按一下全部停下，單抽每按一下停下一盞燈。',
  flip: '第一下把所有可抽人員各發成一張蓋著的牌（安全亂數洗牌），由來賓 / 主持人點選卡牌翻開，或按空白鍵隨機翻一張；一次抽時一次翻開全部名額。人多時卡牌自動縮小。',
  countdown: '按一下即倒數 3、2、1，名字逐字出現；多人時依序跳出。',
  gacha: '按一下扭蛋機搖晃、掉出扭蛋並打開揭曉。一次抽時自動連續扭到抽滿。',
}
const MANUAL_TOC = [
  { id: 'm-start', label: '快速開始' },
  { id: 'm-people', label: '參與人員名單' },
  { id: 'm-prizes', label: '獎項設定' },
  { id: 'm-system', label: '系統設定' },
  { id: 'm-file', label: '設定檔匯出 / 匯入' },
  { id: 'm-draw', label: '抽獎畫面操作' },
  { id: 'm-stages', label: '抽獎動畫一覽' },
  { id: 'm-results', label: '中獎清單與匯出' },
  { id: 'm-notes', label: '注意事項' },
]
const MANUAL_STAGES = STAGES.map((s) => ({
  key: s.key,
  label: s.label,
  note: MANUAL_STAGE_NOTES[s.key] || '',
  img: MANUAL_SHOTS[`./assets/manual/${s.key}.webp`] || '',
}))

createApp({
  setup() {
    // 一般模式：settings（設定）/ results（中獎清單）/ manual（使用手冊）；抽獎畫面只在「抽獎模式」（全螢幕）顯示
    const currentView = ref('settings')
    const isPresenting = ref(false)
    const toast = ref('')
    const isFullscreen = ref(false)
    const stageRef = ref(null)
    const stageEpoch = ref(0) // 清空全部紀錄 / 匯入設定時遞增，讓所有抽獎舞台重新初始化
    const prizeEpoch = reactive({}) // 單一獎項重抽時遞增，只重新初始化該獎項的舞台
    let toastTimer = null

    // 色系主題對照表
    // 色系主題：底色固定深色，主題色只作為點綴（光暈、邊框、轉盤、牌背…）；金色保留給中獎者
    const themeClasses = {
      red: { label: '紅', accent: '#e23d3d', accent2: '#7f1d1d', swatch: '#e23d3d' },
      black: { label: '黑', accent: '#a1a1aa', accent2: '#27272a', swatch: '#3f3f46' },
      blue: { label: '藍', accent: '#3b82f6', accent2: '#1e3a8a', swatch: '#3b82f6' },
      green: { label: '綠', accent: '#10b981', accent2: '#064e3b', swatch: '#10b981' },
      yellow: { label: '金', accent: '#f59e0b', accent2: '#78350f', swatch: '#f59e0b' },
    }
    const themeVars = computed(() => {
      const t = themeClasses[state.config.theme] || themeClasses.red
      return { '--accent': t.accent, '--accent-2': t.accent2 }
    })

    // 操作提示：「[空白鍵]」這類片段畫成按鍵樣式
    const hintParts = computed(() =>
      hint.value
        .split(/(\[[^\]]+\])/)
        .filter(Boolean)
        .map((t) =>
          /^\[.+\]$/.test(t) ? { key: true, text: t.slice(1, -1) } : { key: false, text: t },
        ),
    )

    // 淘汰制：每局淘汰輪數（含最後揭曉那一下）
    const ELIM_ROUND_OPTIONS = [1, 2, 3, 4, 5, 6]
    const DEFAULT_ELIM_ROUNDS = 3

    // 獎項唯一識別碼：中獎紀錄以 prizeId 對應獎項，獎項同名或改名都不會互相影響
    function genId() {
      if (crypto.randomUUID) return crypto.randomUUID()
      const b = crypto.getRandomValues(new Uint8Array(16))
      b[6] = (b[6] & 0x0f) | 0x40
      b[8] = (b[8] & 0x3f) | 0x80
      const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    }

    // 整理獎項清單：補齊欄位、確保每個獎項都有不重複的 id
    function normalizePrizes(list) {
      const seen = new Set()
      return (Array.isArray(list) ? list : []).map((raw) => {
        const p = newPrize({ ...raw, style: normalizeStageKey(raw?.style) })
        if (seen.has(p.id)) p.id = genId()
        seen.add(p.id)
        return p
      })
    }

    function newPrize(fields = {}) {
      const p = {
        id: '',
        name: '新獎項',
        reward: '',
        count: 1,
        mode: 'single',
        bgUrl: '',
        bgm: '', // 背景音樂網址（清單見 index.html 的 window.LOTTERY_BGM），空白 = 不播放
        allowRepeat: false,
        style: DEFAULT_STAGE,
        elimRounds: DEFAULT_ELIM_ROUNDS,
        // 動畫時間：轉動幾秒後自動停止（0 = 手動再按一下停止）、各轉輪依序停下的間隔秒數
        autoStopSec: AUTO_STOP.default,
        reelGapSec: REEL_GAP.default,
        ...fields,
      }
      p.autoStopSec = clampSeconds(p.autoStopSec, AUTO_STOP)
      p.reelGapSec = clampSeconds(p.reelGapSec, REEL_GAP)
      const r = parseInt(p.elimRounds)
      p.elimRounds = ELIM_ROUND_OPTIONS.includes(r) ? r : DEFAULT_ELIM_ROUNDS
      if (isSingleOnlyStage(p.style)) p.mode = 'single'
      if (!p.id || typeof p.id !== 'string') p.id = genId()
      return p
    }

    // 預設資料結構
    const defaultState = {
      rawParticipants: '',
      prizes: [newPrize({ name: '壹等獎', reward: '神秘獎品' })],
      results: [],
      config: {
        theme: 'red',
        sound: true,
        bgm: true,
        effects: true,
      },
      currentIndex: 0,
    }

    const state = reactive({ ...defaultState })

    setSoundEnabled(() => state.config.sound !== false)

    // --- 核心邏輯：資料初始化 ---
    onMounted(() => {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
        try {
          const parsed = JSON.parse(saved)
          Object.assign(state, parsed)
        } catch (e) {
          console.error('解析存檔失敗:', e)
        }
      }
      // 檢查存檔內容，缺少的欄位補上預設值
      state.config = { ...defaultState.config, ...state.config }
      delete state.config.idLength // 舊版的「員編長度」設定，已改為依名單自動判斷
      state.prizes = normalizePrizes(state.prizes)
      if (!Array.isArray(state.results)) state.results = []
      // 舊版兩欄名單（員編,姓名）自動轉成三欄，部門填「未分部門」
      if (typeof state.rawParticipants === 'string' && isLegacyTwoColumn(state.rawParticipants)) {
        state.rawParticipants = upgradeLegacyList(state.rawParticipants)
        notify(`已將舊版兩欄名單轉為三欄格式，部門暫填「${LEGACY_DEPT}」`)
      }
      // 存檔中的獎項位置若超出範圍（例如曾刪除獎項），回到第一個獎項
      if (!(state.currentIndex >= 0 && state.currentIndex < state.prizes.length)) {
        state.currentIndex = 0
      }
      window.addEventListener('keydown', handleKeydown)
      window.addEventListener('keyup', handleKeyup)
      document.addEventListener('fullscreenchange', onFullscreenChange)
    })

    onBeforeUnmount(() => {
      window.removeEventListener('keydown', handleKeydown)
      window.removeEventListener('keyup', handleKeyup)
      document.removeEventListener('fullscreenchange', onFullscreenChange)
    })

    // 監聽狀態改變並儲存
    watch(
      state,
      (newVal) => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(newVal))
      },
      { deep: true },
    )

    // --- 計算屬性 ---
    // 參與人員：每行「員編,部門,姓名」，以員編為唯一識別（同名不同人不會互相影響）
    const parsedParticipants = computed(() => parseParticipants(state.rawParticipants))
    const participantsAll = computed(() => parsedParticipants.value.people)
    // 老虎機 / 部門老虎機：轉輪數 = 名單中最長的員編字數（最多 SLOT_MAX_LEN 碼），
    // 較短的員編在轉輪上前面補 0 顯示（紀錄仍保留原本員編）。有獎項使用時才檢查員編。
    const SLOT_MAX_LEN = 8
    const usesSlot = computed(() =>
      state.prizes.some((p) => p.style === 'slot' || p.style === 'dept-slot'),
    )
    const slotIdLength = computed(() =>
      Math.min(
        SLOT_MAX_LEN,
        Math.max(1, ...parsedParticipants.value.people.map((p) => p.id.length)),
      ),
    )
    const slotIdErrors = computed(() => {
      if (!usesSlot.value) return []
      const L = slotIdLength.value
      const errors = []
      const seen = new Map() // 補 0 後的員編 → 行號
      for (const p of parsedParticipants.value.people) {
        const text = `${p.id},${p.dept},${p.name}`
        let reason = ''
        if (!/^[A-Za-z0-9]+$/.test(p.id)) {
          reason = `老虎機只支援英數字員編（目前為「${p.id}」）`
        } else if (p.id.length > SLOT_MAX_LEN) {
          reason = `老虎機員編最多 ${SLOT_MAX_LEN} 碼（目前為「${p.id}」）`
        } else {
          const key = padSlotId(p.id, L)
          if (seen.has(key)) {
            reason = `員編前面補 0 後為「${key}」，與第 ${seen.get(key)} 行相同`
          } else {
            seen.set(key, p.lineNo)
          }
        }
        if (reason) errors.push({ lineNo: p.lineNo, text, reason })
      }
      return errors
    })
    const participantErrors = computed(() =>
      [...parsedParticipants.value.errors, ...slotIdErrors.value].sort(
        (a, b) => a.lineNo - b.lineNo,
      ),
    )

    // 參與人員名單展示頁：以卡片呈現所有人員（避免爭議，抽獎前公開名單）
    const rosterOpen = ref(false)
    const rosterQuery = ref('')
    const rosterDept = ref('')
    const rosterDepts = computed(() => {
      const counts = new Map()
      for (const p of participantsAll.value) counts.set(p.dept, (counts.get(p.dept) || 0) + 1)
      return [...counts].map(([name, count]) => ({ name, count }))
    })
    const rosterFiltered = computed(() => {
      const q = rosterQuery.value.trim().toLowerCase()
      return participantsAll.value.filter(
        (p) =>
          (!rosterDept.value || p.dept === rosterDept.value) &&
          (!q || `${p.id} ${p.dept} ${p.name}`.toLowerCase().includes(q)),
      )
    })
    function openRoster() {
      if (!participantsAll.value.length) return notify('參與人員名單是空的')
      rosterQuery.value = ''
      rosterDept.value = ''
      rosterOpen.value = true
    }
    function closeRoster() {
      rosterOpen.value = false
    }

    // 已開始抽獎（有任何中獎紀錄）就鎖定名單，避免抽獎中途名單變動；
    // 「清空中獎名單」後才解除。名單本身格式有錯時不鎖定，讓舊資料可以修正
    // （只看名單格式；老虎機的員編檢查不影響鎖定，避免中途改動畫樣式就解鎖名單）。
    const isListLocked = computed(
      () => state.results.length > 0 && parsedParticipants.value.errors.length === 0,
    )

    // 名單編輯框：行號、錯誤行標示、跳到指定行
    const listEl = ref(null)
    const listScrollTop = ref(0)
    const listLineCount = computed(() => Math.max(1, state.rawParticipants.split(/\r?\n/).length))
    const errorLineSet = computed(() => new Set(participantErrors.value.map((e) => e.lineNo)))
    function jumpToLine(lineNo) {
      const el = listEl.value
      if (!el) return
      const lines = state.rawParticipants.split(/\r?\n/)
      let start = 0
      for (let i = 0; i < lineNo - 1 && i < lines.length; i++) start += lines[i].length + 1
      const end = start + (lines[lineNo - 1] || '').length
      el.focus()
      el.setSelectionRange(start, end)
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 22
      el.scrollTop = Math.max(0, (lineNo - 1) * lineHeight - el.clientHeight / 2)
      listScrollTop.value = el.scrollTop
    }

    // 貼上舊版兩欄名單時，提供一鍵轉成三欄
    const isLegacyList = computed(() => isLegacyTwoColumn(state.rawParticipants))
    function upgradeParticipants() {
      if (isListLocked.value || !isLegacyList.value) return
      state.rawParticipants = upgradeLegacyList(state.rawParticipants)
      notify(`已轉為三欄格式，部門暫填「${LEGACY_DEPT}」，可再自行修改`)
    }

    function shuffleParticipants() {
      if (isListLocked.value) return
      const lines = state.rawParticipants.split(/\r?\n/).filter((l) => l.trim())
      if (lines.length < 2) return
      state.rawParticipants = shuffle(lines).join('\n')
      notify(`已打亂 ${lines.length} 行名單順序`)
    }

    const activePrize = computed(() => state.prizes[state.currentIndex] || null)

    // 目前獎項的可抽名單：
    // - 同一獎項內一律不重複中獎
    // - 「不允許重複中獎」的獎項：另外排除中過其他「不允許重複」獎項的人
    // - 「允許重複中獎」的獎項：從全部名單抽（僅排除本獎項已中獎者）
    // - 中過「允許重複」獎項的人，不影響其他獎項的抽獎資格
    // （已刪除獎項的紀錄視為不允許重複，保守排除）
    const availablePool = computed(() => poolFor(activePrize.value))
    function poolFor(prize) {
      if (!prize) return []
      const repeatPrizeIds = new Set(state.prizes.filter((p) => p.allowRepeat).map((p) => p.id))
      // 作廢重抽的人員（中獎但不在現場）之後所有獎項都不再抽到
      const excluded = new Set(
        state.results
          .filter(
            (r) =>
              r.voided ||
              r.prizeId === prize.id ||
              (!prize.allowRepeat && !repeatPrizeIds.has(r.prizeId)),
          )
          .map((r) => r.winnerId.toUpperCase()),
      )
      return participantsAll.value.filter((p) => !excluded.has(p.id.toUpperCase()))
    }

    const currentWinners = computed(() => {
      if (!activePrize.value) return []
      return state.results.filter((r) => r.prizeId === activePrize.value.id && !r.voided)
    })
    const currentWinnerPeople = computed(() =>
      currentWinners.value.map((r) => ({
        id: r.winnerId,
        dept: r.winnerDept || '',
        name: r.winner,
      })),
    )

    function remainingCount(prizeId) {
      const p = state.prizes.find((i) => i.id === prizeId)
      // 作廢的紀錄不佔名額
      const won = state.results.filter((r) => r.prizeId === prizeId && !r.voided).length
      return p ? Math.max(0, p.count - won) : 0
    }

    // 獎項已開始抽選：有有效中獎紀錄，或抽獎正在進行中（例如翻牌已發牌、等待點選）。
    // 開始後鎖定「允許重複中獎」「動畫樣式」「抽獎模式」，名額不能少於已中獎人數；
    // 按「重抽」清除此獎項紀錄後才解除（作廢的紀錄不算，作廢者本來就不會再被抽到）。
    function prizeWonCount(p) {
      return state.results.filter((r) => r.prizeId === p.id && !r.voided).length
    }
    function isPrizeBusy(p) {
      return !!p && !!stageBusy[`${p.id}-${p.style}-${stageEpoch.value}-${prizeEpoch[p.id] || 0}`]
    }
    function isPrizeStarted(p) {
      return !!p && (prizeWonCount(p) > 0 || isPrizeBusy(p))
    }
    const PRIZE_LOCKED_TIP =
      '此獎項已開始抽獎，已鎖定；按右側重置鍵（或抽獎畫面的「重抽」）清除此獎項紀錄後才能修改'
    function clampPrizeCount(p) {
      p.count = Math.max(1, prizeWonCount(p), parseInt(p.count) || 1)
    }

    // 中獎紀錄顯示的獎項名稱：以目前獎項名稱為準（獎項已刪除則用抽獎當時的名稱）
    function resultPrizeName(r) {
      return state.prizes.find((p) => p.id === r.prizeId)?.name ?? r.prizeName
    }
    // 中獎紀錄對應的獎項編號（獎項清單中的順序，從 1 開始；獎項已不存在時為空）
    function resultPrizeNo(r) {
      const i = state.prizes.findIndex((p) => p.id === r.prizeId)
      return i >= 0 ? i + 1 : ''
    }

    // --- 抽獎舞台 ---
    const stageComponent = computed(() =>
      activePrize.value ? markRaw(stageOf(activePrize.value.style).component) : null,
    )
    // 每個獎項（＋動畫樣式）各自一個舞台，以 KeepAlive 保留畫面：
    // 切換獎項再切回來時，停在上次的抽獎結果（例如淘汰賽停在淘汰結果）。
    // 每個舞台有自己的抽獎引擎、操作提示與忙碌狀態，互不干擾。
    const stageKey = computed(() => {
      const p = activePrize.value
      return p ? `${p.id}-${p.style}-${stageEpoch.value}-${prizeEpoch[p.id] || 0}` : ''
    })
    const stageHints = reactive({})
    const stageBusy = reactive({})
    const stageCtxCache = new Map()
    const hint = computed(() => {
      const p = activePrize.value
      // 名額已抽滿：只顯示「本獎項已抽完」，由主持人以 PageUp / PageDown 或右上角箭頭切換獎項
      // （不顯示「下一個獎項」按鈕，避免台下從畫面察覺還有沒有加碼獎項）。
      if (prizeDone.value) return '本獎項已抽完'
      // 抽獎畫面不顯示「按 [空白鍵] 開始 / 停止」這類操作提示（主持人已熟悉操作），
      // 只保留給台下看的狀態與點選說明（例如「揭曉中…」「請選一堆」）；設定頁預覽仍顯示完整提示
      const text = stageHints[stageKey.value] || ''
      return text.startsWith('按 [空白鍵]') ? '' : text
    })
    const prizeDone = computed(() => {
      const p = activePrize.value
      return !!p && !stageBusy[stageKey.value] && remainingCount(p.id) <= 0
    })
    const isBusy = computed(() => !!stageBusy[stageKey.value]) // 回合進行中（鎖定切換獎項）

    function notify(msg) {
      toast.value = msg
      clearTimeout(toastTimer)
      toastTimer = setTimeout(() => (toast.value = ''), 2500)
    }

    // 建立提供給抽獎舞台的抽獎引擎（正式抽獎與設定頁預覽共用）：
    // 中獎者一律由 decide() 以安全亂數從「當下可用名單」抽出，動畫只負責呈現；
    // 動畫結束後以 commit() 交給 record() 記錄。
    // quiet() 為 true 時（正式抽獎但已離開抽獎畫面）照常記錄，但不播音效、彩帶與提示
    function makeDrawEngine({
      prize,
      pool,
      remaining,
      record,
      onBusy,
      onHint,
      idLength,
      quiet = () => false,
    }) {
      const quietSfx = new Proxy(sfx, {
        get: (t, k) =>
          typeof t[k] === 'function' ? (...a) => (quiet() ? undefined : t[k](...a)) : t[k],
      })
      const engine = markRaw({
        sfx: quietSfx,
        remaining,
        poolSize: () => pool().length,
        // 本回合要抽的人數：一次抽 = 剩餘名額；單抽 = 1
        roundSize() {
          const r = engine.remaining()
          const p = engine.poolSize()
          return prize()?.mode === 'all' && !isSingleOnlyStage(prize()?.style)
            ? Math.min(r, p)
            : Math.min(1, r, p)
        },
        canDraw() {
          if (engine.remaining() <= 0) {
            notify('此獎項名額已滿！')
            return false
          }
          if (engine.poolSize() === 0) {
            notify('可用人員名單已空！')
            return false
          }
          return true
        },
        decide: (n) => sample(pool(), n),
        commit(people, { big = false } = {}) {
          record(people)
          if (!people.length || quiet()) return
          if (state.config.effects !== false) confetti({ big })
          big ? sfx.bigWin() : sfx.win()
          if (engine.remaining() > 0 && engine.poolSize() === 0) {
            notify('可用人員名單已空，無法再抽！')
          }
        },
        setBusy: onBusy,
        setHint: onHint,
        // 依獎項設定：按一下開始轉動後，經過幾毫秒自動停止（0 = 手動再按一下停止）
        autoStopMs: () => clampSeconds(prize()?.autoStopSec, AUTO_STOP) * 1000,
        // 依獎項設定：多個轉輪 / 老虎機依序停下的間隔毫秒
        reelGapMs: () => clampSeconds(prize()?.reelGapSec, REEL_GAP) * 1000,
        // 老虎機轉輪數，以及補 0 後的轉輪員編（大寫）
        idLength,
        slotId: (id) => padSlotId(id, idLength()),
      })
      return engine
    }

    let drawCounter = 0
    function stageCtxFor(key, prizeId) {
      if (stageCtxCache.has(key)) return stageCtxCache.get(key)
      const prize = () => state.prizes.find((p) => p.id === prizeId)
      // 清空中獎名單 / 匯入設定檔 / 匯入獎項後，舊舞台在背景播完的抽獎一律作廢，不寫入紀錄
      const epoch = stageEpoch.value
      const stale = () => stageEpoch.value !== epoch
      const engine = makeDrawEngine({
        prize,
        pool: () => poolFor(prize()),
        remaining: () => remainingCount(prizeId),
        record(people) {
          const p = prize()
          if (!p || stale()) return
          const timestamp = Date.now()
          for (const person of people) {
            state.results.push({
              id: `${timestamp}-${drawCounter++}`,
              prizeId: p.id,
              prizeName: p.name,
              winnerId: person.id,
              winnerDept: person.dept || '',
              winner: person.name,
              seed: timestamp,
            })
          }
        },
        onBusy: (b) => (stageBusy[key] = b),
        onHint: (t) => (stageHints[key] = t),
        idLength: () => slotIdLength.value,
        quiet: () => !isPresenting.value || stale(),
      })
      stageCtxCache.set(key, engine)
      return engine
    }
    const ctx = computed(() =>
      activePrize.value ? stageCtxFor(stageKey.value, activePrize.value.id) : null,
    )

    // --- 抽獎動畫預覽（設定頁）---
    // 以獎項的實際設定（動畫樣式、名額、抽獎模式）模擬抽獎，結果只存在預覽視窗，不寫入中獎紀錄。
    // 名單：使用已輸入的參與人員（忽略正式中獎紀錄）；尚未輸入或格式有誤時使用示範名單。
    // 示範人員的員編為 4 碼英數字，老虎機也能預覽
    const DEMO_DEPTS = ['設計部', '業務部', '行政部', '工程部', '財務部']
    const DEMO_PEOPLE = computed(() =>
      Array.from({ length: 30 }, (_, i) => ({
        id: 'D' + String(i + 1).padStart(3, '0'),
        dept: DEMO_DEPTS[i % DEMO_DEPTS.length],
        name: `示範人員 ${String(i + 1).padStart(2, '0')}`,
      })),
    )
    const previewIndex = ref(-1)
    const previewWinners = ref([])
    const previewEpoch = ref(0)
    const previewBusy = ref(false)
    const previewHint = ref('')
    const previewStageRef = ref(null)

    const previewPrize = computed(() => state.prizes[previewIndex.value] || null)
    const previewUsesDemo = computed(
      () => participantsAll.value.length === 0 || participantErrors.value.length > 0,
    )
    const previewPool = computed(() => {
      const base = previewUsesDemo.value ? DEMO_PEOPLE.value : participantsAll.value
      const won = new Set(previewWinners.value.map((p) => p.id))
      return base.filter((p) => !won.has(p.id))
    })
    const previewStageComponent = computed(() =>
      previewPrize.value ? markRaw(stageOf(previewPrize.value.style).component) : null,
    )
    const previewKey = computed(
      () => `${previewIndex.value}-${previewPrize.value?.style}-${previewEpoch.value}`,
    )

    const previewCtx = makeDrawEngine({
      prize: () => previewPrize.value,
      pool: () => previewPool.value,
      remaining: () =>
        previewPrize.value
          ? Math.max(0, previewPrize.value.count - previewWinners.value.length)
          : 0,
      record(people) {
        previewWinners.value.push(...people)
      },
      onBusy: (b) => (previewBusy.value = b),
      onHint: (t) => (previewHint.value = t),
      idLength: () => (previewUsesDemo.value ? 4 : slotIdLength.value),
    })

    function resetPreview() {
      previewWinners.value = []
      previewBusy.value = false
      previewEpoch.value++
      clearConfetti()
    }
    function openPreview(i) {
      previewIndex.value = i
      resetPreview()
      if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur()
    }
    function closePreview() {
      previewIndex.value = -1
      resetPreview()
    }
    // 預覽中切換動畫樣式 / 抽獎模式 / 名額時，重新開始模擬
    watch(
      () => [previewPrize.value?.style, previewPrize.value?.mode, previewPrize.value?.count],
      () => {
        if (previewIndex.value >= 0) resetPreview()
      },
    )
    function previewPress() {
      previewStageRef.value?.press()
    }

    // --- 背景音樂 ---
    // 抽獎動畫進行中（舞台忙碌）循環播放獎項指定的音樂，結束時淡出；轉盤等原本的音效照常播放。
    // 設定頁的預覽也會播放，另可按「試聽」單獨播放。
    const bgmList = loadBgmList()
    const bgmAudition = ref('')
    function bgmOf(url) {
      return bgmList.find((b) => b.url === url) || null
    }
    function bgmLabel(url) {
      return bgmOf(url)?.name || decodeURIComponent(String(url).split('/').pop())
    }
    function toggleBgmAudition(url) {
      bgmAudition.value = bgmAudition.value === url ? '' : url
    }
    const bgmWanted = computed(() => {
      if (state.config.bgm === false) return ''
      if (previewPrize.value) return previewBusy.value ? previewPrize.value.bgm || '' : ''
      if (isPresenting.value) return isBusy.value ? activePrize.value?.bgm || '' : ''
      return bgmAudition.value
    })
    watch(bgmWanted, (url) => {
      if (url) playBgm(url, bgmOf(url)?.volume ?? 0.6)
      else stopBgm()
    })
    // 頒獎音樂：抽獎畫面揭曉後按 P 播放，再按 P 淡出（得獎者走上台的時間不固定，由人控制）。
    // 開始下一次抽獎或離開抽獎畫面時自動淡出，避免與抽獎背景音樂重疊。
    const awardBgm = loadAwardBgm()
    const awardPlaying = ref(false)
    function stopAward() {
      if (!awardPlaying.value) return
      awardPlaying.value = false
      awardPlayer.stop()
    }
    async function toggleAward() {
      if (awardPlaying.value) return stopAward()
      if (isBusy.value) return // 抽獎動畫進行中不播放（不提示）
      if (!awardBgm) return notify('尚未設定頒獎音樂（見 index.html 的 window.LOTTERY_AWARD_BGM）')
      awardPlaying.value = true
      const ok = await awardPlayer.play(awardBgm.url, awardBgm.volume)
      if (!ok && awardPlaying.value) {
        awardPlaying.value = false
        notify(`頒獎音樂播放失敗，請確認 ${awardBgm.url} 是否存在`)
      }
    }
    watch(isBusy, (busy) => busy && stopAward())
    watch(isPresenting, (on) => !on && stopAward())

    // 離開設定頁、開始抽獎或開啟預覽時結束試聽
    watch([isPresenting, () => previewIndex.value, () => currentView.value], () => {
      bgmAudition.value = ''
    })

    // --- 鍵盤操作 ---
    // 抽獎模式中：Esc 離開
    // 抽獎模式中：空白鍵 / Enter 抽獎；PageUp / PageDown 上一個 / 下一個獎項
    const ACTION_KEYS = ['Space', 'Enter', 'NumpadEnter']
    const ACTION_COOLDOWN_MS = 500
    let lastActionAt = 0

    function canTriggerAction() {
      const now = performance.now()
      if (now - lastActionAt < ACTION_COOLDOWN_MS) return false
      lastActionAt = now
      return true
    }

    function isTyping(el) {
      const tag = el?.tagName
      return tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || el?.isContentEditable
    }

    function handleKeydown(e) {
      // 確認視窗開啟時：Esc 取消，其餘按鍵只作用在視窗按鈕上（不觸發抽獎 / 切換獎項）
      if (dialog.open) {
        if (e.code === 'Escape') closeDialog(false)
        else if (!['Enter', 'NumpadEnter', 'Space', 'Tab'].includes(e.code)) e.preventDefault()
        return
      }
      if (rosterOpen.value) {
        if (e.code === 'Escape') closeRoster()
        return
      }
      if (isTyping(e.target)) return
      if (e.ctrlKey || e.altKey || e.metaKey) return

      if (previewIndex.value >= 0) {
        if (e.code === 'Escape') {
          closePreview()
        } else if (ACTION_KEYS.includes(e.code)) {
          e.preventDefault()
          if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur()
          if (!e.repeat && canTriggerAction()) previewPress()
        } else if (!e.repeat && previewStageRef.value?.key?.(e.code)) {
          e.preventDefault()
        }
        return
      }
      // 進入抽獎模式只能按右上角「開始抽獎」，避免輸入時誤觸
      if (!isPresenting.value) return
      if (e.code === 'Escape') {
        // 真正全螢幕時 Esc 由瀏覽器處理（觸發 fullscreenchange）；這裡處理無法全螢幕時的視窗模式
        exitPresentation()
        return
      }
      if (!activePrize.value) return

      if (ACTION_KEYS.includes(e.code)) {
        // 避免焦點停在按鈕上時，按鍵同時觸發按鈕點擊
        e.preventDefault()
        if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur()
        // 按住不放的自動重複與短時間內的連續誤觸不視為新的操作
        if (e.repeat || !canTriggerAction()) return
        stageRef.value?.press()
      } else if (e.code === 'PageUp') {
        e.preventDefault()
        if (!e.repeat) prevPrize()
      } else if (e.code === 'PageDown') {
        e.preventDefault()
        if (!e.repeat) nextPrize()
      } else if (e.code === 'KeyP') {
        // 頒獎音樂：播放 / 淡出
        e.preventDefault()
        if (!e.repeat) toggleAward()
      } else if (!e.repeat && stageRef.value?.key?.(e.code)) {
        // 舞台自訂按鍵（例如選堆的數字鍵 1～9）
        e.preventDefault()
      }
    }

    function handleKeyup(e) {
      if (dialog.open) return
      if (ACTION_KEYS.includes(e.code) && !isTyping(e.target)) e.preventDefault()
    }

    // --- 抽獎模式（全螢幕） ---
    function enterPresentation() {
      if (isPresenting.value) return
      if (previewIndex.value >= 0) closePreview()
      closeRoster()
      if (!state.prizes.length) return notify('請先新增獎項')
      if (participantErrors.value.length) {
        return notify(`參與人員名單有 ${participantErrors.value.length} 處格式錯誤，請先修正`)
      }
      if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur()
      isPresenting.value = true
      const req = document.documentElement.requestFullscreen?.()
      if (!req) {
        notify('此瀏覽器不支援全螢幕，以視窗模式抽獎（按 Esc 離開）')
        return
      }
      req.catch(() => notify('瀏覽器未允許全螢幕，以視窗模式抽獎（按 Esc 離開）'))
    }
    // 設定頁獎項旁的播放鍵：切換到該獎項並直接進入抽獎畫面。
    // 目前獎項的抽獎還在進行中（例如翻牌已發牌）時不切換，回到該獎項，與 PageUp / PageDown 一致
    function startPrize(i) {
      if (!state.prizes[i]) return
      const blocked = i !== state.currentIndex && isBusy.value
      if (!blocked) state.currentIndex = i
      enterPresentation()
      // 進入抽獎模式時會清掉提示訊息，所以等切換完成後再顯示
      if (blocked && isPresenting.value) {
        const name = activePrize.value?.name || ''
        nextTick(() => notify(`「${name}」的抽獎尚未完成，先回到該獎項`))
      }
    }
    function exitPresentation() {
      isPresenting.value = false
      if (document.fullscreenElement) document.exitFullscreen?.()
    }
    function onFullscreenChange() {
      isFullscreen.value = !!document.fullscreenElement
      // 使用者以 Esc / F11 等方式離開全螢幕時，同步回到一般模式
      if (!isFullscreen.value && isPresenting.value) isPresenting.value = false
    }
    // 離開抽獎模式時抽獎畫面只是隱藏（各獎項的結果畫面保留，重新進入仍在）；
    // 抽到一半離開時不中止回合：舞台保留原狀（例如已發好的牌、淘汰到一半），重新進入可接續；
    // 離開時仍在播放的動畫會在背景播完並照常記錄（中獎者在按下開始的當下已決定，不能藉離開重抽），只是不播音效與彩帶
    watch(isPresenting, (on) => {
      if (!on && dialog.open) closeDialog(false)
      toast.value = ''
      clearConfetti()
    })

    // --- 選單功能 ---
    function changeTab(id) {
      currentView.value = id
    }

    function prevPrize() {
      if (isBusy.value || !state.prizes.length) return
      state.currentIndex = (state.currentIndex - 1 + state.prizes.length) % state.prizes.length
    }

    function nextPrize() {
      if (isBusy.value || !state.prizes.length) return
      state.currentIndex = (state.currentIndex + 1) % state.prizes.length
    }

    // --- 使用手冊：大綱捲動高亮 / 點擊定位 ---
    const manualScrollEl = ref(null)
    const manualActive = ref(MANUAL_TOC[0].id) // 目前章節（含「抽獎動畫一覽」下的各動畫）
    // 依文件順序排列的所有定位點
    const MANUAL_ANCHORS = MANUAL_TOC.flatMap((t) =>
      t.id === 'm-stages' ? [t.id, ...MANUAL_STAGES.map((s) => 'm-stage-' + s.key)] : [t.id],
    )
    // 目前所在的大章節（動畫子項目歸屬「抽獎動畫一覽」）
    const manualSection = computed(() =>
      manualActive.value.startsWith('m-stage-') ? 'm-stages' : manualActive.value,
    )
    let manualLockTimer = null
    let manualLocked = false
    function lockManualSpy() {
      manualLocked = true
      clearTimeout(manualLockTimer)
      manualLockTimer = setTimeout(() => (manualLocked = false), 150)
    }
    function onManualScroll() {
      // 點擊大綱後的平滑捲動期間不重算，避免高亮在中間章節間跳動
      if (manualLocked) return lockManualSpy()
      const el = manualScrollEl.value
      if (!el) return
      // 捲到底時最後幾個章節可能無法到頂，直接視為最後一章
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
        manualActive.value = MANUAL_ANCHORS[MANUAL_ANCHORS.length - 1]
        return
      }
      const line = el.getBoundingClientRect().top + 96
      let current = MANUAL_ANCHORS[0]
      for (const id of MANUAL_ANCHORS) {
        const t = document.getElementById(id)
        if (t && t.getBoundingClientRect().top <= line) current = id
      }
      manualActive.value = current
    }
    function goManual(id) {
      const t = document.getElementById(id)
      if (!t) return
      manualActive.value = id
      lockManualSpy()
      t.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    watch(currentView, (v) => {
      if (v === 'manual') manualActive.value = MANUAL_ANCHORS[0]
    })

    // --- 設定檔匯出 / 匯入：在個人電腦設定好，再帶到會場電腦 ---
    // 包含參與名單、獎項、系統設定與中獎紀錄（抽到一半需要換電腦時可接續抽）
    const SETTINGS_FILE_TYPE = 'web-lottery-settings'

    function download(content, filename, type) {
      const a = document.createElement('a')
      const url = URL.createObjectURL(new Blob([content], { type }))
      a.href = url
      a.download = filename
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }

    function exportSettings() {
      const pad = (n) => String(n).padStart(2, '0')
      const d = new Date()
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
      const data = {
        type: SETTINGS_FILE_TYPE,
        version: 2,
        exportedAt: d.toISOString(),
        rawParticipants: state.rawParticipants,
        prizes: state.prizes,
        config: state.config,
        results: state.results,
      }
      download(JSON.stringify(data, null, 2), `抽獎設定_${stamp}.json`, 'application/json')
    }

    // 匯入的中獎紀錄：只保留格式正確、且屬於匯入獎項的紀錄
    function normalizeResults(list, prizes) {
      if (!Array.isArray(list)) return []
      const byId = new Map(prizes.map((p) => [p.id, p]))
      return list
        .filter((r) => r && byId.has(r.prizeId) && r.winnerId != null && String(r.winnerId) !== '')
        .map((r) => ({
          id: r.id ?? Date.now() + Math.random(),
          prizeId: r.prizeId,
          prizeName: String(r.prizeName ?? byId.get(r.prizeId).name),
          winnerId: String(r.winnerId),
          winnerDept: String(r.winnerDept ?? ''),
          winner: String(r.winner ?? ''),
          seed: r.seed ?? '',
          ...(r.voided ? { voided: true, voidedAt: r.voidedAt ?? '' } : {}),
        }))
    }

    function importSettings(e) {
      const file = e.target.files[0]
      e.target.value = ''
      if (!file) return
      const reader = new FileReader()
      reader.onload = (ev) => {
        let data
        try {
          data = JSON.parse(String(ev.target.result).replace(/^﻿/, ''))
        } catch {
          return alert('匯入失敗：檔案不是有效的設定檔（JSON 格式錯誤）')
        }
        if (data?.type !== SETTINGS_FILE_TYPE || !Array.isArray(data.prizes)) {
          return alert('匯入失敗：這不是本抽獎系統匯出的設定檔')
        }
        // 舊版設定檔的兩欄名單（員編,姓名）自動轉成三欄
        const rawText = String(data.rawParticipants || '')
        const legacy = isLegacyTwoColumn(rawText)
        const rawList = legacy ? upgradeLegacyList(rawText) : rawText
        const people = parseParticipants(rawList).people.length
        const prizes = normalizePrizes(
          data.prizes.map((p) => ({ ...p, count: parseInt(p?.count) || 1 })),
        )
        const results = normalizeResults(data.results, prizes)
        const msg = [
          `即將匯入設定檔「${file.name}」：`,
          `・參與人員 ${people} 人`,
          `・獎項 ${prizes.length} 個`,
          `・中獎紀錄 ${results.length} 筆`,
          ...(legacy ? [`・名單為舊版兩欄格式，將自動轉為三欄（部門暫填「${LEGACY_DEPT}」）`] : []),
          '',
          '目前的名單、獎項、系統設定與中獎紀錄將被覆蓋。',
        ]
        if (state.results.length) {
          msg.push(`⚠️ 目前有 ${state.results.length} 筆中獎紀錄，匯入後將被取代！`)
        }
        if (!confirm(msg.join('\n'))) return
        state.rawParticipants = rawList
        state.prizes = prizes
        state.config = { ...defaultState.config, ...(data.config || {}) }
        delete state.config.idLength
        state.results = results
        state.currentIndex = 0
        stageEpoch.value++
        alert('匯入設定成功！')
      }
      reader.readAsText(file)
    }

    // 頁面內確認視窗：瀏覽器原生 confirm() 會讓全螢幕跳出，抽獎畫面改用這個
    const dialog = reactive({ open: false, title: '', message: '', okText: '確定', resolve: null })
    const dialogCancelEl = ref(null)
    function askConfirm({ title, message, okText = '確定' }) {
      dialog.resolve?.(false)
      Object.assign(dialog, { open: true, title, message, okText })
      // 預設焦點放在「取消」，避免誤按空白鍵 / Enter 直接確認
      nextTick(() => dialogCancelEl.value?.focus())
      return new Promise((resolve) => (dialog.resolve = resolve))
    }
    function closeDialog(ok) {
      const resolve = dialog.resolve
      Object.assign(dialog, { open: false, resolve: null })
      resolve?.(ok)
    }

    // 抽獎畫面的「重抽」：清除目前獎項的紀錄
    function confirmRedraw() {
      return redrawPrize(activePrize.value)
    }
    // 清除單一獎項的中獎紀錄並重抽（抽獎畫面「重抽」與設定頁獎項旁的重置鍵共用）
    async function redrawPrize(p) {
      if (!p) return
      if (isPrizeBusy(p)) return notify(`「${p.name}」的抽獎尚未完成，無法重抽`)
      if (!prizeWonCount(p)) return notify(`「${p.name}」目前沒有中獎紀錄`)
      const ok = await askConfirm({
        title: '清除此獎項並重抽？',
        message: `將清除「${p.name}」目前的所有中獎紀錄，名額回流後可重新抽獎。`,
        okText: '清除並重抽',
      })
      if (!ok) return
      // 作廢的紀錄保留：不在現場的人重抽後仍不回到待抽名單
      state.results = state.results.filter((r) => r.prizeId !== p.id || r.voided)
      prizeEpoch[p.id] = (prizeEpoch[p.id] || 0) + 1
    }

    // --- 作廢重抽：中獎者不在現場時作廢，名額回流可補抽，該人員之後不再進入待抽名單 ---
    // 紀錄不刪除，只標記 voided，留下誰被作廢的紀錄。
    // 作廢後重建該獎項的舞台，被作廢的人不會留在大螢幕上
    function refreshPrizeStage(prizeId) {
      prizeEpoch[prizeId] = (prizeEpoch[prizeId] || 0) + 1
    }
    // 抽獎畫面：點下方已中獎名單的名字
    async function voidWinnerOnStage(r) {
      if (isBusy.value || r.voided) return
      const ok = await askConfirm({ title: '作廢並重抽？', okText: '確定' })
      if (!ok) return
      r.voided = true
      r.voidedAt = Date.now()
      refreshPrizeStage(r.prizeId)
    }
    // 中獎清單頁
    async function voidResult(r) {
      if (r.voided) return
      const ok = await askConfirm({
        title: '作廢並重抽？',
        message: `「${resultPrizeName(r)}」的 ${r.winner}（${r.winnerId}）將標記為作廢重抽，名額回流可補抽，此人之後不會再被抽到。`,
        okText: '確定',
      })
      if (!ok) return
      r.voided = true
      r.voidedAt = Date.now()
      refreshPrizeStage(r.prizeId)
    }
    async function restoreResult(r) {
      if (!r.voided) return
      const full = remainingCount(r.prizeId) <= 0
      const ok = await askConfirm({
        title: '恢復這筆中獎紀錄？',
        message: full
          ? `⚠️「${resultPrizeName(r)}」名額已滿（已補抽），恢復後中獎人數會超過名額。`
          : `${r.winner}（${r.winnerId}）將恢復為「${resultPrizeName(r)}」的中獎者。`,
        okText: '恢復',
      })
      if (!ok) return
      delete r.voided
      delete r.voidedAt
      refreshPrizeStage(r.prizeId)
    }

    function clearResults() {
      if (state.results.length === 0) return alert('目前尚無中獎紀錄')
      if (
        confirm(
          `確定要清空全部 ${state.results.length} 筆中獎紀錄嗎？\n名單、獎項與設定會保留，所有人員回到可抽狀態。此動作無法復原！`,
        )
      ) {
        state.results = []
        stageEpoch.value++
      }
    }

    function resetSystem() {
      if (
        confirm('🚨 確定要全部重設嗎？\n將刪除參與名單、獎項設定、中獎紀錄與色系，此動作無法復原！')
      ) {
        // 只刪除本系統的存檔，避免清掉同源（例如所有本機 file:// 頁面）其他程式的資料
        localStorage.removeItem(STORAGE_KEY)
        location.reload()
      }
    }

    // 背景圖載入狀態（以轉換後的網址為 key）：'ok' | 'error'
    const bgStatus = reactive({})
    function onBgLoad(url, ok) {
      bgStatus[url] = ok ? 'ok' : 'error'
    }

    // 有中獎紀錄（含作廢）的獎項不能刪除，避免紀錄失去對應獎項而引發爭議
    function prizeHasRecords(p) {
      return state.results.some((r) => r.prizeId === p.id)
    }
    function removePrize(i) {
      const p = state.prizes[i]
      if (!p) return
      if (prizeHasRecords(p)) {
        return alert(
          `獎項「${p.name || '(未命名)'}」已有中獎紀錄（含作廢），不能刪除。\n如需刪除，請先按「清空中獎名單」。`,
        )
      }
      if (!confirm(`確定要刪除獎項「${p.name || '(未命名)'}」嗎？`)) return
      state.prizes.splice(i, 1)
      // 刪除的獎項在目前獎項之前時往前移一格，抽獎畫面仍停在原本的獎項
      if (i < state.currentIndex) state.currentIndex--
      if (state.currentIndex >= state.prizes.length) state.currentIndex = 0
    }

    function downloadPrizeSampleCSV() {
      download(buildSamplePrizeCsv(), '獎項匯入範例.csv', 'text/csv;charset=utf-8;')
    }

    function importPrizesCSV(e) {
      const file = e.target.files[0]
      e.target.value = ''
      if (!file) return
      const reader = new FileReader()
      reader.onload = (ev) => {
        const { prizes, errors } = parsePrizesCSV(String(ev.target.result || ''))
        if (errors.length > 0) {
          const preview = errors
            .slice(0, 8)
            .map((err) => `第 ${err.lineNo} 行：${err.reason}`)
            .join('\n')
          const more = errors.length > 8 ? `\n…另有 ${errors.length - 8} 筆錯誤` : ''
          return alert(`匯入失敗，請修正以下內容後再試：\n\n${preview}${more}`)
        }
        // 背景音樂欄位可填清單中的名稱（不分大小寫）或網址
        for (const p of prizes) {
          const key = String(p.bgm || '').toLowerCase()
          if (key) p.bgm = bgmList.find((b) => b.name.toLowerCase() === key)?.url || p.bgm
        }
        const normalized = normalizePrizes(prizes)
        const msg = [
          `即將匯入獎項清單「${file.name}」（共 ${normalized.length} 個獎項），取代目前的 ${state.prizes.length} 個獎項。`,
        ]
        if (state.results.length) {
          msg.push(`⚠️ 目前有 ${state.results.length} 筆中獎紀錄，取代獎項後將一併清空！`)
        }
        if (!confirm(msg.join('\n'))) return
        state.prizes = normalized
        if (state.results.length) state.results = []
        state.currentIndex = 0
        stageEpoch.value++
        notify(`已匯入 ${normalized.length} 個獎項`)
      }
      reader.readAsText(file)
    }

    // 動畫時間輸入框離開時整理數值（空白回到預設、超出範圍拉回）
    function fixPrizeTiming(p) {
      p.autoStopSec = clampSeconds(p.autoStopSec, AUTO_STOP)
      p.reelGapSec = clampSeconds(p.reelGapSec, REEL_GAP)
    }

    function addPrize() {
      state.prizes.push(newPrize())
      // 新增後直接選取新獎項的名稱，方便馬上輸入
      nextTick(() => {
        const inputs = document.querySelectorAll('.prize-name')
        const el = inputs[inputs.length - 1]
        el?.focus()
        el?.select()
      })
    }

    function exportCSV() {
      if (state.results.length === 0) return alert('目前尚無紀錄可匯出')
      // 欄位內含逗號、引號或換行時加上引號；開頭為 = + - @ 時加上 ' 避免被 Excel 當成公式
      const cell = (v) => {
        let t = String(v ?? '')
        if (/^[=+\-@]/.test(t)) t = "'" + t
        return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
      }
      let content =
        '\ufeff獎項編號,獎項名稱,獎品內容,員編,部門,中獎人員,狀態,抽出時間戳(Timestamp)\n'
      state.results.forEach((r) => {
        const prize = state.prizes.find((p) => p.id === r.prizeId)
        content +=
          [
            resultPrizeNo(r),
            prize?.name ?? r.prizeName,
            prize?.reward || '',
            r.winnerId,
            r.winnerDept || '',
            r.winner,
            r.voided ? '作廢重抽' : '有效',
            r.seed,
          ]
            .map(cell)
            .join(',') + '\n'
      })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8;' }))
      a.download = `中獎清單_${new Date().getTime()}.csv`
      a.click()
    }

    return {
      currentView,
      tabs: [
        { id: 'settings', name: '設定', icon: 'bx-cog' },
        { id: 'results', name: '中獎清單', icon: 'bx-trophy' },
        { id: 'manual', name: '使用手冊', icon: 'bx-book-open' },
      ],
      manualStages: MANUAL_STAGES,
      manualToc: MANUAL_TOC,
      manualScrollEl,
      manualActive,
      manualSection,
      onManualScroll,
      goManual,
      themeClasses,
      themeVars,
      hintParts,
      stages: STAGES,
      elimRoundOptions: ELIM_ROUND_OPTIONS,
      bgmList,
      bgmLabel,
      awardPlaying,
      toggleAward,
      bgmAudition,
      toggleBgmAudition,
      stageOf,
      isSingleOnlyStage,
      isTimedStage,
      hasReelGap,
      fixPrizeTiming,
      AUTO_STOP,
      REEL_GAP,
      state,
      isBusy,
      prizeDone,
      dialog,
      dialogCancelEl,
      closeDialog,
      isFullscreen,
      hint,
      toast,
      participantsAll,
      rosterOpen,
      rosterQuery,
      rosterDept,
      rosterDepts,
      rosterFiltered,
      openRoster,
      closeRoster,
      participantErrors,
      listEl,
      listScrollTop,
      listLineCount,
      errorLineSet,
      jumpToLine,
      usesSlot,
      isListLocked,
      shuffleParticipants,
      isLegacyList,
      upgradeParticipants,
      legacyDept: LEGACY_DEPT,
      availablePool,
      activePrize,
      currentWinners,
      currentWinnerPeople,
      remainingCount,
      resultPrizeName,
      stageComponent,
      stageKey,
      stageRef,
      ctx,
      exportSettings,
      importSettings,
      toImageUrl,
      cssImageUrl,
      bgStatus,
      onBgLoad,
      confirmRedraw,
      redrawPrize,
      resultPrizeNo,
      voidWinnerOnStage,
      voidResult,
      restoreResult,
      changeTab,
      prevPrize,
      nextPrize,
      isPresenting,
      previewIndex,
      previewPrize,
      previewWinners,
      previewBusy,
      previewHint,
      previewUsesDemo,
      previewPool,
      previewStageComponent,
      previewKey,
      previewStageRef,
      previewCtx,
      openPreview,
      closePreview,
      resetPreview,
      previewPress,
      enterPresentation,
      startPrize,
      exitPresentation,
      resetSystem,
      clearResults,
      addPrize,
      removePrize,
      prizeHasRecords,
      isPrizeStarted,
      prizeWonCount,
      clampPrizeCount,
      PRIZE_LOCKED_TIP,
      downloadPrizeSampleCSV,
      importPrizesCSV,
      exportCSV,
    }
  },
})
  .component('BxIcon', BxIcon)
  .mount('#app')
