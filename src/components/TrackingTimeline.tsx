import React from 'react';
import { Check, Clock, MapPin, Package, Plane, Ship, Truck } from 'lucide-react';
import { SHIPMENT_STATUSES, type PublicTrackingHistoryItem, type ShipmentStatus, type ShippingMethod } from '../types/logistics';
import { formatTimestamp } from '../lib/api';

interface TrackingTimelineProps {
  trackingNumber: string;
  orderNumber?: string;
  originCountry: string;
  destinationCountry: string;
  shippingMethod: ShippingMethod;
  currentStatus: ShipmentStatus;
  estimatedDeliveryDate?: string;
  history: Array<{
    status: ShipmentStatus;
    location: string;
    note: string;
    timestamp: unknown;
  }>;
}

export function TrackingTimeline({
  trackingNumber,
  orderNumber,
  originCountry,
  destinationCountry,
  shippingMethod,
  currentStatus,
  estimatedDeliveryDate,
  history,
}: TrackingTimelineProps) {
  const currentIdx = Math.max(0, SHIPMENT_STATUSES.indexOf(currentStatus));
  const progressPct = Math.round(((currentIdx + 1) / SHIPMENT_STATUSES.length) * 100);

  const MethodIcon =
    shippingMethod === 'sea' ? Ship : shippingMethod === 'express' ? Truck : Plane;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-8">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-6 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
            <span className="font-mono">{trackingNumber}</span>
            {orderNumber && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Order {orderNumber}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="capitalize">{shippingMethod} Freight</span>
          </div>
          <h3 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <MethodIcon className="w-5 h-5 text-orange-600 shrink-0" />
            <span>
              {originCountry} to {destinationCountry}
            </span>
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-sm">
          <div>
            <p className="text-xs text-slate-500">Current Stage</p>
            <p className="font-semibold text-slate-900">{currentStatus}</p>
          </div>
          {estimatedDeliveryDate && (
            <div>
              <p className="text-xs text-slate-500">Estimated Delivery</p>
              <p className="font-semibold text-slate-900 tabular-nums">{estimatedDeliveryDate}</p>
            </div>
          )}
        </div>
      </div>

      {/* Progress Meter */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>Shipment Journey Progress</span>
          <span className="font-mono font-semibold tabular-nums">
            Stage {currentIdx + 1} of {SHIPMENT_STATUSES.length} ({progressPct}%)
          </span>
        </div>
        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-orange-600 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* 12-Step Milestone Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {SHIPMENT_STATUSES.map((stage, idx) => {
          const completed = idx < currentIdx;
          const active = idx === currentIdx;
          return (
            <div
              key={stage}
              className={`p-3 rounded-lg border text-xs transition-colors ${
                active
                  ? 'border-orange-600 bg-orange-50/70 text-slate-900'
                  : completed
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : 'border-slate-100 bg-white text-slate-400'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono text-[11px] tabular-nums">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                {completed ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : active ? (
                  <Package className="w-3.5 h-3.5 text-orange-600" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-slate-300" />
                )}
              </div>
              <p className={`font-medium leading-snug ${active ? 'font-semibold' : ''}`}>
                {stage}
              </p>
            </div>
          );
        })}
      </div>

      {/* Chronological History Log */}
      <div className="pt-4 border-t border-slate-100">
        <h4 className="text-sm font-semibold text-slate-900 mb-4">Shipment Activity Log</h4>
        {history.length === 0 ? (
          <p className="text-sm text-slate-500">Order received and queued for warehouse processing.</p>
        ) : (
          <div className="space-y-4">
            {history.map((item, index) => (
              <div
                key={`${item.status}-${index}`}
                className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-4 border-b border-slate-100 last:border-b-0 last:pb-0"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span>{item.status}</span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-xs font-medium text-slate-600 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      {item.location}
                    </span>
                  </div>
                  {item.note && <p className="text-xs text-slate-600 leading-relaxed">{item.note}</p>}
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                  {formatTimestamp(item.timestamp)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function normalizePublicHistory(items?: PublicTrackingHistoryItem[]) {
  if (!items || !Array.isArray(items)) return [];
  return [...items]
    .reverse()
    .map((h) => ({
      status: h.status,
      location: h.location,
      note: h.note,
      timestamp: h.timestampIso,
    }));
}
