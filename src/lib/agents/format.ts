// Formato de importes para textos generados (historial) y la UI: centimos enteros -> "25,00 €".
const euros = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

export const formatEuros = (cents: number) => euros.format(cents / 100);
