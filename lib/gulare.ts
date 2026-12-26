export function isGulare(name?: string) {
  return /^(?:sirup)?(?:gulare|gulaaren)(?:gulare|gulaaren)?(?:g|gr|gram|kg|ml|liter|l)?$/.test((name || "").toLowerCase().replace(/[^a-z]/g, ""));
}
