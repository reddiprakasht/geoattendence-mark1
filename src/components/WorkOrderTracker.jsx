import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  deleteMonthlyBill,
  deleteWorkOrder,
  getStoredDocument,
  listWorkOrders,
  saveMonthlyBill,
  saveWorkOrder,
  setWorkOrderStatus,
} from '../utils/sheetsApi.js';
import { getLocalDateKey } from '../utils/storage.js';
import { getConsumedQuantityItems } from '../utils/workOrderQuantities.js';
import { formatDocumentDate } from '../utils/documentData.js';

const DOCUMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const WORK_ORDER_CATEGORIES = ['Manpower', 'Online Steam Leakage', 'ERP Work Order'];
const MANPOWER_QUANTITY_TYPES = ['Fitter', 'Kalasi'];
const STEAM_LINE_QUANTITY_TYPES = ['2 Inch', '4 Inch', '6 Inch', '8 Inch', '10 Inch'];
const WORK_ORDER_PLANTS = [
  { value: 'power-plant', label: 'POWER PLANT' },
  { value: 'brine-plant', label: 'BRINE PLANT' },
  { value: 'hcl-plant', label: 'HCL PLANT' },
  { value: 'cell-house', label: 'CELL HOUSE' },
  { value: 'fatty-acid', label: 'FATTY ACID' },
  { value: 'fussion-plant', label: 'FUSSION PLANT' },
  { value: 'cms-mech', label: 'CMS MECH' },
  { value: 'cms-process', label: 'CMS PROCESS' },
];
const WORK_ORDER_CONTRACTORS = [
  { value: 'k-chalapathi-works', label: 'K.CHALAPATHI WORKS' },
  { value: 'k-venkatamallapa-naidu', label: 'K. VENKATAMALLAPA NAIDU' },
  { value: 't-reddy-prakash', label: 'T.REDDY PRAKASH' },
  { value: 't-nagarajamma', label: 'T.NAGARAJAMMA' },
  { value: 'v-venkataramana', label: 'V.VENKATARAMANA' },
  { value: 'k-siva-rani', label: 'K.SIVA RANI' },
  { value: 'v-lakshmi-devi', label: 'V.LAKSHMI DEVI' },
  { value: 'mahadeva-experts', label: 'MAHADEVA EXPERTS' },
  { value: 'p-kiran', label: 'P.KIRAN' },
  { value: 't-madhuri', label: 'T.MADHURI' },
  { value: 'd-dwaraka-naidu', label: 'D.DWARAKA NAIDU' },
];
function createEmptyWorkOrderLineItem(srNo) {
  return {
    srNo: String(srNo),
    itemCode: '',
    description: '',
    uom: '',
    quantity: '',
    rate: '',
    grossAmount: '',
  };
}

const EMPTY_WORK_ORDER = {
  number: '',
  category: WORK_ORDER_CATEGORIES[0],
  plant: '',
  contractor: '',
  quantityItems: [{ quantityType: '', quantity: '' }],
  lineItems: [createEmptyWorkOrderLineItem(1)],
  startDate: '',
  endDate: '',
};

function getQuantityTypes(category, workOrder) {
  if (category === 'ERP Work Order') {
    return [...new Set((workOrder?.lineItems || []).map((item) => item.uom).filter(Boolean))];
  }
  return category === 'Manpower' ? MANPOWER_QUANTITY_TYPES : STEAM_LINE_QUANTITY_TYPES;
}

function getPlantLabel(value) {
  return WORK_ORDER_PLANTS.find((plant) => plant.value === value)?.label || value || 'Not assigned';
}

function getContractorLabel(value) {
  return WORK_ORDER_CONTRACTORS.find((contractor) => contractor.value === value)?.label ||
    value ||
    'Not assigned';
}

function hasRemainingQuantity(workOrder) {
  return Array.isArray(workOrder.lineItems) && workOrder.lineItems.length
    ? workOrder.lineItems.some((item) => Number(item.remainingQuantity) > 1e-9)
    : workOrder.remainingQuantity > 1e-9;
}

function getIssuedQuantityItems(workOrder) {
  if (workOrder.lineItems?.length) {
    const totals = new Map();
    workOrder.lineItems.forEach((item) => {
      totals.set(item.uom, (totals.get(item.uom) || 0) + item.quantity);
    });
    return [...totals.entries()].map(([quantityType, quantity]) => ({ quantityType, quantity }));
  }
  if (workOrder.quantityItems?.length) return workOrder.quantityItems;
  return workOrder.totalQuantity > 0
    ? [{ quantityType: 'Quantity', quantity: workOrder.totalQuantity }]
    : [];
}

function isDocument(value) {
  return value === null || (
    value &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    DOCUMENT_MIME_TYPES.includes(value.mimeType)
  );
}

function isWorkOrderResponse(value) {
  return value &&
    Array.isArray(value.workOrders) &&
    value.workOrders.every((workOrder) =>
      workOrder &&
      typeof workOrder.id === 'string' &&
      typeof workOrder.number === 'string' &&
      WORK_ORDER_CATEGORIES.includes(workOrder.category) &&
      Array.isArray(workOrder.quantityItems) &&
      typeof workOrder.active === 'boolean' &&
      typeof workOrder.plant === 'string' &&
      typeof workOrder.contractor === 'string' &&
      Number.isFinite(workOrder.totalQuantity) &&
      Number.isFinite(workOrder.consumedQuantity) &&
      Number.isFinite(workOrder.remainingQuantity) &&
      (workOrder.startDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(workOrder.startDate)) &&
      (workOrder.endDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(workOrder.endDate)) &&
      (workOrder.durationMonths === null ||
        (Number.isInteger(workOrder.durationMonths) && workOrder.durationMonths > 0)) &&
      isDocument(workOrder.document) &&
      Array.isArray(workOrder.bills) &&
      workOrder.bills.every((bill) =>
        bill &&
        typeof bill.id === 'string' &&
        typeof bill.workOrderId === 'string' &&
        typeof bill.month === 'string' &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(bill.month) &&
        typeof bill.billNumber === 'string' &&
        Number.isFinite(bill.quantity) &&
        Array.isArray(bill.quantityItems) &&
        isDocument(bill.document)
      )
    );
}

function formatQuantity(quantity) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(quantity);
}

function formatQuantityBreakdown(quantityItems) {
  if (!Array.isArray(quantityItems) || quantityItems.length === 0) return '';
  return quantityItems
    .map((item) => `${item.quantityType}: ${formatQuantity(item.quantity)}`)
    .join('  |  ');
}

function getLineItemQuantityTotals(lineItems) {
  const totalsByUom = new Map();
  lineItems.forEach((item) => {
    totalsByUom.set(item.uom, (totalsByUom.get(item.uom) || 0) + item.quantity);
  });
  return [...totalsByUom.entries()].map(([quantityType, quantity]) => ({
    quantityType,
    quantity,
  }));
}

function getAverageRemainingPercentage(allocatedItems, remainingItems) {
  const remainingByType = new Map(
    remainingItems.map((item) => [item.quantityType, item.quantity]),
  );
  const percentages = allocatedItems
    .filter((item) => item.quantity > 0)
    .map((item) => Math.max(
      0,
      Math.min(1, (remainingByType.get(item.quantityType) || 0) / item.quantity),
    ));
  return percentages.length
    ? Math.round(percentages.reduce((total, percentage) => total + percentage, 0) / percentages.length * 100)
    : 0;
}

function getRemainingQuantityItems(workOrder) {
  if (workOrder.lineItems?.length) {
    const remainingByType = new Map();
    workOrder.lineItems.forEach((item) => {
      remainingByType.set(
        item.uom,
        (remainingByType.get(item.uom) || 0) + Number(item.remainingQuantity || 0),
      );
    });
    return [...remainingByType.entries()].map(([quantityType, quantity]) => ({
      quantityType,
      quantity,
    }));
  }
  if (!workOrder.quantityItems?.length) {
    return workOrder.remainingQuantity > 0
      ? [{ quantityType: 'Quantity', quantity: workOrder.remainingQuantity }]
      : [];
  }
  const consumedByType = new Map(
    getConsumedQuantityItems(workOrder).map((item) => [item.quantityType, item.quantity]),
  );
  return workOrder.quantityItems.map((item) => ({
    quantityType: item.quantityType,
    quantity: Math.max(0, item.quantity - (consumedByType.get(item.quantityType) || 0)),
  }));
}

function getWorkOrderStatus(workOrder) {
  if (!workOrder.active) return { label: 'Inactive', className: 'inactive' };
  if (!hasRemainingQuantity(workOrder)) {
    return { label: 'Completed', className: 'completed' };
  }
  if (workOrder.lineItems?.length) {
    const hasLowItem = workOrder.lineItems.some((item) =>
      Number(item.remainingQuantity) <= Number(item.quantity) * 0.3);
    if (hasLowItem) return { label: 'Low Balance', className: 'low' };
  }
  if (workOrder.remainingQuantity <= workOrder.totalQuantity * 0.3) {
    return { label: 'Low Balance', className: 'low' };
  }
  return { label: 'Active', className: 'active' };
}

function formatBillingMonth(month) {
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
    .format(new Date(`${month}-01T12:00:00`));
}

export default function WorkOrderTracker({ user }) {
  const [workOrders, setWorkOrders] = useState([]);
  const [activeWorkOrderView, setActiveWorkOrderView] = useState('cards');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [message, setMessage] = useState({ text: '', type: 'info' });
  const [workOrderForm, setWorkOrderForm] = useState(EMPTY_WORK_ORDER);
  const [savingWorkOrder, setSavingWorkOrder] = useState(false);
  const [billForm, setBillForm] = useState({
    workOrderId: '',
    month: getLocalDateKey().slice(0, 7),
    billNumber: '',
    quantityItems: [{ quantityType: '', quantity: '', itemCode: '' }],
  });
  const [editingBill, setEditingBill] = useState(null);
  const [savingBill, setSavingBill] = useState(false);
  const [expandedWorkOrderId, setExpandedWorkOrderId] = useState('');
  const [previewingDocumentId, setPreviewingDocumentId] = useState('');
  const [documentPreview, setDocumentPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deletingBill, setDeletingBill] = useState(false);
  const [workOrderSearchQuery, setWorkOrderSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [plantFilter, setPlantFilter] = useState('all');
  const [contractorFilter, setContractorFilter] = useState('all');
  const [workOrderDeleteTarget, setWorkOrderDeleteTarget] = useState(null);
  const [workOrderDeletePassword, setWorkOrderDeletePassword] = useState('');
  const [workOrderDeleteError, setWorkOrderDeleteError] = useState('');
  const [deletingWorkOrder, setDeletingWorkOrder] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listWorkOrders(user.sessionToken)
      .then((response) => {
        if (!isWorkOrderResponse(response)) {
          throw new Error('The saved work order ledger response was invalid.');
        }
        if (active) setWorkOrders(response.workOrders);
      })
      .catch((error) => {
        if (active) {
          setWorkOrders([]);
          setMessage({
            text: error instanceof Error ? error.message : 'Could not load work orders.',
            type: 'error',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey, user.sessionToken]);

  useEffect(() => {
    if (!documentPreview && !deleteTarget && !workOrderDeleteTarget) return undefined;
    function handleDialogKeyDown(event) {
      if (event.key === 'Escape') {
        setDocumentPreview(null);
        if (!deletingBill) setDeleteTarget(null);
        if (!deletingWorkOrder) setWorkOrderDeleteTarget(null);
      }
    }
    window.addEventListener('keydown', handleDialogKeyDown);
    return () => window.removeEventListener('keydown', handleDialogKeyDown);
  }, [deletingBill, deletingWorkOrder, documentPreview, deleteTarget, workOrderDeleteTarget]);

  const activeWorkOrders = useMemo(
    () => workOrders.filter((workOrder) =>
      workOrder.active && hasRemainingQuantity(workOrder)),
    [workOrders],
  );
  const selectedWorkOrder = workOrders.find(
    (workOrder) => workOrder.id === billForm.workOrderId,
  );
  const billWorkOrderOptions = workOrders.filter((workOrder) =>
    workOrder.active &&
    (hasRemainingQuantity(workOrder) ||
      (editingBill && workOrder.id === billForm.workOrderId)),
  );
  const availableQuantity = selectedWorkOrder
    ? selectedWorkOrder.remainingQuantity +
      (editingBill?.workOrderId === selectedWorkOrder.id ? editingBill.quantity : 0)
    : 0;
  const billQuantity = billForm.quantityItems.reduce(
    (total, item) => total + (Number(item.quantity) || 0),
    0,
  );
  const billExceedsBalance = selectedWorkOrder?.category === 'ERP Work Order'
    ? [...new Set(billForm.quantityItems.map((item) =>
      `${item.itemCode}|${item.quantityType}`))].some((key) => {
      const [itemCode, uom] = key.split('|');
      const requested = billForm.quantityItems.reduce((total, item) =>
        item.itemCode === itemCode && item.quantityType === uom
          ? total + (Number(item.quantity) || 0)
          : total, 0);
      const original = selectedWorkOrder.lineItems.find((item) =>
        item.itemCode === itemCode && item.uom === uom);
      const editingQuantity = editingBill?.lineItems?.reduce((total, item) =>
        item.itemCode === itemCode && item.uom === uom ? total + item.quantity : total, 0) || 0;
      return requested > (Number(original?.remainingQuantity || 0) + editingQuantity) + 1e-9;
    })
    : billForm.quantityItems.some((item) => item.quantity !== '') &&
      billQuantity > availableQuantity + 1e-9;
  const filteredWorkOrders = useMemo(() => {
    const query = workOrderSearchQuery.trim().toLowerCase();
    return workOrders.filter((workOrder) => {
      const searchableFields = [
        workOrder.number,
        workOrder.category,
        workOrder.plant,
        getPlantLabel(workOrder.plant),
        workOrder.contractor,
        getContractorLabel(workOrder.contractor),
        workOrder.sourceData?.contractorName,
        workOrder.sourceData?.division,
        workOrder.sourceData?.department,
        workOrder.sourceData?.subject,
      ];
      if (query && !searchableFields.some((value) =>
        String(value || '').toLowerCase().includes(query))) return false;
      if (plantFilter !== 'all' && workOrder.plant !== plantFilter) return false;
      if (contractorFilter !== 'all' && workOrder.contractor !== contractorFilter) return false;
      if (statusFilter === 'all' && !workOrder.active) return false;
      if (statusFilter !== 'all') {
        const status = getWorkOrderStatus(workOrder).label.toLowerCase();
        if (statusFilter === 'active' && (status !== 'active' && status !== 'low balance')) return false;
        if (statusFilter === 'inactive' && status !== 'inactive') return false;
      }
      return true;
    });
  }, [workOrders, workOrderSearchQuery, plantFilter, contractorFilter, statusFilter]);
  const selectedHistoryWorkOrder =
    filteredWorkOrders.find((workOrder) => workOrder.id === expandedWorkOrderId) ||
    filteredWorkOrders[0] ||
    null;
  const selectedQuantities = useMemo(() => ({
    allocated: selectedHistoryWorkOrder
      ? getIssuedQuantityItems(selectedHistoryWorkOrder)
      : [],
    billed: selectedHistoryWorkOrder
      ? getConsumedQuantityItems(selectedHistoryWorkOrder)
      : [],
    remaining: selectedHistoryWorkOrder
      ? getRemainingQuantityItems(selectedHistoryWorkOrder)
      : [],
  }), [selectedHistoryWorkOrder]);
  const remainingPercentage = getAverageRemainingPercentage(
    selectedQuantities.allocated,
    selectedQuantities.remaining,
  );
  const plantFilterOptions = useMemo(() => [...new Set([
    ...WORK_ORDER_PLANTS.map((plant) => plant.value),
    ...workOrders.map((workOrder) => workOrder.plant).filter(Boolean),
  ])], [workOrders]);
  const contractorFilterOptions = useMemo(() => [...new Set([
    ...WORK_ORDER_CONTRACTORS.map((contractor) => contractor.value),
    ...workOrders.map((workOrder) => workOrder.contractor).filter(Boolean),
  ])], [workOrders]);

  function updateWorkOrderForm(field, value) {
    setWorkOrderForm((current) => ({
      ...current,
      [field]: value,
      ...(field === 'category'
        ? {
          quantityItems: [{ quantityType: '', quantity: '' }],
          lineItems: [createEmptyWorkOrderLineItem(1)],
        }
        : {}),
    }));
  }

  function updateWorkOrderQuantity(index, field, value) {
    setWorkOrderForm((current) => ({
      ...current,
      quantityItems: current.quantityItems.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item),
    }));
  }

  function addWorkOrderQuantity() {
    setWorkOrderForm((current) => ({
      ...current,
      quantityItems: [...current.quantityItems, { quantityType: '', quantity: '' }],
    }));
  }

  function removeWorkOrderQuantity(index) {
    setWorkOrderForm((current) => ({
      ...current,
      quantityItems: current.quantityItems.length === 1
        ? current.quantityItems
        : current.quantityItems.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  function updateWorkOrderLineItem(index, field, value) {
    setWorkOrderForm((current) => ({
      ...current,
      lineItems: current.lineItems.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item),
    }));
  }

  function addWorkOrderLineItem() {
    setWorkOrderForm((current) => ({
      ...current,
      lineItems: [
        ...current.lineItems,
        createEmptyWorkOrderLineItem(current.lineItems.length + 1),
      ],
    }));
  }

  function removeWorkOrderLineItem(index) {
    setWorkOrderForm((current) => ({
      ...current,
      lineItems: current.lineItems.length === 1
        ? current.lineItems
        : current.lineItems.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  function updateBillForm(field, value) {
    setBillForm((current) => ({
      ...current,
      [field]: value,
      ...(field === 'workOrderId'
        ? { quantityItems: [{ quantityType: '', quantity: '', itemCode: '' }] }
        : {}),
    }));
  }

  function updateBillQuantity(index, field, value) {
    setBillForm((current) => ({
      ...current,
      quantityItems: current.quantityItems.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item),
    }));
  }

  function addBillQuantity() {
    setBillForm((current) => ({
      ...current,
      quantityItems: [...current.quantityItems, { quantityType: '', quantity: '', itemCode: '' }],
    }));
  }

  function removeBillQuantity(index) {
    setBillForm((current) => ({
      ...current,
      quantityItems: current.quantityItems.length === 1
        ? current.quantityItems
        : current.quantityItems.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  function reloadLedger() {
    setReloadKey((current) => current + 1);
  }

  async function submitWorkOrder(event) {
    event.preventDefault();
    if (user.role !== 'admin') {
      setMessage({ text: 'Only administrators can add work orders.', type: 'error' });
      return;
    }
    setSavingWorkOrder(true);
    setMessage({ text: 'Saving work order...', type: 'info' });
    try {
      const isErpWorkOrder = workOrderForm.category === 'ERP Work Order';
      const lineItems = isErpWorkOrder
        ? workOrderForm.lineItems.map((item, index) => ({
          srNo: String(index + 1),
          itemCode: item.itemCode.trim(),
          description: item.description.trim(),
          uom: item.uom.trim(),
          quantity: Number(item.quantity),
          rate: item.rate === '' ? null : Number(item.rate),
          grossAmount: item.grossAmount === '' ? null : Number(item.grossAmount),
        }))
        : [];
      const quantitiesByUom = new Map();
      lineItems.forEach((item) => {
        quantitiesByUom.set(item.uom, (quantitiesByUom.get(item.uom) || 0) + item.quantity);
      });
      const quantityItems = isErpWorkOrder
        ? [...quantitiesByUom.entries()].map(([quantityType, quantity]) => ({
          quantityType,
          quantity,
        }))
        : workOrderForm.quantityItems;
      const response = await saveWorkOrder(user.sessionToken, {
        number: workOrderForm.number,
        category: workOrderForm.category,
        plant: workOrderForm.plant,
        contractor: workOrderForm.contractor,
        quantityItems,
        totalQuantity: quantityItems.length === 1 ? quantityItems[0].quantity : 0,
        lineItems,
        startDate: workOrderForm.startDate,
        endDate: workOrderForm.endDate,
        document: null,
      });
      if (!response || response.saved !== true || typeof response.id !== 'string') {
        throw new Error('The saved work order response was invalid.');
      }
      setWorkOrderForm(EMPTY_WORK_ORDER);
      setMessage({ text: 'Work order added.', type: 'success' });
      reloadLedger();
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : 'Could not save the work order.',
        type: 'error',
      });
    } finally {
      setSavingWorkOrder(false);
    }
  }

  async function submitBill(event) {
    event.preventDefault();
    if (user.role !== 'admin') {
      setMessage({ text: 'Only administrators can manage monthly bills.', type: 'error' });
      return;
    }
    if (!selectedWorkOrder || billExceedsBalance) {
      setMessage({
        text: !selectedWorkOrder
          ? 'Choose an active work order.'
          : `Billed quantity exceeds the available balance of ${formatQuantity(availableQuantity)}.`,
        type: 'error',
      });
      return;
    }
    const isErpBill = selectedWorkOrder?.category === 'ERP Work Order';
    if (billForm.quantityItems.some((item) =>
      !item.quantityType || !item.quantity || (isErpBill && !item.itemCode))) {
      setMessage({ text: 'Choose a billed quantity type.', type: 'error' });
      return;
    }
    setSavingBill(true);
    setMessage({ text: editingBill ? 'Updating monthly bill...' : 'Saving monthly bill...', type: 'info' });
    try {
      const lineItems = isErpBill
        ? billForm.quantityItems.map((item, index) => {
          const original = selectedWorkOrder.lineItems.find((lineItem) =>
            lineItem.itemCode === item.itemCode && lineItem.uom === item.quantityType);
          const previous = editingBill?.lineItems?.find((lineItem) =>
            lineItem.itemCode === item.itemCode && lineItem.uom === item.quantityType);
          return {
            srNo: String(index + 1),
            itemCode: item.itemCode,
            description: previous?.description || original?.description || '',
            uom: item.quantityType,
            quantity: Number(item.quantity),
            rate: previous?.rate ?? null,
            grossAmount: previous?.grossAmount ?? null,
          };
        })
        : [];
      const quantitiesByType = new Map();
      billForm.quantityItems.forEach((item) => {
        quantitiesByType.set(
          item.quantityType,
          (quantitiesByType.get(item.quantityType) || 0) + (Number(item.quantity) || 0),
        );
      });
      const quantityItems = [...quantitiesByType.entries()].map(([quantityType, quantity]) => ({
        quantityType,
        quantity,
      }));
      const response = await saveMonthlyBill(user.sessionToken, {
        billId: editingBill?.id,
        workOrderId: billForm.workOrderId,
        month: billForm.month,
        billNumber: billForm.billNumber,
        quantityItems,
        quantity: quantityItems.length === 1 ? quantityItems[0].quantity : 0,
        sourceData: editingBill?.sourceData || {},
        lineItems,
        document: null,
      });
      if (!response || response.saved !== true || typeof response.id !== 'string') {
        throw new Error('The saved monthly bill response was invalid.');
      }
      setBillForm({
        workOrderId: '',
        month: getLocalDateKey().slice(0, 7),
        billNumber: '',
        quantityItems: [{ quantityType: '', quantity: '', itemCode: '' }],
      });
      setEditingBill(null);
      setMessage({
        text: editingBill ? 'Monthly bill updated.' : 'Monthly bill added.',
        type: 'success',
      });
      reloadLedger();
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : 'Could not save the monthly bill.',
        type: 'error',
      });
    } finally {
      setSavingBill(false);
    }
  }

  function editBill(workOrder, bill) {
    setEditingBill({ ...bill, workOrderId: workOrder.id });
    setActiveWorkOrderView('management');
    setBillForm({
      workOrderId: workOrder.id,
      month: bill.month,
      billNumber: bill.billNumber,
      quantityItems: bill.lineItems?.length
        ? bill.lineItems.map((item) => ({
          itemCode: item.itemCode,
          quantityType: item.uom,
          quantity: String(item.quantity),
        }))
        : bill.quantityItems?.length
        ? bill.quantityItems.map((item) => ({ ...item, quantity: String(item.quantity) }))
        : [{ quantityType: '', quantity: String(bill.quantity), itemCode: '' }],
    });
    setExpandedWorkOrderId(workOrder.id);
    setMessage({ text: '', type: 'info' });
  }

  function cancelBillEdit() {
    setEditingBill(null);
    setBillForm({
      workOrderId: '',
      month: getLocalDateKey().slice(0, 7),
      billNumber: '',
      quantityItems: [{ quantityType: '', quantity: '', itemCode: '' }],
    });
    setMessage({ text: '', type: 'info' });
  }

  async function changeWorkOrderStatus(workOrder) {
    if (user.role !== 'admin') return;
    const nextStatus = workOrder.active ? 'inactive' : 'active';
    if (nextStatus === 'active' && !hasRemainingQuantity(workOrder)) {
      setMessage({
        text: 'Completed work orders remain inactive until the billed quantity is corrected.',
        type: 'error',
      });
      return;
    }
    try {
      const response = await setWorkOrderStatus(
        user.sessionToken,
        workOrder.id,
        nextStatus,
      );
      if (!response || response.id !== workOrder.id || response.status !== nextStatus) {
        throw new Error('The work order status response was invalid.');
      }
      setMessage({
        text: `Work order ${workOrder.number} marked ${nextStatus}.`,
        type: 'success',
      });
      reloadLedger();
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : 'Could not change work order status.',
        type: 'error',
      });
    }
  }

  function openWorkOrderDeleteDialog(workOrder) {
    setWorkOrderDeleteTarget(workOrder);
    setWorkOrderDeletePassword('');
    setWorkOrderDeleteError('');
  }

  async function confirmWorkOrderDeletion(event) {
    event.preventDefault();
    if (!workOrderDeleteTarget) return;
    setDeletingWorkOrder(true);
    setWorkOrderDeleteError('');
    try {
      const response = await deleteWorkOrder(
        user.sessionToken,
        workOrderDeleteTarget.id,
        workOrderDeletePassword,
      );
      if (!response ||
          response.id !== workOrderDeleteTarget.id ||
          response.deleted !== true) {
        throw new Error('The work order deletion response was invalid.');
      }
      setWorkOrderDeleteTarget(null);
      setWorkOrderDeletePassword('');
      setMessage({ text: 'Work order and its monthly bills deleted.', type: 'success' });
      reloadLedger();
    } catch (error) {
      setWorkOrderDeleteError(
        error instanceof Error ? error.message : 'Could not delete the work order.',
      );
    } finally {
      setDeletingWorkOrder(false);
    }
  }

  function openBillDeleteDialog(workOrder, bill) {
    setDeleteTarget({ workOrder, bill });
    setDeletePassword('');
    setDeleteError('');
  }

  async function confirmBillDeletion(event) {
    event.preventDefault();
    if (!deleteTarget) return;
    setDeletingBill(true);
    setDeleteError('');
    try {
      const response = await deleteMonthlyBill(
        user.sessionToken,
        deleteTarget.bill.id,
        deletePassword,
      );
      if (!response ||
          response.id !== deleteTarget.bill.id ||
          response.deleted !== true) {
        throw new Error('The monthly bill deletion response was invalid.');
      }
      if (editingBill?.id === deleteTarget.bill.id) cancelBillEdit();
      setDeleteTarget(null);
      setDeletePassword('');
      setMessage({ text: 'Monthly bill deleted and balance recalculated.', type: 'success' });
      reloadLedger();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete the monthly bill.');
    } finally {
      setDeletingBill(false);
    }
  }

  async function openDocumentPreview(file) {
    setPreviewingDocumentId(file.id);
    setPreviewError('');
    try {
      const content = await getStoredDocument(user.sessionToken, file.id);
      if (!content ||
          content.id !== file.id ||
          content.name !== file.name ||
          content.mimeType !== file.mimeType ||
          typeof content.base64 !== 'string' ||
          !content.base64) {
        throw new Error('The document preview response was invalid.');
      }
      setDocumentPreview({
        ...file,
        dataUrl: `data:${content.mimeType};base64,${content.base64}`,
      });
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : 'Could not open this document.');
    } finally {
      setPreviewingDocumentId('');
    }
  }

  function openBillEntry(workOrder) {
    setEditingBill(null);
    setBillForm((current) => ({
      ...current,
      workOrderId: workOrder.id,
      billNumber: '',
      quantityItems: [{ quantityType: '', quantity: '', itemCode: '' }],
    }));
    setExpandedWorkOrderId(workOrder.id);
    setActiveWorkOrderView('management');
  }

  function exportBillHistory(workOrder) {
    const escapeCsvValue = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Billing Month', 'Monthly Billed Qty', 'Bill No. / Reference', 'Status', 'Total Amount'],
      ...workOrder.bills.map((bill) => [
        formatBillingMonth(bill.month),
        bill.lineItems?.length
          ? formatQuantityBreakdown(getLineItemQuantityTotals(bill.lineItems))
          : bill.quantityItems?.length
            ? formatQuantityBreakdown(bill.quantityItems)
            : formatQuantity(bill.quantity),
        bill.billNumber,
        bill.approvalStatus || 'Recorded',
        bill.sourceData?.netAmount ??
          bill.sourceData?.grossAmount ??
          bill.sourceData?.taxableValue ??
          '',
      ]),
    ];
    const csv = rows.map((row) => row.map(escapeCsvValue).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `work-order-${workOrder.number.replace(/[^a-z0-9_-]/gi, '-')}-bills.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <>
      <section
        className="panel-card work-order-tracker"
        data-work-order-view={activeWorkOrderView}
      >
        <div className="panel-heading">
          <div>
              <p className="eyebrow">Control Center</p>
              <h2>Work Order &amp; Billing Quantities</h2>
          </div>
          <span className="panel-tag">{workOrders.length} contracts</span>
        </div>
        <p className="section-copy">
          Track contract quantities and monthly bills. Remaining balances are calculated from the
          saved bill ledger; bills cannot exceed the available work order quantity. The summary
          below follows the selected work order, so different plants, contractors, and categories
          are not combined.
        </p>
        <div className="work-order-dashboard-toolbar">
          <div className="work-order-global-search">
            <label htmlFor="work-order-search">Search plants, contractors, or work orders</label>
            <input
              id="work-order-search"
              type="search"
              value={workOrderSearchQuery}
              onChange={(event) => setWorkOrderSearchQuery(event.target.value)}
              placeholder="Search plants, contractors..."
            />
          </div>
          <label className="work-order-status-control" htmlFor="work-order-status-filter">
            <span>Status</span>
            <select
              id="work-order-status-filter"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="all">All except inactive</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <span className="work-order-notification" aria-label="Notifications">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
              <path d="M10 21h4" />
            </svg>
          </span>
          <button
            className="work-order-add-contract"
            type="button"
            onClick={() => setActiveWorkOrderView('management')}
          >
            + Add Contract
          </button>
          <div className="work-order-toolbar-filters">
            <label htmlFor="work-order-plant-filter">
              <span>Plant</span>
              <select
                id="work-order-plant-filter"
                value={plantFilter}
                onChange={(event) => setPlantFilter(event.target.value)}
              >
                <option value="all">All plants</option>
                {plantFilterOptions.map((plant) => (
                  <option key={plant} value={plant}>{getPlantLabel(plant)}</option>
                ))}
              </select>
            </label>
            <label htmlFor="work-order-contractor-filter">
              <span>Contractor</span>
              <select
                id="work-order-contractor-filter"
                value={contractorFilter}
                onChange={(event) => setContractorFilter(event.target.value)}
              >
                <option value="all">All contractors</option>
                {contractorFilterOptions.map((contractor) => (
                  <option key={contractor} value={contractor}>
                    {getContractorLabel(contractor)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="work-order-view-tabs" aria-label="Work order views">
          <button
            className={`nav-pill work-order-view-tab ${activeWorkOrderView === 'cards' ? 'active' : ''}`}
            type="button"
            aria-pressed={activeWorkOrderView === 'cards'}
            onClick={() => setActiveWorkOrderView('cards')}
          >
            Work Order Cards
          </button>
          <button
            className={`nav-pill work-order-view-tab ${activeWorkOrderView === 'management' ? 'active' : ''}`}
            type="button"
            aria-pressed={activeWorkOrderView === 'management'}
            onClick={() => setActiveWorkOrderView('management')}
          >
            Manage Work Orders
          </button>
        </div>
        {message.text && (
          <p className={`admin-msg message-${message.type}`} role="status" aria-live="polite">
            {message.text}
          </p>
        )}
        {selectedHistoryWorkOrder && (
          <div className="work-order-summary-sticky">
            <div className="work-order-summary-context">
              <span>Summary for selected work order</span>
              <strong>
                {selectedHistoryWorkOrder.number} · {getPlantLabel(selectedHistoryWorkOrder.plant)} ·{' '}
                {getContractorLabel(selectedHistoryWorkOrder.contractor)} · {selectedHistoryWorkOrder.category}
              </strong>
            </div>
            <div className="work-order-overview" aria-label="Selected work order quantity summary">
              <article className="work-order-overview-card">
                <span>Total Allocated Qty</span>
                <strong>{formatQuantityBreakdown(selectedQuantities.allocated) || '0'}</strong>
                <svg className="work-order-sparkline sparkline-blue" viewBox="0 0 120 32" aria-hidden="true">
                  <path d="M2 25 22 21 41 23 60 14 80 17 99 8 118 5" />
                </svg>
              </article>
              <article className="work-order-overview-card">
                <span>Total Billed Qty</span>
                <strong>{formatQuantityBreakdown(selectedQuantities.billed) || '0'}</strong>
                <svg className="work-order-sparkline sparkline-green" viewBox="0 0 120 32" aria-hidden="true">
                  <path d="M2 27 22 22 41 24 60 16 80 18 99 10 118 6" />
                </svg>
              </article>
              <article className="work-order-overview-card work-order-remaining-overview">
                <div>
                  <span>Total Remaining Qty</span>
                  <small className="work-order-remaining-contractor">
                    {getContractorLabel(selectedHistoryWorkOrder.contractor)}
                  </small>
                  <strong>{formatQuantityBreakdown(selectedQuantities.remaining) || '0'}</strong>
                </div>
                <span
                  className="work-order-progress-ring"
                  style={{ '--remaining-progress': `${remainingPercentage}%` }}
                  aria-label={`${remainingPercentage}% remaining`}
                >
                  <span>{remainingPercentage}%</span>
                </span>
              </article>
            </div>
          </div>
        )}

        <form className="document-upload-form work-order-form" onSubmit={submitWorkOrder}>
          <h3>Add Work Order</h3>
          <label htmlFor="work-order-number">Work order number:</label>
          <input
            id="work-order-number"
            type="text"
            maxLength={100}
            required
            value={workOrderForm.number}
            disabled={savingWorkOrder}
            onChange={(event) => updateWorkOrderForm('number', event.target.value)}
          />
          <label htmlFor="work-order-category">Category / service type:</label>
          <select
            id="work-order-category"
            required
            value={workOrderForm.category}
            disabled={savingWorkOrder}
            onChange={(event) => updateWorkOrderForm('category', event.target.value)}
          >
            {WORK_ORDER_CATEGORIES.map((category) => (
              <option key={category} value={category}>{category}</option>
            ))}
          </select>
          <div className="work-order-form-grid">
            <div>
              <label htmlFor="work-order-plant">Plant:</label>
              <select
                id="work-order-plant"
                required
                value={workOrderForm.plant}
                disabled={savingWorkOrder}
                onChange={(event) => updateWorkOrderForm('plant', event.target.value)}
              >
                <option value="">Choose plant</option>
                {plantFilterOptions.map((plant) => (
                  <option key={plant} value={plant}>{getPlantLabel(plant)}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="work-order-contractor">Contractor:</label>
              <select
                id="work-order-contractor"
                required
                value={workOrderForm.contractor}
                disabled={savingWorkOrder}
                onChange={(event) => updateWorkOrderForm('contractor', event.target.value)}
              >
                <option value="">Choose contractor</option>
                {contractorFilterOptions.map((contractor) => (
                  <option key={contractor} value={contractor}>{getContractorLabel(contractor)}</option>
                ))}
              </select>
            </div>
          </div>
          {workOrderForm.category === 'ERP Work Order' ? (
            <div className="work-order-quantity-list">
              <label>ERP line items:</label>
              <div className="work-order-erp-line-items">
                {workOrderForm.lineItems.map((item, index) => (
                  <div className="work-order-erp-line-item" key={index}>
                    <label>
                      Item code
                      <input
                        type="text"
                        maxLength={100}
                        required
                        value={item.itemCode}
                        disabled={savingWorkOrder}
                        onChange={(event) => updateWorkOrderLineItem(index, 'itemCode', event.target.value)}
                      />
                    </label>
                    <label>
                      Description (optional)
                      <input
                        type="text"
                        maxLength={500}
                        value={item.description}
                        disabled={savingWorkOrder}
                        onChange={(event) => updateWorkOrderLineItem(index, 'description', event.target.value)}
                      />
                    </label>
                    <label>
                      Unit of measure
                      <input
                        type="text"
                        maxLength={40}
                        required
                        value={item.uom}
                        disabled={savingWorkOrder}
                        onChange={(event) => updateWorkOrderLineItem(index, 'uom', event.target.value)}
                      />
                    </label>
                    <label>
                      Quantity
                      <input
                        type="number"
                        min="0.001"
                        step="any"
                        required
                        value={item.quantity}
                        disabled={savingWorkOrder}
                        onChange={(event) => updateWorkOrderLineItem(index, 'quantity', event.target.value)}
                      />
                    </label>
                    <label>
                      Rate (optional)
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.rate}
                        disabled={savingWorkOrder}
                        onChange={(event) => updateWorkOrderLineItem(index, 'rate', event.target.value)}
                      />
                    </label>
                    <label>
                      Amount (optional)
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.grossAmount}
                        disabled={savingWorkOrder}
                        onChange={(event) => updateWorkOrderLineItem(index, 'grossAmount', event.target.value)}
                      />
                    </label>
                    {workOrderForm.lineItems.length > 1 && (
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={savingWorkOrder}
                        onClick={() => removeWorkOrderLineItem(index)}
                      >
                        Remove line item
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="secondary-btn"
                disabled={savingWorkOrder}
                onClick={addWorkOrderLineItem}
              >
                Add another line item
              </button>
            </div>
          ) : (
            <div className="work-order-quantity-list">
              <label>Separate quantities:</label>
              {workOrderForm.quantityItems.map((item, index) => (
                <div className="work-order-quantity-row" key={index}>
                  <select
                    aria-label={`Quantity type ${index + 1}`}
                    required
                    value={item.quantityType}
                    disabled={savingWorkOrder}
                    onChange={(event) => updateWorkOrderQuantity(index, 'quantityType', event.target.value)}
                  >
                    <option value="">Choose quantity type</option>
                    {getQuantityTypes(workOrderForm.category).map((quantityType) => (
                      <option key={quantityType} value={quantityType}>{quantityType}</option>
                    ))}
                  </select>
                  <input
                    aria-label={`Quantity ${index + 1}`}
                    type="number"
                    min="0.001"
                    step="any"
                    required
                    placeholder="Quantity"
                    value={item.quantity}
                    disabled={savingWorkOrder}
                    onChange={(event) => updateWorkOrderQuantity(index, 'quantity', event.target.value)}
                  />
                  {workOrderForm.quantityItems.length > 1 && (
                    <button type="button" className="secondary-btn" onClick={() => removeWorkOrderQuantity(index)}>
                      Remove
                    </button>
                  )}
                </div>
              ))}
              <button type="button" className="secondary-btn" onClick={addWorkOrderQuantity}>
                Add another quantity
              </button>
            </div>
          )}
          <div className="work-order-form-grid">
            <div>
              <label htmlFor="work-order-start-date">Start date (optional):</label>
              <input
                id="work-order-start-date"
                type="date"
                max={workOrderForm.endDate || undefined}
                value={workOrderForm.startDate}
                disabled={savingWorkOrder}
                onChange={(event) => updateWorkOrderForm('startDate', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="work-order-end-date">End date (optional):</label>
              <input
                id="work-order-end-date"
                type="date"
                min={workOrderForm.startDate || undefined}
                value={workOrderForm.endDate}
                disabled={savingWorkOrder}
                onChange={(event) => updateWorkOrderForm('endDate', event.target.value)}
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={
              savingWorkOrder ||
              !workOrderForm.plant ||
              !workOrderForm.contractor ||
              (workOrderForm.category === 'ERP Work Order'
                ? workOrderForm.lineItems.some((item) =>
                  !item.itemCode.trim() || !item.uom.trim() || !item.quantity)
                : workOrderForm.quantityItems.some((item) =>
                  !item.quantityType || !item.quantity))
            }
          >
            {savingWorkOrder ? 'Saving work order...' : 'Add Work Order'}
          </button>
        </form>
        <form className="document-upload-form work-order-form" onSubmit={submitBill}>
          <h3>{editingBill ? 'Edit Monthly Bill' : 'Add Monthly Bill'}</h3>
          <label htmlFor="monthly-bill-work-order">Work order:</label>
          <select
            id="monthly-bill-work-order"
            required
            value={billForm.workOrderId}
            disabled={savingBill || billWorkOrderOptions.length === 0}
            onChange={(event) => updateBillForm('workOrderId', event.target.value)}
          >
            <option value="">Choose an active work order</option>
            {billWorkOrderOptions.map((workOrder) => (
              <option key={workOrder.id} value={workOrder.id}>
                {workOrder.number} — {getPlantLabel(workOrder.plant)} — {getContractorLabel(workOrder.contractor)} — {workOrder.lineItems?.length
                  ? formatQuantityBreakdown(getRemainingQuantityItems(workOrder))
                  : formatQuantity(workOrder.remainingQuantity)} remaining
              </option>
            ))}
          </select>
          <div className="work-order-form-grid">
            <div>
              <label htmlFor="monthly-bill-month">Billing month:</label>
              <input
                id="monthly-bill-month"
                type="month"
                required
                value={billForm.month}
                disabled={savingBill}
                onChange={(event) => updateBillForm('month', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="monthly-bill-number">Bill number / reference:</label>
              <input
                id="monthly-bill-number"
                type="text"
                maxLength={100}
                required
                value={billForm.billNumber}
                disabled={savingBill}
                onChange={(event) => updateBillForm('billNumber', event.target.value)}
              />
            </div>
          </div>
          <div className="work-order-quantity-list">
            <label>Separate billed quantities:</label>
            {billForm.quantityItems.map((item, index) => (
                <div
                  className={`work-order-quantity-row ${selectedWorkOrder?.category === 'ERP Work Order' ? 'work-order-quantity-row-erp' : ''}`}
                  key={index}
                >
                  {selectedWorkOrder?.category === 'ERP Work Order' && (
                    <select
                      aria-label={`Billed item code ${index + 1}`}
                      value={item.itemCode || ''}
                      disabled={savingBill}
                      onChange={(event) => {
                        const itemCode = event.target.value;
                        const lineItem = selectedWorkOrder.lineItems.find((candidate) =>
                          candidate.itemCode === itemCode);
                        updateBillQuantity(index, 'itemCode', itemCode);
                        if (lineItem) updateBillQuantity(index, 'quantityType', lineItem.uom);
                      }}
                    >
                      <option value="">Choose item code</option>
                      {[...new Set(selectedWorkOrder.lineItems.map((lineItem) => lineItem.itemCode))]
                        .map((itemCode) => (
                          <option key={itemCode} value={itemCode}>{itemCode}</option>
                        ))}
                    </select>
                  )}
                <select
                  aria-label={`Billed quantity type ${index + 1}`}
                  required
                  value={item.quantityType}
                  disabled={savingBill || !selectedWorkOrder}
                  onChange={(event) => updateBillQuantity(index, 'quantityType', event.target.value)}
                >
                  <option value="">Choose billed quantity type</option>
                  {selectedWorkOrder &&
                    getQuantityTypes(selectedWorkOrder.category, selectedWorkOrder).map((quantityType) => (
                      <option key={quantityType} value={quantityType}>{quantityType}</option>
                    ))}
                </select>
                <input
                  aria-label={`Billed quantity ${index + 1}`}
                  type="number"
                  min="0.001"
                  step="any"
                  required
                  placeholder="Quantity"
                  value={item.quantity}
                  disabled={savingBill}
                  onChange={(event) => updateBillQuantity(index, 'quantity', event.target.value)}
                />
                {billForm.quantityItems.length > 1 && (
                  <button type="button" className="secondary-btn" onClick={() => removeBillQuantity(index)}>
                    Remove
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="secondary-btn" disabled={!selectedWorkOrder} onClick={addBillQuantity}>
              Add another billed quantity
            </button>
          </div>
          <p className={`work-order-availability ${billExceedsBalance ? 'message-error' : ''}`}>
            Available to bill: {selectedWorkOrder?.category === 'ERP Work Order'
              ? formatQuantityBreakdown(getRemainingQuantityItems(selectedWorkOrder))
              : formatQuantity(availableQuantity)}
          </p>
          {billExceedsBalance && (
            <p className="admin-msg message-error" role="alert">
              This quantity exceeds the available work order balance.
            </p>
          )}
          {selectedWorkOrder && (
            <div className="work-order-assignment">
              <strong>Plant:</strong> {getPlantLabel(selectedWorkOrder.plant)}
              <span>Contractor:</span> {getContractorLabel(selectedWorkOrder.contractor)}
            </div>
          )}
          <div className="work-order-form-actions">
            <button
              type="submit"
              disabled={
                savingBill ||
                billWorkOrderOptions.length === 0 ||
                !billForm.workOrderId ||
                billForm.quantityItems.some((item) =>
                  !item.quantityType || !item.quantity) ||
                billExceedsBalance
              }
            >
              {savingBill ? 'Saving bill...' : editingBill ? 'Save Bill Changes' : 'Add Monthly Bill'}
            </button>
            {editingBill && (
              <button
                className="secondary-btn"
                type="button"
                disabled={savingBill}
                onClick={cancelBillEdit}
              >
                Cancel Edit
              </button>
            )}
          </div>
          {billWorkOrderOptions.length === 0 && (
            <p className="work-order-availability">
              Add a work order with a remaining balance before entering a bill.
            </p>
          )}
        </form>

        <div className="work-order-cards-view">
          <div className="panel-heading work-order-summary-heading">
            <div>
              <h3>Work Orders</h3>
              <span className="work-order-section-subtitle">
                Select a work order to review its monthly billing history.
              </span>
            </div>
            <span className="panel-tag">{filteredWorkOrders.length} of {workOrders.length} shown</span>
          </div>
          {loading ? (
            <p className="document-empty">Loading work order ledger...</p>
          ) : workOrders.length === 0 ? (
            <p className="document-empty">No work orders yet. Add a work order above to begin.</p>
          ) : filteredWorkOrders.length === 0 ? (
            <p className="document-empty">No work orders match your search and filters.</p>
          ) : (
            <div className="work-order-card-grid">
              {filteredWorkOrders.map((workOrder) => (
                <FragmentRows
                  key={workOrder.id}
                  workOrder={workOrder}
                  status={getWorkOrderStatus(workOrder)}
                  expanded={selectedHistoryWorkOrder?.id === workOrder.id}
                  onToggle={() => setExpandedWorkOrderId(workOrder.id)}
                  onDeleteWorkOrder={openWorkOrderDeleteDialog}
                />
              ))}
            </div>
          )}
          {selectedHistoryWorkOrder && (
            <WorkOrderHistory
              workOrder={selectedHistoryWorkOrder}
              previewingDocumentId={previewingDocumentId}
              canChangeStatus={user.role === 'admin'}
              onPreview={openDocumentPreview}
              onChangeStatus={changeWorkOrderStatus}
              onEditBill={editBill}
              onDeleteBill={openBillDeleteDialog}
              onAddBill={() => openBillEntry(selectedHistoryWorkOrder)}
              onExport={() => exportBillHistory(selectedHistoryWorkOrder)}
            />
          )}
          {previewError && <p className="admin-msg message-error" role="alert">{previewError}</p>}
        </div>
      </section>

      {workOrderDeleteTarget && createPortal(
        <div
          className="confirm-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deletingWorkOrder) {
              setWorkOrderDeleteTarget(null);
            }
          }}
        >
          <section
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-work-order-title"
          >
            <h2 id="delete-work-order-title">Delete work order?</h2>
            <p>
              Delete work order {workOrderDeleteTarget.number}, including all of its monthly bills.
              This cannot be undone.
            </p>
            <form onSubmit={confirmWorkOrderDeletion}>
              <label htmlFor="delete-work-order-password">Administrator password:</label>
              <input
                id="delete-work-order-password"
                type="password"
                autoComplete="current-password"
                maxLength={128}
                required
                autoFocus
                value={workOrderDeletePassword}
                disabled={deletingWorkOrder}
                onChange={(event) => {
                  setWorkOrderDeletePassword(event.target.value);
                  setWorkOrderDeleteError('');
                }}
              />
              {workOrderDeleteError && (
                <p className="admin-msg message-error" role="alert">
                  {workOrderDeleteError}
                </p>
              )}
              <div className="confirm-dialog-actions">
                <button
                  className="secondary-btn"
                  type="button"
                  disabled={deletingWorkOrder}
                  onClick={() => setWorkOrderDeleteTarget(null)}
                >
                  Cancel
                </button>
                <button
                  className="danger-confirm-btn"
                  type="submit"
                  disabled={deletingWorkOrder}
                >
                  {deletingWorkOrder ? 'Deleting...' : 'Delete Work Order'}
                </button>
              </div>
            </form>
          </section>
        </div>,
        document.body,
      )}

      {deleteTarget && createPortal(
        <div
          className="confirm-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deletingBill) setDeleteTarget(null);
          }}
        >
          <section
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-monthly-bill-title"
          >
            <h2 id="delete-monthly-bill-title">Delete monthly bill?</h2>
            <p>
              Delete bill {deleteTarget.bill.billNumber} from work order{' '}
              {deleteTarget.workOrder.number}? Its quantity will be returned to the balance. The
              uploaded copy remains in Documents.
            </p>
            <form onSubmit={confirmBillDeletion}>
              <label htmlFor="delete-monthly-bill-password">Administrator password:</label>
              <input
                id="delete-monthly-bill-password"
                type="password"
                autoComplete="current-password"
                maxLength={128}
                required
                autoFocus
                value={deletePassword}
                disabled={deletingBill}
                onChange={(event) => {
                  setDeletePassword(event.target.value);
                  setDeleteError('');
                }}
              />
              {deleteError && <p className="admin-msg message-error" role="alert">{deleteError}</p>}
              <div className="confirm-dialog-actions">
                <button
                  className="secondary-btn"
                  type="button"
                  disabled={deletingBill}
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel
                </button>
                <button
                  className="danger-confirm-btn"
                  type="submit"
                  disabled={deletingBill}
                >
                  {deletingBill ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </form>
          </section>
        </div>,
        document.body,
      )}

      {documentPreview && createPortal(
        <div
          className="confirm-overlay document-preview-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDocumentPreview(null);
          }}
        >
          <section
            className="document-preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="work-order-document-preview-title"
          >
            <header className="document-preview-header">
              <h2 id="work-order-document-preview-title">{documentPreview.name}</h2>
              <button
                className="secondary-btn document-close-btn"
                type="button"
                onClick={() => setDocumentPreview(null)}
                aria-label="Close document preview"
              >
                Close
              </button>
            </header>
            {documentPreview.mimeType === 'application/pdf' ? (
              <iframe
                className="document-pdf-preview"
                src={documentPreview.dataUrl}
                title={`Preview of ${documentPreview.name}`}
              />
            ) : (
              <img
                className="document-image-preview"
                src={documentPreview.dataUrl}
                alt={documentPreview.name}
              />
            )}
            <a
              className="document-download"
              href={documentPreview.dataUrl}
              download={documentPreview.name}
            >
              Download document
            </a>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}

function FragmentRows({
  workOrder,
  status,
  expanded,
  onToggle,
  onDeleteWorkOrder,
}) {
  const remainingQuantityItems = getRemainingQuantityItems(workOrder);
  const issuedQuantityItems = getIssuedQuantityItems(workOrder);
  const progress = getAverageRemainingPercentage(issuedQuantityItems, remainingQuantityItems);
  const totalQuantity = workOrder.lineItems?.length
    ? formatQuantityBreakdown(issuedQuantityItems)
    : workOrder.quantityItems?.length
      ? formatQuantityBreakdown(workOrder.quantityItems)
      : formatQuantity(workOrder.totalQuantity);
  const remainingQuantity = workOrder.lineItems?.length
    ? formatQuantityBreakdown(remainingQuantityItems) || '0'
    : remainingQuantityItems.length
      ? formatQuantityBreakdown(remainingQuantityItems)
      : formatQuantity(workOrder.remainingQuantity);

  return (
    <article className={`work-order-card ${expanded ? 'selected' : ''}`}>
        <header className="work-order-card-header">
          <div className="work-order-card-title">
            <h4>Work Order {workOrder.number}</h4>
            <p>{getPlantLabel(workOrder.plant)} · {getContractorLabel(workOrder.contractor)}</p>
          </div>
          <details className="work-order-card-menu">
            <summary aria-label={`Actions for work order ${workOrder.number}`}>
              <span aria-hidden="true">⋮</span>
            </summary>
            <div className="work-order-card-menu-items">
              <button type="button" className="menu-danger" onClick={() => onDeleteWorkOrder(workOrder)}>
                Delete
              </button>
            </div>
          </details>
        </header>
        <div className="work-order-card-identifiers">
          <span className={`work-order-status ${status.className}`}>{status.label}</span>
        </div>
        <p className="work-order-card-category">{workOrder.category}</p>
        <div className="work-order-card-quantity">
          <div className="work-order-card-quantity-heading">
            <span>Work Order Quantity</span>
            <strong>{progress}% remaining</strong>
          </div>
          <div className="work-order-quantity-labels">
            <div>
              <small>Remaining quantity</small>
              <strong>{remainingQuantity}</strong>
            </div>
            <div>
              <small>Total quantity</small>
              <strong>{totalQuantity}</strong>
            </div>
          </div>
          <div
            className={`work-order-progress-track ${progress <= 30 ? 'low-balance' : ''}`}
            role="progressbar"
            aria-label="Remaining work order quantity"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progress}
          >
            <span style={{ width: `${progress}%` }} />
          </div>
        </div>
        <div className="work-order-card-footer">
          <button
            className="work-order-details-toggle"
            type="button"
            onClick={onToggle}
            disabled={expanded}
          >
            {expanded ? 'Viewing History' : 'View Bill History →'}
          </button>
        </div>
    </article>
  );
}

function WorkOrderHistory({
  workOrder,
  previewingDocumentId,
  canChangeStatus,
  onPreview,
  onChangeStatus,
  onEditBill,
  onDeleteBill,
  onAddBill,
  onExport,
}) {
  const workOrderData = workOrder.sourceData || {};
  const totalBilled = formatQuantityBreakdown(getConsumedQuantityItems(workOrder)) || '0';
  const bills = workOrder.bills || [];

  return (
    <section className="work-order-history-panel" aria-label="Monthly bill history">
      <header className="work-order-history-header">
        <div>
          <p className="eyebrow">Contract ledger</p>
          <h3>
            Monthly Bill History — {getPlantLabel(workOrder.plant)} ({getContractorLabel(workOrder.contractor)})
          </h3>
          <p>
            {workOrder.startDate
              ? `Start date ${formatDocumentDate(workOrder.startDate)}`
              : 'Start date not set'}
            {workOrder.endDate
              ? ` · End date ${formatDocumentDate(workOrder.endDate)}`
              : workOrder.durationMonths
                ? ` · Duration ${workOrder.durationMonths} months`
                : ''}
          </p>
        </div>
        <div className="work-order-history-actions">
          {workOrder.document && (
            <button
              className="secondary-btn"
              type="button"
              disabled={Boolean(previewingDocumentId)}
              onClick={() => onPreview(workOrder.document)}
            >
              {previewingDocumentId === workOrder.document.id ? 'Opening...' : 'Work Order'}
            </button>
          )}
          <button className="secondary-btn" type="button" onClick={onExport}>Export</button>
          {canChangeStatus && (
            <button
              className="secondary-btn"
              type="button"
              onClick={() => onChangeStatus(workOrder)}
            >
              Mark {workOrder.active ? 'inactive' : 'active'}
            </button>
          )}
          <button className="work-order-add-contract" type="button" onClick={onAddBill}>
            + Add Monthly Bill
          </button>
        </div>
      </header>
      <table className="work-order-history-table">
        <thead>
          <tr>
            <th>Billing Month</th>
            <th>Monthly Billed Qty</th>
            <th>Bill No. / Reference</th>
            <th>Status</th>
            <th>Total Amount</th>
            <th><span className="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {bills.length === 0 ? (
            <tr>
              <td className="work-order-history-empty" colSpan="6">No monthly bills have been entered.</td>
            </tr>
          ) : bills.map((bill) => {
            const status = String(bill.approvalStatus || 'recorded').toLowerCase();
            const statusLabel = status.replace(/_/g, ' ')
              .replace(/\b\w/g, (letter) => letter.toUpperCase());
            const reference = bill.billNumber || '—';
            const billedQuantity = bill.lineItems?.length
              ? formatQuantityBreakdown(getLineItemQuantityTotals(bill.lineItems))
              : bill.quantityItems?.length
                ? formatQuantityBreakdown(bill.quantityItems)
                : formatQuantity(bill.quantity);
            const amount = bill.sourceData?.netAmount ??
              bill.sourceData?.grossAmount ??
              bill.sourceData?.taxableValue;

            return (
              <tr key={bill.id}>
                <td>{formatBillingMonth(bill.month)}</td>
                <td>
                  {billedQuantity}
                  {bill.lineItems?.length > 0 && (
                    <small>{bill.lineItems.map((item) =>
                      `${item.srNo ? `${item.srNo}. ` : ''}${item.itemCode}: ${formatQuantity(item.quantity)} ${item.uom}` +
                      `${item.rate === null ? '' : ` @ ${item.rate}`}` +
                      `${item.grossAmount === null ? '' : ` / ${item.grossAmount}`}`).join(' | ')}</small>
                  )}
                </td>
                <td>
                  <span className="work-order-reference">
                    {/^\d+$/.test(reference) ? `#${reference}` : reference}
                  </span>
                  {bill.sourceData?.documentNumber && (
                    <small>Voucher: {bill.sourceData.documentNumber}</small>
                  )}
                  {bill.sourceData?.billDate && (
                    <small>Bill date: {formatDocumentDate(bill.sourceData.billDate)}</small>
                  )}
                  {bill.sourceData?.voucherDate && (
                    <small>Voucher date: {formatDocumentDate(bill.sourceData.voucherDate)}</small>
                  )}
                </td>
                <td>
                  <span className={`work-order-bill-status status-${status}`}>
                    {statusLabel}
                  </span>
                </td>
                <td className="tabular-nums">{amount == null ? '—' : amount}</td>
                <td>
                  <div className="work-order-bill-actions">
                    <button className="secondary-btn" type="button" onClick={() => onEditBill(workOrder, bill)}>
                      Edit
                    </button>
                    <button className="danger-btn" type="button" onClick={() => onDeleteBill(workOrder, bill)}>
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {bills.length > 0 && (
          <tfoot>
            <tr>
              <th>Total Billed</th>
              <td>{totalBilled}</td>
              <td colSpan="2">{bills.length} {bills.length === 1 ? 'bill' : 'bills'}</td>
              <td colSpan="2" />
            </tr>
          </tfoot>
        )}
      </table>
      {(workOrder.lineItems?.length > 0 || Object.values(workOrderData).some(Boolean)) && (
        <details className="work-order-history-details">
          <summary>View contract details</summary>
          {workOrder.lineItems?.length > 0 && (
            <div className="work-order-item-breakdown">
              {workOrder.lineItems.map((item, index) => (
                <div key={`${item.itemCode}-${item.uom}-${index}`}>
                  <strong>{item.itemCode}</strong>
                  <span>{item.description || item.uom}</span>
                  <span>{formatQuantity(item.quantity)} {item.uom}</span>
                  <span>Completed: {formatQuantity(item.completedQuantity || 0)} {item.uom}</span>
                  <span>{formatQuantity(item.remainingQuantity || 0)} remaining</span>
                  <span>Rate: {item.rate ?? '—'} · Gross: {item.grossAmount ?? '—'}</span>
                </div>
              ))}
            </div>
          )}
          {Object.values(workOrderData).some(Boolean) && (
            <dl className="work-order-source-details">
              {[
                ['Division', workOrderData.division],
                ['Department', workOrderData.department],
                ['Cost Centre', workOrderData.costCentre],
                ['Contractor', workOrderData.contractorName],
                ['Contractor Address', workOrderData.contractorAddress],
                ['Vendor Code', workOrderData.vendorCode],
                ['PAN', workOrderData.pan],
                ['GSTIN', workOrderData.gstin],
                ['Subject', workOrderData.subject],
                ['Issue Date', formatDocumentDate(workOrderData.issueDate)],
                ['Voucher Date', formatDocumentDate(workOrderData.voucherDate)],
                ['Commencement', formatDocumentDate(workOrderData.scheduleFrom)],
                ['Completion', formatDocumentDate(workOrderData.scheduleTo)],
                ['Gross', workOrderData.grossAmount],
                ['Taxable Value', workOrderData.taxableValue],
                ['Net Amount', workOrderData.netAmount],
              ].filter(([, value]) => value).map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          )}
        </details>
      )}
    </section>
  );
}
