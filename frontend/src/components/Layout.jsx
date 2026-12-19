import { createContext, useContext, useState } from 'react';
import { NavLink, Outlet, useMatch } from 'react-router-dom';
import { useUser } from '../App.jsx';
import ChatPanel from './ChatPanel.jsx';

const CopilotContext = createContext({ ask: () => {} });
export const useCopilot = () => useContext(CopilotContext);

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/events', label: 'Events' },
  { to: '/insights', label: 'Insights' },
  { to: '/assistant', label: 'Copilot' },
];

export default function Layout() {
  const { user, logout } = useUser();
  const [drawer, setDrawer] = useState({ open: false, question: null, nonce: 0 });
  const eventMatch = useMatch('/events/:id');
  const onAssistantPage = useMatch('/assistant');
  const eventId = eventMatch?.params.id;

  // Any page can open the copilot with a ready question about its situation.
  const ask = (question) => setDrawer((d) => ({ open: true, question, nonce: d.nonce + 1 }));

  return (
    <CopilotContext.Provider value={{ ask }}>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>EventFlow</span>
          </div>
          <nav>
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-foot">
            <div className="who">{user?.name}</div>
            <div className="who-mail">{user?.email}</div>
            <button className="link-btn" onClick={logout}>Log out</button>
          </div>
        </aside>

        <main className="main">
          <Outlet />
        </main>

        {!onAssistantPage && !drawer.open && (
          <button className="copilot-fab" onClick={() => setDrawer((d) => ({ ...d, open: true }))}>
            <span className="fab-dot" aria-hidden="true" /> Ask Copilot
          </button>
        )}

        {!onAssistantPage && (
          <div className={drawer.open ? 'drawer open' : 'drawer'} aria-hidden={!drawer.open}>
            <div className="drawer-head">
              <strong>Copilot</strong>
              <button className="icon-btn" onClick={() => setDrawer((d) => ({ ...d, open: false }))} aria-label="Close Copilot">✕</button>
            </div>
            {drawer.open && (
              <ChatPanel key={drawer.nonce} compact eventId={eventId} initialQuestion={drawer.question} />
            )}
          </div>
        )}
      </div>
    </CopilotContext.Provider>
  );
}
