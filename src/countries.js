// countries.js: what a merchant needs to pay your user, country by country.
// MIT licence, by P2P.me. Copy it into your app: https://docs.p2p.foundation/for-builders/cash-out-quickstart
// The payout details are the fields in this order, joined with "|".
// India (INR) and Indonesia (IDR) are left out: write to info@p2pkit.com before you go live there.

// "clean" tidies what people type: 0412-123.45.67 becomes 04121234567. It never drops a letter or a digit.
const noSeparators = (value) => value.replace(/[\s.()-]/g, "");
const text = { check: (value) => value !== "" };
const tidyName = (value) => value.normalize("NFC").replaceAll("’", "'"); // phones type a curly apostrophe
const name = { clean: tidyName, check: (value) => /^[a-zà-ÿ][a-zà-ÿ .'-]+$/i.test(value) };
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The last digits of these numbers are worked out from the others, so most typing mistakes show up.
const sum = (digits, weights) => weights.reduce((total, weight, i) => total + weight * digits[i], 0);
const sameDigit = (digits) => /^(\d)\1+$/.test(digits);
function isCpfOrCnpj(digits, first, second) {
  const digit = (weights) => (sum(digits, weights) % 11 < 2 ? 0 : 11 - (sum(digits, weights) % 11));
  return !sameDigit(digits) && digit(first) === Number(digits.at(-2)) && digit(second) === Number(digits.at(-1));
}
const isCpf = (digits) => isCpfOrCnpj(digits, [10, 9, 8, 7, 6, 5, 4, 3, 2], [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
const isCnpj = (digits) => isCpfOrCnpj(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
function isCbu(digits) {
  const digit = (part, weights) => (10 - (sum(part, weights) % 10)) % 10;
  const bank = digit(digits.slice(0, 7), [7, 1, 3, 9, 7, 1, 3]);
  const account = digit(digits.slice(8, 21), [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3]);
  return !sameDigit(digits) && bank === Number(digits[7]) && account === Number(digits[21]);
}

function cleanPix(value) {
  if (/^000201|@/.test(value) || /^[0-9a-f]{8}-/i.test(value)) return value; // a Pix code, an email or a random key
  return noSeparators(value).replace("/", "").replace(/^\+?55(\d{10,11})$/, "$1");
}
function isPix(value) {
  if (/^\d{11}$/.test(value)) return isCpf(value) || /^[1-9][1-9]9\d{8}$/.test(value); // or a mobile phone
  if (/^\d{14}$/.test(value)) return isCnpj(value);
  return /^(\d{10}|000201.+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(value) || email.test(value);
}

export const countries = {
  BRL: {
    name: "Brazil",
    symbol: "R$",
    fields: [{ label: "PIX key", example: "CPF, CNPJ, phone, email or random key", clean: cleanPix, check: isPix }],
  },
  ARS: {
    name: "Argentina",
    symbol: "$",
    fields: [
      {
        label: "CBU, CVU or alias",
        example: "juan.perez",
        clean: (value) => (/^[\d\s.-]+$/.test(value) ? noSeparators(value) : value),
        // Digits only? Then it's a CBU or CVU, and never a tax number or one with digits missing.
        check: (value) => (/^\d+$/.test(value) ? value.length === 22 && isCbu(value) : /^[a-z0-9._-]{6,20}$/i.test(value)),
      },
    ],
  },
  VEN: {
    name: "Venezuela",
    symbol: "Bs",
    fields: [
      {
        label: "Pago Móvil phone",
        example: "04121234567",
        clean: (value) => noSeparators(value).replace(/^(\+?58)?0?(4\d{9})$/, "0$2"),
        check: (value) => /^04\d{9}$/.test(value),
      },
      {
        label: "Cédula or RIF",
        example: "V12345678",
        clean: (value) => noSeparators(value).toUpperCase(),
        check: (value) => /^[VEJGRP]\d+$/.test(value),
      },
      { label: "Bank", example: "Banesco", ...text },
    ],
  },
  COP: {
    name: "Colombia",
    symbol: "$",
    fields: [
      {
        label: "Nequi, Daviplata or Bre-B key",
        example: "3001234567 or @alias",
        clean: (value) => (value.includes("@") ? value : noSeparators(value).replace(/^\+?57(3\d{9})$/, "$1")),
        check: (value) => /^(3\d{9}|[01]\d{5,9}|@\S+)$/.test(value) || email.test(value),
      },
    ],
  },
  PEN: {
    name: "Peru",
    symbol: "S/",
    fields: [
      {
        label: "Yape or Plin phone",
        example: "987654321",
        optional: true,
        clean: (value) => noSeparators(value).replace(/^\+?51(9\d{8})$/, "$1"),
        check: (value) => /^9\d{8}$/.test(value),
      },
      { label: "CCI", example: "20 digits", optional: true, clean: noSeparators, check: (value) => /^\d{20}$/.test(value) },
    ],
  },
  BOB: {
    name: "Bolivia",
    symbol: "Bs.",
    fields: [{ label: "Bank account number", example: "8 to 20 digits", clean: noSeparators, check: (value) => /^\d{8,20}$/.test(value) }],
  },
  ECU: {
    name: "Ecuador",
    symbol: "$",
    fields: [
      { label: "Bank", example: "Banco Pichincha", ...text },
      { label: "Account type", example: "Savings or Checking", ...text },
      { label: "Account number", example: "2100123456", clean: noSeparators, check: (value) => /^\d{4,20}$/.test(value) },
      { label: "Account holder", example: "Juan Pérez", ...name },
      { label: "Cédula or RUC", example: "1710034065", clean: noSeparators, check: (value) => /^\d{9,13}$/.test(value) },
    ],
  },
  NGN: {
    name: "Nigeria",
    symbol: "₦",
    fields: [
      { label: "Account number", example: "0123456789", clean: noSeparators, check: (value) => /^\d{10}$/.test(value) },
      { label: "Bank", example: "GTBank", ...text },
      {
        label: "Account holder",
        example: "Ada Obi",
        clean: (value) => tidyName(value).normalize("NFD").replace(/\p{M}/gu, ""), // Adé becomes Ade
        check: (value) => /^[a-z][a-z .'-]+$/i.test(value),
      },
    ],
  },
};

// Turns what the user typed into the payout details, or throws an error that says what to fix.
// Show the result to the user before they sign: the money goes exactly there.
export function payoutDetails(currency, values) {
  const { fields } = countries[currency];
  const details = fields.map(({ clean = (value) => value }, i) => clean((values[i] ?? "").trim().replaceAll("|", "")));
  if (details.every((value) => !value)) throw new Error("Add your payout details");
  fields.forEach(({ label, check, optional }, i) => {
    if (!details[i] && optional) return;
    if (!check(details[i])) throw new Error(`Check this field: ${label}`);
  });
  return details.join("|");
}
