import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router';
import { Button, WaitBadge } from '@stallcall/ui';
import { fetchStalls, type Stall } from './api.ts';
import { CartBar } from './CartBar.tsx';
import { Message } from './Message.tsx';
import { RecentOrders } from './RecentOrders.tsx';
import styles from './StallList.module.css';

// The home screen: the customer's own orders in progress, then the stalls.
export function StallList() {
  return (
    <>
      <header className={styles.hero}>
        <span className={styles.ring} aria-hidden="true" />
        <p>Order ahead, skip the queue</p>
        <h1>Where’s lunch today?</h1>
      </header>
      <RecentOrders />
      <Stalls />
    </>
  );
}

function Stalls() {
  const stalls = useQuery({ queryKey: ['stalls'], queryFn: fetchStalls });

  if (stalls.isPending) return <LoadingCards />;

  if (stalls.isError) {
    return (
      <Message title="Couldn’t load stalls" alert>
        <p>Check your connection and try again.</p>
        <Button variant="secondary" onClick={() => stalls.refetch()} disabled={stalls.isFetching}>
          {stalls.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  if (stalls.data.length === 0) {
    return (
      <Message title="No stalls yet">
        <p>Check back soon.</p>
      </Message>
    );
  }

  return (
    <>
      {groupByCentre(stalls.data).map(([centre, centreStalls]) => (
        <HawkerCentre key={centre} name={centre} stalls={centreStalls} />
      ))}
      <CartBar />
    </>
  );
}

function HawkerCentre({ name, stalls }: { name: string; stalls: Stall[] }) {
  const headingId = useId();
  const openCount = stalls.filter((s) => s.isOpen).length;
  // Open stalls first; within each group keep the API's order (by stall number).
  const sorted = [...stalls.filter((s) => s.isOpen), ...stalls.filter((s) => !s.isOpen)];

  return (
    <section className={styles.centre} aria-labelledby={headingId}>
      <header className={styles.header}>
        <h2 id={headingId}>{name}</h2>
        <p>
          {openCount} of {stalls.length} stalls open
        </p>
      </header>
      <ul className={styles.list}>
        {sorted.map((stall) => (
          <li key={stall.id}>
            <StallCard stall={stall} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// The whole card is one link to the stall's menu. Closed stalls link too:
// their menu can still be browsed.
function StallCard({ stall }: { stall: Stall }) {
  return (
    <Link to={`/stalls/${stall.id}`} className={styles.cardLink}>
      <article className={styles.card} data-open={stall.isOpen} aria-label={stall.name}>
        {stall.imageUrl && (
          // alt="": the stall's name is the heading right below.
          <img className={styles.photo} src={stall.imageUrl} alt="" loading="lazy" />
        )}
        <div className={styles.top}>
          <h3 className={styles.name}>{stall.name}</h3>
          {stall.isOpen ? (
            <WaitBadge minutes={stall.avgPrepMinutes} />
          ) : (
            <span className={styles.closed}>Closed</span>
          )}
        </div>
        <div className={styles.meta}>
          <span className={styles.number}>{stall.stallNumber}</span>
          <span className={styles.tag}>{stall.cuisine}</span>
        </div>
      </article>
    </Link>
  );
}

// Grey placeholder cards shaped like the real ones, so the page doesn't jump
// when the stalls arrive.
function LoadingCards() {
  return (
    <section className={styles.centre} aria-busy="true">
      <p role="status" className={styles.srOnly}>
        Loading stalls…
      </p>
      <div className={styles.header} aria-hidden="true">
        <span className={styles.bone} style={{ width: '60%', height: 26 }} />
        <span className={styles.bone} style={{ width: '35%', height: 16 }} />
      </div>
      <div className={styles.list} aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <div key={n} className={styles.card}>
            <div className={styles.top}>
              <span className={styles.bone} style={{ width: '58%', height: 18 }} />
              <span className={styles.bone} style={{ width: 64, height: 24 }} />
            </div>
            <span className={styles.bone} style={{ width: '40%', height: 14 }} />
          </div>
        ))}
      </div>
    </section>
  );
}

// [["Maxwell Food Centre", [stall, stall]], ...] in the order centres first appear.
function groupByCentre(stalls: Stall[]): [string, Stall[]][] {
  const groups = new Map<string, Stall[]>();
  for (const stall of stalls) {
    const group = groups.get(stall.hawkerCentre) ?? [];
    group.push(stall);
    groups.set(stall.hawkerCentre, group);
  }
  return [...groups];
}
