export const SHIPMENT_STATUSES = [
  'Order Received',
  'Processing',
  'Purchased',
  'Received at Warehouse',
  'Preparing for Shipment',
  'Shipped',
  'In Transit',
  'Arrived at Destination Hub',
  'Customs Clearance',
  'Ready for Pickup',
  'Out for Delivery',
  'Delivered',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
export type ShippingMethod = 'air' | 'sea' | 'express';
export type ApprovalStatus = 'pending_review' | 'approved' | 'rejected' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'pending' | 'paid' | 'failed';

export interface AdminSetupState {
  initialized: boolean;
  adminUid?: string;
  primaryAdminUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  role: 'customer' | 'admin';
  status: 'active' | 'suspended';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerAddress {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  country: string;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  category: string;
  originCountry: string;
  currentLocation?: string;
  priceUsd: number;
  estimatedWeightKg: number;
  stockQty: number;
  imageUrl: string;
  isAvailable: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ShippingRate {
  id: string;
  originCountry: string;
  destinationCountry: string;
  method: ShippingMethod;
  pricePerKgUsd: number;
  minChargeUsd: number;
  handlingFeeUsd: number;
  exchangeRateNgnPerUsd: number;
  transitDaysMin: number;
  transitDaysMax: number;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface Order {
  id: string;
  orderNumber: string;
  trackingNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  productId?: string;
  productName: string;
  description?: string;
  imageUrl?: string;
  quantity: number;
  declaredValueUsd: number;
  weightKg: number;
  originCountry: string;
  destinationCountry: string;
  shippingMethod: ShippingMethod;
  senderName?: string;
  senderPhone?: string;
  recipientName: string;
  recipientPhone: string;
  deliveryAddress: string;
  instructions?: string;
  adminNotes?: string;
  shippingCostUsd: number;
  handlingFeeUsd: number;
  totalCostUsd: number;
  totalCostNgn: number;
  exchangeRate: number;
  approvalStatus: ApprovalStatus;
  paymentStatus: PaymentStatus;
  paymentRef?: string;
  shipmentStatus: ShipmentStatus;
  currentLocation?: string;
  estimatedDeliveryDate?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingEvent {
  id?: string;
  orderId: string;
  status: ShipmentStatus;
  location: string;
  note: string;
  updatedBy: string;
  createdAt?: unknown;
}

export interface PublicTrackingHistoryItem {
  status: ShipmentStatus;
  location: string;
  note: string;
  timestampIso: string;
}

export interface PublicTracking {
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
  updatedAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerEmail: string;
  reference: string;
  receiptNumber: string;
  amountNgn: number;
  amountUsd: number;
  provider: 'bank_transfer' | 'cash' | 'manual';
  status: 'pending' | 'success' | 'failed';
  createdAt?: unknown;
  paidAt?: unknown;
}

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'order' | 'payment' | 'shipment' | 'system';
  orderId?: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface DestinationConfig {
  country: string;
  hubCity: string;
  airTransit: string;
  seaTransit: string;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface WebsiteSettings {
  companyName: string;
  tagline: string;
  email: string;
  phone: string;
  whatsappNumber: string;
  lagosAddress: string;
  chinaAddress: string;
  usaAddress: string;
  ukAddress: string;
  destinations: DestinationConfig[];
  faqs: FaqItem[];
  socialLinks?: {
    instagram?: string;
    linkedin?: string;
    twitter?: string;
  };
  updatedAt?: unknown;
}

export interface ContactMessage {
  id: string;
  name: string;
  email: string;
  phone?: string;
  subject: string;
  message: string;
  status: 'new' | 'resolved';
  createdAt?: unknown;
}

export interface ActivityLog {
  id: string;
  adminUid: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt?: unknown;
}
