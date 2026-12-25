// countries.js: what a merchant needs to pay your user, country by country.
// The payout details are the fields in this order, joined with "|".
// India (INR) and Indonesia (IDR) are left out: write to info@p2pkit.com before you go live there.

const text = /^\S.*$/;

export const countries = {
  BRL: {
    name: "Brazil",
    symbol: "R$",
    fields: [{ label: "PIX key", example: "CPF, CNPJ, phone, email or random key", check: /^(\d{10,11}|\d{14}|[^\s@]+@[^\s@]+\.[^\s@]+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|000201.+)$/i }],
  },
  ARS: {
    name: "Argentina",
    symbol: "$",
    fields: [{ label: "CBU, CVU or alias", example: "juan.perez", check: /^(\d{22}|[a-z0-9.\-_]{6,20})$/i }],
  },
  VEN: {
    name: "Venezuela",
    symbol: "Bs",
    fields: [
      { label: "Pago Móvil phone", example: "04121234567", check: /^04\d{9}$/ },
      { label: "Cédula or RIF", example: "V12345678", check: /^[VEJGRP]\d+$/ },
      { label: "Bank", example: "Banesco", check: text },
    ],
  },
  COP: {
    name: "Colombia",
    symbol: "$",
    fields: [{ label: "Nequi, Daviplata or Bre-B key", example: "3001234567 or @alias", check: /^(3\d{9}|[01]\d{5,9}|@\S+|[^\s@]+@[^\s@]+\.[^\s@]+)$/ }],
  },
  PEN: {
    name: "Peru",
    symbol: "S/",
    fields: [
      { label: "Yape or Plin phone", example: "987654321", check: /^9\d{8}$/, optional: true },
      { label: "CCI", example: "20 digits", check: /^\d{20}$/, optional: true },
    ],
  },
  BOB: {
    name: "Bolivia",
    symbol: "Bs.",
    fields: [{ label: "Bank account number", example: "8 to 20 digits", check: /^\d{8,20}$/ }],
  },
  ECU: {
    name: "Ecuador",
    symbol: "$",
    fields: [
      { label: "Bank", example: "Banco Pichincha", check: text },
      { label: "Account type", example: "Savings or Checking", check: text },
      { label: "Account number", example: "2100123456", check: /^\d{4,20}$/ },
      { label: "Account holder", example: "Juan Pérez", check: text },
      { label: "Cédula or RUC", example: "1710034065", check: /^\d{9,13}$/ },
    ],
  },
  NGN: {
    name: "Nigeria",
    symbol: "₦",
    fields: [
      { label: "Account number", example: "0123456789", check: /^\d{10}$/ },
      { label: "Bank", example: "GTBank", check: text },
      { label: "Account holder", example: "Ada Obi", check: text },
    ],
  },
};

// Turns what the user typed into the payout details, or throws an error that says what to fix.
export function payoutDetails(currency, values) {
  const { fields } = countries[currency];
  const typed = fields.map((_, i) => (values[i] ?? "").trim().replaceAll("|", ""));
  if (typed.every((value) => !value)) throw new Error("Add your payout details");
  fields.forEach(({ label, check, optional }, i) => {
    if (!typed[i] && optional) return;
    if (!check.test(typed[i])) throw new Error(`Check this field: ${label}`);
  });
  return typed.join("|");
}
