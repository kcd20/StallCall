import { Navigate, Route, Routes } from 'react-router';
import { Board } from './Board.tsx';
import { MenuTab } from './MenuTab.tsx';
import { getSavedStallId } from './saved-stall.ts';
import { SettingsTab } from './SettingsTab.tsx';
import { StallLayout } from './StallLayout.tsx';
import { StallPicker } from './StallPicker.tsx';

export default function App() {
  return (
    <main className="page">
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/choose" element={<StallPicker />} />
        {/* One stall's screen: the header and tabs, around the open tab. */}
        <Route path="/stalls/:stallId" element={<StallLayout />}>
          <Route index element={<Board />} />
          <Route path="menu" element={<MenuTab />} />
          <Route path="settings" element={<SettingsTab />} />
        </Route>
      </Routes>
    </main>
  );
}

// Straight to this tablet's stall if it has one; otherwise ask.
function Home() {
  const stallId = getSavedStallId();
  return <Navigate to={stallId ? `/stalls/${stallId}` : '/choose'} replace />;
}
