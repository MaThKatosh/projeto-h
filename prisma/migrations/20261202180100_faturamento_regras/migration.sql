-- FATURADO (parte da conta que a empresa paga): sem categoria e sem forma de pagamento.
ALTER TABLE "FolioEntry" DROP CONSTRAINT "FolioEntry_kind_check";
ALTER TABLE "FolioEntry" ADD CONSTRAINT "FolioEntry_kind_check" CHECK (
  (kind = 'COBRANCA' AND category IS NOT NULL AND method IS NULL)
  OR (kind = 'PAGAMENTO' AND method IS NOT NULL AND category IS NULL)
  OR (kind IN ('PENDENTE', 'FATURADO') AND method IS NULL AND category IS NULL)
);

ALTER TABLE "CompanyBill" ADD CONSTRAINT "CompanyBill_amount_check" CHECK ("amountCents" > 0);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_amount_check" CHECK ("amountCents" > 0);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_due_check" CHECK ("dueDate" >= "issueDate");
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_amount_check" CHECK (
  ("amountCents" > 0 AND "reversalOfId" IS NULL) OR ("amountCents" < 0 AND "reversalOfId" IS NOT NULL AND "reverseReason" IS NOT NULL)
);
ALTER TABLE "Company" ADD CONSTRAINT "Company_term_check" CHECK ("termDays" BETWEEN 0 AND 365 AND "creditLimitCents" >= 0);
