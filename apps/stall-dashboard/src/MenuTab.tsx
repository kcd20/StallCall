import { useMutation, useQueryClient } from '@tanstack/react-query';
import { setDishAvailable, type Dish, type StallDetail } from './api.ts';
import { formatPrice } from './money.ts';
import { useStall } from './stall-context.ts';
import styles from './MenuTab.module.css';

// The Menu tab (screen T2 of the design): mark dishes sold out or back on.
// Prices are shown but not editable here: changing what customers pay needs
// the admin key, which the tablet doesn't have.
export function MenuTab() {
  const { stall } = useStall();
  const soldOut = stall.dishes.filter((dish) => !dish.isAvailable).length;

  return (
    <section aria-labelledby="menu-title">
      <header className={styles.header}>
        <h2 id="menu-title">Menu</h2>
        <p>
          {stall.dishes.length} {stall.dishes.length === 1 ? 'dish' : 'dishes'} · {soldOut} sold out
        </p>
        <p className={styles.note}>Prices are set by the hawker centre’s admin.</p>
      </header>

      {stall.dishes.length === 0 ? (
        <p className={styles.empty}>No dishes on the menu yet.</p>
      ) : (
        <ul className={styles.dishes}>
          {stall.dishes.map((dish) => (
            <li key={dish.id}>
              <DishCard dish={dish} stallId={stall.id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DishCard({ dish, stallId }: { dish: Dish; stallId: string }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (isAvailable: boolean) => setDishAvailable(dish.id, isAvailable),
    // Show the server's answer at once, without refetching the whole stall.
    onSuccess: (updated) =>
      queryClient.setQueryData<StallDetail>(['stall', stallId], (stall) =>
        stall
          ? {
              ...stall,
              dishes: stall.dishes.map((d) =>
                d.id === updated.id ? { ...d, isAvailable: updated.isAvailable } : d,
              ),
            }
          : stall,
      ),
  });

  return (
    <article className={styles.dish} data-available={dish.isAvailable} aria-label={dish.name}>
      {dish.imageUrl ? (
        // alt="": the dish's name is right beside it.
        <img className={styles.photo} src={dish.imageUrl} alt="" loading="lazy" />
      ) : (
        <span className={styles.photo} aria-hidden="true" />
      )}
      <div className={styles.text}>
        <h3>{dish.name}</h3>
        <p className={styles.price}>{formatPrice(dish.priceCents)}</p>
        {toggle.isError && (
          <p className={styles.error} role="alert">
            Couldn’t save. Try again.
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={dish.isAvailable}
        aria-label={`${dish.name} available`}
        className={styles.toggle}
        disabled={toggle.isPending}
        onClick={() => toggle.mutate(!dish.isAvailable)}
      >
        <span className={styles.track} aria-hidden="true">
          <span className={styles.knob} />
        </span>
        <span aria-hidden="true">{dish.isAvailable ? 'Available' : 'Sold out'}</span>
      </button>
    </article>
  );
}
