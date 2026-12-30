import ClassicStage from './ClassicStage.vue'
import SlotStage from './SlotStage.vue'
import DeptSlotStage from './DeptSlotStage.vue'
import WheelStage from './WheelStage.vue'
import PileStage from './PileStage.vue'
import FlipStage from './FlipStage.vue'
import CountdownStage from './CountdownStage.vue'
import GachaStage from './GachaStage.vue'
import EliminationStage from './EliminationStage.vue'
import LightsStage from './LightsStage.vue'

// 抽獎動畫樣式（key 存於獎項設定 prize.style）
export const STAGES = [
  // timed：按一下開始轉動，經過獎項設定的秒數自動停止；reels：多個轉輪依獎項設定的間隔依序停下
  { key: 'classic', label: '經典跳字', component: ClassicStage, timed: true, reels: true },
  { key: 'slot', label: '老虎機', component: SlotStage, timed: true, reels: true },
  { key: 'dept-slot', label: '部門老虎機', component: DeptSlotStage, timed: true, reels: true },
  { key: 'wheel', label: '幸運轉盤', component: WheelStage, timed: true },
  { key: 'pile', label: '選堆', component: PileStage, singleOnly: true },
  { key: 'elimination', label: '淘汰制', component: EliminationStage },
  { key: 'lights', label: '跑燈', component: LightsStage },
  { key: 'flip', label: '翻牌', component: FlipStage },
  { key: 'countdown', label: '倒數揭曉', component: CountdownStage },
  { key: 'gacha', label: '扭蛋機', component: GachaStage },
]

export const DEFAULT_STAGE = 'classic'

// 不認得的樣式（例如手動修改過的設定檔）回到預設樣式
export function normalizeStageKey(key) {
  return STAGES.some((s) => s.key === key) ? key : DEFAULT_STAGE
}

export function stageOf(key) {
  return STAGES.find((s) => s.key === normalizeStageKey(key)) || STAGES[0]
}

export function isSingleOnlyStage(key) {
  return Boolean(stageOf(key).singleOnly)
}

export function isTimedStage(key) {
  return Boolean(stageOf(key).timed)
}

export function hasReelGap(key) {
  return Boolean(stageOf(key).reels)
}

// 動畫時間（每個獎項獨立設定）：轉動秒數 0 = 手動再按一下停止
export const AUTO_STOP = { min: 0, max: 60, step: 0.5, default: 3 }
export const REEL_GAP = { min: 0, max: 5, step: 0.1, default: 0.5 }

export function clampSeconds(v, range) {
  const n = Number(v)
  if (v === '' || v == null || !Number.isFinite(n)) return range.default
  return Math.round(Math.min(range.max, Math.max(range.min, n)) * 10) / 10
}
