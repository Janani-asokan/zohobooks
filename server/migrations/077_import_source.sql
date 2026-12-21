-- Where an invoice came from. "import" is a bill the shop made in the software they used before and brought
-- across: it keeps its own number and date, moves no stock, and takes nothing out of the live number series,
-- so it has to be told apart from a bill written here. See server/src/services/importInvoices.ts.
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_source_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_source_check CHECK (source IN ('app', 'pos', 'recurring', 'import'));
