export function generateNumericCode(length = 4): string {
  const digits: string[] = [];
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buf = new Uint32Array(length);
    crypto.getRandomValues(buf);
    for (let i = 0; i < length; i++) {
      digits.push(String(buf[i] % 10));
    }
  } else {
    for (let i = 0; i < length; i++) {
      digits.push(String(Math.floor(Math.random() * 10)));
    }
  }
  return digits.join("");
}

export function verifyNumericCode(input: string, expected: string): boolean {
  const cleanInput = input.trim();
  const cleanExpected = expected.trim();
  if (!cleanExpected || cleanInput.length !== cleanExpected.length) {
    return false;
  }
  return cleanInput === cleanExpected;
}
