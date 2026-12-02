-- CreateEnum
CREATE TYPE "CashMovementKind" AS ENUM ('ENTRADA', 'SAIDA');

-- AlterTable
ALTER TABLE "FolioEntry" ADD COLUMN     "cashShiftId" UUID;

-- AlterTable
ALTER TABLE "InvoicePayment" ADD COLUMN     "cashShiftId" UUID;

-- AlterTable
ALTER TABLE "PendingPayment" ADD COLUMN     "cashShiftId" UUID;

-- AlterTable
ALTER TABLE "PosPayment" ADD COLUMN     "cashShiftId" UUID;

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "groupId" UUID;

-- CreateTable
CREATE TABLE "CashShift" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "openingCents" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedDay" DATE NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedDay" DATE,
    "closedById" UUID,
    "countedCents" INTEGER,
    "expectedCents" INTEGER,
    "note" TEXT,

    CONSTRAINT "CashShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashMovement" (
    "id" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "kind" "CashMovementKind" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationGroup" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationGroup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashShift_number_key" ON "CashShift"("number");

-- CreateIndex
CREATE INDEX "CashShift_userId_openedAt_idx" ON "CashShift"("userId", "openedAt");

-- CreateIndex
CREATE INDEX "CashShift_closedDay_idx" ON "CashShift"("closedDay");

-- CreateIndex
CREATE INDEX "CashMovement_shiftId_idx" ON "CashMovement"("shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "ReservationGroup_number_key" ON "ReservationGroup"("number");

-- CreateIndex
CREATE INDEX "FolioEntry_cashShiftId_idx" ON "FolioEntry"("cashShiftId");

-- CreateIndex
CREATE INDEX "InvoicePayment_cashShiftId_idx" ON "InvoicePayment"("cashShiftId");

-- CreateIndex
CREATE INDEX "PendingPayment_cashShiftId_idx" ON "PendingPayment"("cashShiftId");

-- CreateIndex
CREATE INDEX "PosPayment_cashShiftId_idx" ON "PosPayment"("cashShiftId");

-- CreateIndex
CREATE INDEX "Reservation_groupId_idx" ON "Reservation"("groupId");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ReservationGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FolioEntry" ADD CONSTRAINT "FolioEntry_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingPayment" ADD CONSTRAINT "PendingPayment_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Um caixa aberto por pessoa.
CREATE UNIQUE INDEX "CashShift_one_open" ON "CashShift"("userId") WHERE "closedAt" IS NULL;
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_values_check" CHECK (
  "openingCents" >= 0 AND ("countedCents" IS NULL OR "countedCents" >= 0)
  AND (("closedAt" IS NULL) = ("countedCents" IS NULL)) AND (("closedAt" IS NULL) = ("expectedCents" IS NULL))
);
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_amount_check" CHECK ("amountCents" > 0);

-- Todo recebimento entra no caixa aberto de quem registrou. FOR SHARE: se o
-- caixa está sendo fechado agora, espera e então já o encontra fechado.
CREATE FUNCTION set_cash_shift() RETURNS trigger AS $$
BEGIN
  IF NEW."method" IS NOT NULL AND NEW."createdById" IS NOT NULL THEN
    SELECT id INTO NEW."cashShiftId" FROM "CashShift" WHERE "userId" = NEW."createdById" AND "closedAt" IS NULL FOR SHARE;
  ELSE
    NEW."cashShiftId" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "FolioEntry_cash" BEFORE INSERT ON "FolioEntry" FOR EACH ROW EXECUTE FUNCTION set_cash_shift();
CREATE TRIGGER "PosPayment_cash" BEFORE INSERT ON "PosPayment" FOR EACH ROW EXECUTE FUNCTION set_cash_shift();
CREATE TRIGGER "PendingPayment_cash" BEFORE INSERT ON "PendingPayment" FOR EACH ROW EXECUTE FUNCTION set_cash_shift();
CREATE TRIGGER "InvoicePayment_cash" BEFORE INSERT ON "InvoicePayment" FOR EACH ROW EXECUTE FUNCTION set_cash_shift();

-- Caixa fechado não muda mais.
CREATE FUNCTION cash_shift_closed() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Caixa fechado não pode ser alterado.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CashShift_closed" BEFORE UPDATE OR DELETE ON "CashShift" FOR EACH ROW WHEN (OLD."closedAt" IS NOT NULL) EXECUTE FUNCTION cash_shift_closed();
CREATE TRIGGER "CashMovement_fixed" BEFORE UPDATE OR DELETE ON "CashMovement" FOR EACH ROW EXECUTE FUNCTION cash_shift_closed();
