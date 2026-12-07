import { useQuery } from '@tanstack/react-query';
import { AddButton, Button, WaitBadge } from '@stallcall/ui';
import { Link, useParams } from 'react-router';
import { BackLink } from './BackLink.tsx';
import { ApiError, fetchStall, type Dish, type StallDetail } from './api.ts';
import { itemCount, MAX_QUANTITY, quantityOf, totalCents } from './cart/cart.ts';
import { useCart } from './cart/useCart.ts';
import { Message } from './Message.tsx';
import { formatPrice } from './money.ts';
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
  return (
    <>
      <header className={styles.header}>
        <BackLink to="/" label="Back to stalls" />
        <h1 className={styles.name}>{stall.name}</h1>
        <p className={styles.meta}>
          {stall.stallNumber} · {stall.cuisine}
        </p>
        <div className={styles.status}>
          {stall.isOpen ? (
            <WaitBadge minutes={stall.avgPrepMinutes} />
          ) : (
            <span className={styles.closed}>Closed now</span>
          )}
        </div>
        {!stall.isOpen && (
          <p className={styles.closedNote}>You can look at the menu, but can’t order right now.</p>
        )}
      </header>

      {stall.dishes.length === 0 ? (
        <p className={styles.empty}>No dishes on the menu yet.</p>
      ) : (
        <ul className={styles.dishes} aria-label="Menu">
          {stall.dishes.map((dish) => (
            <li key={dish.id}>
              <DishRow dish={dish} stall={stall} />
            </li>
          ))}
        </ul>
      )}

      <CartBar stallId={stall.id} />
    </>
  );
}

function DishRow({ dish, stall }: { dish: Dish; stall: StallDetail }) {
  const { cart, dispatch } = useCart();
  const quantity = cart.stallId === stall.id ? quantityOf(cart, dish.id) : 0;
  const add = () => dispatch({ type: 'add', stallId: stall.id, dish });

  let action;
  if (!dish.isAvailable) {
    action = <span className={styles.soldOut}>Sold out</span>;
  } else if (!stall.isOpen) {
    action = null; // nothing to press while the stall is closed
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
    action = <AddButton label={`Add ${dish.name}`} onClick={add} />;
  }

  return (
    <article className={styles.dish} data-available={dish.isAvailable} aria-label={dish.name}>
      <div className={styles.dishText}>
        <h2 className={styles.dishName}>{dish.name}</h2>
        {dish.description && <p className={styles.description}>{dish.description}</p>}
        <p className={styles.price}>{formatPrice(dish.priceCents)}</p>
      </div>
      {action}
    </article>
  );
}

// Shows what's in the cart for this stall and opens the order screen.
// Changes are announced politely to screen readers.
function CartBar({ stallId }: { stallId: string }) {
  const { cart } = useCart();
  const count = cart.stallId === stallId ? itemCount(cart) : 0;
  const items = count === 1 ? '1 item' : `${count} items`;
  const total = formatPrice(totalCents(cart));

  return (
    <div className={styles.cartBarSlot} aria-live="polite">
      {count > 0 && (
        <Link to="/order" className={styles.cartBar} aria-label={`View order, ${items}, ${total}`}>
          <span className={styles.cartCount} aria-hidden="true">
            {count}
          </span>
          <span className={styles.cartLabel}>View order</span>
          <span className={styles.cartTotal}>{total}</span>
        </Link>
      )}
    </div>
  );
}

function LoadingMenu() {
  return (
    <div aria-busy="true">
      <p role="status" className={styles.srOnly}>
        Loading menu…
      </p>
      <div className={styles.header} aria-hidden="true">
        <span className={styles.bone} style={{ width: 44, height: 44 }} />
        <span className={styles.bone} style={{ width: '70%', height: 30 }} />
        <span className={styles.bone} style={{ width: '45%', height: 16 }} />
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
