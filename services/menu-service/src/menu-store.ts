import type { Db } from './db.js';

// The shape the API returns. Defined here, not taken from Prisma, so adding a
// database column never changes the API by accident.
export interface StallSummary {
  id: string;
  name: string;
  stallNumber: string;
  hawkerCentre: string;
  cuisine: string;
  isOpen: boolean;
  avgPrepMinutes: number;
}

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
export interface MenuStore {
  listStalls(): Promise<StallSummary[]>;
}

const stallSummaryFields = {
  id: true,
  name: true,
  stallNumber: true,
  hawkerCentre: true,
  cuisine: true,
  isOpen: true,
  avgPrepMinutes: true,
} as const;

export function createPrismaMenuStore(db: Db): MenuStore {
  return {
    listStalls: () =>
      db.stall.findMany({
        select: stallSummaryFields,
        orderBy: [{ hawkerCentre: 'asc' }, { stallNumber: 'asc' }],
      }),
  };
}
