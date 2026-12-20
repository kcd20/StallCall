import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router';
import { Button, WaitBadge } from '@stallcall/ui';
import { fetchStalls, type StallListItem as Stall } from './api.ts';
import { CartBar } from './CartBar.tsx';
import { Message } from './Message.tsx';
import { formatTime } from './deadline.ts';
import { formatPrice } from './money.ts';
import { RecentOrders } from './RecentOrders.tsx';
import { stallState } from './stall-state.ts';
import { useNow } from './useNow.ts';
import { useQueues } from './useQueues.ts';
import { BUSY_WAIT_MINUTES } from '@stallcall/shared/wait';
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
  // Ticks, so a stall's pause ends on screen when it ends.
  const now = useNow(15_000);
  const taking = (stall: Stall) => stallState(stall, now).takingOrders;
  const openCount = stalls.filter(taking).length;
  // Stalls taking orders first; within each group keep the API's order (by stall number).
  const sorted = [...stalls.filter(taking), ...stalls.filter((s) => !taking(s))];
  const { waitMinutes } = useQueues();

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
            <StallCard stall={stall} now={now} waitMinutes={waitMinutes(stall)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// The whole card is one link to the stall's menu. Closed stalls link too:
// their menu can still be browsed. A row: a dish photo, then what the stall is,
// what it sells and how long it takes.
function StallCard({
  stall,
  now,
  waitMinutes,
}: {
  stall: Stall;
  now: number;
  waitMinutes: number;
}) {
  const { takingOrders, pausedUntil } = stallState(stall, now);
  const photo = stall.previewDishes.find((dish) => dish.imageUrl)?.imageUrl ?? null;
  return (
    <Link to={`/stalls/${stall.id}`} className={styles.cardLink}>
      <article className={styles.card} data-open={takingOrders} aria-label={stall.name}>
        <div className={styles.thumb} aria-hidden="true">
          {photo ? (
            // alt="": decoration; the dishes are named in the card.
            <img src={photo} alt="" loading="lazy" />
          ) : (
            <span>{stall.name.charAt(0)}</span>
          )}
        </div>
        <div className={styles.body}>
          <div className={styles.top}>
            <h3 className={styles.name}>{stall.name}</h3>
            {takingOrders ? (
              <WaitBadge minutes={waitMinutes} busy={waitMinutes >= BUSY_WAIT_MINUTES} />
            ) : (
              <span className={styles.closed}>
                {pausedUntil ? `Paused till ${formatTime(pausedUntil)}` : 'Closed'}
              </span>
            )}
          </div>
          <p className={styles.meta}>
            <span className={styles.number}>{stall.stallNumber}</span> · {stall.cuisine}
            {stall.fromPriceCents !== null && <> · from {formatPrice(stall.fromPriceCents)}</>}
          </p>
          {stall.previewDishes.length > 0 && (
            <p className={styles.dishes}>
              {stall.previewDishes.map((dish) => dish.name).join(' · ')}
            </p>
          )}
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
            <span className={`${styles.thumb} ${styles.bone}`} />
            <div className={styles.body}>
              <div className={styles.top}>
                <span className={styles.bone} style={{ width: '58%', height: 18 }} />
                <span className={styles.bone} style={{ width: 64, height: 24 }} />
              </div>
              <span className={styles.bone} style={{ width: '50%', height: 14 }} />
              <span className={styles.bone} style={{ width: '80%', height: 14 }} />
            </div>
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
