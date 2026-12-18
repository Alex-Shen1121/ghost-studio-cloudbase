import { inject, pageview } from './vendor/analytics.mjs';

// Hash navigation needs manual pageviews; send only known routes, never URL input.
const routes = new Set(['create', 'edit', 'library', 'templates', 'factory', 'square', 'budget', 'account', 'changelog', 'register', 'admin', 'admin-api', 'admin-budget', 'admin-accounts', 'admin-factory', 'admin-optimizer', 'agent', 'admin-agent']);
if (location.protocol === 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  inject({ disableAutoTrack: true });
  let previousPath;
  function trackPage() {
    const route = location.hash.slice(1).split('?')[0];
    const path = '/' + (routes.has(route) ? route : 'create');
    if (path === previousPath) return;
    previousPath = path;
    pageview({ route: path, path });
  }
  trackPage();
  window.addEventListener('hashchange', trackPage);
  // replaceState does not emit hashchange when the factory returns to the workspace.
  window.addEventListener('studio:navigate', trackPage);
}
