const ACCOUNT_CODES = Object.freeze({ merchantBankCash: "merchant_bank_cash", merchantCollectionClearing: "merchant_collection_clearing" });
export function buildMerchantCollectionJournal({ transactionId, merchantId, amountMinor, currency = "INR", evidenceType, evidenceReferenceHash }) {
  if (typeof transactionId !== "string" || !transactionId.trim()) throw new TypeError("transactionId is required");
  if (typeof merchantId !== "string" || !merchantId.trim()) throw new TypeError("merchantId is required");
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) throw new TypeError("amountMinor must be a positive integer");
  const normalizedCurrency = String(currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalizedCurrency)) throw new TypeError("currency must be a three-letter code");
  if (typeof evidenceType !== "string" || !evidenceType.trim()) throw new TypeError("evidenceType is required");
  if (typeof evidenceReferenceHash !== "string" || !/^[a-f0-9]{64}$/i.test(evidenceReferenceHash)) throw new TypeError("A SHA-256 evidence hash is required");
  return Object.freeze({
    transactionId, merchantId, amountMinor, currency: normalizedCurrency,
    source: "merchant_direct_collection", evidenceType, evidenceReferenceHash: evidenceReferenceHash.toLowerCase(),
    entries: Object.freeze([
      Object.freeze({ accountCode: ACCOUNT_CODES.merchantBankCash, side: "debit", amountMinor }),
      Object.freeze({ accountCode: ACCOUNT_CODES.merchantCollectionClearing, side: "credit", amountMinor })
    ])
  });
}
export function isBalancedJournal(entries) {
  if (!Array.isArray(entries) || entries.length < 2) return false;
  let debit = 0, credit = 0;
  for (const entry of entries) {
    if (!Number.isSafeInteger(Number(entry.amount_minor ?? entry.amountMinor)) || Number(entry.amount_minor ?? entry.amountMinor) < 1) return false;
    const amount = Number(entry.amount_minor ?? entry.amountMinor);
    if (entry.side === "debit") debit += amount;
    else if (entry.side === "credit") credit += amount;
    else return false;
  }
  return Number.isSafeInteger(debit) && debit === credit;
}
