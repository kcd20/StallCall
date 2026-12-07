import { Navigate, Route, Routes } from 'react-router';
import { Board } from './Board.tsx';
import { getSavedStallId } from './saved-stall.ts';
import { StallPicker } from './StallPicker.tsx';

export default function App() {
  return (
    <main className="page">
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/choose" element={<StallPicker />} />
        <Route path="/stalls/:stallId" element={<Board />} />
      </Routes>
    </main>
  );
}

// Straight to this tablet's stall if it has one; otherwise ask.
function Home() {
  const stallId = getSavedStallId();
  return <Navigate to={stallId ? `/stalls/${stallId}` : '/choose'} replace />;
}
