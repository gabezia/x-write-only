// Which x.com pages stay open while writing mode is on.
// To allow a page (say, bookmarks), move its name from BLOCKED to NATIVE.
const WO_DAYS = 30;
// Lines above the post box, shown in this order. Add, remove or reword them freely.
const WO_HEADLINES = [
  'Just write.',
  'What’s on your mind today?',
  'Say it plainly.',
  'What’s worth writing down?',
];
const WO_HEADLINE_SECONDS = 8;
const WO_BLOCKED = new Set(['explore', 'search', 'notifications', 'communities', 'lists', 'jobs', 'hashtag', 'topics', 'bookmarks', 'who_to_follow', 'connect_people']);
const WO_BLOCKED_I = new Set(['bookmarks', 'grok', 'trending', 'lists', 'communities', 'timeline', 'status', 'events', 'topics', 'spaces', 'broadcasts', 'connect_people', 'jf', 'web', 'user', 'premium_sign_up']);
const WO_NATIVE = new Set(['messages', 'settings', 'login', 'logout', 'signup', 'account', 'oauth', 'tos', 'privacy']);
const WO_PROFILE_TABS = new Set(['with_replies', 'media', 'articles', 'highlights', 'photo', 'header_photo']);

// home: composer | profile, status: your own pages | native: X untouched
// wait: can't tell yet whose profile this is | block: send back to the composer
function woRoute(pathname, handle) {
  const [a = '', b = ''] = pathname.toLowerCase().split('/').filter(Boolean);
  if (!a || WO_NATIVE.has(a)) return 'native';
  if (a === 'compose' && b === 'articles') return 'native'; // X's article editor is a full page of its own
  if (a === 'home' || a === 'compose' || a === 'intent' || a === 'share') return 'home';
  if (a === 'i') {
    if (b === 'foundmedia') return 'home'; // GIF picker opens over the composer
    return !b || WO_BLOCKED_I.has(b) ? 'block' : 'native'; // the rest is sign-in flows and DMs (/i/chat)
  }
  if (WO_BLOCKED.has(a)) return 'block';
  if (!handle) return 'wait';
  if (a !== handle.toLowerCase()) return 'block';
  if (!b || WO_PROFILE_TABS.has(b)) return 'profile';
  return b === 'status' || b === 'article' ? 'status' : 'block';
}
