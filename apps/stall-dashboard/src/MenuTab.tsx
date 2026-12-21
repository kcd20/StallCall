import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useId, useState } from 'react';
import { MAX_FEATURED_DISHES } from '@stallcall/shared/menu-limits';
import {
  moveDish,
  setDishAvailable,
  setDishFeatured,
  setStallPhoto,
  type Dish,
  type StallDetail,
} from './api.ts';
import { formatPrice } from './money.ts';
import { useStall } from './stall-context.ts';
import styles from './MenuTab.module.css';

// The Menu tab (screen T2 of the design): mark dishes sold out or back on,
// arrange the menu, pick the dishes customers see first, and the stall's photo.
// Laid out as customers see the menu: the stall's picks, then everything else.
// Prices are shown but not editable here: changing what customers pay needs
// the admin key, which the tablet doesn't have.
// The dish whose last save failed, so "Couldn't save" shows on that card
// only: one tablet, one person, one thing just tapped. Any new save clears it.
const SaveStatus = createContext<{
  failedDishId: string | null;
  setFailedDishId: (dishId: string | null) => void;
}>({ failedDishId: null, setFailedDishId: () => {} });

export function MenuTab() {
  const { stall } = useStall();
  const [failedDishId, setFailedDishId] = useState<string | null>(null);
  const soldOut = stall.dishes.filter((dish) => !dish.isAvailable).length;
  // Two lists, as customers see them: the stall's picks, then the rest.
  const picks = stall.dishes.filter((dish) => dish.isFeatured);
  const rest = stall.dishes.filter((dish) => !dish.isFeatured);
  const photoDish = stall.dishes.find((dish) => dish.id === stall.photoDishId);
  const canFeature = picks.length < MAX_FEATURED_DISHES;

  return (
    <SaveStatus.Provider value={{ failedDishId, setFailedDishId }}>
      <section aria-labelledby="menu-title">
        <header className={styles.header}>
          <h2 id="menu-title">Menu</h2>
          <p>
            {stall.dishes.length} {stall.dishes.length === 1 ? 'dish' : 'dishes'} · {soldOut} sold
            out
          </p>
          <p className={styles.note}>
            {photoDish
              ? `Stall photo: ${photoDish.name}. Customers see it on the list of stalls.`
              : 'No stall photo picked: customers see your first featured dish’s photo.'}
          </p>
          <p className={styles.note}>
            Customers see your dishes in this order: move one with ↑ and ↓.
          </p>
          <p className={styles.note}>Prices are set by the hawker centre’s admin.</p>
        </header>

        {stall.dishes.length === 0 ? (
          <p className={styles.empty}>No dishes on the menu yet.</p>
        ) : (
          <>
            <DishList
              title="Stall’s picks"
              count={`${picks.length} of ${MAX_FEATURED_DISHES}`}
              note={
                picks.length >= MAX_FEATURED_DISHES
                  ? 'Customers see these first. Unstar one to pick another.'
                  : 'Customers see these first.'
              }
              empty="No picks yet: tap ☆ Feature on a dish to show it here."
              dishes={picks}
              stall={stall}
              canFeature
            />
            {rest.length > 0 && (
              <DishList
                title="Everything else"
                dishes={rest}
                stall={stall}
                canFeature={canFeature}
              />
            )}
          </>
        )}
      </section>
    </SaveStatus.Provider>
  );
}

function DishList({
  title,
  count,
  note,
  empty,
  dishes,
  stall,
  canFeature,
}: {
  title: string;
  count?: string;
  note?: string;
  empty?: string;
  dishes: Dish[];
  stall: StallDetail;
  canFeature: boolean; // room for another pick
}) {
  const headingId = useId();
  return (
    <section className={styles.list} aria-labelledby={headingId}>
      <header className={styles.listHeader}>
        <h3 id={headingId}>
          {count && (
            <span className={styles.star} aria-hidden="true">
              ★{' '}
            </span>
          )}
          {title}
        </h3>
        {count && <p className={styles.count}>{count}</p>}
        {note && <p className={styles.note}>{note}</p>}
      </header>
      {dishes.length === 0 ? (
        <p className={styles.emptyList}>{empty}</p>
      ) : (
        <ul className={styles.dishes} aria-labelledby={headingId}>
          {dishes.map((dish, index) => (
            <li key={dish.id}>
              <DishCard
                dish={dish}
                stallId={stall.id}
                place={index + 1}
                last={index === dishes.length - 1}
                isStallPhoto={dish.id === stall.photoDishId}
                canFeature={dish.isFeatured || canFeature}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DishCard({
  dish,
  stallId,
  place,
  last,
  isStallPhoto,
  canFeature,
}: {
  dish: Dish;
  stallId: string;
  place: number; // 1 for the first dish on the menu
  last: boolean;
  isStallPhoto: boolean;
  canFeature: boolean;
}) {
  const queryClient = useQueryClient();
  const { failedDishId, setFailedDishId } = useContext(SaveStatus);
  // Every change: clear the last failure first; on failure, mark this card
  // and show what the server has now.
  const status = {
    onMutate: () => setFailedDishId(null),
    onError: () => {
      setFailedDishId(dish.id);
      return queryClient.invalidateQueries({ queryKey: ['stall', stallId] });
    },
  };
  // Show the server's answer at once, without refetching the whole stall.
  const showSaved = (updated: Dish) =>
    queryClient.setQueryData<StallDetail>(['stall', stallId], (stall) =>
      stall
        ? {
            ...stall,
            dishes: stall.dishes.map((d) =>
              d.id === updated.id
                ? { ...d, isAvailable: updated.isAvailable, isFeatured: updated.isFeatured }
                : d,
            ),
          }
        : stall,
    );
  const toggle = useMutation({
    mutationFn: (isAvailable: boolean) => setDishAvailable(dish.id, isAvailable),
    onSuccess: showSaved,
    ...status,
  });
  const feature = useMutation({
    mutationFn: (isFeatured: boolean) => setDishFeatured(dish.id, isFeatured),
    onSuccess: showSaved,
    // 409: another tablet featured one meanwhile; the refetch shows the 3.
    ...status,
  });
  const move = useMutation({
    // Shared by every card, so one move finishes before the next starts.
    mutationKey: ['move-dish', stallId],
    mutationFn: (direction: 'up' | 'down') => moveDish(dish.id, direction),
    onSuccess: (stall) => queryClient.setQueryData(['stall', stallId], stall),
    ...status,
  });
  const moving = useIsMutating({ mutationKey: ['move-dish', stallId] }) > 0;
  const photo = useMutation({
    // Shared by every card: one stall photo, so one change at a time.
    mutationKey: ['stall-photo', stallId],
    mutationFn: (dishId: string | null) => setStallPhoto(stallId, dishId),
    onSuccess: (updated) =>
      queryClient.setQueryData<StallDetail>(['stall', stallId], (stall) =>
        stall ? { ...stall, photoDishId: updated.photoDishId } : stall,
      ),
    ...status,
  });
  const choosingPhoto = useIsMutating({ mutationKey: ['stall-photo', stallId] }) > 0;
  const failed = failedDishId === dish.id;

  return (
    <article className={styles.dish} data-available={dish.isAvailable} aria-label={dish.name}>
      <div className={styles.order}>
        <button
          type="button"
          aria-label={`Move ${dish.name} up`}
          disabled={moving || place === 1}
          onClick={() => move.mutate('up')}
        >
          <span aria-hidden="true">↑</span>
        </button>
        <span className={styles.place}>{place}</span>
        <button
          type="button"
          aria-label={`Move ${dish.name} down`}
          disabled={moving || last}
          onClick={() => move.mutate('down')}
        >
          <span aria-hidden="true">↓</span>
        </button>
      </div>
      {dish.imageUrl ? (
        // alt="": the dish's name is right beside it.
        <img
          className={styles.photo}
          data-stall-photo={isStallPhoto}
          src={dish.imageUrl}
          alt=""
          loading="lazy"
        />
      ) : (
        <span className={styles.photo} aria-hidden="true" />
      )}
      <div className={styles.text}>
        <h4>{dish.name}</h4>
        <p className={styles.price}>{formatPrice(dish.priceCents)}</p>
        <div className={styles.chips}>
          <button
            type="button"
            aria-pressed={dish.isFeatured}
            aria-label={`Feature ${dish.name}`}
            className={styles.feature}
            disabled={feature.isPending || !canFeature}
            onClick={() => feature.mutate(!dish.isFeatured)}
          >
            <span aria-hidden="true">{dish.isFeatured ? '★ Featured' : '☆ Feature'}</span>
          </button>
          {/* Only a dish with a photo can lend it to the stall. */}
          {dish.imageUrl && (
            <button
              type="button"
              aria-pressed={isStallPhoto}
              aria-label={`Use ${dish.name} as the stall photo`}
              className={styles.stallPhoto}
              disabled={choosingPhoto}
              onClick={() => photo.mutate(isStallPhoto ? null : dish.id)}
            >
              <span aria-hidden="true">
                {isStallPhoto ? '✓ Stall photo' : 'Use as stall photo'}
              </span>
            </button>
          )}
        </div>
        {failed && (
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
