-- Hand-written: Prisma's schema language can't describe a standalone sequence.
-- Hands out 1, 2, 3, ... for order numbers (A001, A002, ...). nextval() is
-- safe under concurrency: two orders placed at the same moment never get the
-- same value.
CREATE SEQUENCE "order_number_seq";
