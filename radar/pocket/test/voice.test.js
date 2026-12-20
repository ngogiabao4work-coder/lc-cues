import test from 'node:test'
import assert from 'node:assert/strict'
import { parseNote } from '../src/voice.js'

const today = '2026-12-20'

test('Tách tên, khu vực, mẫu gậy, ngân sách và ngày hẹn', () => {
  const note = 'Khách tên Minh, ở Bình Thạnh, đang tìm Mezz EC9 màu đen, ngân sách khoảng 9 triệu, hẹn thứ Sáu nhắn lại.'
  assert.deepEqual(parseNote(note, today), {
    name: 'Minh', model: 'Mezz EC9 màu đen', region: 'Bình Thạnh',
    contact: '', min: 0, max: 9_000_000, remind: '2026-12-25', note,
  })
})

test('Hiểu khoảng giá và ngày hẹn khi lời đọc không có dấu câu', () => {
  const note = 'Chị Hà ở Quận 7 cần Peri PS05 từ 5 đến 7 triệu nhắc sau 3 ngày'
  assert.deepEqual(parseNote(note, today), {
    name: 'Hà', model: 'Peri PS05', region: 'Quận 7', contact: '',
    min: 5_000_000, max: 7_000_000, remind: '2026-12-23', note,
  })
})

test('Hiểu giá viết tắt và giữ nguyên loại ngọn', () => {
  const note = 'Anh Nam tìm ngọn Radial giá 2tr5'
  assert.deepEqual(parseNote(note, today), {
    name: 'Nam', model: 'ngọn Radial', region: '', contact: '',
    min: 0, max: 2_500_000, remind: '', note,
  })
})

test('Hiểu các cách đọc và viết số tiền thông dụng', () => {
  for (const [text, expected] of [
    ['hai triệu rưỡi', 2_500_000], ['2,5 triệu', 2_500_000],
    ['2.5tr', 2_500_000], ['hai phẩy năm triệu', 2_500_000],
    ['hai triệu năm trăm nghìn', 2_500_000], ['2 triệu 500', 2_500_000],
    ['mười lăm triệu', 15_000_000], ['750k', 750_000],
    ['500 ngàn', 500_000], ['8.500.000 đồng', 8_500_000],
    ['giá 6500000', 6_500_000], ['dưới 9 củ', 9_000_000],
  ]) {
    assert.equal(parseNote(text, today).max, expected, text)
  }
})

test('Phân biệt giới hạn dưới, khoảng giá và khoảng giá bị đảo', () => {
  for (const [text, min, max] of [
    ['từ 5 triệu', 5_000_000, 0], ['7tr trở lên', 7_000_000, 0],
    ['năm đến bảy triệu', 5_000_000, 7_000_000],
    ['5–7tr', 5_000_000, 7_000_000], ['800k tới 2tr5', 800_000, 2_500_000],
    ['từ 9 đến 5 triệu', 0, 0],
  ]) {
    const result = parseNote(text, today)
    assert.deepEqual([result.min, result.max], [min, max], text)
  }
})

test('Không lấy mã gậy, số quận, ngày, số điện thoại hoặc số seri làm giá', () => {
  const mobile = '09'+'12'+'345'+'678'
  const note = 'Chị Mai ở Quận 7 cần Mezz EC9, seri 12345678, số '+mobile+', hẹn 25/12/2026.'
  const result = parseNote(note, today)
  assert.equal(result.name, 'Mai')
  assert.equal(result.model, 'Mezz EC9')
  assert.equal(result.region, 'Quận 7')
  assert.equal(result.contact, mobile)
  assert.deepEqual([result.min, result.max, result.remind], [0, 0, ''])
  assert.equal(parseNote('Tìm Predator 314-3, seri '+mobile, today).contact, '')
  assert.equal(parseNote('Zalo +84 '+mobile.slice(1), today).contact, '+84'+mobile.slice(1))
})

test('Tính ngày hẹn qua cuối tháng, cuối năm và năm nhuận', () => {
  for (const [text, date, expected] of [
    ['Hẹn mai', '2026-12-31', '2027-01-01'],
    ['Nhắc mốt', '2028-02-27', '2028-02-29'],
    ['Ngày kia gọi lại', today, '2026-12-22'],
    ['Sau một ngày', today, '2026-12-21'],
    ['Ba ngày nữa', today, '2026-12-23'],
    ['Sau ba mươi ngày', today, '2027-01-19'],
    ['Hẹn thứ 2', today, '2026-12-21'],
    ['Hẹn chủ nhật', today, '2026-12-27'],
    ['Nhắc sau 31 ngày', today, ''], ['Sau 0 ngày', today, ''],
    ['Hẹn mai', '2026-02-30', ''], ['Hẹn thứ Sáu', '', ''],
  ]) {
    assert.equal(parseNote(text, date).remind, expected, text)
  }
})

test('Giữ nguyên lời đọc và để trống thông tin chưa rõ', () => {
  const note = '  Chị Hà\n  cần Peri PS05  '.normalize('NFD')
  const result = parseNote(note, today)
  assert.equal(result.note, note)
  assert.equal(result.name, 'Hà')
  assert.equal(result.model, 'Peri PS05')
  assert.deepEqual(parseNote('', today), {
    name: '', model: '', region: '', contact: '', min: 0, max: 0, remind: '', note: '',
  })
})
