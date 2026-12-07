import { Button, StatusPill, WaitBadge } from '@stallcall/ui';

// Temporary preview of the shared components with hard-coded sample data.
// Replaced by the real order queue once the order API exists.
export default function App() {
  return (
    <main className="placeholder">
      <h1>StallCall</h1>
      <p>Stall Dashboard</p>

      <section className="preview" aria-label="Component preview">
        <div className="row">
          <strong>Order #A042</strong>
          <StatusPill status="RECEIVED" />
          <WaitBadge minutes={12} busy />
        </div>

        <div className="row">
          <Button>Start preparing</Button>
          <Button variant="secondary">Cancel order</Button>
        </div>

        <div className="row">
          <StatusPill status="PENDING_PAYMENT" />
          <StatusPill status="COLLECTED" />
          <StatusPill status="CANCELLED" />
        </div>
      </section>
    </main>
  );
}
