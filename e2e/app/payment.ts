export function payWithoutCard(): void {
  throw new TypeError("The card is missing");
}
