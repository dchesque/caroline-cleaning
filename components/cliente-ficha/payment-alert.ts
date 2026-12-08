/**
 * Whether marking a `financeiro` row as paid sends the "payment received" alert to the owners: only when this
 * very write took the row from not-paid to paid (`rowsChanged`), and only for income. A paid cost is money
 * going out, and the finance screens do not alert for it either.
 */
export function alertsPaymentReceived(newStatus: string, rowsChanged: number, tipo: string | null | undefined): boolean {
  return newStatus === 'pago' && rowsChanged > 0 && tipo === 'receita'
}
