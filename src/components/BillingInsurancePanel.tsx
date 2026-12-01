import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  CreditCard,
  ShieldCheck,
  CheckCircle2,
  QrCode,
  Download,
  Plus,
  Search,
  Calendar,
  X,
  Clock,
  AlertCircle,
  ExternalLink,
  Printer,
  Tag,
  RefreshCw,
  Sliders,
  RotateCcw,
  Receipt
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadAccountStatementPdf, downloadPaymentReceiptPdf } from '../lib/pdfGenerators';

interface Props {
  userRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  refreshSignal: number;
  adminPaymentsOnly?: boolean;
}

const STAFF_BILL_ROLES = new Set([
  'admin',
  'department_admin',
  'accountant',
  'receptionist',
  'pharmacist',
  'lab_staff',
  'radiologist',
  'nurse',
  'doctor',
  'case_manager'
]);

const STAFF_CONFIRM_ROLES = new Set([
  'admin',
  'department_admin',
  'accountant',
  'receptionist',
  'case_manager',
  'pharmacist',
  'lab_staff',
  'nurse'
]);

function renderBillStatusBadge(statusRaw: string) {
  const s = String(statusRaw || 'pending').toLowerCase();
  if (s === 'paid') {
    return (
      <span className="print-badge-paid inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
        <CheckCircle2 className="w-3 h-3" /> Paid
      </span>
    );
  }
  if (s === 'verification_pending') {
    return (
      <span className="print-badge-verification inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
        <Clock className="w-3 h-3" /> Verification Pending
      </span>
    );
  }
  if (s === 'failed') {
    return (
      <span className="print-badge-failed inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300">
        <AlertCircle className="w-3 h-3" /> Failed
      </span>
    );
  }
  return (
    <span className="print-badge-pending inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300">
      <Clock className="w-3 h-3" /> Pending
    </span>
  );
}

export const BillingInsurancePanel: React.FC<Props> = ({
  userRole,
  onNotify,
  refreshSignal,
  adminPaymentsOnly = false
}) => {
  const isStaff = STAFF_BILL_ROLES.has(userRole);
  const canConfirmPayments = STAFF_CONFIRM_ROLES.has(userRole);
  const isAdmin = userRole === 'admin';

  const [bills, setBills] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [billingConfig, setBillingConfig] = useState<any>({
    hospitalName: 'CareLine HMS',
    hospitalAddress: '100 Medical Center Pkwy, Metro City',
    hospitalPhone: '+1-555-0100',
    upiId: 'carelinehms@upi',
    currency: 'INR',
    razorpayEnabled: false,
    razorpayKeyId: null
  });
  const [patients, setPatients] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [ledger, setLedger] = useState<any>(null);
  const [insurance, setInsurance] = useState<any>({ policies: [], cases: [] });
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [billTypeFilter, setBillTypeFilter] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Create Bill Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [billForm, setBillForm] = useState({
    patient_id: '',
    bill_type: 'consultation',
    description: '',
    amount: ''
  });

  // Pay Now Modal + QR
  const [payModalBill, setPayModalBill] = useState<any | null>(null);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');
  const [upiUri, setUpiUri] = useState<string>('');
  const [txnInput, setTxnInput] = useState('');
  const [submittingUpi, setSubmittingUpi] = useState(false);
  const [processingRazorpay, setProcessingRazorpay] = useState(false);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [applyingPromo, setApplyingPromo] = useState(false);

  // Finance Controls state (Refunds, Promos, Reconciliation, Income/Expense, Adjustments, Cashier Shift)
  const canManageFinance = ['admin', 'accountant', 'receptionist'].includes(userRole) && !adminPaymentsOnly;
  const [financeTab, setFinanceTab] = useState<'promos' | 'reconcile' | 'statement' | 'adjustments' | 'cashier'>('promos');
  const [refundBill, setRefundBill] = useState<any | null>(null);
  const [refundForm, setRefundForm] = useState({ amount: '', reason: '' });
  const [submittingRefund, setSubmittingRefund] = useState(false);
  const [promoCodes, setPromoCodes] = useState<any[]>([]);
  const [newPromo, setNewPromo] = useState({ code: '', description: '', discount_type: 'percent', discount_value: '10', min_bill_amount: '0' });
  const [reconciliations, setReconciliations] = useState<any[]>([]);
  const [incomeStatement, setIncomeStatement] = useState<any>(null);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [adjForm, setAdjForm] = useState({ invoice_id: '', adjustment_type: 'Write-off', amount: '', reason: '' });
  const [cashierData, setCashierData] = useState<{ closings: any[]; todayCollected: number }>({ closings: [], todayCollected: 0 });
  const [cashierForm, setCashierForm] = useState({ shift_date: new Date().toISOString().slice(0, 10), actual_cash: '', notes: '' });

  const [printInvoiceTarget, setPrintInvoiceTarget] = useState<{
    kind: 'bill' | 'invoice';
    ref: string;
    date: string;
    patientName: string;
    patientCode?: string;
    category: string;
    description: string;
    totalAmount: number;
    balanceDue: number;
    currencySymbol: string;
    status: string;
    transactionId?: string | null;
    items?: Array<{ description: string; category?: string; quantity: number; unit_price: number; line_total: number }>;
  } | null>(null);

  const loadFinance = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (billTypeFilter !== 'All') params.set('bill_type', billTypeFilter);
      if (fromDate) params.set('from_date', fromDate);
      if (toDate) params.set('to_date', toDate);
      if (searchTerm.trim()) params.set('q', searchTerm.trim());
      const qs = params.toString() ? `?${params.toString()}` : '';

      if (adminPaymentsOnly && isAdmin) {
        const [payRes, cfgRes] = await Promise.all([
          apiRequest<{ payments: any[]; summary: any }>(`/api/admin/payments${qs}`),
          apiRequest<{ config: any }>('/api/billing/config').catch(() => null)
        ]);
        setBills(payRes.payments || []);
        setSummary(payRes.summary || null);
        if (cfgRes?.config) setBillingConfig(cfgRes.config);
      } else {
        const billsRes = await apiRequest<{ bills: any[]; config: any }>(`/api/billing/bills${qs}`);
        setBills(billsRes.bills || []);
        if (billsRes.config) setBillingConfig(billsRes.config);

        const invRes = await apiRequest('/api/billing/invoices').catch(() => ({ invoices: [] }));
        setInvoices(invRes.invoices || []);
        if (['admin', 'accountant', 'receptionist'].includes(userRole)) {
          const [ledRes, promoRes, recRes, stmtRes, adjRes, cashRes] = await Promise.all([
            apiRequest('/api/billing/ledger').catch(() => null),
            apiRequest('/api/billing/promo-codes').catch(() => ({ promoCodes: [] })),
            apiRequest('/api/billing/reconciliations').catch(() => ({ reconciliations: [] })),
            apiRequest('/api/billing/statements/income-expense').catch(() => null),
            apiRequest('/api/billing/adjustments').catch(() => ({ adjustments: [] })),
            apiRequest('/api/billing/cashier-reconciliation').catch(() => ({ closings: [], todayCollected: 0 })),
          ]);
          setLedger(ledRes);
          setPromoCodes(promoRes.promoCodes || []);
          setReconciliations(recRes.reconciliations || []);
          setIncomeStatement(stmtRes);
          setAdjustments(adjRes.adjustments || []);
          setCashierData(cashRes);
        }
        if (['admin', 'accountant', 'case_manager'].includes(userRole)) {
          const insRes = await apiRequest('/api/insurance/overview').catch(() => ({ policies: [], cases: [] }));
          setInsurance(insRes);
        }
      }
    } catch (e: any) {
      onNotify(e.message || 'Finance view restricted for current role', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFinance();
  }, [userRole, refreshSignal, statusFilter, billTypeFilter, fromDate, toDate, adminPaymentsOnly]);

  useEffect(() => {
    if (!isStaff) return;
    apiRequest<{ patients: any[] }>('/api/patients')
      .then((res) => {
        const list = res.patients || [];
        setPatients(list);
        if (!billForm.patient_id && list[0]) {
          setBillForm((prev) => ({ ...prev, patient_id: String(list[0].id) }));
        }
      })
      .catch(() => {});
  }, [isStaff]);

  const openPayModal = async (bill: any) => {
    setPayModalBill(bill);
    setTxnInput(bill.transaction_id || '');
    setPromoInput(bill.promo_code || '');
    const amountStr = Number(bill.amount || 0).toFixed(2);
    const uri = `upi://pay?pa=${encodeURIComponent(billingConfig.upiId || 'carelinehms@upi')}&pn=${encodeURIComponent(billingConfig.hospitalName || 'CareLine HMS')}&am=${amountStr}&cu=INR&tn=${encodeURIComponent(bill.payment_ref)}`;
    setUpiUri(uri);
    try {
      const dataUrl = await QRCode.toDataURL(uri, { width: 240, margin: 1 });
      setUpiQrDataUrl(dataUrl);
    } catch {
      setUpiQrDataUrl('');
    }
  };

  const handleApplyPromo = async () => {
    if (!payModalBill || !promoInput.trim()) return;
    setApplyingPromo(true);
    try {
      const res = await apiRequest<{ bill: any; discountAmount: number }>(`/api/billing/bills/${payModalBill.id}/apply-promo`, {
        method: 'POST',
        body: { code: promoInput.trim() },
      });
      if (res.bill) {
        await openPayModal(res.bill);
      }
      onNotify(`Promo applied: saved ₹${Number(res.discountAmount || 0).toFixed(2)}.`, 'success');
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Could not apply promo code.', 'error');
    } finally {
      setApplyingPromo(false);
    }
  };

  const handleProcessRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundBill) return;
    setSubmittingRefund(true);
    try {
      await apiRequest('/api/billing/refunds', {
        method: 'POST',
        body: {
          bill_id: refundBill.id,
          amount: refundForm.amount ? Number(refundForm.amount) : Number(refundBill.amount),
          reason: refundForm.reason.trim() || 'Billing refund',
        },
      });
      onNotify(`Refund processed for ${refundBill.payment_ref}.`, 'success');
      setRefundBill(null);
      setRefundForm({ amount: '', reason: '' });
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Failed processing refund.', 'error');
    } finally {
      setSubmittingRefund(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/billing/promo-codes', {
        method: 'POST',
        body: {
          ...newPromo,
          discount_value: Number(newPromo.discount_value),
          min_bill_amount: Number(newPromo.min_bill_amount || 0),
        },
      });
      onNotify(`Promo code ${newPromo.code.toUpperCase()} created.`, 'success');
      setNewPromo({ code: '', description: '', discount_type: 'percent', discount_value: '10', min_bill_amount: '0' });
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Could not create promo code.', 'error');
    }
  };

  const handleRunReconciliation = async () => {
    try {
      const res = await apiRequest<{ reconciliation: any }>('/api/billing/reconcile', { method: 'POST', body: {} });
      onNotify(`Reconciliation ${res.reconciliation?.reconciliation_ref}: ${res.reconciliation?.mismatches_found || 0} discrepancy(s).`, 'success');
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Reconciliation failed.', 'error');
    }
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/billing/adjustments', {
        method: 'POST',
        body: {
          invoice_id: adjForm.invoice_id ? Number(adjForm.invoice_id) : null,
          adjustment_type: adjForm.adjustment_type,
          amount: Number(adjForm.amount),
          reason: adjForm.reason.trim(),
        },
      });
      onNotify('Financial adjustment recorded & audited.', 'success');
      setAdjForm({ invoice_id: '', adjustment_type: 'Write-off', amount: '', reason: '' });
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Could not save adjustment.', 'error');
    }
  };

  const handleCloseCashierShift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ reconciliation: any }>('/api/billing/cashier-reconciliation', {
        method: 'POST',
        body: {
          shift_date: cashierForm.shift_date,
          actual_cash: Number(cashierForm.actual_cash),
          notes: cashierForm.notes.trim(),
        },
      });
      onNotify(`Shift ${res.reconciliation?.shift_ref} closed (${res.reconciliation?.status}).`, 'success');
      setCashierForm({ shift_date: new Date().toISOString().slice(0, 10), actual_cash: '', notes: '' });
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Shift closing failed.', 'error');
    }
  };

  const handleCreateBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiRequest('/api/billing/bills', {
        method: 'POST',
        body: {
          patient_id: Number(billForm.patient_id),
          bill_type: billForm.bill_type,
          description: billForm.description.trim(),
          amount: Number(billForm.amount)
        }
      });
      onNotify('Patient bill created and sent to patient.', 'success');
      setCreateOpen(false);
      setBillForm((prev) => ({ ...prev, description: '', amount: '' }));
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Could not create bill.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSubmitUpi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalBill) return;
    setSubmittingUpi(true);
    try {
      const res = await apiRequest<{ message: string }>(`/api/billing/bills/${payModalBill.id}/submit-upi`, {
        method: 'POST',
        body: { transaction_id: txnInput.trim() }
      });
      onNotify(res.message || 'UPI Transaction ID submitted for staff verification.', 'success');
      setPayModalBill(null);
      setTxnInput('');
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Failed submitting UPI Transaction ID.', 'error');
    } finally {
      setSubmittingUpi(false);
    }
  };

  const handleRazorpayPay = async (bill: any) => {
    setProcessingRazorpay(true);
    try {
      const order = await apiRequest<{ orderId: string; amountPaise: number; currency: string; keyId: string }>(
        `/api/billing/bills/${bill.id}/create-razorpay-order`,
        { method: 'POST', body: {} }
      );
      if (!(window as any).Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://checkout.razorpay.com/v1/checkout.js';
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Could not load Razorpay checkout SDK.'));
          document.body.appendChild(script);
        });
      }
      const rzp = new (window as any).Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: billingConfig.hospitalName,
        description: `${bill.payment_ref} · ${bill.description}`,
        order_id: order.orderId,
        handler: async (response: any) => {
          try {
            await apiRequest(`/api/billing/bills/${bill.id}/verify-razorpay`, {
              method: 'POST',
              body: {
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature
              }
            });
            onNotify('Online payment verified and marked Paid.', 'success');
            setPayModalBill(null);
            loadFinance();
          } catch (verErr: any) {
            onNotify(verErr.message || 'Razorpay signature verification failed.', 'error');
          }
        }
      });
      rzp.open();
    } catch (err: any) {
      onNotify(err.message || 'Online checkout unavailable; please pay via UPI QR.', 'error');
    } finally {
      setProcessingRazorpay(false);
    }
  };

  const handleConfirmPayment = async (bill: any, decision: 'paid' | 'failed') => {
    setConfirmingId(bill.id);
    try {
      await apiRequest(`/api/billing/bills/${bill.id}/confirm`, {
        method: 'POST',
        body: { decision }
      });
      onNotify(
        decision === 'paid'
          ? `Payment confirmed for ${bill.payment_ref}. Receipt ready.`
          : `Payment marked failed for ${bill.payment_ref}.`,
        decision === 'paid' ? 'success' : 'error'
      );
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Confirmation failed.', 'error');
    } finally {
      setConfirmingId(null);
    }
  };

  const handleDownloadReceipt = async (bill: any) => {
    try {
      await downloadPaymentReceiptPdf(bill, billingConfig);
      onNotify(`Downloaded receipt PDF for ${bill.payment_ref}.`, 'success');
    } catch (err: any) {
      onNotify(err.message || 'Could not generate receipt PDF.', 'error');
    }
  };

  const handlePay = async (inv: any) => {
    try {
      await apiRequest('/api/billing/payments', {
        method: 'POST',
        body: {
          invoice_id: inv.id,
          amount: Number(inv.balance_due),
          method: 'Card Payment',
          idempotency_key: `ui-${inv.id}-${Date.now()}`,
        },
      });
      onNotify(`Payment recorded for ${inv.invoice_number}.`, 'success');
      loadFinance();
    } catch (err: any) {
      onNotify(err.message || 'Payment failed', 'error');
    }
  };

  const displayedBills = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return bills;
    return bills.filter(
      (b) =>
        String(b.payment_ref || '').toLowerCase().includes(q) ||
        String(b.patient_name || '').toLowerCase().includes(q) ||
        String(b.description || '').toLowerCase().includes(q) ||
        String(b.transaction_id || '').toLowerCase().includes(q)
    );
  }, [bills, searchTerm]);

  const triggerInvoicePrint = () => {
    document.body.classList.add('invoice-print-mode');
    const cleanup = () => {
      document.body.classList.remove('invoice-print-mode');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      window.print();
    } finally {
      setTimeout(cleanup, 600);
    }
  };

  return (
    <div className="print-billing-invoice space-y-6">
      <div className="print-hide-when-isolated space-y-6">
        <div className="print-only print-doc-header">
          <div>
            <div className="text-lg font-bold tracking-tight text-slate-900">{billingConfig.hospitalName} · Billing &amp; Financial Ledger</div>
            <div className="text-xs text-slate-600">{billingConfig.hospitalAddress} · Tel: {billingConfig.hospitalPhone}</div>
          </div>
          <div className="text-right text-xs text-slate-600">
            <div className="font-bold uppercase tracking-wider text-slate-900">Billing &amp; Invoice Statement</div>
            <div>Printed: {new Date().toLocaleString()}</div>
            <div>Bills Shown: {displayedBills.length}</div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {adminPaymentsOnly
                ? 'All Hospital Payments & Bills'
                : userRole === 'patient'
                  ? 'My Bills & QR Payments'
                  : 'Billing, QR Payments & Insurance Claims'}
            </h2>
            <p className="no-print text-sm text-slate-500 dark:text-slate-400 mt-1">
              {userRole === 'patient'
                ? 'Scan the hospital UPI QR code to pay pending bills, submit your transaction ID, and download verified PDF receipts.'
                : 'Create patient bills, verify patient UPI transaction IDs, reconcile invoices, and manage TPA claims.'}
            </p>
          </div>
          <div className="no-print flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() =>
                downloadAccountStatementPdf(
                  displayedBills,
                  userRole === 'patient' ? (displayedBills[0]?.patient_name || 'Patient Account') : 'Hospital Consolidated Accounts',
                  billingConfig
                )
              }
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl text-xs font-semibold shadow-xs"
              title="Download Branded Account Statement PDF"
            >
              <Download className="w-4 h-4 text-emerald-400" />
              <span>Statement PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold shadow-xs"
              title="Print Billing Statement"
            >
              <Printer className="w-4 h-4" />
              <span>Print Statement</span>
            </button>
            {isStaff && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Create Patient Bill</span>
              </button>
            )}
          </div>
        </div>

      {/* ADMIN PAYMENTS SUMMARY */}
      {adminPaymentsOnly && summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Paid Total</span>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 font-mono">₹{Number(summary.paidTotal || 0).toLocaleString()}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Verification Pending</span>
            <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 font-mono">₹{Number(summary.verificationPendingTotal || 0).toLocaleString()}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pending Payment</span>
            <p className="text-2xl font-bold text-orange-600 dark:text-orange-400 mt-1 font-mono">₹{Number(summary.pendingTotal || 0).toLocaleString()}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Failed / Disputed</span>
            <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1 font-mono">₹{Number(summary.failedTotal || 0).toLocaleString()}</p>
          </div>
        </div>
      )}

      {!adminPaymentsOnly && ledger?.totals && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Invoiced</span>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">${ledger.totals.totalInvoiced}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Collected</span>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">${ledger.totals.totalCollected}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Outstanding Due</span>
            <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">${ledger.totals.totalOutstanding}</p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Operating Expenses</span>
            <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">${ledger.totals.totalExpenses}</p>
          </div>
        </div>
      )}

      {/* BILLS FILTERS */}
      <div className="no-print bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by bill ref, patient name, description, or transaction ID..."
            className="w-full pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold text-slate-700 dark:text-slate-200"
        >
          <option value="All">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="verification_pending">Verification Pending</option>
          <option value="paid">Paid</option>
          <option value="failed">Failed</option>
        </select>
        <select
          value={billTypeFilter}
          onChange={(e) => setBillTypeFilter(e.target.value)}
          className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold text-slate-700 dark:text-slate-200"
        >
          <option value="All">All Bill Types</option>
          <option value="consultation">Consultation</option>
          <option value="lab test">Lab Test</option>
          <option value="medicine">Medicine</option>
          <option value="room">Room</option>
          <option value="other">Other</option>
        </select>
        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-xl">
          <Calendar className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="bg-transparent" />
          <span className="text-slate-400 dark:text-slate-500">to</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="bg-transparent" />
        </div>
      </div>

      {/* BILLS & QR PAYMENTS TABLE */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <QrCode className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
              {userRole === 'patient' ? 'My Bills' : 'Patient Bills & UPI Payments'} ({displayedBills.length})
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">UPI: {billingConfig.upiId}</span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">Loading bills...</div>
        ) : displayedBills.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-500">No bills match the selected filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase">
                  <th className="p-4">Bill Ref</th>
                  <th className="p-4">Patient</th>
                  <th className="p-4">Type & Description</th>
                  <th className="p-4">Amount</th>
                  <th className="p-4">Transaction ID</th>
                  <th className="p-4">Status</th>
                  <th className="p-4 text-right print-hide-col">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayedBills.map((bill) => {
                  const status = String(bill.status || 'pending').toLowerCase();
                  return (
                    <tr key={bill.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="p-4 text-xs">
                        <div className="font-mono font-bold text-blue-700 dark:text-blue-400">{bill.payment_ref}</div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono">{String(bill.created_at || '').slice(0, 10)}</div>
                      </td>
                      <td className="p-4 text-xs">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{bill.patient_name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{bill.patient_code}</div>
                      </td>
                      <td className="p-4 text-xs">
                        <span className="uppercase text-[10px] font-bold text-slate-500 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                          {bill.bill_type || 'other'}
                        </span>
                        <div className="text-slate-800 dark:text-slate-200 font-medium mt-1">{bill.description}</div>
                      </td>
                      <td className="p-4 text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                        ₹{Number(bill.amount || 0).toFixed(2)}
                      </td>
                      <td className="p-4 text-xs font-mono text-slate-600 dark:text-slate-400">
                        {bill.transaction_id || '—'}
                      </td>
                      <td className="p-4">{renderBillStatusBadge(status)}</td>
                      <td className="p-4 text-right print-hide-col">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPrintInvoiceTarget({
                                kind: 'bill',
                                ref: bill.payment_ref,
                                date: String(bill.created_at || '').slice(0, 10),
                                patientName: bill.patient_name || 'Patient',
                                patientCode: bill.patient_code,
                                category: String(bill.bill_type || 'Medical Service').toUpperCase(),
                                description: bill.description || 'Hospital Services',
                                totalAmount: Number(bill.amount || 0),
                                balanceDue: status === 'paid' ? 0 : Number(bill.amount || 0),
                                currencySymbol: '₹',
                                status: bill.status || 'pending',
                                transactionId: bill.transaction_id,
                                items: Array.isArray(bill.items) ? bill.items : undefined
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold"
                            title="Print Invoice"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Print</span>
                          </button>
                          {(status === 'pending' || status === 'failed') && (
                            <button
                              type="button"
                              onClick={() => openPayModal(bill)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              <span>Pay Now</span>
                            </button>
                          )}
                          {canConfirmPayments && status !== 'paid' && (
                            <>
                              <button
                                type="button"
                                disabled={confirmingId === bill.id}
                                onClick={() => handleConfirmPayment(bill, 'paid')}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-semibold"
                              >
                                Confirm Paid
                              </button>
                              {status === 'verification_pending' && (
                                <button
                                  type="button"
                                  disabled={confirmingId === bill.id}
                                  onClick={() => handleConfirmPayment(bill, 'failed')}
                                  className="px-2.5 py-1.5 bg-rose-100 dark:bg-rose-950/60 hover:bg-rose-200 dark:hover:bg-rose-900/70 text-rose-800 dark:text-rose-300 rounded-lg text-xs font-semibold"
                                >
                                  Reject
                                </button>
                              )}
                            </>
                          )}
                          {status === 'paid' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleDownloadReceipt(bill)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 text-white rounded-lg text-xs font-semibold"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download Receipt</span>
                              </button>
                              {canManageFinance && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRefundBill(bill);
                                    setRefundForm({ amount: String(bill.amount || ''), reason: '' });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-rose-700 dark:text-rose-300 rounded-lg text-xs font-semibold"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Refund</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* EXISTING INVOICES & INSURANCE SECTION (preserved when not in Admin-only Payments subpage) */}
      {!adminPaymentsOnly && (
        <>
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center space-x-2">
              <CreditCard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">Patient Invoices</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase">
                    <th className="p-4">Invoice #</th>
                    <th className="p-4">Patient</th>
                    <th className="p-4">Description</th>
                    <th className="p-4">Total</th>
                    <th className="p-4">Balance Due</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-right print-hide-col">Settle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-4 font-mono text-xs text-blue-600 dark:text-blue-400 font-semibold">{inv.invoice_number}</td>
                      <td className="p-4 text-xs font-semibold text-slate-900 dark:text-slate-100">{inv.patient_name}</td>
                      <td className="p-4 text-xs text-slate-700 dark:text-slate-300">{inv.description}</td>
                      <td className="p-4 text-xs font-mono text-slate-800 dark:text-slate-200">${Number(inv.total_amount).toFixed(2)}</td>
                      <td className="p-4 text-xs font-mono font-bold text-slate-900 dark:text-slate-100">${Number(inv.balance_due).toFixed(2)}</td>
                      <td className="p-4 text-xs font-semibold text-slate-800 dark:text-slate-200">{inv.status}</td>
                      <td className="p-4 text-right print-hide-col">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPrintInvoiceTarget({
                                kind: 'invoice',
                                ref: inv.invoice_number,
                                date: String(inv.created_at || new Date().toISOString()).slice(0, 10),
                                patientName: inv.patient_name || 'Patient',
                                patientCode: inv.patient_code,
                                category: 'HOSPITAL INVOICE',
                                description: inv.description || 'Clinical Billing Charges',
                                totalAmount: Number(inv.total_amount || 0),
                                balanceDue: Number(inv.balance_due || 0),
                                currencySymbol: '$',
                                status: inv.status || (Number(inv.balance_due) > 0 ? 'Pending' : 'Paid'),
                                items: Array.isArray(inv.items) ? inv.items : undefined
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold"
                            title="Print Invoice"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Print</span>
                          </button>
                          {Number(inv.balance_due) > 0 ? (
                            <button onClick={() => handlePay(inv)} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold">
                              Pay Full Due
                            </button>
                          ) : (
                            <span className="inline-flex items-center text-xs text-emerald-700 dark:text-emerald-400 font-semibold gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Settled
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {insurance.cases?.length > 0 && (
            <div className="print-avoid-break bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-3">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">Insurance Pre-Authorizations & Claims</h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {insurance.cases.map((c: any) => (
                  <div key={c.id} className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{c.case_ref} · {c.patient_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">{c.provider_name} · Policy {c.policy_number} · Est. ${c.estimated_amount}</div>
                    </div>
                    <span className="font-semibold text-indigo-700 dark:text-indigo-400">{c.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {canManageFinance && (
            <div className="no-print bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">Accounting, Reconciliation &amp; Controls</h3>
                </div>
                <div className="flex flex-wrap gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {[
                    { id: 'promos', label: 'Promo Codes' },
                    { id: 'reconcile', label: 'Reconciliation' },
                    { id: 'statement', label: 'Income / Expense' },
                    { id: 'adjustments', label: 'Adjustments' },
                    { id: 'cashier', label: 'Cashier Closing' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFinanceTab(tab.id as any)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        financeTab === tab.id ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5 text-xs space-y-4">
                {financeTab === 'promos' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <form onSubmit={handleCreatePromo} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 space-y-2.5">
                      <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-blue-600" /> Create Promo Code
                      </div>
                      <input required placeholder="Code (e.g., HEALTH15)" value={newPromo.code} onChange={(e) => setNewPromo({ ...newPromo, code: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg uppercase font-mono" />
                      <input placeholder="Description" value={newPromo.description} onChange={(e) => setNewPromo({ ...newPromo, description: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg" />
                      <div className="grid grid-cols-2 gap-2">
                        <select value={newPromo.discount_type} onChange={(e) => setNewPromo({ ...newPromo, discount_type: e.target.value })} className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                          <option value="percent">Percent (%)</option>
                          <option value="flat">Flat (₹)</option>
                        </select>
                        <input required type="number" min="1" step="0.01" placeholder="Value" value={newPromo.discount_value} onChange={(e) => setNewPromo({ ...newPromo, discount_value: e.target.value })} className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono" />
                      </div>
                      <button type="submit" className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold">Save Promo Code</button>
                    </form>
                    <div className="lg:col-span-2 space-y-2">
                      {promoCodes.length === 0 ? <p className="text-slate-400">No promo codes created yet.</p> : promoCodes.map((pc: any) => (
                        <div key={pc.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{pc.code}</span>
                            <span className="ml-2 text-slate-600 dark:text-slate-300">{pc.discount_type === 'percent' ? `${pc.discount_value}% off` : `₹${pc.discount_value} flat`}</span>
                            {pc.description && <div className="text-[11px] text-slate-400">{pc.description}</div>}
                          </div>
                          <span className="font-mono text-slate-500">Uses: {pc.used_count || 0}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {financeTab === 'reconcile' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="text-slate-600 dark:text-slate-300">Verify ledger totals against paid bills and detect late-payment hold conflicts.</p>
                      <button type="button" onClick={handleRunReconciliation} className="px-4 py-2 bg-slate-900 dark:bg-blue-600 text-white rounded-xl font-semibold inline-flex items-center gap-1.5">
                        <RefreshCw className="w-3.5 h-3.5" /> Run Reconciliation Now
                      </button>
                    </div>
                    <div className="space-y-2">
                      {reconciliations.map((rec: any) => (
                        <div key={rec.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-blue-600">{rec.reconciliation_ref}</span> · <span>{rec.notes}</span>
                          </div>
                          <span className="font-mono text-slate-500">Checked: {rec.bills_checked} · Discrepancies: {rec.mismatches_found}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {financeTab === 'statement' && incomeStatement && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                        <div className="text-emerald-700 dark:text-emerald-300 font-semibold">Gross Collections</div>
                        <div className="text-lg font-mono font-bold text-emerald-800 dark:text-emerald-200">₹{Number(incomeStatement.totalIncome || 0).toFixed(2)}</div>
                      </div>
                      <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                        <div className="text-rose-700 dark:text-rose-300 font-semibold">Refunds Issued</div>
                        <div className="text-lg font-mono font-bold text-rose-800 dark:text-rose-200">₹{Number(incomeStatement.totalRefunds || 0).toFixed(2)}</div>
                      </div>
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                        <div className="text-amber-700 dark:text-amber-300 font-semibold">Operating Expenses</div>
                        <div className="text-lg font-mono font-bold text-amber-800 dark:text-amber-200">₹{Number(incomeStatement.totalExpenses || 0).toFixed(2)}</div>
                      </div>
                      <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                        <div className="text-blue-700 dark:text-blue-300 font-semibold">Net Position</div>
                        <div className="text-lg font-mono font-bold text-blue-800 dark:text-blue-200">₹{Number(incomeStatement.netPosition || 0).toFixed(2)}</div>
                      </div>
                    </div>
                  </div>
                )}

                {financeTab === 'adjustments' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <form onSubmit={handleCreateAdjustment} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 space-y-2.5">
                      <div className="font-bold text-slate-900 dark:text-slate-100">Record Financial Adjustment</div>
                      <select value={adjForm.invoice_id} onChange={(e) => setAdjForm({ ...adjForm, invoice_id: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                        <option value="">General Ledger (Optional Invoice)</option>
                        {invoices.map((inv) => <option key={inv.id} value={inv.id}>{inv.invoice_number} — {inv.patient_name}</option>)}
                      </select>
                      <div className="grid grid-cols-2 gap-2">
                        <select value={adjForm.adjustment_type} onChange={(e) => setAdjForm({ ...adjForm, adjustment_type: e.target.value })} className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                          <option value="Write-off">Write-off</option>
                          <option value="Credit Note">Credit Note</option>
                          <option value="Correction">Correction</option>
                        </select>
                        <input required type="number" step="0.01" placeholder="Amount (- for credit)" value={adjForm.amount} onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })} className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono" />
                      </div>
                      <input required minLength={4} placeholder="Mandatory audit reason *" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg" />
                      <button type="submit" className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold">Post Adjustment</button>
                    </form>
                    <div className="lg:col-span-2 space-y-2">
                      {adjustments.length === 0 ? <p className="text-slate-400">No financial adjustments recorded.</p> : adjustments.map((a: any) => (
                        <div key={a.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold text-blue-600">{a.adjustment_ref}</span> · <strong>{a.adjustment_type}</strong>
                            <div className="text-slate-600 dark:text-slate-300">{a.reason}</div>
                          </div>
                          <span className="font-mono font-bold">₹{Number(a.amount).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {financeTab === 'cashier' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    <form onSubmit={handleCloseCashierShift} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 space-y-2.5">
                      <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Receipt className="w-3.5 h-3.5 text-emerald-600" /> Cashier Shift Closing
                      </div>
                      <div className="text-[11px] text-slate-500">System collected today: <strong>₹{Number(cashierData.todayCollected || 0).toFixed(2)}</strong></div>
                      <input type="date" value={cashierForm.shift_date} onChange={(e) => setCashierForm({ ...cashierForm, shift_date: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg" />
                      <input required type="number" min="0" step="0.01" placeholder="Actual Cash Drawer Count *" value={cashierForm.actual_cash} onChange={(e) => setCashierForm({ ...cashierForm, actual_cash: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg font-mono" />
                      <input placeholder="Shift notes" value={cashierForm.notes} onChange={(e) => setCashierForm({ ...cashierForm, notes: e.target.value })} className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg" />
                      <button type="submit" className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold">Close Shift</button>
                    </form>
                    <div className="lg:col-span-2 space-y-2">
                      {cashierData.closings.length === 0 ? <p className="text-slate-400">No shift closings logged yet.</p> : cashierData.closings.map((cl: any) => (
                        <div key={cl.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700 flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold text-blue-600">{cl.shift_ref}</span> · <span>{cl.shift_date}</span>
                            <div className="text-[11px] text-slate-500">Expected ₹{Number(cl.expected_cash).toFixed(2)} vs Actual ₹{Number(cl.actual_cash).toFixed(2)}</div>
                          </div>
                          <span className={`px-2 py-0.5 rounded font-semibold ${cl.status === 'Balanced' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                            {cl.status} (Var ₹{Number(cl.variance).toFixed(2)})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

        <div className="print-only print-doc-footer">
          <span>{billingConfig.hospitalName} · Accounts &amp; Patient Billing Department</span>
          <span>UPI: {billingConfig.upiId}</span>
        </div>
      </div>

      {/* CREATE PATIENT BILL MODAL */}
      {createOpen && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <form onSubmit={handleCreateBill} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Create Patient Bill</h3>
              <button type="button" onClick={() => setCreateOpen(false)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200" /></button>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Patient *</label>
              <select
                required
                value={billForm.patient_id}
                onChange={(e) => setBillForm({ ...billForm, patient_id: e.target.value })}
                className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl"
              >
                <option value="">Select patient...</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>{p.full_name} ({p.patient_code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Bill Type *</label>
              <select
                required
                value={billForm.bill_type}
                onChange={(e) => setBillForm({ ...billForm, bill_type: e.target.value })}
                className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl"
              >
                <option value="consultation">Consultation</option>
                <option value="lab test">Lab Test</option>
                <option value="medicine">Medicine</option>
                <option value="room">Room</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Description *</label>
              <input
                required
                placeholder="e.g., Cardiology Specialist Consultation & ECG"
                value={billForm.description}
                onChange={(e) => setBillForm({ ...billForm, description: e.target.value })}
                className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Amount (INR) *</label>
              <input
                required
                type="number"
                min="1"
                step="0.01"
                placeholder="500.00"
                value={billForm.amount}
                onChange={(e) => setBillForm({ ...billForm, amount: e.target.value })}
                className="w-full px-3 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl font-mono"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={creating} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold">
                {creating ? 'Creating...' : 'Create Bill'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* UPI QR PAYMENT MODAL */}
      {payModalBill && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Scan & Pay via UPI</h3>
                <p className="text-slate-500 dark:text-slate-400 font-mono">{payModalBill.payment_ref}</p>
              </div>
              <button type="button" onClick={() => setPayModalBill(null)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200" /></button>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 flex flex-col items-center text-center space-y-3">
              {upiQrDataUrl ? (
                <img src={upiQrDataUrl} alt="UPI Payment QR Code" className="w-48 h-48 rounded-xl border border-slate-200 bg-white p-2" />
              ) : (
                <div className="w-48 h-48 rounded-xl bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-300">Generating QR...</div>
              )}
              <div className="space-y-1">
                <div className="text-2xl font-bold font-mono text-slate-900 dark:text-slate-100">₹{Number(payModalBill.amount || 0).toFixed(2)}</div>
                {payModalBill.promo_code && (
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    Promo {payModalBill.promo_code} applied (−₹{Number(payModalBill.discount_amount || 0).toFixed(2)})
                  </div>
                )}
                <div className="font-bold text-sm text-blue-700 dark:text-blue-400">{billingConfig.hospitalName}</div>
                <div className="text-slate-600 dark:text-slate-300">{payModalBill.bill_type?.toUpperCase()} · {payModalBill.description}</div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">UPI ID: {billingConfig.upiId}</div>
              </div>
              {upiUri && (
                <a
                  href={upiUri}
                  className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                >
                  <span>Open in UPI App</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            {!payModalBill.promo_code && (
              <div className="flex items-center gap-2">
                <input
                  placeholder="Promo / Discount Code"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value)}
                  className="flex-1 px-3 py-2 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl uppercase font-mono"
                />
                <button
                  type="button"
                  disabled={applyingPromo || !promoInput.trim()}
                  onClick={handleApplyPromo}
                  className="px-3.5 py-2 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl font-semibold"
                >
                  {applyingPromo ? 'Applying...' : 'Apply'}
                </button>
              </div>
            )}

            <form onSubmit={handleSubmitUpi} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Enter UPI Transaction ID / UTR *
                </label>
                <input
                  required
                  minLength={6}
                  placeholder="e.g., 432819045612"
                  value={txnInput}
                  onChange={(e) => setTxnInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl font-mono"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  After submission, status becomes <strong>Verification Pending</strong> until confirmed by hospital staff.
                </p>
              </div>
              <button
                type="submit"
                disabled={submittingUpi}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl font-semibold"
              >
                {submittingUpi ? 'Submitting...' : 'Submit UPI Transaction ID'}
              </button>
            </form>

            {billingConfig.razorpayEnabled && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <button
                  type="button"
                  disabled={processingRazorpay}
                  onClick={() => handleRazorpayPay(payModalBill)}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl font-semibold"
                >
                  {processingRazorpay ? 'Opening Razorpay...' : 'Pay Online (Razorpay Test Mode)'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PROCESS REFUND MODAL */}
      {refundBill && (
        <div className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <form onSubmit={handleProcessRefund} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Issue Billing Refund</h3>
                <p className="font-mono text-slate-500">{refundBill.payment_ref} · {refundBill.patient_name}</p>
              </div>
              <button type="button" onClick={() => setRefundBill(null)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Refund Amount (Max ₹{Number(refundBill.amount).toFixed(2)})</label>
              <input
                required
                type="number"
                min="1"
                max={Number(refundBill.amount)}
                step="0.01"
                value={refundForm.amount}
                onChange={(e) => setRefundForm({ ...refundForm, amount: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Refund Reason *</label>
              <input
                required
                placeholder="e.g., Duplicate payment or cancelled consultation"
                value={refundForm.reason}
                onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
                className="w-full px-3 py-2 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 rounded-xl"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setRefundBill(null)} className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold">Cancel</button>
              <button type="submit" disabled={submittingRefund} className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold">
                {submittingRefund ? 'Processing...' : 'Confirm Refund'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRINTABLE INVOICE / BILL SHEET MODAL */}
      {printInvoiceTarget && (
        <div className="print-modal-backdrop fixed inset-0 bg-slate-900/50 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div id="invoice-print-sheet" className="print-modal-panel bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-5 text-xs shadow-xl max-h-[92vh] overflow-y-auto">
            <div className="no-print flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">Printable Billing Invoice</h3>
                <p className="text-slate-500 dark:text-slate-400 font-mono">{printInvoiceTarget.ref}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={triggerInvoicePrint}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-xl font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Invoice</span>
                </button>
                <button type="button" onClick={() => setPrintInvoiceTarget(null)} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="print-doc-header flex items-start justify-between border-b-2 border-slate-900 dark:border-slate-700 pb-4">
              <div>
                <div className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">{billingConfig.hospitalName}</div>
                <div className="text-xs text-slate-600 dark:text-slate-400">{billingConfig.hospitalAddress}</div>
                <div className="text-xs text-slate-600 dark:text-slate-400">Tel: {billingConfig.hospitalPhone} · UPI: {billingConfig.upiId}</div>
              </div>
              <div className="text-right space-y-1">
                <div className="text-sm font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">Tax Invoice / Bill</div>
                <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">{printInvoiceTarget.ref}</div>
                <div className="text-slate-500 dark:text-slate-400">Date: {printInvoiceTarget.date}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Billed To</div>
                <div className="font-bold text-sm text-slate-900 dark:text-slate-100">{printInvoiceTarget.patientName}</div>
                {printInvoiceTarget.patientCode && (
                  <div className="font-mono text-slate-600 dark:text-slate-300">MRN: {printInvoiceTarget.patientCode}</div>
                )}
              </div>
              <div className="sm:text-right space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Payment Status</div>
                <div>{renderBillStatusBadge(printInvoiceTarget.status)}</div>
                {printInvoiceTarget.transactionId && (
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    Txn / UTR: {printInvoiceTarget.transactionId}
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase">
                    <th className="p-3">Category</th>
                    <th className="p-3">Description</th>
                    <th className="p-3 text-right">Qty</th>
                    <th className="p-3 text-right">Unit Price</th>
                    <th className="p-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                  {(printInvoiceTarget.items && printInvoiceTarget.items.length > 0
                    ? printInvoiceTarget.items
                    : [
                        {
                          category: printInvoiceTarget.category,
                          description: printInvoiceTarget.description,
                          quantity: 1,
                          unit_price: printInvoiceTarget.totalAmount,
                          line_total: printInvoiceTarget.totalAmount
                        }
                      ]
                  ).map((item, idx) => (
                    <tr key={idx}>
                      <td className="p-3 font-semibold uppercase text-[10px] text-slate-600 dark:text-slate-300">{item.category || printInvoiceTarget.category}</td>
                      <td className="p-3 text-slate-900 dark:text-slate-100 font-medium">{item.description}</td>
                      <td className="p-3 text-right font-mono">{item.quantity}</td>
                      <td className="p-3 text-right font-mono">{printInvoiceTarget.currencySymbol}{Number(item.unit_price).toFixed(2)}</td>
                      <td className="p-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">{printInvoiceTarget.currencySymbol}{Number(item.line_total).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <div className="w-full sm:w-64 space-y-1.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Total Billed</span>
                  <span className="font-mono font-semibold">{printInvoiceTarget.currencySymbol}{printInvoiceTarget.totalAmount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Amount Paid</span>
                  <span className="font-mono font-semibold">{printInvoiceTarget.currencySymbol}{(printInvoiceTarget.totalAmount - printInvoiceTarget.balanceDue).toFixed(2)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100">
                  <span>Balance Due</span>
                  <span className="font-mono">{printInvoiceTarget.currencySymbol}{printInvoiceTarget.balanceDue.toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div className="print-doc-footer flex items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Computer-generated hospital invoice · No physical signature required</span>
              <span>{billingConfig.hospitalName}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
