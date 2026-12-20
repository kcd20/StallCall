import { useQuery } from '@tanstack/react-query';
import { AddButton, Button, WaitBadge } from '@stallcall/ui';
import { useId } from 'react';
import { useParams } from 'react-router';
import { BackLink } from './BackLink.tsx';
import { CartBar } from './CartBar.tsx';
import { ApiError, fetchStall, type Dish, type StallDetail } from './api.ts';
import { canAddFrom, MAX_QUANTITY, quantityOf } from './cart/cart.ts';
import { useCart } from './cart/useCart.ts';
import { Message } from './Message.tsx';
import { formatTime } from './deadline.ts';
import { formatPrice } from './money.ts';
import { stallState } from './stall-state.ts';
import { useNow } from './useNow.ts';
import { useQueues } from './useQueues.ts';
import { BUSY_WAIT_MINUTES } from '@stallcall/shared/wait';
import styles from './StallMenu.module.css';

// One stall's menu, at /stalls/:stallId (screen C3 of the design).
export function StallMenu() {
  const { stallId = '' } = useParams();
  const stall = useQuery({ queryKey: ['stall', stallId], queryFn: () => fetchStall(stallId) });

  if (stall.isPending) return <LoadingMenu />;

  if (stall.isError) {
    // 400 (not a valid id) and 404 (no such stall) both mean: wrong link.
    const status = stall.error instanceof ApiError ? stall.error.status : null;
    if (status === 400 || status === 404) {
      return (
        <Message title="Stall not found">
          <p>It may have moved or closed down.</p>
          <BackLink to="/" label="Back to stalls" />
        </Message>
      );
    }
    return (
      <Message title="Couldn’t load the menu" alert>
        <p>Check your connection and try again.</p>
        <Button variant="secondary" onClick={() => stall.refetch()} disabled={stall.isFetching}>
          {stall.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  return <Menu stall={stall.data} />;
}

function Menu({ stall }: { stall: StallDetail }) {
  // Ticks, so a stall's pause ends on screen when it ends.
  const now = useNow(15_000);
  const { takingOrders, pausedUntil } = stallState(stall, now);
  const { ordersInQueue, waitMinutes } = useQueues();
  const wait = waitMinutes(stall);
  const ahead = ordersInQueue(stall.id);
  // The stall's picks first, under their own heading; without any, one menu.
  const picks = stall.dishes.filter((dish) => dish.isFeatured);
  const rest = stall.dishes.filter((dish) => !dish.isFeatured);
  const sections: [string, Dish[]][] = picks.length
    ? [
        ['Stall’s picks', picks],
        ['Everything else', rest],
      ]
    : [['Menu', rest]];

  return (
    <>
      {/* The jade band of the home screen, with the stall in it. */}
      <header className={styles.band}>
        <span className={styles.ring} aria-hidden="true" />
        <BackLink to="/" label="Back to stalls" />
        <h1 className={styles.name}>{stall.name}</h1>
        <p className={styles.meta}>
          {stall.stallNumber} · {stall.cuisine}
        </p>
        <div className={styles.status}>
          {takingOrders ? (
            <>
              <WaitBadge minutes={wait} busy={wait >= BUSY_WAIT_MINUTES} />
              {ahead > 0 && (
                <span className={styles.ahead}>
                  {ahead} {ahead === 1 ? 'order' : 'orders'} ahead
                </span>
              )}
            </>
          ) : (
            <span className={styles.closed}>
              {pausedUntil ? `Paused till ${formatTime(pausedUntil)}` : 'Closed now'}
            </span>
          )}
        </div>
      </header>
      {!takingOrders && (
        <div className={styles.closedCard}>
          {pausedUntil ? (
            <>
              <p className={styles.closedTitle}>Too busy right now</p>
              <p>
                The stall has paused new orders. You can order again from {formatTime(pausedUntil)}.
              </p>
            </>
          ) : (
            <>
              <p className={styles.closedTitle}>Not taking orders</p>
              <p>You can look at the menu, but can’t order right now.</p>
            </>
          )}
        </div>
      )}

      {stall.dishes.length === 0 ? (
        <p className={styles.empty}>No dishes on the menu yet.</p>
      ) : (
        sections
          .filter(([, dishes]) => dishes.length > 0)
          .map(([title, dishes]) => (
            <MenuSection
              key={title}
              title={title}
              dishes={dishes}
              stall={stall}
              takingOrders={takingOrders}
            />
          ))
      )}

      <CartBar />
    </>
  );
}

function MenuSection({
  title,
  dishes,
  stall,
  takingOrders,
}: {
  title: string;
  dishes: Dish[];
  stall: StallDetail;
  takingOrders: boolean;
}) {
  const headingId = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.sectionTitle}>
        {title}
      </h2>
      <ul className={styles.dishes} aria-labelledby={headingId}>
        {dishes.map((dish) => (
          <li key={dish.id}>
            <DishRow dish={dish} stall={stall} takingOrders={takingOrders} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DishRow({
  dish,
  stall,
  takingOrders,
}: {
  dish: Dish;
  stall: StallDetail;
  takingOrders: boolean;
}) {
  const { cart, dispatch } = useCart();
  const quantity = quantityOf(cart, dish.id);
  const add = () => dispatch({ type: 'add', stallId: stall.id, dish });

  let action;
  if (!dish.isAvailable) {
    action = <span className={styles.soldOut}>Sold out</span>;
  } else if (!takingOrders) {
    action = null; // nothing to press while the stall is closed or paused
  } else if (quantity > 0) {
    // Once the dish is in the order, the + grows into a − 2 + stepper.
    action = (
      <div className={styles.stepper}>
        <button
          type="button"
          onClick={() => dispatch({ type: 'decrease', dishId: dish.id })}
          aria-label={quantity === 1 ? `Remove ${dish.name}` : `One less ${dish.name}`}
        >
          <span aria-hidden="true">−</span>
        </button>
        <span className={styles.stepperCount}>{quantity}</span>
        <button
          type="button"
          onClick={add}
          disabled={quantity >= MAX_QUANTITY}
          aria-label={`One more ${dish.name}`}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
    );
  } else {
    // Disabled only when the order already spans the most stalls allowed.
    action = (
      <AddButton label={`Add ${dish.name}`} onClick={add} disabled={!canAddFrom(cart, stall.id)} />
    );
  }

  return (
    <article className={styles.dish} data-available={dish.isAvailable} aria-label={dish.name}>
      <div className={styles.dishText}>
        <h3 className={styles.dishName}>{dish.name}</h3>
        {dish.description && <p className={styles.description}>{dish.description}</p>}
        <p className={styles.price}>{formatPrice(dish.priceCents)}</p>
      </div>
      {dish.imageUrl ? (
        // As in the design: the button sits on the picture's bottom-right corner.
        <div className={styles.photo}>
          {/* alt="": the dish name is right beside it, so the picture adds nothing to read out. */}
          <img src={dish.imageUrl} alt="" width={92} height={92} loading="lazy" />
          {action && (
            <div
              className={styles.photoAction}
              data-kind={!dish.isAvailable ? 'sold-out' : quantity > 0 ? 'stepper' : 'add'}
            >
              {action}
            </div>
          )}
        </div>
      ) : (
        action
      )}
    </article>
  );
}

function LoadingMenu() {
  return (
    <div aria-busy="true">
      <p role="status" className={styles.srOnly}>
        Loading menu…
      </p>
      <div className={styles.band} aria-hidden="true">
        <span className={styles.ring} />
        <span className={styles.backBone} />
        <span className={styles.bandBone} style={{ width: '70%', height: 30 }} />
        <span className={styles.bandBone} style={{ width: '45%', height: 16 }} />
      </div>
      <div className={styles.dishes} aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className={styles.dish}>
            <div className={styles.dishText}>
              <span className={styles.bone} style={{ width: '55%', height: 18 }} />
              <span className={styles.bone} style={{ width: '80%', height: 14 }} />
              <span className={styles.bone} style={{ width: 60, height: 18 }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
