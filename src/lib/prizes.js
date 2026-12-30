import {
  DEFAULT_STAGE,
  STAGES,
  isSingleOnlyStage,
  normalizeStageKey,
  isTimedStage,
  hasReelGap,
  AUTO_STOP,
  REEL_GAP,
} from '../stages/index.js'

// 獎項 CSV 欄位別名（支援中英文與常見寫法，不分大小寫與空白）
const HEADER_ALIASES = {
  name: ['獎項名稱', '獎項', '名稱', 'name', 'prize', 'prizename', 'title'],
  reward: ['獎品內容', '獎品', '內容', 'reward', 'item', 'gift'],
  count: ['數量', '名額', '人數', 'count', 'qty', 'quantity'],
  mode: ['抽獎模式', '模式', '抽法', 'mode'],
  allowRepeat: ['允許重複中獎', '允許重複', '重複中獎', '可重複', 'allowrepeat', 'repeat'],
  style: ['動畫樣式', '樣式', '動畫', '舞台', 'style', 'stage'],
  elimRounds: ['淘汰輪數', '輪數', 'elimrounds', 'rounds'],
  autoStopSec: [
    '轉動秒數',
    '自動停止秒數',
    '自動停止',
    '動畫秒數',
    'autostopsec',
    'autostop',
    'seconds',
  ],
  reelGapSec: ['轉輪間隔秒數', '轉輪間隔', '停止間隔', '間隔', 'reelgapsec', 'reelgap', 'gap'],
  bgm: ['背景音樂', '音樂', 'bgm', 'music'],
  bgUrl: ['背景圖url', '背景圖網址', '背景圖', '背景', 'bgurl', 'bg', 'background'],
}

const HEADER_LOOKUP = new Map()
for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) {
    HEADER_LOOKUP.set(alias.toLowerCase(), field)
  }
}

const STAGE_LABEL_TO_KEY = new Map(STAGES.map((s) => [s.label.toLowerCase(), s.key]))
const ALL_MODE_TOKENS = new Set(['all', '一次抽', '一次抽完', '全部', '整批'])
const TRUE_TOKENS = new Set(['是', '可', '可重複', '允許', 'true', '1', 'yes', 'y'])
const FALSE_TOKENS = new Set(['否', '不可', '不重複', '不允許', 'false', '0', 'no', 'n'])

function normalizeHeaderKey(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
}

// 解析 RFC 4180 CSV（支援引號包夾逗號/換行、"" 跳脫、UTF-8 BOM；若標題列無逗號但有 Tab 則改用 Tab）
function parseCsvRows(raw) {
  const text = String(raw ?? '').replace(/^\ufeff/, '')
  const firstLine = text.split(/\r?\n/, 1)[0] || ''
  const delimiter = !firstLine.includes(',') && firstLine.includes('\t') ? '\t' : ','

  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function parseStage(raw) {
  const t = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (!t) return DEFAULT_STAGE
  return normalizeStageKey(STAGE_LABEL_TO_KEY.get(t) ?? t)
}

function parseMode(raw) {
  const t = String(raw ?? '')
    .trim()
    .toLowerCase()
  return ALL_MODE_TOKENS.has(t) ? 'all' : 'single'
}

function parseAllowRepeat(raw) {
  const t = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (!t || FALSE_TOKENS.has(t)) return { ok: true, value: false }
  if (TRUE_TOKENS.has(t)) return { ok: true, value: true }
  return { ok: false, value: false }
}

/**
 * 解析獎項 CSV 內容。
 * @param {string} raw
 * @returns {{ prizes: Array<object>, errors: Array<{ lineNo: number, reason: string }> }}
 */
export function parsePrizesCSV(raw) {
  const rows = parseCsvRows(raw)
  const nonEmpty = rows
    .map((cells, idx) => ({ cells, lineNo: idx + 1 }))
    .filter(({ cells }) => cells.some((c) => String(c).trim() !== ''))

  if (nonEmpty.length === 0) {
    return { prizes: [], errors: [{ lineNo: 1, reason: '檔案內容為空' }] }
  }

  const headerRow = nonEmpty[0]
  const colToField = new Map()
  headerRow.cells.forEach((cell, colIdx) => {
    const field = HEADER_LOOKUP.get(normalizeHeaderKey(cell))
    if (field && !Array.from(colToField.values()).includes(field)) {
      colToField.set(colIdx, field)
    }
  })

  if (!Array.from(colToField.values()).includes('name')) {
    return {
      prizes: [],
      errors: [
        {
          lineNo: headerRow.lineNo,
          reason:
            '找不到「獎項名稱」欄位（請確認第一列為標題列，例如：獎項名稱,獎品內容,數量,抽獎模式,允許重複中獎,動畫樣式,淘汰輪數,轉動秒數,轉輪間隔秒數,背景圖URL,背景音樂）',
        },
      ],
    }
  }

  const prizes = []
  const errors = []

  for (const { cells, lineNo } of nonEmpty.slice(1)) {
    const record = {}
    for (const [colIdx, field] of colToField.entries()) {
      record[field] = String(cells[colIdx] ?? '').trim()
    }

    const name = record.name || ''
    if (!name) {
      errors.push({ lineNo, reason: '缺少獎項名稱' })
      continue
    }

    let count = 1
    if (record.count !== undefined && record.count !== '') {
      const parsed = Number(record.count)
      if (!Number.isInteger(parsed) || parsed < 1) {
        errors.push({ lineNo, reason: `數量「${record.count}」必須為大於 0 的整數` })
        continue
      }
      count = parsed
    }

    const repeat = parseAllowRepeat(record.allowRepeat)
    if (!repeat.ok) {
      errors.push({
        lineNo,
        reason: `允許重複中獎「${record.allowRepeat}」格式不正確（請填 是/否）`,
      })
      continue
    }

    let elimRounds
    if (record.elimRounds !== undefined && record.elimRounds !== '') {
      const r = Number(record.elimRounds)
      if (!Number.isInteger(r) || r < 1 || r > 6) {
        errors.push({ lineNo, reason: `淘汰輪數「${record.elimRounds}」必須為 1 到 6 的整數` })
        continue
      }
      elimRounds = r
    }

    const timing = {}
    let timingError = ''
    for (const [field, range, label] of [
      ['autoStopSec', AUTO_STOP, '轉動秒數'],
      ['reelGapSec', REEL_GAP, '轉輪間隔秒數'],
    ]) {
      const raw = record[field]
      if (raw === undefined || raw === '') continue
      const n = Number(raw)
      if (!Number.isFinite(n) || n < range.min || n > range.max) {
        timingError = `${label}「${raw}」必須為 ${range.min} 到 ${range.max} 的數字`
        break
      }
      timing[field] = n
    }
    if (timingError) {
      errors.push({ lineNo, reason: timingError })
      continue
    }

    const style = parseStage(record.style)
    prizes.push({
      name,
      reward: record.reward || '',
      count,
      mode: isSingleOnlyStage(style) ? 'single' : parseMode(record.mode),
      allowRepeat: repeat.value,
      style,
      ...(elimRounds !== undefined ? { elimRounds } : {}),
      ...timing,
      bgUrl: record.bgUrl || '',
      bgm: record.bgm || '', // 音樂名稱或網址，匯入時再對應到清單
    })
  }

  if (prizes.length === 0 && errors.length === 0) {
    errors.push({ lineNo: 2, reason: '標題列下方沒有任何獎項資料' })
  }

  return { prizes, errors }
}

export function buildSamplePrizeCsv() {
  const rows = STAGES.map((s) => {
    const elimRounds = s.key === 'elimination' ? '3' : ''
    const autoStop = isTimedStage(s.key) ? AUTO_STOP.default : ''
    const reelGap = hasReelGap(s.key) ? REEL_GAP.default : ''
    return `範例-${s.label},現金500元,1,single,否,${s.key},${elimRounds},${autoStop},${reelGap},,`
  })
  return (
    '\ufeff' +
    [
      '獎項名稱,獎品內容,數量,抽獎模式,允許重複中獎,動畫樣式,淘汰輪數,轉動秒數,轉輪間隔秒數,背景圖URL,背景音樂',
      ...rows,
    ].join('\r\n') +
    '\r\n'
  )
}
