import { useEffect, useState } from 'react';
import { navigate, saveSession } from './lib';
import Home from './pages/Home';
import TripPage from './pages/Trip';

function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path;
}

/** Personal links look like /t/<tripId>#m=<memberId>&key=<token>. Store and strip the secret. */
function absorbLinkKey(tripId: string): void {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('key');
  const memberId = params.get('m');
  if (token && memberId) {
    saveSession({ tripId, memberId, token });
    history.replaceState(null, '', location.pathname);
  }
}

export default function App() {
  const path = usePath();
  const trip = /^\/t\/([\w-]{1,40})\/?$/.exec(path);
  const join = /^\/join\/([A-Za-z0-9]{1,20})\/?$/.exec(path);
  if (trip) absorbLinkKey(trip[1]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <header className="topbar">
        <a
          href="/"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        >
          <img src="/favicon.svg" alt="" width="24" height="24" />
          TripSplit
        </a>
      </header>
      <main id="main" tabIndex={-1}>
        {trip ? <TripPage key={trip[1]} tripId={trip[1]} /> : <Home joinCode={join?.[1]} />}
      </main>
    </>
  );
}
