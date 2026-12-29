// 參與人員名單解析：每行「員編,部門,姓名」
// - 員編是唯一識別，用來排除已中獎者；部門與姓名可以重複
// - 分隔符號接受半形逗號、全形逗號或 Tab（可直接從 Excel 貼上三欄）
// - 只以前兩個分隔符號切開，姓名中可以再有逗號
// - 第一行若是標題列（ID / 員編 / 員工編號 / 工號 / 編號）會自動略過

const SEPARATOR = /[,，\t]/
const HEADER_ID = /^(id|員編|員工編號|工號|編號|employee\s*id)$/i

export function parseParticipants(raw) {
  const people = []
  const errors = []
  const seen = new Map() // 大寫員編 → 第一次出現的行號

  const lines = (raw || '').split(/\r?\n/)
  let firstContent = true
  lines.forEach((text, i) => {
    const line = text.trim()
    if (!line) return
    const lineNo = i + 1
    const idx1 = line.search(SEPARATOR)
    if (idx1 < 0) {
      errors.push({ lineNo, text: line, reason: '格式應為「員編,部門,姓名」' })
      firstContent = false
      return
    }
    const id = line.slice(0, idx1).trim()
    const rest = line.slice(idx1 + 1)
    const idx2 = rest.search(SEPARATOR)
    if (firstContent && HEADER_ID.test(id)) {
      firstContent = false
      return
    }
    firstContent = false
    if (idx2 < 0) {
      errors.push({ lineNo, text: line, reason: '缺少部門或姓名，格式應為「員編,部門,姓名」' })
      return
    }
    const dept = rest.slice(0, idx2).trim()
    const name = rest.slice(idx2 + 1).trim()
    if (!id) {
      errors.push({ lineNo, text: line, reason: '缺少員編' })
      return
    }
    if (!dept) {
      errors.push({ lineNo, text: line, reason: '缺少部門' })
      return
    }
    if (!name) {
      errors.push({ lineNo, text: line, reason: '缺少姓名' })
      return
    }
    const key = id.toUpperCase()
    if (seen.has(key)) {
      errors.push({ lineNo, text: line, reason: `員編重複（與第 ${seen.get(key)} 行相同）` })
      return
    }
    seen.set(key, lineNo)
    people.push({ id, dept, name, lineNo })
  })

  return { people, errors }
}

// 舊版名單為兩欄「員編,姓名」：每一行（標題列除外）都只有一個分隔符號
const HEADER_NAME = /^(姓名|名稱|顯示名稱|name)$/i
export const LEGACY_DEPT = '未分部門'

export function isLegacyTwoColumn(raw) {
  const lines = (raw || '').split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return false
  return lines.every((l) => (l.match(/[,，\t]/g) || []).length === 1)
}

// 舊版兩欄名單轉成三欄：部門填入「未分部門」，標題列改為「員編,部門,姓名」
export function upgradeLegacyList(raw, dept = LEGACY_DEPT) {
  if (!isLegacyTwoColumn(raw)) return raw
  let first = true
  return (raw || '')
    .split(/\r?\n/)
    .map((text) => {
      const line = text.trim()
      if (!line) return text
      const idx = line.search(SEPARATOR)
      const sep = line[idx]
      const id = line.slice(0, idx).trim()
      const name = line.slice(idx + 1).trim()
      const isHeader = first && HEADER_ID.test(id) && HEADER_NAME.test(name)
      first = false
      return isHeader ? `${id}${sep}部門${sep}${name}` : `${id}${sep}${dept}${sep}${name}`
    })
    .join('\n')
}
