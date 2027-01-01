-- Supabase offers every table in this schema through a public web API. With row
-- level security on and no policies, that API can read and change nothing. The
-- app is not affected: it connects as the tables' owner.
ALTER TABLE "Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Shop" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateSnapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Ring" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RingVariant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Diamond" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
