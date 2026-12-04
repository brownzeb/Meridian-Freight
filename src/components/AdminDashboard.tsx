import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  Home,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPin,
  Package,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShoppingBag,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { ASSETS } from '../lib/constants';
import {
  fetchIntegrationStatus,
  formatTimestamp,
  formatUsd,
  sanitizeUrl,
  sendTransactionalEmail,
  uploadCargoImage,
} from '../lib/api';
import {
  SHIPMENT_STATUSES,
  type ActivityLog,
  type ApprovalStatus,
  type ContactMessage,
  type Order,
  type PaymentRecord,
  type PaymentStatus,
  type Product,
  type PublicTrackingHistoryItem,
  type ShipmentStatus,
  type ShippingMethod,
  type ShippingRate,
  type TrackingEvent,
  type WebsiteSettings,
} from '../types/logistics';

export type AdminTab =
  | 'overview'
  | 'orders'
  | 'products'
  | 'rates'
  | 'payments'
  | 'reports'
  | 'settings';

interface AdminDashboardProps {
  onBackToSite: () => void;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join(
    '\n'
  );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function sanitizeTrackingId(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 40);
}

function clampCountry(val: string, fallback: string): string {
  const trimmed = val.trim();
  if (trimmed.length >= 2) return trimmed.slice(0, 60);
  return fallback.trim().slice(0, 60) || 'USA';
}

interface SyncTrackingPayload {
  orderId: string;
  customerId: string;
  trackingNumber: string;
  orderNumber: string;
  originCountry: string;
  destinationCountry: string;
  shippingMethod: ShippingMethod;
  shipmentStatus: ShipmentStatus;
  estimatedDeliveryDate?: string;
  latestLocation?: string;
  latestNote?: string;
  history?: PublicTrackingHistoryItem[];
}

async function syncPublicTrackingDocs(payload: SyncTrackingPayload): Promise<void> {
  const cleanTracking = sanitizeTrackingId(payload.trackingNumber);
  const cleanOrder = sanitizeTrackingId(payload.orderNumber);
  if (cleanTracking.length < 4 || cleanOrder.length < 4) {
    throw new Error('Tracking number and order number must be at least 4 characters.');
  }

  const docData: Record<string, unknown> = {
    orderId: payload.orderId.slice(0, 128),
    customerId: payload.customerId.slice(0, 128),
    trackingNumber: cleanTracking,
    orderNumber: cleanOrder,
    originCountry: clampCountry(payload.originCountry, 'USA'),
    destinationCountry: clampCountry(payload.destinationCountry, 'Germany'),
    shippingMethod: payload.shippingMethod,
    shipmentStatus: payload.shipmentStatus,
    estimatedDeliveryDate: (payload.estimatedDeliveryDate || '').trim().slice(0, 40),
    latestLocation: (payload.latestLocation || 'Operations Hub').trim().slice(0, 120),
    latestNote: (payload.latestNote || '').trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  };

  if (payload.history) {
    docData.history = payload.history.slice(-25).map((item) => ({
      status: item.status,
      location: (item.location || 'Operations Hub').slice(0, 120),
      note: (item.note || '').slice(0, 500),
      timestampIso: item.timestampIso || new Date().toISOString(),
    }));
  }

  const targetKeys = cleanOrder !== cleanTracking ? [cleanTracking, cleanOrder] : [cleanTracking];
  await Promise.all(targetKeys.map((key) => setDoc(doc(db, 'tracking', key), docData, { merge: true })));
}

export function AdminDashboard({ onBackToSite }: AdminDashboardProps) {
  const {
    firebaseUser,
    profile,
    settings,
    products,
    shippingRates,
    seedDefaultCatalog,
    linkEmailPasswordToCurrentUser,
    sendPasswordReset,
    logout,
  } = useAuth();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [auditLogs, setAuditLogs] = useState<ActivityLog[]>([]);
  const [adminActionNotice, setAdminActionNotice] = useState<string | null>(null);
  const [adminActionError, setAdminActionError] = useState<string | null>(null);
  const [linkPassword, setLinkPassword] = useState('');
  const [linkingPassword, setLinkingPassword] = useState(false);
  const [integrations, setIntegrations] = useState({
    resendConfigured: false,
    cloudinaryConfigured: false,
  });

  // Order drawer & Add Order modal state
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [orderEdit, setOrderEdit] = useState({
    productName: '',
    description: '',
    quantity: '1',
    declaredValueUsd: '0',
    originCountry: 'USA',
    destinationCountry: 'Germany',
    shippingMethod: 'air' as ShippingMethod,
    recipientName: '',
    recipientPhone: '',
    deliveryAddress: '',
    currentLocation: '',
    trackingNumber: '',
    weightKg: '',
    shippingCostUsd: '',
    handlingFeeUsd: '',
    exchangeRate: '0.92',
    approvalStatus: 'pending_review' as ApprovalStatus,
    paymentStatus: 'unpaid' as PaymentStatus,
    estimatedDeliveryDate: '',
    adminNotes: '',
    imageUrl: '',
  });
  const [shipmentUpdate, setShipmentUpdate] = useState({
    status: 'Order Received' as ShipmentStatus,
    location: 'Newark Air Cargo Hub, NJ',
    note: '',
  });
  const [savingOrder, setSavingOrder] = useState(false);
  const [uploadingPackageImg, setUploadingPackageImg] = useState(false);
  const [orderNotice, setOrderNotice] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const syncedOrdersRef = useRef<Set<string>>(new Set());

  const [showAddOrderModal, setShowAddOrderModal] = useState(false);
  const [newOrderForm, setNewOrderForm] = useState({
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    productId: '',
    productName: '',
    description: '',
    quantity: '1',
    declaredValueUsd: '150',
    weightKg: '5',
    originCountry: 'USA',
    destinationCountry: 'Germany',
    shippingMethod: 'air' as ShippingMethod,
    recipientName: '',
    recipientPhone: '',
    deliveryAddress: '',
    currentLocation: 'Newark Air Cargo Hub, NJ',
    shipmentStatus: 'Order Received' as ShipmentStatus,
    approvalStatus: 'approved' as ApprovalStatus,
    paymentStatus: 'unpaid' as PaymentStatus,
    shippingCostUsd: '51',
    handlingFeeUsd: '15',
    exchangeRate: '0.92',
    estimatedDeliveryDate: '',
    adminNotes: '',
    imageUrl: ASSETS.warehouseHub,
  });

  // Product modal & quick location update state
  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [uploadingProductImg, setUploadingProductImg] = useState(false);
  const [locationModalProduct, setLocationModalProduct] = useState<Product | null>(null);
  const [locationDraft, setLocationDraft] = useState({ originCountry: '', currentLocation: '' });

  // Shipping rate modal
  const [editingRate, setEditingRate] = useState<Partial<ShippingRate> | null>(null);

  // Payment filter & manual recording
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'success' | 'failed'>('all');
  const [invoiceOrderFilter, setInvoiceOrderFilter] = useState<'all' | PaymentStatus>('all');
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const [activeOrderHistory, setActiveOrderHistory] = useState<TrackingEvent[]>([]);
  const [manualPaymentForm, setManualPaymentForm] = useState({
    provider: 'bank_transfer' as PaymentRecord['provider'],
    reference: '',
  });

  // Website settings form
  const [siteForm, setSiteForm] = useState<WebsiteSettings>(settings);
  const [siteSaved, setSiteSaved] = useState(false);

  useEffect(() => {
    setSiteForm(settings);
  }, [settings]);

  useEffect(() => {
    void fetchIntegrationStatus().then(setIntegrations);
  }, []);

  // Real-time listeners for Admin collections
  useEffect(() => {
    const unsubOrders = onSnapshot(
      collection(db, 'orders'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as Omit<Order, 'id'>), id: d.id }));
        list.sort((a, b) => {
          const ta =
            typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
              ? (a.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          const tb =
            typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
              ? (b.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          return tb - ta;
        });
        setOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const unsubPayments = onSnapshot(
      collection(db, 'payments'),
      (snap) => {
        setPayments(
          snap.docs.map((d) => ({ ...(d.data() as Omit<PaymentRecord, 'id'>), id: d.id }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments')
    );

    const unsubMessages = onSnapshot(
      collection(db, 'contactMessages'),
      (snap) => {
        setMessages(
          snap.docs.map((d) => ({ ...(d.data() as Omit<ContactMessage, 'id'>), id: d.id }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'contactMessages')
    );

    const unsubLogs = onSnapshot(
      collection(db, 'activityLogs'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<ActivityLog, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => {
          const ta =
            typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
              ? (a.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          const tb =
            typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
              ? (b.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          return tb - ta;
        });
        setAuditLogs(list.slice(0, 40));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activityLogs')
    );

    return () => {
      unsubOrders();
      unsubPayments();
      unsubMessages();
      unsubLogs();
    };
  }, []);

  useEffect(() => {
    if (!activeOrder?.id) {
      setActiveOrderHistory([]);
      return;
    }

    const unsubHistory = onSnapshot(
      collection(db, 'orders', activeOrder.id, 'trackingHistory'),
      (snap) => {
        const events = snap.docs.map((d) => ({
          ...(d.data() as Omit<TrackingEvent, 'id'>),
          id: d.id,
        }));
        events.sort((a, b) => {
          const ta =
            typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
              ? (a.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          const tb =
            typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
              ? (b.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          return tb - ta;
        });
        setActiveOrderHistory(events);
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.LIST,
          `orders/${activeOrder.id}/trackingHistory`
        )
    );

    return () => unsubHistory();
  }, [activeOrder?.id]);

  // Automatically backfill dual-keyed /tracking/{trackingNumber} & /tracking/{orderNumber} docs for existing orders
  useEffect(() => {
    if (!firebaseUser || orders.length === 0) return;

    const backfill = async () => {
      for (const ord of orders) {
        const cleanTracking = sanitizeTrackingId(ord.trackingNumber);
        const cleanOrder = sanitizeTrackingId(ord.orderNumber);
        if (cleanTracking.length < 4 || cleanOrder.length < 4) continue;

        const syncKey = `${ord.id}:${cleanTracking}:${cleanOrder}:${ord.shipmentStatus}:${ord.currentLocation || ''}`;
        if (syncedOrdersRef.current.has(syncKey)) continue;
        syncedOrdersRef.current.add(syncKey);

        try {
          const [trkSnap, ordSnap] = await Promise.all([
            getDoc(doc(db, 'tracking', cleanTracking)),
            cleanOrder !== cleanTracking
              ? getDoc(doc(db, 'tracking', cleanOrder))
              : Promise.resolve(null),
          ]);

          const trkData = trkSnap.exists() ? trkSnap.data() : null;
          const ordData = ordSnap?.exists() ? ordSnap.data() : null;
          const needsTrkSync =
            !trkSnap.exists() ||
            trkData?.shipmentStatus !== ord.shipmentStatus ||
            (ord.currentLocation && trkData?.latestLocation !== ord.currentLocation.slice(0, 120));
          const needsOrdSync =
            cleanOrder !== cleanTracking &&
            (!ordSnap?.exists() ||
              ordData?.shipmentStatus !== ord.shipmentStatus ||
              (ord.currentLocation && ordData?.latestLocation !== ord.currentLocation.slice(0, 120)));

          if (!needsTrkSync && !needsOrdSync) continue;

          let history: PublicTrackingHistoryItem[] = Array.isArray(trkData?.history)
            ? (trkData.history as PublicTrackingHistoryItem[])
            : [];

          if (history.length === 0) {
            const histSnap = await getDocs(collection(db, 'orders', ord.id, 'trackingHistory'));
            if (!histSnap.empty) {
              const events = histSnap.docs.map((d) => d.data() as {
                status: ShipmentStatus;
                location: string;
                note: string;
                createdAt?: unknown;
              });
              events.sort((a, b) => {
                const ta =
                  typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
                    ? (a.createdAt as { toMillis: () => number }).toMillis()
                    : 0;
                const tb =
                  typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
                    ? (b.createdAt as { toMillis: () => number }).toMillis()
                    : 0;
                return ta - tb;
              });
              history = events.map((ev) => ({
                status: ev.status,
                location: ev.location || ord.currentLocation || `${ord.originCountry} Hub`,
                note: ev.note || `Shipment updated to ${ev.status}.`,
                timestampIso:
                  typeof ev.createdAt === 'object' && ev.createdAt && 'toDate' in ev.createdAt
                    ? (ev.createdAt as { toDate: () => Date }).toDate().toISOString()
                    : new Date().toISOString(),
              }));
            } else {
              const fallbackLoc = (ord.currentLocation || `${ord.originCountry} Hub`).slice(0, 120);
              history = [
                {
                  status: ord.shipmentStatus,
                  location: fallbackLoc,
                  note: `Shipment registered at ${fallbackLoc}.`,
                  timestampIso: new Date().toISOString(),
                },
              ];
            }
          }

          const latestEvt = history[history.length - 1];
          await syncPublicTrackingDocs({
            orderId: ord.id,
            customerId: ord.customerId,
            trackingNumber: cleanTracking,
            orderNumber: cleanOrder,
            originCountry: ord.originCountry,
            destinationCountry: ord.destinationCountry,
            shippingMethod: ord.shippingMethod,
            shipmentStatus: ord.shipmentStatus,
            estimatedDeliveryDate: ord.estimatedDeliveryDate || '',
            latestLocation:
              ord.currentLocation || latestEvt?.location || `${ord.originCountry} Hub`,
            latestNote:
              (trkData?.latestNote as string | undefined) ||
              latestEvt?.note ||
              `Current stage: ${ord.shipmentStatus}`,
            history,
          });
        } catch (err) {
          console.warn(`Tracking backfill skipped for ${ord.orderNumber}:`, err);
        }
      }
    };

    void backfill();
  }, [firebaseUser, orders]);

  const writeAuditLog = async (
    action: string,
    targetType: string,
    targetId: string,
    details: string
  ) => {
    if (!firebaseUser) return;
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await setDoc(doc(db, 'activityLogs', logId), {
        adminUid: firebaseUser.uid,
        adminEmail: firebaseUser.email || profile?.email || 'admin@meridian.ng',
        action: action.slice(0, 120),
        targetType: targetType.slice(0, 60),
        targetId: targetId.slice(0, 128),
        details: details.slice(0, 600),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Audit log write notice:', err);
    }
  };

  const copyText = (val: string) => {
    if (!val) return;
    void navigator.clipboard?.writeText(val).then(() => {
      setCopiedId(val);
      setTimeout(() => setCopiedId((prev) => (prev === val ? null : prev)), 1800);
    });
  };

  const openOrderDrawer = (ord: Order) => {
    const fallbackLoc = ord.currentLocation || `${ord.originCountry} Hub`;
    setActiveOrder(ord);
    setOrderNotice(null);
    setOrderError(null);
    setOrderEdit({
      productName: ord.productName,
      description: ord.description || '',
      quantity: String(ord.quantity || 1),
      declaredValueUsd: String(ord.declaredValueUsd || 0),
      originCountry: ord.originCountry,
      destinationCountry: ord.destinationCountry,
      shippingMethod: ord.shippingMethod,
      recipientName: ord.recipientName,
      recipientPhone: ord.recipientPhone,
      deliveryAddress: ord.deliveryAddress,
      currentLocation: fallbackLoc,
      trackingNumber: ord.trackingNumber,
      weightKg: String(ord.weightKg),
      shippingCostUsd: String(ord.shippingCostUsd),
      handlingFeeUsd: String(ord.handlingFeeUsd),
      exchangeRate: String(ord.exchangeRate || 0.92),
      approvalStatus: ord.approvalStatus,
      paymentStatus: ord.paymentStatus,
      estimatedDeliveryDate: ord.estimatedDeliveryDate || '',
      adminNotes: ord.adminNotes || '',
      imageUrl: ord.imageUrl || '',
    });
    setShipmentUpdate({
      status: ord.shipmentStatus,
      location: fallbackLoc,
      note: '',
    });
  };

  const handleOpenOrderForPayment = async (p: PaymentRecord) => {
    setPaymentNotice(null);
    const localMatch = orders.find(
      (o) => o.id === p.orderId || o.orderNumber === p.orderNumber
    );
    if (localMatch) {
      openOrderDrawer(localMatch);
      return;
    }

    try {
      const snap = await getDoc(doc(db, 'orders', p.orderId));
      if (snap.exists()) {
        openOrderDrawer({ ...(snap.data() as Omit<Order, 'id'>), id: snap.id });
      } else {
        setPaymentNotice(`Order ${p.orderNumber} could not be found — it may have been deleted.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `orders/${p.orderId}`);
    }
  };

  const stats = useMemo(() => {
    const pendingOrders = orders.filter((o) => o.approvalStatus === 'pending_review').length;
    const delivered = orders.filter((o) => o.shipmentStatus === 'Delivered').length;
    const active = orders.filter(
      (o) =>
        o.approvalStatus !== 'rejected' &&
        o.approvalStatus !== 'cancelled' &&
        o.shipmentStatus !== 'Delivered'
    ).length;
    const paidPayments = payments.filter((p) => p.status === 'success');
    const revenueNgn = paidPayments.reduce((sum, p) => sum + (p.amountNgn || 0), 0);
    const revenueUsd = paidPayments.reduce((sum, p) => sum + (p.amountUsd || 0), 0);

    return {
      totalProducts: products.length,
      totalOrders: orders.length,
      pendingOrders,
      activeShipments: active,
      deliveredShipments: delivered,
      revenueNgn,
      revenueUsd,
    };
  }, [products.length, orders, payments]);

  const statusChartData = useMemo(() => {
    const groups = [
      { label: 'Received', count: orders.filter((o) => o.shipmentStatus === 'Order Received').length },
      {
        label: 'Warehouse',
        count: orders.filter((o) =>
          ['Processing', 'Purchased', 'Received at Warehouse', 'Preparing for Shipment'].includes(
            o.shipmentStatus
          )
        ).length,
      },
      {
        label: 'Transit',
        count: orders.filter((o) => ['Shipped', 'In Transit'].includes(o.shipmentStatus)).length,
      },
      {
        label: 'Dest. Hub',
        count: orders.filter((o) =>
          [
            'Arrived at Destination Hub',
            'Arrived in Nigeria' as unknown as ShipmentStatus,
            'Customs Clearance',
            'Ready for Pickup',
            'Out for Delivery',
          ].includes(o.shipmentStatus)
        ).length,
      },
      { label: 'Delivered', count: orders.filter((o) => o.shipmentStatus === 'Delivered').length },
    ];
    return groups;
  }, [orders]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (orderStatusFilter !== 'all' && o.shipmentStatus !== orderStatusFilter && o.approvalStatus !== orderStatusFilter) {
        return false;
      }
      if (orderSearch.trim()) {
        const q = orderSearch.toLowerCase();
        return (
          o.orderNumber.toLowerCase().includes(q) ||
          o.trackingNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.productName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  const handleSaveOrderDetails = async () => {
    if (!activeOrder) return;
    setSavingOrder(true);
    setOrderNotice(null);
    setOrderError(null);
    try {
      const shippingCostUsd = Math.max(0, Number(orderEdit.shippingCostUsd) || 0);
      const handlingFeeUsd = Math.max(0, Number(orderEdit.handlingFeeUsd) || 0);
      const exchangeRate = Math.max(0.01, Number(orderEdit.exchangeRate) || 0.92);
      const totalCostUsd = Number((shippingCostUsd + handlingFeeUsd).toFixed(2));
      const totalCostNgn = Math.round(totalCostUsd * exchangeRate);
      const weightKg = Math.max(0.5, Number(orderEdit.weightKg) || 1);
      const quantity = Math.max(1, Number(orderEdit.quantity) || 1);
      const declaredValueUsd = Math.max(0, Number(orderEdit.declaredValueUsd) || 0);
      const newTracking =
        sanitizeTrackingId(orderEdit.trackingNumber) ||
        sanitizeTrackingId(activeOrder.trackingNumber);
      const currentLocation = (
        orderEdit.currentLocation.trim() || `${orderEdit.originCountry} Hub`
      ).slice(0, 160);
      const productName = (orderEdit.productName.trim() || activeOrder.productName).slice(0, 200);
      const recipientName = (orderEdit.recipientName.trim() || activeOrder.recipientName).slice(
        0,
        120
      );
      const recipientPhone = (orderEdit.recipientPhone.trim() || activeOrder.recipientPhone).slice(
        0,
        40
      );
      const deliveryAddress = (
        orderEdit.deliveryAddress.trim() || activeOrder.deliveryAddress
      ).slice(0, 300);
      const originCountry = clampCountry(orderEdit.originCountry, activeOrder.originCountry);
      const destinationCountry = clampCountry(
        orderEdit.destinationCountry,
        activeOrder.destinationCountry
      );

      await updateDoc(doc(db, 'orders', activeOrder.id), {
        productName,
        description: orderEdit.description.trim().slice(0, 2000),
        quantity,
        declaredValueUsd,
        originCountry,
        destinationCountry,
        shippingMethod: orderEdit.shippingMethod,
        recipientName,
        recipientPhone,
        deliveryAddress,
        currentLocation,
        trackingNumber: newTracking,
        weightKg,
        shippingCostUsd,
        handlingFeeUsd,
        totalCostUsd,
        totalCostNgn,
        exchangeRate,
        approvalStatus: orderEdit.approvalStatus,
        paymentStatus: orderEdit.paymentStatus,
        estimatedDeliveryDate: orderEdit.estimatedDeliveryDate.trim().slice(0, 40),
        adminNotes: orderEdit.adminNotes.trim().slice(0, 1000),
        imageUrl: orderEdit.imageUrl.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });

      const oldTrackSnap = await getDoc(
        doc(db, 'tracking', sanitizeTrackingId(activeOrder.trackingNumber))
      );
      const oldHistory = oldTrackSnap.exists()
        ? ((oldTrackSnap.data().history as PublicTrackingHistoryItem[] | undefined) ?? undefined)
        : undefined;
      const oldNote = oldTrackSnap.exists()
        ? (oldTrackSnap.data().latestNote as string | undefined)
        : undefined;

      await syncPublicTrackingDocs({
        orderId: activeOrder.id,
        customerId: activeOrder.customerId,
        trackingNumber: newTracking,
        orderNumber: activeOrder.orderNumber,
        originCountry,
        destinationCountry,
        shippingMethod: orderEdit.shippingMethod,
        shipmentStatus: activeOrder.shipmentStatus,
        estimatedDeliveryDate: orderEdit.estimatedDeliveryDate.trim().slice(0, 40),
        latestLocation: currentLocation.slice(0, 120),
        latestNote: oldNote || `Current status: ${activeOrder.shipmentStatus}`,
        history:
          oldHistory && oldHistory.length > 0
            ? oldHistory
            : [
                {
                  status: activeOrder.shipmentStatus,
                  location: currentLocation.slice(0, 120),
                  note: `Shipment registered at ${currentLocation.slice(0, 120)}.`,
                  timestampIso: new Date().toISOString(),
                },
              ],
      });

      await writeAuditLog(
        'Updated Order Details',
        'order',
        activeOrder.id,
        `Updated order ${activeOrder.orderNumber} (${productName}, location: ${currentLocation})`
      );

      setActiveOrder((prev) =>
        prev
          ? {
              ...prev,
              productName,
              description: orderEdit.description.trim(),
              quantity,
              declaredValueUsd,
              originCountry,
              destinationCountry,
              shippingMethod: orderEdit.shippingMethod,
              recipientName,
              recipientPhone,
              deliveryAddress,
              currentLocation,
              trackingNumber: newTracking,
              weightKg,
              shippingCostUsd,
              handlingFeeUsd,
              totalCostUsd,
              totalCostNgn,
              exchangeRate,
              approvalStatus: orderEdit.approvalStatus,
              paymentStatus: orderEdit.paymentStatus,
              estimatedDeliveryDate: orderEdit.estimatedDeliveryDate,
              adminNotes: orderEdit.adminNotes,
              imageUrl: orderEdit.imageUrl,
            }
          : null
      );
      setOrderEdit((prev) => ({ ...prev, trackingNumber: newTracking }));
      setOrderNotice('Order details and public tracking records saved.');
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Unable to save order changes.');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleCreateAdminOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSavingOrder(true);
    try {
      const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const orderNumber = `MRD-${new Date().getFullYear()}-${String(
        Math.floor(1000 + Math.random() * 9000)
      )}`;
      const trackingNumber = `TRK-INT-${String(Math.floor(100000 + Math.random() * 900000))}`;

      const customerId = firebaseUser.uid;
      const customerName = (newOrderForm.customerName.trim() || 'Client').slice(0, 120);
      const customerEmail = (
        newOrderForm.customerEmail.trim() ||
        settings.email ||
        'dispatch@meridianfreight.com'
      ).slice(0, 160);
      const customerPhone = (
        newOrderForm.customerPhone.trim() ||
        newOrderForm.recipientPhone.trim()
      ).slice(0, 40);

      const shippingCostUsd = Math.max(0, Number(newOrderForm.shippingCostUsd) || 0);
      const handlingFeeUsd = Math.max(0, Number(newOrderForm.handlingFeeUsd) || 0);
      const exchangeRate = Math.max(0.01, Number(newOrderForm.exchangeRate) || 0.92);
      const totalCostUsd = Number((shippingCostUsd + handlingFeeUsd).toFixed(2));
      const totalCostNgn = Math.round(totalCostUsd * exchangeRate);
      const weightKg = Math.max(0.5, Number(newOrderForm.weightKg) || 1);
      const quantity = Math.max(1, Number(newOrderForm.quantity) || 1);
      const declaredValueUsd = Math.max(0, Number(newOrderForm.declaredValueUsd) || 0);
      const currentLocation = (
        newOrderForm.currentLocation.trim() || `${newOrderForm.originCountry} Hub`
      ).slice(0, 160);

      await setDoc(doc(db, 'orders', orderId), {
        orderNumber,
        trackingNumber,
        customerId,
        customerName,
        customerEmail,
        customerPhone,
        productId: newOrderForm.productId,
        productName: newOrderForm.productName.trim().slice(0, 200),
        description: newOrderForm.description.trim().slice(0, 2000),
        imageUrl: newOrderForm.imageUrl.trim().slice(0, 500) || ASSETS.warehouseHub,
        quantity,
        declaredValueUsd,
        weightKg,
        originCountry: newOrderForm.originCountry.trim().slice(0, 60),
        destinationCountry: newOrderForm.destinationCountry.trim().slice(0, 60),
        shippingMethod: newOrderForm.shippingMethod,
        recipientName: (newOrderForm.recipientName.trim() || customerName).slice(0, 120),
        recipientPhone: (newOrderForm.recipientPhone.trim() || customerPhone || '+12125550194').slice(0, 40),
        deliveryAddress: newOrderForm.deliveryAddress.trim().slice(0, 300),
        adminNotes: newOrderForm.adminNotes.trim().slice(0, 1000),
        shippingCostUsd,
        handlingFeeUsd,
        totalCostUsd,
        totalCostNgn,
        exchangeRate,
        approvalStatus: newOrderForm.approvalStatus,
        paymentStatus: newOrderForm.paymentStatus,
        shipmentStatus: newOrderForm.shipmentStatus,
        currentLocation,
        estimatedDeliveryDate: newOrderForm.estimatedDeliveryDate.trim().slice(0, 40),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const evtId = `evt_${Date.now()}`;
      await setDoc(doc(db, 'orders', orderId, 'trackingHistory', evtId), {
        orderId,
        status: newOrderForm.shipmentStatus,
        location: currentLocation.slice(0, 120),
        note: `Order created by operations at ${currentLocation}.`,
        updatedBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });

      await syncPublicTrackingDocs({
        orderId,
        customerId,
        trackingNumber,
        orderNumber,
        originCountry: clampCountry(newOrderForm.originCountry, 'USA'),
        destinationCountry: clampCountry(newOrderForm.destinationCountry, 'Germany'),
        shippingMethod: newOrderForm.shippingMethod,
        shipmentStatus: newOrderForm.shipmentStatus,
        estimatedDeliveryDate: newOrderForm.estimatedDeliveryDate.trim().slice(0, 40),
        latestLocation: currentLocation.slice(0, 120),
        latestNote: `Order registered at ${currentLocation}.`,
        history: [
          {
            status: newOrderForm.shipmentStatus,
            location: currentLocation.slice(0, 120),
            note: `Order registered at ${currentLocation}.`,
            timestampIso: new Date().toISOString(),
          },
        ],
      });

      if (newOrderForm.paymentStatus === 'paid') {
        const payDocId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const receiptNumber = `RCPT-${Math.floor(100000 + Math.random() * 900000)}`;
        const reference = `MRD-INV-${Date.now().toString().slice(-6)}`;
        await setDoc(doc(db, 'payments', payDocId), {
          orderId,
          orderNumber,
          customerId,
          customerEmail,
          reference,
          receiptNumber,
          amountNgn: totalCostNgn,
          amountUsd: totalCostUsd,
          provider: 'manual',
          status: 'success',
          createdAt: serverTimestamp(),
          paidAt: serverTimestamp(),
        });
      }

      await writeAuditLog(
        'Created Order',
        'order',
        orderId,
        `Created ${orderNumber} for ${customerName} (${newOrderForm.productName.trim()})`
      );

      setShowAddOrderModal(false);
      setNewOrderForm({
        customerName: '',
        customerEmail: '',
        customerPhone: '',
        productId: '',
        productName: '',
        description: '',
        quantity: '1',
        declaredValueUsd: '150',
        weightKg: '5',
        originCountry: 'USA',
        destinationCountry: 'Germany',
        shippingMethod: 'air',
        recipientName: '',
        recipientPhone: '',
        deliveryAddress: '',
        currentLocation: 'Newark Air Cargo Hub, NJ',
        shipmentStatus: 'Order Received',
        approvalStatus: 'approved',
        paymentStatus: 'unpaid',
        shippingCostUsd: '51',
        handlingFeeUsd: '15',
        exchangeRate: '0.92',
        estimatedDeliveryDate: '',
        adminNotes: '',
        imageUrl: ASSETS.warehouseHub,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'orders');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleApprovalAction = async (ord: Order, status: 'approved' | 'rejected') => {
    try {
      await updateDoc(doc(db, 'orders', ord.id), {
        approvalStatus: status,
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'notifications', `notif_${Date.now()}`), {
        userId: ord.customerId,
        title: `Order ${status === 'approved' ? 'Approved' : 'Declined'} (${ord.orderNumber})`,
        message:
          status === 'approved'
            ? `Your order for ${ord.productName} has been approved. Your itemized invoice is ready for wire or bank settlement.`
            : `Your order ${ord.orderNumber} was declined. Review notes or contact our operations team.`,
        type: 'order',
        orderId: ord.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });

      if (ord.customerEmail) {
        void sendTransactionalEmail({
          to: ord.customerEmail,
          subject: `Order ${status === 'approved' ? 'Approved' : 'Update'}: ${ord.orderNumber}`,
          headline: `Order ${ord.orderNumber} is ${status}`,
          bodyText:
            status === 'approved'
              ? `Your shipment for ${ord.productName} is approved and ready for invoice settlement.`
              : `Your shipment order ${ord.orderNumber} could not be processed. Please contact our operations team.`,
          orderNumber: ord.orderNumber,
          trackingNumber: ord.trackingNumber,
        });
      }

      await writeAuditLog(
        `Order ${status}`,
        'order',
        ord.id,
        `${status.toUpperCase()} order ${ord.orderNumber}`
      );
      if (activeOrder?.id === ord.id) {
        setActiveOrder({ ...activeOrder, approvalStatus: status });
        setOrderEdit((prev) => ({ ...prev, approvalStatus: status }));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${ord.id}`);
    }
  };

  const handleUpdateShipmentStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !firebaseUser) return;
    setSavingOrder(true);
    setOrderNotice(null);
    setOrderError(null);
    try {
      const evtId = `evt_${Date.now()}`;
      const locText = (shipmentUpdate.location.trim() || 'Operations Hub').slice(0, 120);
      const noteText =
        shipmentUpdate.note.trim() || `Shipment moved to ${shipmentUpdate.status} at ${locText}.`;

      await updateDoc(doc(db, 'orders', activeOrder.id), {
        shipmentStatus: shipmentUpdate.status,
        currentLocation: locText,
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'orders', activeOrder.id, 'trackingHistory', evtId), {
        orderId: activeOrder.id,
        status: shipmentUpdate.status,
        location: locText,
        note: noteText.slice(0, 500),
        updatedBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
      });

      const cleanTracking = sanitizeTrackingId(activeOrder.trackingNumber);
      const trackSnap = await getDoc(doc(db, 'tracking', cleanTracking));
      const existingHistory: PublicTrackingHistoryItem[] = trackSnap.exists()
        ? ((trackSnap.data().history as PublicTrackingHistoryItem[]) || [])
        : [];
      const nextHistory: PublicTrackingHistoryItem[] = [
        ...existingHistory.slice(-24),
        {
          status: shipmentUpdate.status,
          location: locText,
          note: noteText.slice(0, 500),
          timestampIso: new Date().toISOString(),
        },
      ];

      await syncPublicTrackingDocs({
        orderId: activeOrder.id,
        customerId: activeOrder.customerId,
        trackingNumber: cleanTracking,
        orderNumber: activeOrder.orderNumber,
        originCountry: activeOrder.originCountry,
        destinationCountry: activeOrder.destinationCountry,
        shippingMethod: activeOrder.shippingMethod,
        shipmentStatus: shipmentUpdate.status,
        estimatedDeliveryDate: activeOrder.estimatedDeliveryDate || '',
        latestLocation: locText,
        latestNote: noteText.slice(0, 500),
        history: nextHistory,
      });

      await setDoc(doc(db, 'notifications', `notif_${Date.now()}`), {
        userId: activeOrder.customerId,
        title: `Shipment Update: ${shipmentUpdate.status}`,
        message: `${activeOrder.trackingNumber} is now ${shipmentUpdate.status} at ${locText}. ${noteText}`,
        type: 'shipment',
        orderId: activeOrder.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });

      if (activeOrder.customerEmail) {
        void sendTransactionalEmail({
          to: activeOrder.customerEmail,
          subject: `Shipment ${shipmentUpdate.status}: ${activeOrder.trackingNumber}`,
          headline: `Your shipment is now ${shipmentUpdate.status}`,
          bodyText: `Location: ${locText}. Note: ${noteText}`,
          orderNumber: activeOrder.orderNumber,
          trackingNumber: activeOrder.trackingNumber,
        });
      }

      await writeAuditLog(
        'Updated Shipment Location & Status',
        'order',
        activeOrder.id,
        `${activeOrder.orderNumber} -> ${shipmentUpdate.status} (${locText})`
      );

      setActiveOrder({
        ...activeOrder,
        shipmentStatus: shipmentUpdate.status,
        currentLocation: locText,
      });
      setOrderEdit((prev) => ({ ...prev, currentLocation: locText }));
      setShipmentUpdate((prev) => ({ ...prev, note: '' }));
      setOrderNotice(`Location & milestone updated to "${locText}" (${shipmentUpdate.status}).`);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Unable to update shipment location.');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleDeleteOrder = async (ord: Order) => {
    try {
      await deleteDoc(doc(db, 'orders', ord.id));
      await writeAuditLog(
        'Deleted Order',
        'order',
        ord.id,
        `Deleted order ${ord.orderNumber} (${ord.productName})`
      );
      setActiveOrder(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `orders/${ord.id}`);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    const isNew = !editingProduct.id;
    const prodId = editingProduct.id || `prod_${Date.now()}`;
    try {
      const originCountry = (editingProduct.originCountry || 'China').trim().slice(0, 60);
      const currentLocation = (
        editingProduct.currentLocation || `${originCountry} Hub`
      ).trim().slice(0, 160);
      const payload = {
        name: (editingProduct.name || '').trim().slice(0, 160),
        description: (editingProduct.description || '').trim().slice(0, 2000),
        category: (editingProduct.category || 'General Cargo').trim().slice(0, 80),
        originCountry,
        currentLocation,
        priceUsd: Math.max(0, Number(editingProduct.priceUsd) || 0),
        estimatedWeightKg: Math.max(0.1, Number(editingProduct.estimatedWeightKg) || 1),
        stockQty: Math.max(0, Number(editingProduct.stockQty) || 0),
        imageUrl: (editingProduct.imageUrl || ASSETS.warehouseHub).trim().slice(0, 500),
        isAvailable: editingProduct.isAvailable !== false,
        updatedAt: serverTimestamp(),
      };

      if (isNew) {
        await setDoc(doc(db, 'products', prodId), {
          ...payload,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'products', prodId), payload);
      }

      await writeAuditLog(
        isNew ? 'Created Product' : 'Updated Product',
        'product',
        prodId,
        `${payload.name} (${payload.currentLocation})`
      );
      setEditingProduct(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `products/${prodId}`);
    }
  };

  const handleUpdateProductLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationModalProduct) return;
    const nextOrigin = locationDraft.originCountry.trim().slice(0, 60) || locationModalProduct.originCountry;
    const nextLocation = locationDraft.currentLocation.trim().slice(0, 160) || `${nextOrigin} Hub`;
    try {
      await updateDoc(doc(db, 'products', locationModalProduct.id), {
        originCountry: nextOrigin,
        currentLocation: nextLocation,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(
        'Updated Product Location',
        'product',
        locationModalProduct.id,
        `${locationModalProduct.name} moved to ${nextLocation} (${nextOrigin})`
      );
      setLocationModalProduct(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${locationModalProduct.id}`);
    }
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRate) return;
    const rateId =
      editingRate.id ||
      `rate_${(editingRate.originCountry || 'origin').toLowerCase().replace(/\s+/g, '_')}_${editingRate.method || 'air'}_${Date.now()}`;
    try {
      await setDoc(doc(db, 'shippingRates', rateId), {
        originCountry: (editingRate.originCountry || 'USA').trim(),
        destinationCountry: (editingRate.destinationCountry || 'United Kingdom').trim(),
        method: (editingRate.method || 'air') as ShippingMethod,
        pricePerKgUsd: Math.max(0, Number(editingRate.pricePerKgUsd) || 0),
        minChargeUsd: Math.max(0, Number(editingRate.minChargeUsd) || 0),
        handlingFeeUsd: Math.max(0, Number(editingRate.handlingFeeUsd) || 0),
        exchangeRateNgnPerUsd: Math.max(0.01, Number(editingRate.exchangeRateNgnPerUsd) || 0.92),
        transitDaysMin: Math.max(1, Number(editingRate.transitDaysMin) || 2),
        transitDaysMax: Math.max(
          Math.max(1, Number(editingRate.transitDaysMin) || 2),
          Number(editingRate.transitDaysMax) || 5
        ),
        isActive: editingRate.isActive !== false,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(
        'Saved Shipping Rate',
        'shippingRate',
        rateId,
        `${editingRate.originCountry} -> ${editingRate.destinationCountry} (${editingRate.method})`
      );
      setEditingRate(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `shippingRates/${rateId}`);
    }
  };

  const handleRecordOrderPayment = async (
    ord: Order,
    provider: PaymentRecord['provider'],
    customRef?: string
  ) => {
    try {
      const payDocId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const receiptNumber = `RCPT-${Math.floor(100000 + Math.random() * 900000)}`;
      const reference = (
        customRef?.trim() || `MRD-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
      ).slice(0, 120);

      await setDoc(doc(db, 'payments', payDocId), {
        orderId: ord.id,
        orderNumber: ord.orderNumber,
        customerId: ord.customerId,
        customerEmail: ord.customerEmail,
        reference,
        receiptNumber,
        amountNgn: ord.totalCostNgn,
        amountUsd: ord.totalCostUsd,
        provider,
        status: 'success',
        createdAt: serverTimestamp(),
        paidAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'orders', ord.id), {
        paymentStatus: 'paid',
        paymentRef: reference,
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'notifications', `notif_${Date.now()}`), {
        userId: ord.customerId,
        title: `Invoice Settled (${ord.orderNumber})`,
        message: `Receipt ${receiptNumber} recorded for ${formatUsd(ord.totalCostUsd)} (${provider.replace('_', ' ')}).`,
        type: 'payment',
        orderId: ord.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });

      await writeAuditLog(
        'Recorded Invoice Settlement',
        'payment',
        payDocId,
        `${ord.orderNumber} -> ${receiptNumber} (${provider})`
      );

      if (activeOrder?.id === ord.id) {
        setActiveOrder({ ...activeOrder, paymentStatus: 'paid', paymentRef: reference });
        setOrderEdit((prev) => ({ ...prev, paymentStatus: 'paid' }));
      }
      setManualPaymentForm((prev) => ({ ...prev, reference: '' }));
      setOrderNotice(`Payment receipt ${receiptNumber} recorded.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `orders/${ord.id}`);
    }
  };

  const handleUpdatePaymentStatus = async (p: PaymentRecord, nextStatus: 'success' | 'failed') => {
    try {
      await updateDoc(doc(db, 'payments', p.id), {
        status: nextStatus,
        ...(nextStatus === 'success' ? { paidAt: serverTimestamp() } : {}),
      });
      await updateDoc(doc(db, 'orders', p.orderId), {
        paymentStatus: nextStatus === 'success' ? 'paid' : 'failed',
        paymentRef: p.reference,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(
        'Updated Payment Status',
        'payment',
        p.id,
        `${p.receiptNumber} -> ${nextStatus}`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `payments/${p.id}`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'settings', 'site'), {
        ...siteForm,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog('Updated Website Settings', 'settings', 'site', 'Updated company config');
      setSiteSaved(true);
      setTimeout(() => setSiteSaved(false), 3000);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/site');
    }
  };

  const navItems: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders & Shipments', icon: Truck },
    { id: 'products', label: 'Products & Locations', icon: ShoppingBag },
    { id: 'rates', label: 'Shipping Rates', icon: BarChart3 },
    { id: 'payments', label: 'Invoices & Payments', icon: CreditCard },
    { id: 'reports', label: 'Reports & CSV', icon: FileSpreadsheet },
    { id: 'settings', label: 'Settings & Inbox', icon: SettingsIcon },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Admin Sidebar */}
      <aside className="w-full lg:w-64 bg-slate-950 text-slate-200 flex flex-col shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800">
        <div className="px-5 h-16 flex items-center justify-between border-b border-slate-800">
          <span className="text-base font-bold text-white whitespace-nowrap">
            {settings.companyName}
          </span>
          <button
            type="button"
            onClick={onBackToSite}
            className="text-xs text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <Home className="w-3.5 h-3.5" />
            <span>Site</span>
          </button>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-orange-600 text-white'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto p-4 border-t border-slate-800 space-y-2.5 hidden lg:block">
          <div className="text-xs text-slate-400 truncate">{profile?.email}</div>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-900 rounded-lg cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div className="text-sm font-medium text-slate-600">
            Owner Operations <span className="mx-1.5 text-slate-300">/</span>{' '}
            <span className="text-slate-900 font-semibold capitalize">{tab}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-500 hidden sm:inline">
              {profile?.email || firebaseUser?.email}
            </span>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {/* OVERVIEW */}
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                {[
                  { label: 'Catalog Products', val: stats.totalProducts },
                  { label: 'Total Orders', val: stats.totalOrders },
                  { label: 'Pending Review', val: stats.pendingOrders },
                  { label: 'Active Shipments', val: stats.activeShipments },
                  { label: 'Delivered', val: stats.deliveredShipments },
                  { label: 'Revenue (USD)', val: formatUsd(stats.revenueUsd) },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-1"
                  >
                    <p className="text-xs text-slate-500">{kpi.label}</p>
                    <p className="text-xl font-bold text-slate-900 font-mono tabular-nums truncate">
                      {kpi.val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="text-base font-bold text-slate-900">
                    Shipment Pipeline Distribution
                  </h2>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={statusChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#475569' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#ea580c" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Product Hub Locations</h2>
                    <button
                      type="button"
                      onClick={() => setTab('products')}
                      className="text-xs font-semibold text-orange-600 cursor-pointer"
                    >
                      Manage
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {products.slice(0, 6).map((p) => (
                      <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{p.name}</p>
                          <p className="text-slate-500 truncate flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3 text-orange-600 shrink-0" />
                            <span>{p.currentLocation || `${p.originCountry} Hub`}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setLocationModalProduct(p);
                            setLocationDraft({
                              originCountry: p.originCountry,
                              currentLocation: p.currentLocation || `${p.originCountry} Hub`,
                            });
                          }}
                          className="px-2.5 py-1 bg-orange-50 text-orange-700 hover:bg-orange-100 rounded font-semibold shrink-0 cursor-pointer"
                        >
                          Update
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                  <h2 className="text-sm font-bold text-slate-900">Recent Orders</h2>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowAddOrderModal(true)}
                      className="px-3 py-1.5 text-xs font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-lg flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Order</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('orders')}
                      className="text-xs font-semibold text-orange-600 cursor-pointer"
                    >
                      Manage all orders
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Order</th>
                        <th className="py-3 px-4 font-semibold">Customer</th>
                        <th className="py-3 px-4 font-semibold">Cargo</th>
                        <th className="py-3 px-4 font-semibold">Location</th>
                        <th className="py-3 px-4 font-semibold">Shipment</th>
                        <th className="py-3 px-4 font-semibold text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {orders.slice(0, 6).map((ord) => (
                        <tr
                          key={ord.id}
                          onClick={() => openOrderDrawer(ord)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-3 px-4 font-mono font-semibold">{ord.orderNumber}</td>
                          <td className="py-3 px-4">{ord.customerName}</td>
                          <td className="py-3 px-4 truncate max-w-[200px]">{ord.productName}</td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {ord.currentLocation || `${ord.originCountry} Hub`}
                          </td>
                          <td className="py-3 px-4">{ord.shipmentStatus}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                            {formatUsd(ord.totalCostUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* SHIPPING ORDER MANAGEMENT */}
          {tab === 'orders' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative w-full sm:w-80">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Search order #, tracking #, customer..."
                      className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                  <select
                    value={orderStatusFilter}
                    onChange={(e) => setOrderStatusFilter(e.target.value)}
                    className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="all">All Statuses</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="approved">Approved</option>
                    {SHIPMENT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAddOrderModal(true)}
                  className="px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-lg flex items-center gap-1.5 w-fit cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Order</span>
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Order / Tracking</th>
                        <th className="py-3 px-4 font-semibold">Customer &amp; Item</th>
                        <th className="py-3 px-4 font-semibold">Corridor</th>
                        <th className="py-3 px-4 font-semibold">Current Location</th>
                        <th className="py-3 px-4 font-semibold">Shipment Stage</th>
                        <th className="py-3 px-4 font-semibold">Invoice</th>
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredOrders.map((ord) => (
                        <tr
                          key={ord.id}
                          onClick={() => openOrderDrawer(ord)}
                          className="hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p className="font-mono font-semibold text-slate-900">
                              {ord.orderNumber}
                            </p>
                            <p className="font-mono text-xs text-slate-500">{ord.trackingNumber}</p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900 truncate max-w-[200px]">
                              {ord.productName}
                            </p>
                            <p className="text-xs text-slate-500">{ord.customerName}</p>
                          </td>
                          <td className="py-3 px-4 capitalize text-xs">
                            {ord.originCountry} → {ord.destinationCountry} ({ord.shippingMethod})
                          </td>
                          <td className="py-3 px-4 text-xs font-medium text-slate-700">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                              <span>{ord.currentLocation || `${ord.originCountry} Hub`}</span>
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-slate-900 text-xs">{ord.shipmentStatus}</p>
                            <p className="text-[11px] text-slate-500 capitalize">
                              {ord.approvalStatus.replace('_', ' ')}
                            </p>
                          </td>
                          <td className="py-3 px-4 capitalize text-xs font-medium">
                            {ord.paymentStatus}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openOrderDrawer(ord);
                              }}
                              className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer"
                            >
                              Edit / Location
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* PRODUCT MANAGEMENT */}
          {tab === 'products' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-xl font-bold text-slate-900">Procurement Product Catalog</h1>
                <button
                  type="button"
                  onClick={() =>
                    setEditingProduct({
                      name: '',
                      description: '',
                      category: 'Warehouse Equipment',
                      originCountry: 'USA',
                      currentLocation: 'Newark Air Cargo Hub, NJ',
                      priceUsd: 100,
                      estimatedWeightKg: 2,
                      stockQty: 10,
                      imageUrl: ASSETS.warehouseHub,
                      isAvailable: true,
                    })
                  }
                  className="px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Product</span>
                </button>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {products.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                  >
                    <div className="h-40 bg-slate-100 overflow-hidden">
                      <img
                        src={sanitizeUrl(p.imageUrl) || ASSETS.warehouseHub}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                          <span>
                            {p.category} · {p.originCountry}
                          </span>
                          <span className={p.isAvailable ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                            {p.isAvailable ? 'Available' : 'Unavailable'}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900">{p.name}</h3>
                        <p className="text-xs text-slate-600 line-clamp-2 mt-1">{p.description}</p>
                        <p className="text-xs text-slate-700 font-medium flex items-center gap-1.5 mt-2">
                          <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                          <span>Location: {p.currentLocation || `${p.originCountry} Hub`}</span>
                        </p>
                      </div>
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {formatUsd(p.priceUsd)} · Stock: {p.stockQty}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setLocationModalProduct(p);
                              setLocationDraft({
                                originCountry: p.originCountry,
                                currentLocation: p.currentLocation || `${p.originCountry} Hub`,
                              });
                            }}
                            className="px-2.5 py-1 bg-orange-50 text-orange-700 hover:bg-orange-100 rounded font-semibold cursor-pointer"
                          >
                            Location
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingProduct(p)}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded font-semibold cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteDoc(doc(db, 'products', p.id));
                              void writeAuditLog('Deleted Product', 'product', p.id, p.name);
                            }}
                            className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SHIPPING RATE MANAGEMENT */}
          {tab === 'rates' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-xl font-bold text-slate-900">Shipping Rate Configuration</h1>
                  <p className="text-xs text-slate-500">
                    Configure per-kg rates, minimum charges, handling fees, and USD/EUR conversion.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditingRate({
                      originCountry: 'USA',
                      destinationCountry: 'Germany',
                      method: 'air',
                      pricePerKgUsd: 7.2,
                      minChargeUsd: 38,
                      handlingFeeUsd: 15,
                      exchangeRateNgnPerUsd: 0.92,
                      transitDaysMin: 2,
                      transitDaysMax: 5,
                      isActive: true,
                    })
                  }
                  className="px-4 py-2 text-xs font-semibold bg-orange-600 text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Rate</span>
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Corridor</th>
                        <th className="py-3 px-4 font-semibold">Method</th>
                        <th className="py-3 px-4 font-semibold text-right">$/kg</th>
                        <th className="py-3 px-4 font-semibold text-right">Min ($)</th>
                        <th className="py-3 px-4 font-semibold text-right">Handling ($)</th>
                        <th className="py-3 px-4 font-semibold text-right">EUR/USD</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {shippingRates.map((r) => (
                        <tr key={r.id}>
                          <td className="py-3 px-4 font-semibold">
                            {r.originCountry} → {r.destinationCountry}
                          </td>
                          <td className="py-3 px-4 capitalize">{r.method}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {formatUsd(r.pricePerKgUsd)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {formatUsd(r.minChargeUsd)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {formatUsd(r.handlingFeeUsd)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {r.exchangeRateNgnPerUsd}
                          </td>
                          <td className="py-3 px-4">
                            {r.isActive ? 'Active' : 'Disabled'}
                          </td>
                          <td className="py-3 px-4 text-right space-x-2">
                            <button
                              type="button"
                              onClick={() => setEditingRate(r)}
                              className="px-2.5 py-1 text-xs bg-slate-100 rounded font-semibold cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteDoc(doc(db, 'shippingRates', r.id))}
                              className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* INVOICE & PAYMENT RECORDS */}
          {tab === 'payments' && (
            <div className="space-y-6">
              {paymentNotice && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
                  <span>{paymentNotice}</span>
                  <button
                    type="button"
                    onClick={() => setPaymentNotice(null)}
                    className="text-amber-700 hover:text-amber-900 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Order Invoices Table */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h1 className="text-xl font-bold text-slate-900">Invoice Orders</h1>
                    <p className="text-xs text-slate-500">
                      Click any invoice order row below to view full shipment details, current location, and tracking history.
                    </p>
                  </div>
                  <div className="flex gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
                    {(['all', 'unpaid', 'pending', 'paid', 'failed'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setInvoiceOrderFilter(f)}
                        className={`px-3 py-1 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                          invoiceOrderFilter === f ? 'bg-white text-slate-900' : 'text-slate-600'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Invoice / Order</th>
                          <th className="py-3 px-4 font-semibold">Customer &amp; Cargo</th>
                          <th className="py-3 px-4 font-semibold">Corridor</th>
                          <th className="py-3 px-4 font-semibold">Shipment Stage &amp; Location</th>
                          <th className="py-3 px-4 font-semibold">Invoice Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Total</th>
                          <th className="py-3 px-4 font-semibold text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {orders
                          .filter(
                            (ord) =>
                              invoiceOrderFilter === 'all' ||
                              ord.paymentStatus === invoiceOrderFilter
                          )
                          .map((ord) => (
                            <tr
                              key={ord.id}
                              onClick={() => openOrderDrawer(ord)}
                              className="hover:bg-slate-50 cursor-pointer transition-colors"
                            >
                              <td className="py-3 px-4">
                                <p className="font-mono font-semibold text-slate-900">
                                  {ord.orderNumber}
                                </p>
                                <p className="font-mono text-xs text-slate-500">
                                  {ord.trackingNumber}
                                </p>
                              </td>
                              <td className="py-3 px-4">
                                <p className="font-medium text-slate-900 truncate max-w-[200px]">
                                  {ord.productName}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {ord.customerName} · {ord.customerEmail}
                                </p>
                              </td>
                              <td className="py-3 px-4 text-xs capitalize">
                                {ord.originCountry} → {ord.destinationCountry} ({ord.shippingMethod})
                              </td>
                              <td className="py-3 px-4 text-xs">
                                <p className="font-semibold text-slate-900">{ord.shipmentStatus}</p>
                                <p className="text-slate-500 flex items-center gap-1 mt-0.5">
                                  <MapPin className="w-3 h-3 text-orange-600 shrink-0" />
                                  <span>{ord.currentLocation || `${ord.originCountry} Hub`}</span>
                                </p>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold capitalize ${
                                    ord.paymentStatus === 'paid'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : ord.paymentStatus === 'pending'
                                        ? 'bg-amber-50 text-amber-700'
                                        : ord.paymentStatus === 'failed'
                                          ? 'bg-red-50 text-red-700'
                                          : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {ord.paymentStatus}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                                {formatUsd(ord.totalCostUsd)}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openOrderDrawer(ord);
                                  }}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>View Shipment</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        {orders.filter(
                          (ord) =>
                            invoiceOrderFilter === 'all' ||
                            ord.paymentStatus === invoiceOrderFilter
                        ).length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-8 px-4 text-center text-xs text-slate-500">
                              No invoice orders match this filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Settlement Receipts Table */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">Payment Settlement Receipts</h2>
                    <p className="text-xs text-slate-500">
                      Click any receipt row to inspect the linked shipment order and tracking progress.
                    </p>
                  </div>
                  <div className="flex gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
                    {(['all', 'pending', 'success', 'failed'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setPaymentFilter(f)}
                        className={`px-3 py-1 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                          paymentFilter === f ? 'bg-white text-slate-900' : 'text-slate-600'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4 font-semibold">Receipt</th>
                          <th className="py-3 px-4 font-semibold">Order</th>
                          <th className="py-3 px-4 font-semibold">Customer</th>
                          <th className="py-3 px-4 font-semibold">Method / Ref</th>
                          <th className="py-3 px-4 font-semibold">Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Amount</th>
                          <th className="py-3 px-4 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {payments
                          .filter((p) => paymentFilter === 'all' || p.status === paymentFilter)
                          .map((p) => (
                            <tr
                              key={p.id}
                              onClick={() => void handleOpenOrderForPayment(p)}
                              className="hover:bg-slate-50 cursor-pointer transition-colors"
                            >
                              <td className="py-3 px-4 font-mono">{p.receiptNumber}</td>
                              <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                                {p.orderNumber}
                              </td>
                              <td className="py-3 px-4 text-slate-600">{p.customerEmail}</td>
                              <td className="py-3 px-4 font-mono text-xs">
                                <span className="capitalize font-sans text-slate-700 mr-1.5">
                                  {p.provider.replace('_', ' ')}
                                </span>
                                · {p.reference}
                              </td>
                              <td className="py-3 px-4 capitalize font-semibold">{p.status}</td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                                {formatUsd(p.amountUsd)}
                              </td>
                              <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleOpenOrderForPayment(p);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Shipment</span>
                                </button>
                                {p.status !== 'success' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleUpdatePaymentStatus(p, 'success');
                                    }}
                                    className="px-3 py-1 text-xs font-semibold bg-emerald-600 text-white rounded cursor-pointer"
                                  >
                                    Mark Paid
                                  </button>
                                )}
                                {p.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleUpdatePaymentStatus(p, 'failed');
                                    }}
                                    className="px-3 py-1 text-xs font-semibold bg-red-50 text-red-700 rounded cursor-pointer"
                                  >
                                    Decline
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        {payments.filter((p) => paymentFilter === 'all' || p.status === paymentFilter)
                          .length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-8 px-4 text-center text-xs text-slate-500">
                              No settlement receipts recorded yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* REPORTS & CSV EXPORT */}
          {tab === 'reports' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h1 className="text-xl font-bold text-slate-900">
                  Business Reports &amp; CSV Export
                </h1>
                <p className="text-sm text-slate-600">
                  Export real-time operational ledgers to CSV for accounting, customs audits, and
                  monthly revenue reconciliation.
                </p>

                <div className="grid sm:grid-cols-3 gap-4 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        'meridian_orders_report.csv',
                        [
                          'OrderNumber',
                          'TrackingNumber',
                          'CustomerName',
                          'CustomerEmail',
                          'Origin',
                          'Destination',
                          'Method',
                          'WeightKg',
                          'TotalUSD',
                          'TotalEUR',
                          'ApprovalStatus',
                          'PaymentStatus',
                          'ShipmentStatus',
                        ],
                        orders.map((o) => [
                          o.orderNumber,
                          o.trackingNumber,
                          o.customerName,
                          o.customerEmail,
                          o.originCountry,
                          o.destinationCountry,
                          o.shippingMethod,
                          o.weightKg,
                          o.totalCostUsd,
                          Number(
                            (o.totalCostUsd * (o.exchangeRate < 5 ? o.exchangeRate : 0.92)).toFixed(2)
                          ),
                          o.approvalStatus,
                          o.paymentStatus,
                          o.shipmentStatus,
                        ])
                      )
                    }
                    className="p-4 border border-slate-200 rounded-xl hover:bg-slate-50 text-left space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between font-bold text-sm text-slate-900">
                      <span>Export Orders &amp; Shipments</span>
                      <Download className="w-4 h-4 text-orange-600" />
                    </div>
                    <p className="text-xs text-slate-500">{orders.length} order records</p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        'meridian_payments_report.csv',
                        ['ReceiptNumber', 'OrderNumber', 'Email', 'Reference', 'AmountUSD', 'AmountEUR', 'Status'],
                        payments.map((p) => [
                          p.receiptNumber,
                          p.orderNumber,
                          p.customerEmail,
                          p.reference,
                          p.amountUsd,
                          Number((p.amountUsd * 0.92).toFixed(2)),
                          p.status,
                        ])
                      )
                    }
                    className="p-4 border border-slate-200 rounded-xl hover:bg-slate-50 text-left space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between font-bold text-sm text-slate-900">
                      <span>Export Payment &amp; Receipt Ledger</span>
                      <Download className="w-4 h-4 text-orange-600" />
                    </div>
                    <p className="text-xs text-slate-500">{payments.length} payment records</p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        'meridian_products_catalog.csv',
                        [
                          'ID',
                          'Name',
                          'Category',
                          'OriginCountry',
                          'CurrentLocation',
                          'PriceUSD',
                          'WeightKg',
                          'StockQty',
                          'Available',
                        ],
                        products.map((p) => [
                          p.id,
                          p.name,
                          p.category,
                          p.originCountry,
                          p.currentLocation || `${p.originCountry} Hub`,
                          p.priceUsd,
                          p.estimatedWeightKg,
                          p.stockQty,
                          p.isAvailable ? 'Yes' : 'No',
                        ])
                      )
                    }
                    className="p-4 border border-slate-200 rounded-xl hover:bg-slate-50 text-left space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between font-bold text-sm text-slate-900">
                      <span>Export Products &amp; Locations</span>
                      <Download className="w-4 h-4 text-orange-600" />
                    </div>
                    <p className="text-xs text-slate-500">{products.length} catalog products</p>
                  </button>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Admin Activity Audit Log</h2>
                <div className="divide-y divide-slate-100 text-xs">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {log.action} · <span className="font-mono text-slate-500">{log.targetId}</span>
                        </p>
                        <p className="text-slate-600">{log.details}</p>
                      </div>
                      <span className="font-mono text-slate-400 shrink-0">
                        {formatTimestamp(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* WEBSITE SETTINGS & INBOX */}
          {tab === 'settings' && (
            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <h1 className="text-xl font-bold text-slate-900">Website Settings</h1>
                <form onSubmit={handleSaveSettings} className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Company Name
                      </label>
                      <input
                        type="text"
                        required
                        value={siteForm.companyName}
                        onChange={(e) => setSiteForm({ ...siteForm, companyName: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Contact Email
                      </label>
                      <input
                        type="email"
                        required
                        value={siteForm.email}
                        onChange={(e) => setSiteForm({ ...siteForm, email: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Phone Number
                      </label>
                      <input
                        type="text"
                        required
                        value={siteForm.phone}
                        onChange={(e) => setSiteForm({ ...siteForm, phone: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Homepage Tagline
                      </label>
                      <input
                        type="text"
                        value={siteForm.tagline}
                        onChange={(e) => setSiteForm({ ...siteForm, tagline: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        US East Coast HQ Address (Newark, NJ)
                      </label>
                      <input
                        type="text"
                        required
                        value={siteForm.lagosAddress}
                        onChange={(e) => setSiteForm({ ...siteForm, lagosAddress: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        EU Hub Address (Frankfurt / Rotterdam)
                      </label>
                      <input
                        type="text"
                        value={siteForm.chinaAddress}
                        onChange={(e) => setSiteForm({ ...siteForm, chinaAddress: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        US Gulf Hub Address (Houston, TX)
                      </label>
                      <input
                        type="text"
                        value={siteForm.usaAddress}
                        onChange={(e) => setSiteForm({ ...siteForm, usaAddress: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        UK Hub Address (London Heathrow)
                      </label>
                      <input
                        type="text"
                        value={siteForm.ukAddress}
                        onChange={(e) => setSiteForm({ ...siteForm, ukAddress: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>

                  {siteSaved && (
                    <p className="text-xs text-emerald-700 flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Settings published to live site.
                    </p>
                  )}
                  <button
                    type="submit"
                    className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    Publish Website Settings
                  </button>
                </form>

                <div className="pt-4 border-t border-slate-100 text-xs text-slate-600 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900">Server Environment &amp; Database</p>
                    <button
                      type="button"
                      onClick={() => void seedDefaultCatalog()}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer"
                    >
                      Sync Default Catalog &amp; Rates
                    </button>
                  </div>
                  <p>
                    Resend Email API: {integrations.resendConfigured ? 'Configured' : 'In-app alerts active until RESEND_API_KEY is added'}
                  </p>
                  <p>
                    Cloudinary Media: {integrations.cloudinaryConfigured ? 'Configured' : 'Using local /uploads storage until CLOUDINARY_* secrets are added'}
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5 space-y-6">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Mail className="w-4 h-4 text-orange-600" />
                      <span>Contact Us Inquiries</span>
                    </h2>
                    <span className="text-xs text-slate-500">{messages.length}</span>
                  </div>
                  {messages.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No customer inquiries received yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {messages.map((m) => (
                        <div key={m.id} className="p-4 space-y-2 text-xs">
                          <div className="flex items-center justify-between">
                            <p className="font-bold text-slate-900">{m.subject}</p>
                            <button
                              type="button"
                              onClick={() =>
                                void updateDoc(doc(db, 'contactMessages', m.id), {
                                  status: m.status === 'new' ? 'resolved' : 'new',
                                })
                              }
                              className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 capitalize cursor-pointer"
                            >
                              {m.status}
                            </button>
                          </div>
                          <p className="text-slate-600">{m.message}</p>
                          <p className="text-slate-400">
                            {m.name} · {m.email} {m.phone ? `· ${m.phone}` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Admin Email & Password Credentials */}
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-xs">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-orange-600" />
                    <span>Admin Email &amp; Password Login</span>
                  </h2>
                  {adminActionNotice && (
                    <div className="p-2.5 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-900 flex items-center justify-between gap-2">
                      <span>{adminActionNotice}</span>
                      <button
                        type="button"
                        onClick={() => setAdminActionNotice(null)}
                        className="underline font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  {adminActionError && (
                    <div className="p-2.5 rounded-lg border bg-red-50 border-red-200 text-red-900 flex items-center justify-between gap-2">
                      <span>{adminActionError}</span>
                      <button
                        type="button"
                        onClick={() => setAdminActionError(null)}
                        className="underline font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  {firebaseUser?.providerData.some((p) => p.providerId === 'password') ? (
                    <div className="space-y-3">
                      <p className="text-slate-600">
                        Email &amp; Password sign-in is active for{' '}
                        <strong className="text-slate-900">{firebaseUser.email}</strong>.
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!firebaseUser.email) return;
                          setAdminActionError(null);
                          setAdminActionNotice(null);
                          try {
                            await sendPasswordReset(firebaseUser.email);
                            setAdminActionNotice(
                              `Password reset link sent to ${firebaseUser.email}.`
                            );
                          } catch (err) {
                            setAdminActionError(
                              err instanceof Error
                                ? err.message
                                : 'Unable to send password reset email.'
                            );
                          }
                        }}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-lg cursor-pointer"
                      >
                        Send Password Reset Email
                      </button>
                    </div>
                  ) : (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setAdminActionError(null);
                        setAdminActionNotice(null);
                        if (linkPassword.length < 6) {
                          setAdminActionError('Password must be at least 6 characters.');
                          return;
                        }
                        setLinkingPassword(true);
                        try {
                          await linkEmailPasswordToCurrentUser(linkPassword);
                          setLinkPassword('');
                          setAdminActionNotice(
                            `Password login enabled for ${firebaseUser?.email}.`
                          );
                        } catch (err) {
                          setAdminActionError(
                            err instanceof Error
                              ? err.message
                              : 'Unable to link password. Try signing out and back in first.'
                          );
                        } finally {
                          setLinkingPassword(false);
                        }
                      }}
                      className="space-y-2.5"
                    >
                      <p className="text-slate-600">
                        Set a password for{' '}
                        <strong className="text-slate-900">{firebaseUser?.email}</strong> to sign
                        in directly with email and password.
                      </p>
                      <input
                        type="password"
                        required
                        minLength={6}
                        placeholder="New password (min. 6 characters)"
                        value={linkPassword}
                        onChange={(e) => setLinkPassword(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                      />
                      <button
                        type="submit"
                        disabled={linkingPassword}
                        className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
                      >
                        {linkingPassword ? 'Saving...' : 'Enable Email & Password Login'}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ORDER MANAGEMENT & EDIT DRAWER */}
      {activeOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white w-full max-w-2xl h-full overflow-y-auto p-6 space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-600">
                  <button
                    type="button"
                    onClick={() => copyText(activeOrder.orderNumber)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
                    title="Copy Order Number"
                  >
                    <span>Order: {activeOrder.orderNumber}</span>
                    <Copy className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(activeOrder.trackingNumber)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-50 hover:bg-orange-100 text-orange-800 cursor-pointer"
                    title="Copy Tracking Number"
                  >
                    <span>Track: {activeOrder.trackingNumber}</span>
                    <Copy className="w-3 h-3" />
                  </button>
                  {copiedId && (
                    <span className="text-[11px] font-sans font-semibold text-emerald-600">
                      Copied {copiedId}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  {activeOrder.customerName} ({activeOrder.customerEmail})
                </p>
                <h2 className="text-lg font-bold text-slate-900">{activeOrder.productName}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveOrder(null)}
                className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {orderNotice && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{orderNotice}</span>
              </div>
            )}

            {orderError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                {orderError}
              </div>
            )}

            {/* Approval & Invoice Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="text-xs">
                <p className="text-slate-500">Order &amp; Settlement Status</p>
                <p className="font-bold text-slate-900 capitalize">
                  {activeOrder.approvalStatus.replace('_', ' ')} · Invoice: {activeOrder.paymentStatus}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleApprovalAction(activeOrder, 'approved')}
                  className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg cursor-pointer"
                >
                  Approve Order
                </button>
                <button
                  type="button"
                  onClick={() => void handleApprovalAction(activeOrder, 'rejected')}
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-lg cursor-pointer"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteOrder(activeOrder)}
                  className="px-3 py-1.5 text-xs font-semibold bg-red-600 text-white rounded-lg cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>

            {/* Shipment Details Overview */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-4 bg-white">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <img
                    src={sanitizeUrl(activeOrder.imageUrl) || ASSETS.warehouseHub}
                    alt={activeOrder.productName}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-50 text-orange-800 text-[11px] font-semibold">
                        <Truck className="w-3 h-3" />
                        <span>{activeOrder.shipmentStatus}</span>
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        {activeOrder.shippingMethod} Freight
                      </span>
                    </div>
                    <p className="text-sm font-bold text-slate-900 truncate">
                      {activeOrder.productName}
                    </p>
                    {activeOrder.description && (
                      <p className="text-xs text-slate-600 line-clamp-2">
                        {activeOrder.description}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[11px] text-slate-500">Invoice Total</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                    {formatUsd(activeOrder.totalCostUsd)}
                  </p>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500">Corridor &amp; Current Location</p>
                  <p className="font-semibold text-slate-900">
                    {activeOrder.originCountry} → {activeOrder.destinationCountry}
                  </p>
                  <p className="text-slate-600 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                    <span>{activeOrder.currentLocation || `${activeOrder.originCountry} Hub`}</span>
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500">Cargo Specifications</p>
                  <p className="font-semibold text-slate-900 font-mono tabular-nums">
                    {activeOrder.weightKg} kg · Qty {activeOrder.quantity}
                  </p>
                  <p className="text-slate-600">
                    Declared Value: {formatUsd(activeOrder.declaredValueUsd)} · ETA:{' '}
                    {activeOrder.estimatedDeliveryDate || 'Pending'}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500">Recipient &amp; Destination Address</p>
                  <p className="font-semibold text-slate-900">
                    {activeOrder.recipientName} ({activeOrder.recipientPhone})
                  </p>
                  <p className="text-slate-600">
                    {activeOrder.deliveryAddress || 'No street address supplied'}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500">Invoice Breakdown</p>
                  <p className="font-mono tabular-nums text-slate-900">
                    Freight: {formatUsd(activeOrder.shippingCostUsd)} · Handling:{' '}
                    {formatUsd(activeOrder.handlingFeeUsd)}
                  </p>
                  <p className="text-slate-600">
                    Customer: {activeOrder.customerName}
                    {activeOrder.customerPhone ? ` · ${activeOrder.customerPhone}` : ''}
                  </p>
                </div>
                {activeOrder.instructions && (
                  <div className="sm:col-span-2 bg-slate-50 rounded-lg p-2.5 text-slate-700">
                    <span className="font-semibold text-slate-900">Customer Instructions: </span>
                    {activeOrder.instructions}
                  </div>
                )}
              </div>
            </div>

            {/* Shipment Tracking History */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-orange-600" />
                  <span>Shipment Tracking History</span>
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  {activeOrderHistory.length} event{activeOrderHistory.length === 1 ? '' : 's'}
                </span>
              </div>

              {activeOrderHistory.length > 0 ? (
                <div className="space-y-3 border-l-2 border-slate-200 ml-2 pl-4">
                  {activeOrderHistory.map((evt, idx) => (
                    <div key={evt.id || `${evt.status}-${idx}`} className="relative text-xs">
                      <span
                        className={`w-2.5 h-2.5 rounded-full absolute -left-[21px] top-1 ${
                          idx === 0 ? 'bg-orange-600' : 'bg-slate-300'
                        }`}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-slate-900">{evt.status}</p>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {formatTimestamp(evt.createdAt)}
                        </span>
                      </div>
                      <p className="text-slate-700 font-medium flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3 h-3 text-orange-600 shrink-0" />
                        <span>{evt.location}</span>
                      </p>
                      {evt.note && <p className="text-slate-500 mt-0.5">{evt.note}</p>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No milestone events logged yet. Use the update form below to post the first checkpoint.
                </p>
              )}
            </div>

            {/* Update Product Location & Shipment Stage (12 stages) */}
            <form
              onSubmit={handleUpdateShipmentStage}
              className="border border-slate-200 rounded-xl p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-orange-600" />
                <span>Update Product Location &amp; Shipment Milestone</span>
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Shipment Stage
                  </label>
                  <select
                    value={shipmentUpdate.status}
                    onChange={(e) =>
                      setShipmentUpdate({
                        ...shipmentUpdate,
                        status: e.target.value as ShipmentStatus,
                      })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {SHIPMENT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Current Product Location
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Frankfurt CargoCity, Newark Terminal..."
                    value={shipmentUpdate.location}
                    onChange={(e) =>
                      setShipmentUpdate({ ...shipmentUpdate, location: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <input
                type="text"
                placeholder="Tracking update note for customer..."
                value={shipmentUpdate.note}
                onChange={(e) => setShipmentUpdate({ ...shipmentUpdate, note: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <button
                type="submit"
                disabled={savingOrder}
                className="px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-lg cursor-pointer"
              >
                Update Location &amp; Notify Customer
              </button>
            </form>

            {/* Record Manual Settlement Receipt */}
            {activeOrder.paymentStatus !== 'paid' && (
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/70">
                <h3 className="text-sm font-bold text-slate-900">Record Invoice Payment Receipt</h3>
                <div className="grid sm:grid-cols-3 gap-2 text-xs">
                  <select
                    value={manualPaymentForm.provider}
                    onChange={(e) =>
                      setManualPaymentForm({
                        ...manualPaymentForm,
                        provider: e.target.value as PaymentRecord['provider'],
                      })
                    }
                    className="px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="bank_transfer">Bank Wire / SEPA / ACH</option>
                    <option value="cash">Cash / Office Deposit</option>
                    <option value="manual">Manual Settlement</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Transfer Ref (optional)"
                    value={manualPaymentForm.reference}
                    onChange={(e) =>
                      setManualPaymentForm({ ...manualPaymentForm, reference: e.target.value })
                    }
                    className="px-3 py-2 font-mono border border-slate-200 rounded-lg bg-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void handleRecordOrderPayment(
                        activeOrder,
                        manualPaymentForm.provider,
                        manualPaymentForm.reference
                      )
                    }
                    className="px-3 py-2 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                  >
                    Mark Paid ({formatUsd(activeOrder.totalCostUsd)})
                  </button>
                </div>
              </div>
            )}

            {/* Full Edit Order Form */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Edit Order Details, Billing &amp; Product Location
              </h3>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Product / Cargo Name
                  </label>
                  <input
                    type="text"
                    value={orderEdit.productName}
                    onChange={(e) => setOrderEdit({ ...orderEdit, productName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={orderEdit.description}
                    onChange={(e) => setOrderEdit({ ...orderEdit, description: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Current Product Location
                  </label>
                  <input
                    type="text"
                    value={orderEdit.currentLocation}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, currentLocation: e.target.value })
                    }
                    placeholder="e.g., Newark Air Cargo Hub, NJ"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tracking Number</label>
                  <input
                    type="text"
                    value={orderEdit.trackingNumber}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, trackingNumber: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Origin Country</label>
                  <input
                    type="text"
                    value={orderEdit.originCountry}
                    onChange={(e) => setOrderEdit({ ...orderEdit, originCountry: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Destination</label>
                  <input
                    type="text"
                    value={orderEdit.destinationCountry}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, destinationCountry: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Shipping Method</label>
                  <select
                    value={orderEdit.shippingMethod}
                    onChange={(e) =>
                      setOrderEdit({
                        ...orderEdit,
                        shippingMethod: e.target.value as ShippingMethod,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="air">Air Freight</option>
                    <option value="sea">Sea Freight</option>
                    <option value="express">Express Courier</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Estimated Delivery Date
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 2026-12-12"
                    value={orderEdit.estimatedDeliveryDate}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, estimatedDeliveryDate: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min="1"
                    value={orderEdit.quantity}
                    onChange={(e) => setOrderEdit({ ...orderEdit, quantity: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Declared Value (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={orderEdit.declaredValueUsd}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, declaredValueUsd: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Recipient Name</label>
                  <input
                    type="text"
                    value={orderEdit.recipientName}
                    onChange={(e) => setOrderEdit({ ...orderEdit, recipientName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Recipient Phone</label>
                  <input
                    type="text"
                    value={orderEdit.recipientPhone}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, recipientPhone: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Delivery Address
                  </label>
                  <input
                    type="text"
                    value={orderEdit.deliveryAddress}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, deliveryAddress: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Actual Weight (kg)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={orderEdit.weightKg}
                    onChange={(e) => setOrderEdit({ ...orderEdit, weightKg: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Freight Cost (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={orderEdit.shippingCostUsd}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, shippingCostUsd: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Handling Fee (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={orderEdit.handlingFeeUsd}
                    onChange={(e) =>
                      setOrderEdit({ ...orderEdit, handlingFeeUsd: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    EUR Exchange Rate
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={orderEdit.exchangeRate}
                    onChange={(e) => setOrderEdit({ ...orderEdit, exchangeRate: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Approval Status</label>
                  <select
                    value={orderEdit.approvalStatus}
                    onChange={(e) =>
                      setOrderEdit({
                        ...orderEdit,
                        approvalStatus: e.target.value as ApprovalStatus,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="pending_review">Pending Review</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Invoice Status</label>
                  <select
                    value={orderEdit.paymentStatus}
                    onChange={(e) =>
                      setOrderEdit({
                        ...orderEdit,
                        paymentStatus: e.target.value as PaymentStatus,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="unpaid">Unpaid</option>
                    <option value="pending">Pending</option>
                    <option value="paid">Paid</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Internal Admin Notes
                  </label>
                  <textarea
                    rows={2}
                    value={orderEdit.adminNotes}
                    onChange={(e) => setOrderEdit({ ...orderEdit, adminNotes: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center gap-3">
                  <label className="px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingPackageImg ? 'Uploading...' : 'Upload Package Photo'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setUploadingPackageImg(true);
                        try {
                          const url = await uploadCargoImage(file, 'packages');
                          setOrderEdit((prev) => ({ ...prev, imageUrl: url }));
                        } finally {
                          setUploadingPackageImg(false);
                        }
                      }}
                    />
                  </label>
                  {sanitizeUrl(orderEdit.imageUrl) && (
                    <img
                      src={sanitizeUrl(orderEdit.imageUrl)}
                      alt="Package"
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded object-cover border border-slate-200"
                    />
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={savingOrder}
                onClick={() => void handleSaveOrderDetails()}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg cursor-pointer"
              >
                {savingOrder ? 'Saving...' : 'Save Order Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD NEW ORDER MODAL */}
      {showAddOrderModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Add New Shipping Order</h3>
                <p className="text-xs text-slate-500">
                  Create an order for a registered customer or walk-in client and assign its initial location.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddOrderModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAdminOrder} className="space-y-4 text-xs">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Catalog Product (Optional Quick Fill)
                  </label>
                  <select
                    value={newOrderForm.productId}
                    onChange={(e) => {
                      const prod = products.find((p) => p.id === e.target.value);
                      if (prod) {
                        setNewOrderForm((prev) => ({
                          ...prev,
                          productId: prod.id,
                          productName: prod.name,
                          description: prod.description,
                          declaredValueUsd: String(prod.priceUsd),
                          weightKg: String(prod.estimatedWeightKg),
                          originCountry: prod.originCountry,
                          currentLocation: prod.currentLocation || `${prod.originCountry} Hub`,
                          imageUrl: prod.imageUrl || prev.imageUrl,
                        }));
                      } else {
                        setNewOrderForm((prev) => ({ ...prev, productId: '' }));
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">-- Custom Product / Cargo --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.originCountry})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.customerName}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, customerName: e.target.value })
                    }
                    placeholder="Customer full name"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Customer Email
                  </label>
                  <input
                    type="email"
                    value={newOrderForm.customerEmail}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, customerEmail: e.target.value })
                    }
                    placeholder="client@example.com"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Product / Cargo Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.productName}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, productName: e.target.value })
                    }
                    placeholder="e.g., 5kVA Solar Inverter or Electronics Batch"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Current Product Location *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.currentLocation}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, currentLocation: e.target.value })
                    }
                    placeholder="e.g., Newark Air Cargo Hub, NJ"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Initial Shipment Stage
                  </label>
                  <select
                    value={newOrderForm.shipmentStatus}
                    onChange={(e) =>
                      setNewOrderForm({
                        ...newOrderForm,
                        shipmentStatus: e.target.value as ShipmentStatus,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {SHIPMENT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Origin Country</label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.originCountry}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, originCountry: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Shipping Method
                  </label>
                  <select
                    value={newOrderForm.shippingMethod}
                    onChange={(e) =>
                      setNewOrderForm({
                        ...newOrderForm,
                        shippingMethod: e.target.value as ShippingMethod,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="air">Air Freight</option>
                    <option value="sea">Sea Freight</option>
                    <option value="express">Express Courier</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={newOrderForm.quantity}
                    onChange={(e) => setNewOrderForm({ ...newOrderForm, quantity: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Weight (kg)</label>
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    required
                    value={newOrderForm.weightKg}
                    onChange={(e) => setNewOrderForm({ ...newOrderForm, weightKg: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Freight Cost (USD)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={newOrderForm.shippingCostUsd}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, shippingCostUsd: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Handling Fee (USD)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={newOrderForm.handlingFeeUsd}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, handlingFeeUsd: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Recipient Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.recipientName}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, recipientName: e.target.value })
                    }
                    placeholder="Recipient full name"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Recipient Phone *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.recipientPhone}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, recipientPhone: e.target.value })
                    }
                    placeholder="+1 (212) ..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Delivery Address *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOrderForm.deliveryAddress}
                    onChange={(e) =>
                      setNewOrderForm({ ...newOrderForm, deliveryAddress: e.target.value })
                    }
                    placeholder="Street, City, Postal Code, Country (US / Europe)"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Approval Status</label>
                  <select
                    value={newOrderForm.approvalStatus}
                    onChange={(e) =>
                      setNewOrderForm({
                        ...newOrderForm,
                        approvalStatus: e.target.value as ApprovalStatus,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="approved">Approved</option>
                    <option value="pending_review">Pending Review</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Invoice Status</label>
                  <select
                    value={newOrderForm.paymentStatus}
                    onChange={(e) =>
                      setNewOrderForm({
                        ...newOrderForm,
                        paymentStatus: e.target.value as PaymentStatus,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="unpaid">Unpaid</option>
                    <option value="paid">Paid</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingOrder}
                className="w-full py-2.5 bg-orange-600 hover:bg-orange-500 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-60"
              >
                {savingOrder ? 'Creating Order...' : 'Create Order'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* PRODUCT MODAL */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white max-w-lg w-full rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingProduct.id ? 'Edit Product' : 'Add Product'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="space-y-3 text-xs">
              <input
                type="text"
                required
                placeholder="Product Name"
                value={editingProduct.name || ''}
                onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
              <textarea
                required
                rows={3}
                placeholder="Description"
                value={editingProduct.description || ''}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, description: e.target.value })
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Category"
                  value={editingProduct.category || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, category: e.target.value })
                  }
                  className="px-3 py-2 border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  required
                  placeholder="Origin Country"
                  value={editingProduct.originCountry || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, originCountry: e.target.value })
                  }
                  className="px-3 py-2 border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="Current Warehouse / Hub Location"
                  value={editingProduct.currentLocation || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, currentLocation: e.target.value })
                  }
                  className="col-span-2 px-3 py-2 border border-slate-200 rounded-lg"
                />
                <input
                  type="number"
                  required
                  step="0.01"
                  placeholder="Price (USD)"
                  value={editingProduct.priceUsd ?? 0}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, priceUsd: Number(e.target.value) })
                  }
                  className="px-3 py-2 border border-slate-200 rounded-lg"
                />
                <input
                  type="number"
                  required
                  step="0.1"
                  placeholder="Est. Weight (kg)"
                  value={editingProduct.estimatedWeightKg ?? 1}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      estimatedWeightKg: Number(e.target.value),
                    })
                  }
                  className="px-3 py-2 border border-slate-200 rounded-lg"
                />
                <input
                  type="number"
                  required
                  placeholder="Stock Qty"
                  value={editingProduct.stockQty ?? 0}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, stockQty: Number(e.target.value) })
                  }
                  className="px-3 py-2 border border-slate-200 rounded-lg"
                />
                <label className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg">
                  <input
                    type="checkbox"
                    checked={editingProduct.isAvailable !== false}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, isAvailable: e.target.checked })
                    }
                  />
                  <span>Available in catalog</span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <label className="px-3 py-2 bg-slate-100 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingProductImg ? 'Uploading...' : 'Upload Product Photo'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setUploadingProductImg(true);
                      try {
                        const url = await uploadCargoImage(file, 'products');
                        setEditingProduct((prev) => (prev ? { ...prev, imageUrl: url } : null));
                      } finally {
                        setUploadingProductImg(false);
                      }
                    }}
                  />
                </label>
                {sanitizeUrl(editingProduct.imageUrl) && (
                  <img
                    src={sanitizeUrl(editingProduct.imageUrl)}
                    alt="Preview"
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded object-cover border border-slate-200"
                  />
                )}
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-slate-900 text-white font-semibold rounded-lg cursor-pointer"
              >
                Save Product
              </button>
            </form>
          </div>
        </div>
      )}

      {/* QUICK UPDATE PRODUCT LOCATION MODAL */}
      {locationModalProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white max-w-md w-full rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <p className="text-xs text-slate-500">Update Product Location</p>
                <h3 className="text-base font-bold text-slate-900">{locationModalProduct.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setLocationModalProduct(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleUpdateProductLocation} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Origin Country</label>
                <input
                  type="text"
                  required
                  value={locationDraft.originCountry}
                  onChange={(e) =>
                    setLocationDraft({ ...locationDraft, originCountry: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Current Warehouse / Hub Location
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Newark Cargo Terminal, Rotterdam Europort..."
                  value={locationDraft.currentLocation}
                  onChange={(e) =>
                    setLocationDraft({ ...locationDraft, currentLocation: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-orange-600 hover:bg-orange-500 text-white font-semibold rounded-lg cursor-pointer"
              >
                Save Product Location
              </button>
            </form>
          </div>
        </div>
      )}

      {/* RATE MODAL */}
      {editingRate && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white max-w-md w-full rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Configure Shipping Rate</h3>
              <button
                type="button"
                onClick={() => setEditingRate(null)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRate} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Origin Country</label>
                  <input
                    type="text"
                    required
                    value={editingRate.originCountry || ''}
                    onChange={(e) =>
                      setEditingRate({ ...editingRate, originCountry: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Destination</label>
                  <input
                    type="text"
                    required
                    value={editingRate.destinationCountry || ''}
                    onChange={(e) =>
                      setEditingRate({ ...editingRate, destinationCountry: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Method</label>
                  <select
                    value={editingRate.method || 'air'}
                    onChange={(e) =>
                      setEditingRate({
                        ...editingRate,
                        method: e.target.value as ShippingMethod,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  >
                    <option value="air">Air</option>
                    <option value="sea">Sea</option>
                    <option value="express">Express</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Rate / kg (USD)</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={editingRate.pricePerKgUsd ?? 0}
                    onChange={(e) =>
                      setEditingRate({ ...editingRate, pricePerKgUsd: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Min Charge (USD)</label>
                  <input
                    type="number"
                    step="0.5"
                    required
                    value={editingRate.minChargeUsd ?? 0}
                    onChange={(e) =>
                      setEditingRate({ ...editingRate, minChargeUsd: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Handling Fee (USD)</label>
                  <input
                    type="number"
                    step="0.5"
                    required
                    value={editingRate.handlingFeeUsd ?? 0}
                    onChange={(e) =>
                      setEditingRate({ ...editingRate, handlingFeeUsd: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Exchange (EUR / USD)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={editingRate.exchangeRateNgnPerUsd ?? 0.92}
                    onChange={(e) =>
                      setEditingRate({
                        ...editingRate,
                        exchangeRateNgnPerUsd: Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Active</label>
                  <label className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg">
                    <input
                      type="checkbox"
                      checked={editingRate.isActive !== false}
                      onChange={(e) =>
                        setEditingRate({ ...editingRate, isActive: e.target.checked })
                      }
                    />
                    <span>Enabled</span>
                  </label>
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-slate-900 text-white font-semibold rounded-lg cursor-pointer"
              >
                Save Rate
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
