import { AddButton, Button, StatusPill, WaitBadge } from '@stallcall/ui';

// Temporary preview of the shared components with hard-coded sample data.
// Replaced by real screens once the menu and order APIs exist.
export default function App() {
  return (
    <main className="placeholder">
      <h1>StallCall</h1>
      <p>Customer</p>

      <section className="preview" aria-label="Component preview">
        <div className="row dish">
          <span>
            <strong>Hainanese Chicken Rice</strong>
            <br />
            S$4.50
          </span>
          <AddButton label="Add Hainanese Chicken Rice" />
        </div>

        <div className="row">
          <WaitBadge minutes={8} />
          <WaitBadge minutes={15} busy />
        </div>

        <div className="row">
          <StatusPill status="RECEIVED" />
          <StatusPill status="PREPARING" />
          <StatusPill status="READY" />
        </div>

        <div className="row">
          <Button variant="secondary">Cancel</Button>
          <Button variant="pay">Pay S$4.50</Button>
        </div>
      </section>
    </main>
  );
}
