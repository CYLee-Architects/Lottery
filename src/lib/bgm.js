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

// 一個播放器 = 一個 <audio>：循環播放、淡出停止。
// 抽獎動畫背景音樂與頒獎音樂各用一個，互不打斷。
function createPlayer({ fadeMs = 800, label = '背景音樂' } = {}) {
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

  /** 從頭循環播放指定音樂（已在播同一首則只把音量拉回）。回傳是否成功開始播放。 */
  function play(url, volume = 0.6) {
    if (!url) {
      stop()
      return Promise.resolve(false)
    }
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
    if (!audio.paused) return Promise.resolve(true)
    return audio.play().then(
      () => true,
      (e) => {
        console.warn(`${label}播放失敗:`, url, e)
        return false
      },
    )
  }

  /** 淡出後停止（fade = false 時立即停止）。 */
  function stop({ fade = true } = {}) {
    if (!audio || audio.paused) return
    const finish = () => {
      audio.pause()
      audio.currentTime = 0
    }
    if (fade) fadeTo(0, fadeMs, finish)
    else {
      clearFade()
      finish()
    }
  }

  return { play, stop }
}

const drawPlayer = createPlayer()

/** 抽獎動畫背景音樂：從頭循環播放。 */
export function playBgm(url, volume = 0.6) {
  return drawPlayer.play(url, volume)
}

/** 抽獎動畫背景音樂：淡出後停止。 */
export function stopBgm(opts) {
  drawPlayer.stop(opts)
}

// 頒獎音樂：抽獎畫面按 P 播放 / 淡出，由 index.html 的 window.LOTTERY_AWARD_BGM 指定
export const awardPlayer = createPlayer({ fadeMs: 1500, label: '頒獎音樂' })

/** 頒獎音樂設定（未設定網址時回傳 null，按 P 不作用）。 */
export function loadAwardBgm() {
  const raw = window.LOTTERY_AWARD_BGM
  const url = String((typeof raw === 'string' ? raw : raw?.url) ?? '').trim()
  if (!url) return null
  const v = Number(raw?.volume)
  return { url, volume: Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8 }
}
