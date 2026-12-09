// Navigation items shared by the app layout (sidebar, phone bottom bar) and the Earth screen.
// Sidebar groups. "Route planner" opens the Directions panel on the map.
export const WORKSPACE = [
  // Map explorer and Route planner are not listed: directions live on the Earth, and offline maps
  // open (on /map) from Offline maps. Download area opens from the Earth's "Download map" button
  // and is listed only while it is open - always below Earth, which stays the top item.
  { to: '/', label: 'Earth', icon: 'globe', end: true },
  { to: '/download', label: 'Download area', icon: 'download', onlyWhenOpen: true },
];
export const LIBRARY = [
  { to: '/saved', label: 'Saved places', icon: 'pin' },
  { to: '/my-maps', label: 'Offline maps', icon: 'layers' },
  { to: '/dashboard', label: 'Overview', icon: 'dashboard' },
  { to: '/profile', label: 'Account & history', icon: 'history' },
];
export const NAV = [...WORKSPACE.filter((n) => !n.route), ...LIBRARY];
export const SECONDARY = [{ to: '/settings', label: 'Settings', icon: 'settings' }];
// phones: More sheet extras. They open Earth's Help (touch controls) and About (data sources) boxes.
export const MORE_EXTRA = [
  { label: 'Help', icon: 'help', to: '/', state: { openDialog: 'help' } },
  { label: 'About', icon: 'info', to: '/', state: { openDialog: 'about' } },
];
export const PAGE_TITLE = {
  '/map': ['Your library', 'Offline map'],
  '/download': ['Workspace', 'Download area'],
  '/saved': ['Your library', 'Saved places'],
  '/my-maps': ['Your library', 'Offline maps'],
  '/dashboard': ['Your library', 'Overview'],
  '/profile': ['Your library', 'Account & history'],
  '/settings': ['Account', 'Settings'],
  '/layers': ['Your library', 'Layers'],
};
// Bottom navigation on phones: the four most used places plus "More".
// (The Layers & KML page is no longer in the navigation; its data and the /layers address remain.)
export const MOBILE = [
  { to: '/', label: 'Earth', icon: 'globe', end: true },
  { to: '/saved', label: 'Places', icon: 'pin' },
  { to: '/my-maps', label: 'Offline', icon: 'layers' },
];

export const STATUS_TEXT = { online: 'Online', limited: 'Server unreachable', offline: 'Offline' };
