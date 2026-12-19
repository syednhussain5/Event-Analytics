import { createContext, useContext, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { auth } from './api';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Events from './pages/Events.jsx';
import EventDetail from './pages/EventDetail.jsx';
import Insights from './pages/Insights.jsx';
import Assistant from './pages/Assistant.jsx';

const UserContext = createContext(null);
export const useUser = () => useContext(UserContext);

function readUser() {
  try { return JSON.parse(localStorage.getItem('eventflow_user')); } catch { return null; }
}

export default function App() {
  const [user, setUser] = useState(() => (auth.token ? readUser() : null));
  const login = (u, token) => {
    auth.set(token);
    try { localStorage.setItem('eventflow_user', JSON.stringify(u)); } catch { /* ignore */ }
    setUser(u);
  };
  const logout = () => { auth.clear(); setUser(null); };

  return (
    <UserContext.Provider value={{ user, login, logout }}>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" /> : <Login />} />
        <Route element={user ? <Layout /> : <Navigate to="/login" />}>
          <Route index element={<Dashboard />} />
          <Route path="events" element={<Events />} />
          <Route path="events/:id" element={<EventDetail />} />
          <Route path="insights" element={<Insights />} />
          <Route path="assistant" element={<Assistant />} />
        </Route>
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </UserContext.Provider>
  );
}
