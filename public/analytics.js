// Decides what Vercel Web Analytics may count; loaded before its script, which reads the queue below
(function (root) {
  // Any other path is a 404 page and could hold anything someone typed or pasted
  const PAGES = ['/', '/login', '/setup', '/dashboard', '/accessibility', '/privacy'];

  // Returns the event with a bare page address, or null to send nothing
  function filterEvent(event, browser) {
    if (browser.globalPrivacyControl === true || browser.doNotTrack === '1') return null;
    const { origin, pathname } = new URL(event.url);
    return { ...event, url: origin + (PAGES.includes(pathname) ? pathname : '/404') };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filterEvent };
    return;
  }
  root.va =
    root.va ||
    function (...args) {
      (root.vaq = root.vaq || []).push(args);
    };
  root.va('beforeSend', event => filterEvent(event, root.navigator));
})(typeof window !== 'undefined' ? window : globalThis);
