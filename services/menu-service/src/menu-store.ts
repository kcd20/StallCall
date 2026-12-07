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

export interface Dish {
  id: string;
  name: string;
  description: string;
  priceCents: number; // SGD, integer cents: 450 means S$4.50
  isAvailable: boolean;
  imageUrl: string | null;
}

export interface StallDetail extends StallSummary {
  dishes: Dish[];
}

// Everything the routes need from the database. Routes depend on this
// interface, so tests can pass an in-memory fake instead of Postgres.
export interface MenuStore {
  listStalls(): Promise<StallSummary[]>;
  // null when no stall has this id.
  getStall(id: string): Promise<StallDetail | null>;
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

const dishFields = {
  id: true,
  name: true,
  description: true,
  priceCents: true,
  isAvailable: true,
  imageUrl: true,
} as const;

export function createPrismaMenuStore(db: Db): MenuStore {
  return {
    listStalls: () =>
      db.stall.findMany({
        select: stallSummaryFields,
        orderBy: [{ hawkerCentre: 'asc' }, { stallNumber: 'asc' }],
      }),

    getStall: (id) =>
      db.stall.findUnique({
        where: { id },
        select: {
          ...stallSummaryFields,
          // Also fetch this stall's dishes, in the same query.
          dishes: { select: dishFields, orderBy: { name: 'asc' } },
        },
      }),
  };
}
