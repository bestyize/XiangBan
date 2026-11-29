const ACCENTS = [
  { id: 'red',      name: '小伴红', light: { btn: '#e3203c', hi: '#f24b63', soft: '#fff3f4', line: '#f5c7cd', ink: '#e3203c' }, dark: { btn: '#ee4b5f', hi: '#ff6e7f', soft: '#3a2225', line: '#5a2b33', ink: '#ff8c91' } },
  { id: 'green',    name: '薄荷绿', light: { btn: '#2e8b5e', hi: '#41a676', soft: '#e3f2e9', line: '#c4e3d0', ink: '#1e6a45' }, dark: { btn: '#34a36d', hi: '#48be84', soft: '#1d3328', line: '#2d4f3d', ink: '#72d6a2' } },
  { id: 'blue',     name: '海湾蓝', light: { btn: '#2f6fdb', hi: '#4c88ed', soft: '#e6eefc', line: '#c5d8f8', ink: '#1d53ae' }, dark: { btn: '#3b7be8', hi: '#5a94f5', soft: '#1e2a42', line: '#2f456b', ink: '#8db6ff' } },
  { id: 'purple',   name: '暮紫',   light: { btn: '#7152d8', hi: '#8c6ee8', soft: '#ede8fc', line: '#d4c8f7', ink: '#5537b8' }, dark: { btn: '#8466e6', hi: '#9e84f2', soft: '#2a2342', line: '#423669', ink: '#bba8ff' } },
  { id: 'amber',    name: '琥珀',   light: { btn: '#a8640c', hi: '#c77c1c', soft: '#faeedb', line: '#ecd4af', ink: '#87500a' }, dark: { btn: '#c27a1a', hi: '#db9330', soft: '#3a2c17', line: '#5a4424', ink: '#f0b65a' } },
  { id: 'graphite', name: '石墨',   light: { btn: '#2b2b30', hi: '#44444c', soft: '#e9e9ec', line: '#d3d3d8', ink: '#2b2b30' }, dark: { btn: '#636368', hi: '#7c7c82', soft: '#3a3a3d', line: '#505055', ink: '#e5e5ea' } },
];

const ICONS = {
  back: '<path d="M15 6l-6 6 6 6"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  shareNodes: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  pkg: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  shieldCheck: '<path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/><polyline points="9 12 11 14 15 10"/>',
  key: '<circle cx="8.5" cy="15" r="3.5"/><path d="M11 12.5L19 4.5M16 7.5l2.5 2.5M13.5 10l2 2"/>',
  keyOff: '<circle cx="8.5" cy="15" r="3.5"/><path d="M11 12.5L19 4.5M16 7.5l2.5 2.5"/><line x1="4" y1="4" x2="20" y2="20"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  download: '<path d="M12 4v11M7.5 11.5L12 16l4.5-4.5"/><path d="M4.5 19.5h15"/>',
  upload: '<path d="M12 16V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4.5 19.5h15"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><line x1="10.5" y1="18" x2="13.5" y2="18"/>',
  phoneLand: '<rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/><line x1="18" y1="10.5" x2="18" y2="13.5"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>',
  alert: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12.5"/><circle cx="12" cy="16.2" r=".7" fill="currentColor" stroke="none"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.5"/><path d="M20.5 16l-5-5-6 6-2.5-2.5L3.5 18"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/>',
};
const ico = (n, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;


const presets = [
  {
    id: 'sunflower',
    name: '向日葵',
  },
  {
    id: 'carrot',
    name: '丰收萝卜',
  },
];
