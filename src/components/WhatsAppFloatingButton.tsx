import React, { useState } from 'react';
import { MessageCircle, X, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const SUPPORT_TOPICS = [
  {
    label: 'Request a shipping quote',
    template: 'Hello Meridian Freight, I would like an international shipping quote between the US and Europe.',
  },
  {
    label: 'Ask about an active order',
    template: 'Hello Meridian Freight, I need an update on my shipment tracking number.',
  },
  {
    label: 'Invoice & wire transfer details',
    template: 'Hello Meridian Freight, I would like wire or bank transfer details for a shipping invoice.',
  },
  {
    label: 'Consolidation & supplier intake',
    template: 'Hello Meridian Freight, I would like help consolidating cargo at your US or European hubs.',
  },
];

export function WhatsAppFloatingButton() {
  const { settings } = useAuth();
  const [open, setOpen] = useState(false);

  const cleanedPhone = (settings.whatsappNumber || '12125550194').replace(/[^0-9]/g, '');

  const buildWhatsAppLink = (text: string) =>
    `https://wa.me/${cleanedPhone}?text=${encodeURIComponent(text)}`;

  return (
    <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-3">
      {open && (
        <div className="w-80 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
          <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold">{settings.companyName} Support</p>
              <p className="text-xs text-slate-300">Direct WhatsApp dispatch desk</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close WhatsApp menu"
              className="p-1.5 text-slate-300 hover:text-white rounded-md transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-3 space-y-1.5">
            {SUPPORT_TOPICS.map((topic) => (
              <a
                key={topic.label}
                href={buildWhatsAppLink(topic.template)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg border border-slate-100 transition-colors"
              >
                <span>{topic.label}</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-lg transition-colors whitespace-nowrap"
      >
        <MessageCircle className="w-4 h-4 shrink-0" />
        <span>WhatsApp Support</span>
      </button>
    </div>
  );
}
