'use client';

import { useEffect } from 'react';

export function archivedVersionUrl(hash: string, doc: Document): string | undefined {
  const element = doc.getElementById(hash.replace(/^#/, ''));
  return (element?.tagName === 'A' && element.getAttribute('href')) || undefined;
}

// Sends an old link such as /docs/changelog#310 to that version's archive page.
// Client code, because the browser never sends the anchor to the server.
export function ChangelogAnchorRedirect(): null {
  useEffect(() => {
    const redirect = () => {
      const url = archivedVersionUrl(window.location.hash, document);
      // replace, not assign, so Back does not return to the redirect.
      if (url) window.location.replace(url);
    };
    redirect();
    window.addEventListener('hashchange', redirect);
    return () => window.removeEventListener('hashchange', redirect);
  }, []);

  return null;
}
