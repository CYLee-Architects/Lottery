// 抽獎動畫的背景音樂：清單由 index.html 的 <script> 以 window.LOTTERY_BGM 指定（音檔不進版控），
// 每個獎項可選一首，動畫進行中循環播放，結束時淡出。與 sound.js 的合成音效同時播放、互不影響。

/**
 * 支援的背景音樂清單。
 * @returns {Array<{ name: string, url: string, volume: number }>}
 */
export function loadBgmList() {
  const raw = Array.isArray(window.LOTTERY_BGM) ? window.LOTTERY_BGM : []
  const seen = new Set()
  const list = []
  for (const item of raw) {
    const url = String(item?.url ?? '').trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    const v = Number(item?.volume)
    list.push({
      name: String(item?.name ?? '').trim() || decodeURIComponent(url.split('/').pop()),
      url,
      volume: Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.6,
    })
  }
  return list
}

const FADE_MS = 800

let audio = null
let currentUrl = ''
let fadeTimer = null

function clearFade() {
  if (fadeTimer) clearInterval(fadeTimer)
  fadeTimer = null
}

function fadeTo(target, ms, done) {
  clearFade()
  const a = audio
  const from = a.volume
  const steps = Math.max(1, Math.round(ms / 40))
  let i = 0
  fadeTimer = setInterval(() => {
    i++
    a.volume = Math.min(1, Math.max(0, from + ((target - from) * i) / steps))
    if (i >= steps) {
      clearFade()
      done?.()
    }
  }, 40)
}

/** 從頭循環播放指定音樂（已在播同一首則只把音量拉回）。 */
export function playBgm(url, volume = 0.6) {
  if (!url) return stopBgm()
  if (!audio) {
    audio = new Audio()
    audio.loop = true
    audio.preload = 'auto'
  }
  clearFade()
  if (currentUrl !== url) {
    audio.pause()
    audio.src = url
    currentUrl = url
  } else if (audio.paused) {
    audio.currentTime = 0
  }
  audio.volume = volume
  if (audio.paused) {
    audio.play().catch((e) => console.warn('背景音樂播放失敗:', url, e))
  }
}

/** 淡出後停止（fade = false 時立即停止）。 */
export function stopBgm({ fade = true } = {}) {
  if (!audio || audio.paused) return
  const finish = () => {
    audio.pause()
    audio.currentTime = 0
  }
  if (fade) fadeTo(0, FADE_MS, finish)
  else {
    clearFade()
    finish()
  }
}
