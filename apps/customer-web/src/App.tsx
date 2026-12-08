import { Route, Routes } from 'react-router';
import { CheckoutTracker } from './CheckoutTracker.tsx';
import { OrderReview } from './OrderReview.tsx';
import { OrderTracker } from './OrderTracker.tsx';
import { PayScreen } from './PayScreen.tsx';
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
        <Route path="/checkouts/:checkoutId" element={<CheckoutTracker />} />
        <Route path="/checkouts/:checkoutId/pay" element={<PayScreen />} />
      </Routes>
    </main>
  );
}
