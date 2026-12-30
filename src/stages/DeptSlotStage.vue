<script setup>
// 部門老虎機（雙轉盤）：左右並排「部門轉盤」與「員編轉輪」，每次揭曉一位。
// 按一下同時轉動（中獎者在此時以安全亂數決定），經過設定秒數自動停止（設為 0 時再按一下停止）；
// 停止時左邊部門轉盤先停下，
// 接著右邊員編轉輪依設定間隔由左到右逐碼停下，最後帶出中獎者姓名。
// 一次抽：第一位停下後，自動連續轉到抽滿。
import { ref, computed, watchEffect } from 'vue'
import { useStageKit, stageProps } from './kit.js'

const props = defineProps(stageProps)
const kit = useStageKit()

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const CHAR_SPEED = 14 // 員編轉輪每秒經過的字元數
const DEPT_SPEED = 10 // 部門轉盤每秒經過的部門數
const DEPT_STOP_MS = 1400
const ID_STOP_MS = 1300
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3)

// idle | spinning | dept-stopping | dept-locked | id-stopping | chaining
const phase = ref('idle')
const deptList = ref(['—'])
const deptReel = ref({ pos: 0, state: 'idle', speed: DEPT_SPEED })
const reels = ref([]) // { pos, state: 'spin' | 'stop' | 'lock', speed }
const pendingWinner = ref(null)
const lockedDept = ref('')
const matchInfo = ref(null) // { dept, prefix, rest, count }
const revealed = ref(null) // { id, dept, name }
let stopLoop = null

const isAll = computed(() => props.prize.mode === 'all' && props.prize.count > 1)
const lastWinner = computed(() => props.winners[props.winners.length - 1] || null)
const idLength = computed(() => props.ctx.idLength())
const idleDept = computed(() => lastWinner.value?.dept || '?')
const idleChars = computed(() => {
  const id = lastWinner.value ? props.ctx.slotId(lastWinner.value.id) : ''
  return Array.from({ length: idLength.value }, (_, i) => id[i] || '?')
})
const shownPerson = computed(
  () => revealed.value || (phase.value === 'idle' ? lastWinner.value : null),
)
const deptMatchCount = computed(() =>
  lockedDept.value ? props.pool.filter((p) => p.dept === lockedDept.value).length : 0,
)

watchEffect(() => {
  const map = {
    idle: '按 [空白鍵] 開始轉動',
    spinning: props.ctx.autoStopMs() ? '轉動中，即將自動停止…' : '按 [空白鍵] 揭曉部門與得主',
    'dept-stopping': '部門鎖定中…',
    'dept-locked': '部門已鎖定，接著揭曉員編…',
    'id-stopping': '員編轉輪停止中…',
    chaining: '連續抽獎中…',
  }
  props.ctx.setHint(map[phase.value] || '')
})

const deptAt = (i) => {
  const list = deptList.value
  return list[((i % list.length) + list.length) % list.length]
}
function deptRowsOf(r) {
  const i = Math.floor(r.pos)
  return [deptAt(i - 1), deptAt(i), deptAt(i + 1), deptAt(i + 2)]
}

const charAt = (i) => CHARS[((i % CHARS.length) + CHARS.length) % CHARS.length]
function rowsOf(r) {
  const i = Math.floor(r.pos)
  return [charAt(i - 1), charAt(i), charAt(i + 1), charAt(i + 2)]
}
const offsetOf = (r) => -((r.pos - Math.floor(r.pos)) * 25)

function buildDeptList() {
  const unique = [...new Set(props.pool.map((p) => p.dept).filter(Boolean))]
  return unique.length ? unique : ['—']
}

function spin() {
  revealed.value = null
  matchInfo.value = null
  // 中獎者在按下開始（一次抽為每次自動轉動開始）的當下以安全亂數決定，動畫停下才揭曉
  pendingWinner.value = props.ctx.decide(1)[0]
  lockedDept.value = ''

  deptList.value = buildDeptList()
  deptReel.value = {
    pos: Math.random() * deptList.value.length,
    state: 'spin',
    speed: DEPT_SPEED,
  }
  reels.value = Array.from({ length: idLength.value }, () => ({
    pos: Math.random() * CHARS.length,
    state: 'spin',
    speed: CHAR_SPEED * (0.85 + Math.random() * 0.3),
  }))

  let lastDeptIdx = -1
  let lastCharIdx = -1
  stopLoop = kit.loop((dt) => {
    if (deptReel.value.state === 'spin') {
      deptReel.value.pos += dt * deptReel.value.speed
      const idx = Math.floor(deptReel.value.pos)
      if (idx !== lastDeptIdx) {
        lastDeptIdx = idx
        props.ctx.sfx.tick()
      }
    }
    for (const r of reels.value) if (r.state === 'spin') r.pos += dt * r.speed
    const spinning = reels.value.find((r) => r.state === 'spin')
    if (spinning && deptReel.value.state !== 'spin') {
      const idx = Math.floor(spinning.pos)
      if (idx !== lastCharIdx) {
        lastCharIdx = idx
        props.ctx.sfx.tick()
      }
    }
  })
}

async function landDept() {
  const { ctx } = props
  const winner = pendingWinner.value

  const targetDept = winner.dept || '—'
  if (!deptList.value.includes(targetDept)) {
    deptList.value = [...deptList.value, targetDept]
  }
  const len = deptList.value.length
  const target = deptList.value.indexOf(targetDept)
  const r = deptReel.value
  const p0 = r.pos
  let landing = Math.ceil(p0) + Math.max(6, len * 2)
  landing += (((target - landing) % len) + len) % len
  const dist = landing - p0
  r.state = 'stop'
  let last = -1
  await kit.animate(DEPT_STOP_MS, (t) => {
    r.pos = p0 + dist * easeOutCubic(t)
    const idx = Math.floor(r.pos)
    if (idx !== last) {
      last = idx
      ctx.sfx.tick()
    }
  })
  r.pos = landing
  r.state = 'lock'
  lockedDept.value = targetDept
  ctx.sfx.hit()
}

async function landId() {
  const { ctx } = props
  const winner = pendingWinner.value
  const id = ctx.slotId(winner.id)
  // 轉輪由左到右依設定間隔開始減速；減速時間相同，所以停下的順序也是由左到右
  const gap = ctx.reelGapMs()
  await Promise.all(
    reels.value.map(async (r, j) => {
      await kit.sleep(j * gap)
      const target = Math.max(0, CHARS.indexOf(id[j]))
      const p0 = r.pos
      let landing = Math.ceil(p0) + 8
      landing += (((target - landing) % CHARS.length) + CHARS.length) % CHARS.length
      const dist = landing - p0
      r.state = 'stop'
      let last = -1
      await kit.animate(ID_STOP_MS, (t) => {
        r.pos = p0 + dist * easeOutCubic(t)
        const idx = Math.floor(r.pos)
        if (idx !== last) {
          last = idx
          ctx.sfx.tick()
        }
      })
      r.pos = landing
      r.state = 'lock'
      ctx.sfx.hit()
      const prefix = id.slice(0, j + 1)
      if ((matchInfo.value?.prefix.length || 0) < prefix.length) {
        matchInfo.value = {
          dept: winner.dept,
          prefix,
          rest: id.length - prefix.length,
          count: props.pool.filter(
            (p) => p.dept === winner.dept && ctx.slotId(p.id).startsWith(prefix),
          ).length,
        }
      }
    }),
  )
  await kit.sleep(500)
  stopLoop?.()
  stopLoop = null
  revealed.value = winner
  ctx.commit([winner], { big: props.prize.count === 1 })
}

async function press() {
  const { ctx } = props
  if (phase.value === 'idle') {
    if (!ctx.canDraw()) return
    phase.value = 'spinning'
    ctx.setBusy(true)
    spin()
    // 設定了自動停止：轉動指定秒數後自動停下，轉動中再按不會提前停止
    const ms = ctx.autoStopMs()
    if (ms > 0) {
      await kit.sleep(ms)
      if (phase.value === 'spinning') await stop()
    }
  } else if (phase.value === 'spinning' && !ctx.autoStopMs()) {
    await stop()
  }
}

async function stop() {
  const { ctx } = props
  await reveal()
  if (isAll.value) await chain()
  phase.value = 'idle'
  ctx.setBusy(false)
}

// 揭曉一位：部門轉盤先停下，停頓後員編轉輪逐碼停下
async function reveal() {
  phase.value = 'dept-stopping'
  await landDept()
  phase.value = 'dept-locked'
  await kit.sleep(props.ctx.reelGapMs())
  phase.value = 'id-stopping'
  await landId()
}

// 一次抽：自動重新轉動並揭曉下一位，直到名額抽滿或名單用完
async function chain() {
  const { ctx } = props
  while (ctx.remaining() > 0 && ctx.poolSize() > 0) {
    phase.value = 'chaining'
    await kit.sleep(1800)
    spin()
    await kit.sleep(1000)
    await reveal()
  }
}

defineExpose({ press })
</script>

<template>
  <div class="slot-root flex-1 flex flex-col items-center justify-center gap-[2.5cqw] min-h-0">
    <div class="dual-reels" :style="{ '--n': idLength }">
      <!-- 左邊：部門轉盤 -->
      <div class="wheel-group">
        <div class="wheel-label">部門</div>
        <div class="reels">
          <div v-if="phase !== 'idle'" :class="['reel dept-reel', deptReel.state]">
            <div class="strip" :style="{ transform: `translateY(${offsetOf(deptReel)}%)` }">
              <div
                v-for="(d, j) in deptRowsOf(deptReel)"
                :key="j"
                :class="['ch dept-ch', j === 1 ? 'mid' : '']"
              >
                {{ d }}
              </div>
            </div>
          </div>
          <div v-else :class="['reel dept-reel', lastWinner || revealed ? 'lock' : '']">
            <div class="strip">
              <div class="ch dept-ch">&nbsp;</div>
              <div :class="['ch dept-ch mid', idleDept === '?' ? 'q' : '']">{{ idleDept }}</div>
              <div class="ch dept-ch">&nbsp;</div>
              <div class="ch dept-ch">&nbsp;</div>
            </div>
          </div>
        </div>
      </div>

      <!-- 右邊：原本員編老虎機轉輪 -->
      <div class="wheel-group">
        <div class="wheel-label">員編</div>
        <div class="reels">
          <template v-if="reels.length && phase !== 'idle'">
            <div v-for="(r, i) in reels" :key="i" :class="['reel id-reel', r.state]">
              <div class="strip" :style="{ transform: `translateY(${offsetOf(r)}%)` }">
                <div v-for="(c, j) in rowsOf(r)" :key="j" :class="['ch', j === 1 ? 'mid' : '']">
                  {{ c }}
                </div>
              </div>
            </div>
          </template>
          <template v-else>
            <div
              v-for="(c, i) in idleChars"
              :key="i"
              :class="['reel id-reel', lastWinner || revealed ? 'lock' : '']"
            >
              <div class="strip">
                <div class="ch">&nbsp;</div>
                <div class="ch mid">{{ c }}</div>
                <div class="ch">&nbsp;</div>
                <div class="ch">&nbsp;</div>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>

    <div class="info">
      <div v-if="shownPerson" :key="shownPerson.id" class="name">{{ shownPerson.name }}</div>
      <div v-else-if="matchInfo" class="match">
        目前【<b>{{ matchInfo.dept }}</b
        >】符合
        <b class="mono">{{ matchInfo.prefix }}{{ ' _'.repeat(matchInfo.rest) }}</b>
        的還有 <b>{{ matchInfo.count }}</b> 人
      </div>
      <div v-else-if="lockedDept" class="match">
        中獎部門：<b>{{ lockedDept }}</b
        >（共 <b>{{ deptMatchCount }}</b> 人）
      </div>
      <div v-else-if="phase === 'dept-stopping'" class="match">正在鎖定中獎部門…</div>
      <div v-else-if="phase === 'spinning'" class="match">部門與員編轉動中…</div>
    </div>
  </div>
</template>

<style scoped>
.slot-root {
  container-type: inline-size;
}
.dual-reels {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 2.5cqw;
  max-width: 100%;
}
.wheel-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.9cqw;
}
.wheel-label {
  font-size: 1.4cqw;
  font-weight: 700;
  letter-spacing: 0.2em;
  color: var(--muted);
}
.reels {
  position: relative;
  display: flex;
  gap: 1cqw;
  padding: 1.6cqw 2cqw;
  border-radius: 2cqw;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid var(--line);
}
.reels::before,
.reels::after {
  content: '';
  position: absolute;
  top: 50%;
  margin-top: -1cqw;
  border: 1cqw solid transparent;
}
.reels::before {
  left: -0.5cqw;
  border-left: 1.3cqw solid var(--gold);
}
.reels::after {
  right: -0.5cqw;
  border-right: 1.3cqw solid var(--gold);
}
.reel {
  height: 16cqw;
  border-radius: 1.1cqw;
  border: 1px solid var(--line);
  background: linear-gradient(transparent, rgba(255, 255, 255, 0.07) 50%, transparent);
  overflow: hidden;
  position: relative;
  transition:
    border-color 0.3s,
    background-color 0.3s;
}
.dept-reel {
  width: 24cqw;
}
/* 員編較長（轉輪多）時自動縮窄 */
.id-reel {
  width: min(7.5cqw, calc(50cqw / var(--n, 4)));
}
.id-reel .ch.mid,
.dept-ch.mid.q {
  font-size: min(6.5cqw, calc(44cqw / var(--n, 4)));
}
/* 待機時部門的問號與員編的問號同字型、同大小 */
.dept-ch.mid.q {
  font-family: Consolas, 'Courier New', monospace;
}
.strip {
  position: absolute;
  inset: 0 0 auto 0;
  height: 133.333%;
}
.ch {
  height: 25%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: Consolas, 'Courier New', monospace;
  font-weight: 700;
  font-size: 2.8cqw;
  color: rgba(255, 255, 255, 0.18);
}
.ch.mid {
  font-size: 6.5cqw;
  color: #fff;
}
.dept-ch {
  font-family: inherit;
  font-size: 2.1cqw;
  padding: 0 1cqw;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dept-ch.mid {
  font-size: 3.4cqw;
}
.reel.spin .ch.mid {
  filter: blur(0.2cqw);
  opacity: 0.85;
}
.reel.lock {
  border-color: var(--gold);
  background-color: var(--gold-soft);
}
.reel.lock .ch.mid {
  color: var(--gold);
}
.info {
  min-height: 8cqw;
  display: flex;
  align-items: center;
}
.name {
  font-size: 7.5cqw;
  font-weight: 900;
  color: var(--gold);
  line-height: 1;
  animation: pop 0.6s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.match {
  font-size: 1.8cqw;
  color: var(--muted);
}
.match b {
  color: #fff;
}
.mono {
  font-family: Consolas, monospace;
  letter-spacing: 0.1em;
}
@keyframes pop {
  from {
    opacity: 0;
    transform: scale(0.3) translateY(3cqw);
  }
}
</style>
