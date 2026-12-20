const digits = {
  không: 0, một: 1, mốt: 1, hai: 2, ba: 3, bốn: 4, tư: 4,
  năm: 5, lăm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9,
}

const digit = `(?:${Object.keys(digits).join('|')})`
const count = `(?:\\d{1,3}|(?:mười|${digit} mươi)(?: ${digit})?|${digit})`
const start = '(?<![\\p{L}\\d./+-])'
const end = '(?![\\p{L}\\d])'

function readNumber(value) {
  if (/^\d+$/.test(value)) return Number(value)
  const words = value.toLowerCase().replace(/^mười/u, 'một mươi')
  const [first, last] = words.split(' mươi')
  if (last === undefined) return digits[first]
  return digits[first] * 10 + (digits[last.trim()] ?? 0)
}

const reminderPattern = new RegExp(
  `${start}(?:(?:sau|trong) (${count}) ngày|(${count}) ngày (?:nữa|sau)|` +
  `thứ ([2-7]|hai|ba|tư|bốn|năm|sáu|bảy)|(chủ nhật)|ngày kia|` +
  `(?:^|(?<=[,;.!?]) *|(?:ngày|hẹn|nhắc|sáng|chiều|tối|gọi lại|nhắn lại) )` +
  `(mai|mốt))${end}`,
  'iu',
)

function reminderDate(match, today) {
  if (!match || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return ''
  const date = new Date(`${today}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== today) return ''

  const [, after, later, weekday, sunday, relative] = match
  let days
  if (after || later) {
    days = readNumber(after || later)
    if (days < 1 || days > 30) return ''
  } else if (weekday || sunday) {
    const target = sunday ? 0 : readNumber(weekday) - 1
    // Nếu trùng hôm nay, chọn ngày đó của tuần sau.
    days = (target - date.getUTCDay() + 7) % 7 || 7
  } else {
    days = relative?.toLowerCase() === 'mai' ? 1 : 2
  }
  date.setUTCDate(date.getUTCDate() + days)
  return date.getUTCFullYear() > 9999 ? '' : date.toISOString().slice(0, 10)
}

const thousand = '(?:nghìn|ngàn|k)'
const unit = `(?:triệu|tr|củ|${thousand})`
const quantity = `${count}(?:[.,]\\d{1,3}| phẩy ${digit})?`
const extra = `(?: *(rưỡi|(?:\\d{1,3}|${digit})(?: *(?:trăm(?: ${thousand})?|${thousand}))?)` +
  `(?![./]\\d| (?:ngày|giờ|tháng|năm|triệu)))?`
const fullAmount = '(?:[1-9]\\d{0,2}(?:[., ]\\d{3}){1,2}|[1-9]\\d{4,8})'
const dong = `(?:${fullAmount} *(?:đồng|đ|vnd|vnđ|₫)|(?:giá|ngân sách|tầm|khoảng)[: ]+${fullAmount})`

const budgetPattern = new RegExp(
  `${start}(?:(từ|trên|hơn|ít nhất|tối thiểu)[: ]+)?` +
  `(?:(?:(${quantity})(?: *(${unit})${extra})? *(?:đến|tới|[-–—]) *)?` +
  `(${quantity}) *(${unit})${extra}|(${dong}))` +
  `(?: (trở lên|đổ lên))?${end}`,
  'iu',
)

function toDong(value, unitName, remainder = '') {
  const scale = /^(?:triệu|tr|củ)$/iu.test(unitName) ? 1_000_000 : 1_000
  const [whole, decimal] = value.toLowerCase().split(/[.,]| phẩy /u)
  const base = readNumber(whole) * scale
  if (decimal && remainder) return 0

  const part = (decimal || remainder).toLowerCase()
  if (!part) return base
  if (part === 'rưỡi') return base + scale / 2

  const suffix = part.match(/ *(trăm(?: nghìn| ngàn)?|nghìn|ngàn|k)$/u)
  if (suffix) {
    if (scale !== 1_000_000) return 0
    const amount = readNumber(part.slice(0, suffix.index))
    const addition = amount * (suffix[1].startsWith('trăm') ? 100_000 : 1_000)
    return addition < scale ? base + addition : 0
  }

  // 2tr5, 2 triệu 500 và 2,5 triệu đều có giá trị 2.500.000 đồng.
  const fraction = /^\d+$/.test(part) ? part : String(readNumber(part))
  return base + Math.round(Number(`0.${fraction}`) * scale)
}

function readBudget(match) {
  if (!match) return { min: 0, max: 0 }
  const [, floor, first, firstUnit, firstExtra, last, lastUnit, lastExtra, raw, upward] = match
  const amount = raw ? Number(raw.replace(/\D/g, '')) : toDong(last, lastUnit, lastExtra)
  if (!Number.isSafeInteger(amount) || amount <= 0) return { min: 0, max: 0 }

  if (first) {
    const min = toDong(first, firstUnit || lastUnit, firstExtra)
    if (!Number.isSafeInteger(min) || min <= 0 || min > amount) return { min: 0, max: 0 }
    return { min, max: amount }
  }
  // Một mức giá riêng lẻ được hiểu là số tiền khách dự tính chi.
  return floor || upward ? { min: amount, max: 0 } : { min: 0, max: amount }
}

const phonePattern = /(?<![\p{L}\d+])(?:\+?84|0)[ .-]?[35789](?:[ .-]?\d){8}(?!\d)/u
const serialPattern = /(?<![\p{L}\d])(?:số )?(?:sê[- ]?ri|seri(?:al)?|s\/n)[: #.-]+[\p{L}\d./-]+/giu
const separator = /[,;!?]|\.(?= |$)| (?=(?:ở|tại|khu vực|đang|cần|muốn|tìm|mua|quan tâm|ngân sách|giá|tầm|khoảng|dưới|tối đa|hẹn|nhắc|gọi|nhắn|liên hệ|điện thoại|số|sđt|zalo|ngày)(?=[: ]|$))/iu

export function parseNote(text, today) {
  const note = typeof text === 'string' ? text : ''
  let source = note.normalize('NFC').replace(/[\r\n]+/g, ', ').replace(/\s+/gu, ' ').trim()
  source = source.replace(serialPattern, ',')

  const phone = source.match(phonePattern)
  const contact = phone ? phone[0].replace(/[ .-]/g, '') : ''
  source = source.replace(phonePattern, ',')

  const reminder = source.match(reminderPattern)
  const remind = reminderDate(reminder, today)
  source = source.replace(reminderPattern, ',')

  const { min, max } = readBudget(source.match(budgetPattern))
  const clauses = source.replace(budgetPattern, ',').split(separator)

  function field(pattern) {
    for (const clause of clauses) {
      const match = clause.trim().match(pattern)
      if (match) return match[1].trim()
    }
    return ''
  }

  const name = field(/^(?:khách(?: hàng)? )?(?:tên(?: là)?|anh|chị|cô|chú|bác|em|bạn)[: ]+(\p{L}+(?: \p{L}+){0,3})$/iu)
  const model = field(/^(?:tìm|cần|muốn|mua|quan tâm(?: đến)?)[: ]+(.+)$/iu)
  const region = field(/^(?:ở|tại|khu vực)[: ]+(.+)$/iu)

  return { name, model, region, contact, min, max, remind, note }
}
