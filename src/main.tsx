import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { PrivacyPolicyPage } from './components/PrivacyPolicyPage.tsx';
import './index.css';

function isPrivacyRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase();
  return normalized === '/privacy';
}

function RootRouter() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  if (isPrivacyRoute(pathname)) {
    return (
      <PrivacyPolicyPage
        onNavigateHome={() => {
          window.history.pushState({}, '', '/');
          setPathname('/');
          window.scrollTo({ top: 0 });
        }}
      />
    );
  }

  return <App />;
}

createRoot(document.getElementById('root')!).render(<RootRouter />);
