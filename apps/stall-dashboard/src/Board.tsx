import { useQuery } from '@tanstack/react-query';
import { Button } from '@stallcall/ui';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, fetchStall } from './api.ts';
import { Message } from './Message.tsx';
import { forgetStallId } from './saved-stall.ts';
import styles from './Board.module.css';

// One stall's live orders board, at /stalls/:stallId (screen T1 of the design).
export function Board() {
  const { stallId = '' } = useParams();
  const stall = useQuery({ queryKey: ['stall', stallId], queryFn: () => fetchStall(stallId) });
  const errorStatus = stall.error instanceof ApiError ? stall.error.status : null;
  const notFound = errorStatus === 400 || errorStatus === 404;

  // The remembered stall no longer exists (e.g. the menu was re-seeded):
  // forget it, so the tablet asks again instead of landing here each time.
  useEffect(() => {
    if (notFound) forgetStallId();
  }, [notFound]);

  if (stall.isPending) {
    return (
      <p role="status" className={styles.loading}>
        Loading…
      </p>
    );
  }

  if (stall.isError) {
    if (notFound) {
      return (
        <Message title="Stall not found">
          <p>It may have been removed. Choose this tablet’s stall again.</p>
          <Link to="/choose" className={styles.switch}>
            Choose stall
          </Link>
        </Message>
      );
    }
    return (
      <Message title="Couldn’t load the stall" alert>
        <p>Check the connection and try again.</p>
        <Button variant="secondary" onClick={() => stall.refetch()} disabled={stall.isFetching}>
          {stall.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  return (
    <>
      <header className={styles.header}>
        <div>
          <h1>{stall.data.name}</h1>
          <p>
            {stall.data.stallNumber} · {stall.data.hawkerCentre}
          </p>
        </div>
        <Link to="/choose" className={styles.switch}>
          Switch stall
        </Link>
      </header>

      {/* TODO(next commit): the New / Preparing / Ready columns. */}
      <p className={styles.placeholder}>Orders will show here.</p>
    </>
  );
}
