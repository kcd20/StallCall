import { Route, Routes } from 'react-router';
import { OrderReview } from './OrderReview.tsx';
import { OrderTracker } from './OrderTracker.tsx';
import { StallList } from './StallList.tsx';
import { StallMenu } from './StallMenu.tsx';

export default function App() {
  return (
    <main className="page">
      <Routes>
        <Route path="/" element={<StallList />} />
        <Route path="/stalls/:stallId" element={<StallMenu />} />
        <Route path="/order" element={<OrderReview />} />
        <Route path="/orders/:orderId" element={<OrderTracker />} />
      </Routes>
    </main>
  );
}
