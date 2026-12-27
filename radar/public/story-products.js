// Ảnh minh họa tạo bằng AI, mã và giá mẫu dùng khi soạn thử.
const StoryProducts = [
  {
    id: 'ebony',
    name: 'Chuôi Ebony',
    price: 6800000,
    code: 'M01',
    photos: [
      '/story-media/ebony-1.webp',
      '/story-media/ebony-2.webp',
      '/story-media/ebony-3.webp',
      '/story-media/ebony-4.webp',
    ],
  },
  {
    id: 'maple',
    name: 'Chuôi Maple',
    price: 4200000,
    code: 'M02',
    photos: [
      '/story-media/maple-1.webp',
      '/story-media/maple-2.webp',
      '/story-media/maple-3.webp',
    ],
  },
];
if (typeof module !== 'undefined') module.exports = StoryProducts;
else window.StoryProducts = StoryProducts;
