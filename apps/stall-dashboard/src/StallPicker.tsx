import { useQuery } from '@tanstack/react-query';
import { Button } from '@stallcall/ui';
import { useNavigate } from 'react-router';
import { fetchStalls, type Stall } from './api.ts';
import { Message } from './Message.tsx';
import { saveStallId } from './saved-stall.ts';
import styles from './StallPicker.module.css';

// "Which stall is this tablet for?" Shown on first use and from "Switch stall".
export function StallPicker() {
  const navigate = useNavigate();
  const stalls = useQuery({ queryKey: ['stalls'], queryFn: fetchStalls });

  function choose(stall: Stall) {
    saveStallId(stall.id);
    navigate(`/stalls/${stall.id}`);
  }

  if (stalls.isPending) {
    return (
      <p role="status" className={styles.loading}>
        Loading stalls…
      </p>
    );
  }

  if (stalls.isError) {
    return (
      <Message title="Couldn’t load stalls" alert>
        <p>Check the connection and try again.</p>
        <Button variant="secondary" onClick={() => stalls.refetch()} disabled={stalls.isFetching}>
          {stalls.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  return (
    <section className={styles.picker} aria-labelledby="picker-title">
      <header className={styles.band}>
        <span className={styles.ring} aria-hidden="true" />
        <h1 id="picker-title">Which stall is this tablet for?</h1>
        <p>This tablet will remember it. You can switch later.</p>
      </header>

      {stalls.data.length === 0 ? (
        <p className={styles.hint}>No stalls yet. Add one in menu-service first.</p>
      ) : (
        <ul className={styles.list}>
          {stalls.data.map((stall) => (
            <li key={stall.id}>
              <button type="button" className={styles.stall} onClick={() => choose(stall)}>
                <span className={styles.name}>{stall.name}</span>
                <span className={styles.meta}>
                  {stall.stallNumber} · {stall.hawkerCentre}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
