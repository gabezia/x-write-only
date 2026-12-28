// When X is opened or refreshed, see whether the files on disk are newer than what Chrome is running.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg !== 'check-update') return;
  fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })
    .then((r) => r.json())
    .then(({ version }) => {
      const newer = version !== chrome.runtime.getManifest().version;
      reply(newer);
      if (newer) setTimeout(() => chrome.runtime.reload(), 200);
    })
    .catch(() => reply(false));
  return true; // reply comes later
});
