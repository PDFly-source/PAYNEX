export function validateMerchantUpiId(value) {
  const upiId = String(value || "").trim();
  if (!/^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/.test(upiId)) {
    throw new Error("Enter a valid UPI ID (VPA), for example name@bank");
  }
  return upiId;
}
