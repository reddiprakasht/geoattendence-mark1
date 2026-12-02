export function getConsumedQuantityItems(workOrder) {
  const totalsByType = new Map();
  let legacyBillQuantity = 0;
  workOrder.bills.forEach((bill) => {
    if (bill.approvalStatus &&
        String(bill.approvalStatus).trim().toLowerCase() !== 'approved') return;
    if (Array.isArray(bill.lineItems) && bill.lineItems.length) {
      bill.lineItems.forEach((item) => {
        totalsByType.set(item.uom, (totalsByType.get(item.uom) || 0) + item.quantity);
      });
      return;
    }
    if (Array.isArray(bill.quantityItems) && bill.quantityItems.length) {
      bill.quantityItems.forEach((item) => {
        totalsByType.set(
          item.quantityType,
          (totalsByType.get(item.quantityType) || 0) + item.quantity,
        );
      });
      return;
    }
    const quantity = Number(bill.quantity);
    if (Number.isFinite(quantity) && quantity > 0) legacyBillQuantity += quantity;
  });

  const detailedQuantity = [...totalsByType.values()].reduce((total, quantity) => total + quantity, 0);
  const serverConsumedQuantity = Number(workOrder.consumedQuantity);
  const fallbackQuantity = Number.isFinite(serverConsumedQuantity)
    ? Math.max(0, serverConsumedQuantity - detailedQuantity)
    : legacyBillQuantity;
  if (fallbackQuantity > 1e-9) {
    const quantityTypes = new Set([
      ...(workOrder.quantityItems || []).map((item) => item.quantityType).filter(Boolean),
      ...(workOrder.lineItems || []).map((item) => item.uom).filter(Boolean),
    ]);
    const quantityType = quantityTypes.size === 1 ? [...quantityTypes][0] : 'Quantity';
    totalsByType.set(
      quantityType,
      (totalsByType.get(quantityType) || 0) + fallbackQuantity,
    );
  }

  return [...totalsByType.entries()].map(([quantityType, quantity]) => ({
    quantityType,
    quantity,
  }));
}
