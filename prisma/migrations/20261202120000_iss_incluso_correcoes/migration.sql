-- ISS já dentro do preço da diária (em vez de somado por fora).
ALTER TABLE "RatePlan" ADD COLUMN "issIncluded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Reservation" ADD COLUMN "issIncluded" BOOLEAN NOT NULL DEFAULT false;

-- Garagem: dia do SISTEMA na entrada e na saída (carro que entra depois da
-- meia-noite e antes da auditoria pertence ao dia que ainda está aberto).
ALTER TABLE "Vehicle" ADD COLUMN "enteredDay" DATE, ADD COLUMN "exitedDay" DATE;

-- Restaurante: devolução de pagamento (valor negativo, sempre com motivo).
ALTER TABLE "PosPayment" ADD COLUMN "refundReason" TEXT;
ALTER TABLE "PosPayment" DROP CONSTRAINT "PosPayment_amount_check";
ALTER TABLE "PosPayment" ADD CONSTRAINT "PosPayment_amount_check"
  CHECK ("amountCents" > 0 OR ("amountCents" < 0 AND "refundReason" IS NOT NULL));

-- LGPD: a anonimização pode trocar SÓ o texto do lançamento (a placa do
-- carro aparece nele). Valores, datas e o resto continuam imutáveis.
CREATE OR REPLACE FUNCTION folio_entry_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Lançamentos da conta não podem ser apagados; faça um estorno.';
  END IF;
  IF current_setting('hotel.anonymize', true) = 'on'
     AND (to_jsonb(NEW) - 'description') = (to_jsonb(OLD) - 'description') THEN
    RETURN NEW;
  END IF;
  IF OLD."reversedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Lançamento já estornado.';
  END IF;
  IF (NEW."reservationId", NEW."kind", NEW."category", NEW."method", NEW."description", NEW."quantity",
      NEW."unitCents", NEW."amountCents", NEW."nightDate", NEW."reference", NEW."installments",
      NEW."isRefund", NEW."businessDate", NEW."createdById", NEW."createdAt", NEW."reversalOfId",
      NEW."cardBrand", NEW."auditRunId")
     IS DISTINCT FROM
     (OLD."reservationId", OLD."kind", OLD."category", OLD."method", OLD."description", OLD."quantity",
      OLD."unitCents", OLD."amountCents", OLD."nightDate", OLD."reference", OLD."installments",
      OLD."isRefund", OLD."businessDate", OLD."createdById", OLD."createdAt", OLD."reversalOfId",
      OLD."cardBrand", OLD."auditRunId") THEN
    RAISE EXCEPTION 'Lançamentos da conta não podem ser alterados; faça um estorno.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Dois carros do mesmo hóspede na mesma noite são duas cobranças legítimas:
-- a trava "uma por noite" vale para diária e ISS (a garagem sai junto da diária).
DROP INDEX "FolioEntry_one_per_night";
CREATE UNIQUE INDEX "FolioEntry_one_per_night"
  ON "FolioEntry" ("reservationId", "category", "nightDate")
  WHERE "nightDate" IS NOT NULL AND "reversalOfId" IS NULL AND "reversedAt" IS NULL AND "category" <> 'ESTACIONAMENTO';
