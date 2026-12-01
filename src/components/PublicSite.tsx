import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Clock,
  Globe,
  Mail,
  MapPin,
  Menu,
  Package,
  Phone,
  Plane,
  Search,
  ShieldCheck,
  Ship,
  ShoppingBag,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db } from '../lib/firebase';
import { ASSETS } from '../lib/constants';
import { formatEur, formatUsd, sanitizeUrl } from '../lib/api';
import type { Product, PublicTracking, ShippingMethod } from '../types/logistics';
import { HubMap } from './HubMap';
import { normalizePublicHistory, TrackingTimeline } from './TrackingTimeline';

export type PublicPage = 'home' | 'about' | 'services' | 'rates' | 'track' | 'contact';

interface PublicSiteProps {
  activePage: PublicPage;
  onNavigate: (page: PublicPage) => void;
  onOpenPortal: () => void;
  onOrderProduct: (product: Product) => void;
  inquiryPrefill?: { subject: string; message: string } | null;
  onClearInquiryPrefill?: () => void;
}

const TESTIMONIALS = [
  {
    name: 'Marcus Vance',
    role: 'Supply Chain Director',
    organization: 'Vance Precision Manufacturing · Chicago, USA',
    quote:
      'Before switching to Meridian Freight, fragmented European handoffs delayed our Frankfurt-to-Chicago tooling shipments by weeks. With their Frankfurt consolidation and pre-cleared air corridor, every batch lands in Newark within 3 business days.',
  },
  {
    name: 'Elena Rostova',
    role: 'Head of Logistics',
    organization: 'Nordwerk MedTech GmbH · Frankfurt, Germany',
    quote:
      'Having live weight verification photos at Newark, Rotterdam, and Milan terminals alongside transparent USD/EUR invoicing removed surprise port storage fees across all our transatlantic dispatches.',
  },
  {
    name: 'Lorenzo Bellini',
    role: 'Operations Director',
    organization: 'Bellini Industrial Group · Milan, Italy & Madrid, Spain',
    quote:
      'Our cross-border launches across Italy, Spain, France, and the UK require reliable customs brokerage. Meridian’s 12-stage tracking log gives our warehouse teams exact arrival windows down to the hour.',
  },
];

const CORE_SERVICES = [
  {
    id: 'air',
    title: '01. Express & Standard Air Freight',
    summary:
      'Daily priority air cargo departures linking New York/Newark, Houston, London Heathrow, Frankfurt, Paris CDG, Amsterdam, Milan, and Madrid with fast customs release.',
    detail: '2–5 business days door-to-door · Ideal for electronics, medical hardware, and urgent spares.',
    image: ASSETS.airFreight,
    icon: Plane,
  },
  {
    id: 'sea',
    title: '02. Transatlantic Ocean & LCL Sea Freight',
    summary:
      'Weekly consolidated LCL cargo and dedicated 20ft/40ft FCL container sailings connecting Port Newark, Houston, Southampton, Rotterdam, Hamburg, Le Havre, Genoa, and Valencia.',
    detail: '9–18 days port-to-door · Predictable per-kg and CBM pricing with customs brokerage.',
    image: ASSETS.seaFreight,
    icon: Ship,
  },
  {
    id: 'consolidation',
    title: '03. Hub Consolidation & Repackaging',
    summary:
      'Route supplier parcels to our US or European bonded warehouses. We inspect, photograph, palletize, and consolidate multiple orders into one dispatch.',
    detail: 'Free 14-day hub storage · Volume optimization that cuts dimensional air freight fees.',
    image: ASSETS.warehouseHub,
    icon: Warehouse,
  },
  {
    id: 'lastmile',
    title: '04. Door-to-Door USA, UK & European Delivery',
    summary:
      'Full US CBP, UK CDS, and EU ICS2 customs clearance followed by insured last-mile courier or LTL pallet delivery across North America and Europe.',
    detail: 'Proof-of-delivery verification · Real-time milestone alerts at every handover.',
    image: ASSETS.lastMile,
    icon: Truck,
  },
];

const EXTRA_SERVICES = [
  {
    title: '05. Priority Express Courier',
    description:
      'Dedicated 24–72 hour transatlantic air express channel for time-critical documents, commercial samples, and high-value electronics.',
    icon: Clock,
  },
  {
    title: '06. US & EU Customs Brokerage',
    description:
      'End-to-end HS code classification, EORI/IOR compliance, EU ICS2 filing, and US CBP entry clearance handled by licensed customs brokers.',
    icon: ShieldCheck,
  },
  {
    title: '07. Cross-Border Procurement & Sourcing',
    description:
      'Source commercial hardware from US and European wholesalers. We manage supplier verification, export crating, and insured international dispatch.',
    icon: ShoppingBag,
  },
];

export function PublicSite({
  activePage,
  onNavigate,
  onOpenPortal,
  onOrderProduct,
  inquiryPrefill,
  onClearInquiryPrefill,
}: PublicSiteProps) {
  const { firebaseUser, isAdmin, settings, products, shippingRates } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Calculator state
  const origins = useMemo(() => {
    const unique = Array.from(new Set(shippingRates.map((r) => r.originCountry)));
    return unique.length > 0
      ? unique
      : ['USA', 'United Kingdom', 'Germany', 'France', 'Netherlands', 'Italy', 'Spain'];
  }, [shippingRates]);

  const [calcOrigin, setCalcOrigin] = useState<string>('USA');

  const destinations = useMemo(() => {
    const matching = shippingRates
      .filter((r) => r.originCountry === calcOrigin && r.isActive)
      .map((r) => r.destinationCountry);
    const unique = Array.from(new Set(matching));
    if (unique.length > 0) return unique;
    const allDest = Array.from(new Set(shippingRates.map((r) => r.destinationCountry)));
    return allDest.length > 0
      ? allDest
      : [
          'United Kingdom',
          'Germany',
          'France',
          'Netherlands',
          'Italy',
          'Spain',
          'Other European Countries',
          'USA',
        ];
  }, [shippingRates, calcOrigin]);

  const [calcDest, setCalcDest] = useState<string>('United Kingdom');
  const [calcMethod, setCalcMethod] = useState<ShippingMethod>('air');
  const [calcWeight, setCalcWeight] = useState<string>('10');

  useEffect(() => {
    if (!destinations.includes(calcDest) && destinations[0]) {
      setCalcDest(destinations[0]);
    }
  }, [destinations, calcDest]);

  const activeRate = useMemo(() => {
    return (
      shippingRates.find(
        (r) =>
          r.originCountry === calcOrigin &&
          r.destinationCountry === calcDest &&
          r.method === calcMethod &&
          r.isActive
      ) ||
      shippingRates.find(
        (r) =>
          r.originCountry === calcOrigin &&
          r.destinationCountry === calcDest &&
          r.isActive
      ) ||
      shippingRates.find((r) => r.originCountry === calcOrigin && r.isActive) ||
      shippingRates[0]
    );
  }, [shippingRates, calcOrigin, calcDest, calcMethod]);

  const quoteEstimate = useMemo(() => {
    const w = Math.max(0.5, Number(calcWeight) || 0);
    if (!activeRate) return null;
    const rawFreight = w * activeRate.pricePerKgUsd;
    const freightUsd = Math.max(activeRate.minChargeUsd, rawFreight);
    const totalUsd = freightUsd + activeRate.handlingFeeUsd;
    const eurRate = activeRate.exchangeRateNgnPerUsd < 5 ? activeRate.exchangeRateNgnPerUsd : 0.92;
    const totalEur = Number((totalUsd * eurRate).toFixed(2));
    return {
      weight: w,
      freightUsd,
      handlingUsd: activeRate.handlingFeeUsd,
      totalUsd,
      totalEur,
      minApplied: rawFreight < activeRate.minChargeUsd,
      rate: activeRate,
    };
  }, [activeRate, calcWeight]);

  // Tracking lookup state
  const [trackInput, setTrackInput] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [trackResult, setTrackResult] = useState<PublicTracking | null>(null);

  // FAQ accordion state
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  // Contact form state
  const [contactForm, setContactForm] = useState({
    name: '',
    email: '',
    phone: '',
    subject: '',
    message: '',
  });
  const [contactBusy, setContactBusy] = useState(false);
  const [contactStatus, setContactStatus] = useState<'idle' | 'sent' | 'error'>('idle');
  const [contactError, setContactError] = useState<string | null>(null);

  useEffect(() => {
    if (inquiryPrefill) {
      setContactForm((prev) => ({
        ...prev,
        subject: inquiryPrefill.subject,
        message: inquiryPrefill.message,
      }));
      setContactStatus('idle');
      onClearInquiryPrefill?.();
    }
  }, [inquiryPrefill, onClearInquiryPrefill]);

  const buildTrackingCandidates = (raw: string): string[] => {
    const trimmed = raw.trim().toUpperCase();
    if (!trimmed) return [];
    const candidates = new Set<string>();
    const spaceHyphened = trimmed.replace(/\s+/g, '-').replace(/[^A-Z0-9_-]/g, '');
    if (/^[A-Z0-9_-]{4,40}$/.test(spaceHyphened)) {
      candidates.add(spaceHyphened);
    }
    const compact = trimmed.replace(/[^A-Z0-9]/g, '');
    if (/^[A-Z0-9]{4,40}$/.test(compact)) {
      candidates.add(compact);
    }
    const mrdMatch = compact.match(/^MRD(\d{4})(\d{3,10})$/);
    if (mrdMatch) {
      candidates.add(`MRD-${mrdMatch[1]}-${mrdMatch[2]}`);
    }
    const trkMatch = compact.match(/^TRK([A-Z]{2,5})(\d{4,12})$/);
    if (trkMatch) {
      candidates.add(`TRK-${trkMatch[1]}-${trkMatch[2]}`);
    }
    return Array.from(candidates);
  };

  const handleTrackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidates = buildTrackingCandidates(trackInput);
    if (candidates.length === 0) {
      setTrackError(
        'Enter a valid tracking or order number (for example, TRK-INT-884120 or MRD-2026-8761).'
      );
      setTrackResult(null);
      return;
    }

    setTrackLoading(true);
    setTrackError(null);
    setTrackResult(null);
    try {
      let found: PublicTracking | null = null;
      for (const candidate of candidates) {
        const snap = await getDoc(doc(db, 'tracking', candidate));
        if (snap.exists()) {
          found = snap.data() as PublicTracking;
          break;
        }
      }
      if (!found) {
        setTrackError(
          `No active shipment found for ${candidates[0]}. Double-check your tracking number (TRK-INT-...) or order number (MRD-2026-...) or contact our dispatch desk.`
        );
      } else {
        setTrackResult(found);
      }
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Unable to look up tracking number.');
    } finally {
      setTrackLoading(false);
    }
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      contactForm.name.trim().length < 2 ||
      !contactForm.email.includes('@') ||
      contactForm.subject.trim().length < 2 ||
      contactForm.message.trim().length < 5
    ) {
      setContactStatus('error');
      setContactError('Please complete all required fields with a valid email and message.');
      return;
    }

    setContactBusy(true);
    setContactError(null);
    try {
      const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await setDoc(doc(db, 'contactMessages', msgId), {
        name: contactForm.name.trim().slice(0, 120),
        email: contactForm.email.trim().slice(0, 160),
        phone: contactForm.phone.trim().slice(0, 40),
        subject: contactForm.subject.trim().slice(0, 160),
        message: contactForm.message.trim().slice(0, 2000),
        status: 'new',
        createdAt: serverTimestamp(),
      });
      setContactStatus('sent');
      setContactForm({ name: '', email: '', phone: '', subject: '', message: '' });
    } catch (err) {
      setContactStatus('error');
      setContactError(err instanceof Error ? err.message : 'Failed to send inquiry.');
    } finally {
      setContactBusy(false);
    }
  };

  const navItems: { id: PublicPage; label: string }[] = [
    { id: 'services', label: 'Services' },
    { id: 'rates', label: 'Rates' },
    { id: 'track', label: 'Track' },
    { id: 'about', label: 'About' },
    { id: 'contact', label: 'Contact' },
  ];

  const go = (page: PublicPage) => {
    onNavigate(page);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => go('home')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {settings.companyName}
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => go(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                  activePage === item.id
                    ? 'text-slate-900 border-b-2 border-orange-600 font-semibold'
                    : 'hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => go('track')}
              className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Track Shipment
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-6 py-4 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => go('home')}
              className="text-left text-sm font-medium text-slate-800 py-1.5"
            >
              Home
            </button>
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => go(item.id)}
                className="text-left text-sm font-medium text-slate-800 py-1.5"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* HOME PAGE */}
        {activePage === 'home' && (
          <>
            {/* Hero Section */}
            <section className="bg-[#0d1017] text-white border-b border-slate-800">
              <div className="max-w-7xl mx-auto px-6 py-16 lg:py-24 grid lg:grid-cols-12 gap-10 items-stretch">
                <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
                  <p className="text-xs font-semibold tracking-wide text-orange-400">
                    Global Cargo Corridors · USA, UK, Germany, France, Netherlands, Italy, Spain &amp; Europe
                  </p>
                  <h1 className="font-display font-extrabold tracking-tight text-white leading-[1.06] [text-wrap:balance] text-[clamp(2.25rem,4vw,3.75rem)]">
                    Your Trusted Partner for{' '}
                    <span className="text-orange-500">Global International Shipping.</span>
                  </h1>
                  <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
                    {settings.tagline} Predictable air and ocean freight tariffs, multi-hub
                    consolidation, and streamlined US, UK &amp; European customs clearance in one
                    platform.
                  </p>
                  <div className="flex flex-wrap items-center gap-4 pt-2">
                    <button
                      type="button"
                      onClick={() => go('rates')}
                      className="px-6 py-3 text-sm font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-full transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer"
                    >
                      <span>Get a Shipping Quote</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => go('track')}
                      className="px-6 py-3 text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white border border-slate-700 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Track Your Shipment
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-6">
                  <div className="h-full min-h-[320px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-800 relative bg-slate-900">
                    <img
                      src={ASSETS.heroPort}
                      alt="International container port vessel and gantry cranes"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent pointer-events-none" />
                    <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between text-xs text-slate-200">
                      <span>Transatlantic &amp; Pan-European Freight Network</span>
                      <span className="font-mono tabular-nums">8 Gateway Hubs</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4-column full-width KPI strip */}
              <div className="border-t border-slate-800 bg-slate-900/60">
                <div className="max-w-7xl mx-auto px-6 py-6 grid grid-cols-2 lg:grid-cols-4 gap-6">
                  <div>
                    <p className="text-2xl font-bold text-white tabular-nums">2–5 Days</p>
                    <p className="text-xs text-slate-400 mt-0.5">Air freight across USA, UK &amp; EU</p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-white tabular-nums">8 Strategic Hubs</p>
                    <p className="text-xs text-slate-400 mt-0.5">Newark, London, Frankfurt, Paris, Rotterdam, Milan &amp; Madrid</p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-white tabular-nums">12 Stages</p>
                    <p className="text-xs text-slate-400 mt-0.5">Live milestone tracking logs</p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-white tabular-nums">100% Cleared</p>
                    <p className="text-xs text-slate-400 mt-0.5">US CBP, UK CDS &amp; EU ICS2 brokerage</p>
                  </div>
                </div>
              </div>
            </section>

            {/* Core Shipping Services Bento Grid */}
            <section className="max-w-7xl mx-auto px-6 py-20 space-y-12">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                <div className="space-y-2 max-w-2xl">
                  <p className="text-xs font-semibold text-orange-600">Core Freight Capabilities</p>
                  <h2 className="text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                    Air, Sea, Consolidation &amp; Customs Built for US &amp; European Trade
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => go('services')}
                  className="text-sm font-semibold text-slate-900 hover:text-orange-600 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Explore all 7 services</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid md:grid-cols-3 gap-6">
                {CORE_SERVICES.map((svc, idx) => (
                  <div
                    key={svc.id}
                    className={`bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col ${
                      idx === 0 || idx === 3 ? 'md:col-span-2' : 'md:col-span-1'
                    }`}
                  >
                    <div className="h-56 bg-slate-100 overflow-hidden">
                      <img
                        src={svc.image}
                        alt={svc.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                      <div className="space-y-2">
                        <h3 className="text-lg font-bold text-slate-900">{svc.title}</h3>
                        <p className="text-sm text-slate-600 leading-relaxed">{svc.summary}</p>
                      </div>
                      <p className="text-xs font-medium text-slate-500 pt-3 border-t border-slate-100">
                        {svc.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* How It Works */}
            <section className="bg-white border-y border-slate-200 py-20">
              <div className="max-w-7xl mx-auto px-6 space-y-12">
                <div className="max-w-2xl space-y-2">
                  <p className="text-xs font-semibold text-orange-600">How It Works</p>
                  <h2 className="text-3xl font-bold tracking-tight text-slate-900">
                    Four Structured Steps Across Our US &amp; European Network
                  </h2>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-8">
                  {[
                    {
                      step: '01',
                      title: 'Request Quote or Select Cargo',
                      desc: 'Get an instant shipping estimate or select pre-vetted equipment from our catalog — no customer account required.',
                    },
                    {
                      step: '02',
                      title: 'Hub Intake & Inspection',
                      desc: 'Our Newark, Houston, London, Frankfurt, Rotterdam, Paris, Milan, or Madrid hub receives, weighs, and photographs your cargo.',
                    },
                    {
                      step: '03',
                      title: 'Air or Ocean Departure',
                      desc: 'Receive your itemized USD/EUR freight invoice and follow every customs and transit milestone live.',
                    },
                    {
                      step: '04',
                      title: 'Customs Clearance & Delivery',
                      desc: 'We clear US CBP, UK CDS, or EU customs and dispatch directly to your warehouse, office, or doorstep.',
                    },
                  ].map((item) => (
                    <div key={item.step} className="space-y-3">
                      <span className="font-mono text-sm font-bold text-orange-600 tabular-nums">
                        {item.step}.
                      </span>
                      <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                      <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* International Destinations */}
            <section className="max-w-7xl mx-auto px-6 py-20 space-y-10">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-orange-600">Global Freight Corridors</p>
                  <h2 className="text-3xl font-bold tracking-tight text-slate-900">
                    USA, UK &amp; Pan-European Shipping Destinations
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => go('rates')}
                  className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Calculate Freight Cost
                </button>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {settings.destinations.map((dest) => (
                  <div
                    key={dest.country}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-slate-900">{dest.country}</h3>
                      <Globe className="w-4 h-4 text-slate-400" />
                    </div>
                    <p className="text-xs text-slate-500">{dest.hubCity}</p>
                    <div className="pt-3 border-t border-slate-100 space-y-1 text-xs text-slate-700 tabular-nums">
                      <p>Air: {dest.airTransit}</p>
                      <p>Sea: {dest.seaTransit}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Why Choose Us & Attributable Testimonials */}
            <section className="bg-slate-900 text-white py-20">
              <div className="max-w-7xl mx-auto px-6 space-y-14">
                <div className="grid lg:grid-cols-3 gap-8 pb-12 border-b border-slate-800">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-orange-400">Why Shippers Trust Us</p>
                    <h2 className="text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                      Transparent Weight Billing and Verified Customs Brokerage
                    </h2>
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-base font-semibold text-white">Zero Hidden Terminal Fees</h3>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      Every quote reflects our published per-kg tariff and flat documentation fee
                      before your cargo leaves the origin warehouse.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-base font-semibold text-white">Photo-Verified Intake</h3>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      We inspect supplier crates on arrival across Newark, Houston, London,
                      Frankfurt, Rotterdam, Paris, Milan, and Madrid before departure.
                    </p>
                  </div>
                </div>

                <div className="grid md:grid-cols-3 gap-6">
                  {TESTIMONIALS.map((t) => (
                    <div
                      key={t.name}
                      className="bg-slate-800/60 border border-slate-700/80 rounded-xl p-6 flex flex-col justify-between space-y-6"
                    >
                      <p className="text-sm text-slate-200 leading-relaxed">“{t.quote}”</p>
                      <div className="pt-4 border-t border-slate-700/80">
                        <p className="text-sm font-semibold text-white">{t.name}</p>
                        <p className="text-xs text-slate-400">
                          {t.role} · {t.organization}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* FAQs */}
            <section className="max-w-4xl mx-auto px-6 py-20 space-y-8">
              <div className="text-center space-y-2">
                <p className="text-xs font-semibold text-orange-600">Questions &amp; Answers</p>
                <h2 className="text-3xl font-bold tracking-tight text-slate-900">
                  Frequently Asked Shipping Questions
                </h2>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {settings.faqs.map((faq, idx) => {
                  const isOpen = openFaqIdx === idx;
                  return (
                    <div key={faq.question} className="p-5">
                      <button
                        type="button"
                        onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                        className="w-full flex items-center justify-between gap-4 text-left cursor-pointer"
                      >
                        <span className="text-sm sm:text-base font-semibold text-slate-900">
                          {faq.question}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="mt-3 text-sm text-slate-600 leading-relaxed">{faq.answer}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {/* ABOUT US */}
        {activePage === 'about' && (
          <section className="max-w-6xl mx-auto px-6 py-16 space-y-16">
            <div className="grid lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-6 space-y-5">
                <p className="text-xs font-semibold text-orange-600">About {settings.companyName}</p>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                  Built to Make US, European &amp; Global Freight Predictable
                </h1>
                <p className="text-base text-slate-600 leading-relaxed">
                  {settings.companyName} operates bonded air and ocean consolidation hubs across
                  the United States, United Kingdom, Germany, France, Netherlands, Italy, Spain, and
                  wider Europe—including Newark, Houston, London Heathrow, Frankfurt, Rotterdam,
                  Paris CDG, Milan, and Madrid. We manage consolidation, linehaul, customs
                  brokerage, and final doorstep delivery.
                </p>
              </div>
              <div className="lg:col-span-6">
                <div className="rounded-xl overflow-hidden border border-slate-200 h-80">
                  <img
                    src={ASSETS.warehouseHub}
                    alt="Consolidation hub floor"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-3">
                <h2 className="text-xl font-bold text-slate-900">Our Mission</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  To give US, UK, and European businesses direct, accountable cargo infrastructure
                  through transparent freight tariffs, licensed customs brokerage, and real-time
                  milestone visibility.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-3">
                <h2 className="text-xl font-bold text-slate-900">Our Vision</h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  To be the most dependable transatlantic and pan-European freight network
                  connecting North American and European trade corridors.
                </p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
              <h2 className="text-2xl font-bold text-slate-900">Why Shippers Choose Us</h2>
              <div className="grid sm:grid-cols-3 gap-6 text-sm text-slate-600">
                <div className="space-y-1.5">
                  <h3 className="font-semibold text-slate-900">8 Physical US &amp; EU Depots</h3>
                  <p>Staffed bonded facilities across Newark, Houston, London, Frankfurt, Rotterdam, Paris, Milan, and Madrid.</p>
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-semibold text-slate-900">12-Stage Audit Trail</h3>
                  <p>Every handover from warehouse receipt to final delivery is timestamped.</p>
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-semibold text-slate-900">Transparent USD &amp; EUR Billing</h3>
                  <p>Itemized commercial freight invoices with clear weight and handling breakdowns.</p>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* SHIPPING SERVICES + PROCUREMENT CATALOG */}
        {activePage === 'services' && (
          <section className="max-w-7xl mx-auto px-6 py-16 space-y-16">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold text-orange-600">Full-Spectrum Logistics</p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                Shipping &amp; Procurement Services
              </h1>
              <p className="text-base text-slate-600">
                Choose the corridor and freight speed that fits your cargo, or order directly from
                our owner-curated procurement catalog.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              {CORE_SERVICES.map((svc) => {
                const Icon = svc.icon;
                return (
                  <div
                    key={svc.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                  >
                    <div className="h-52 overflow-hidden bg-slate-100">
                      <img
                        src={svc.image}
                        alt={svc.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-6 space-y-3">
                      <div className="flex items-center gap-2 text-slate-900 font-bold text-lg">
                        <Icon className="w-5 h-5 text-orange-600 shrink-0" />
                        <h2>{svc.title}</h2>
                      </div>
                      <p className="text-sm text-slate-600 leading-relaxed">{svc.summary}</p>
                      <p className="text-xs font-medium text-slate-500">{svc.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid md:grid-cols-3 gap-6">
              {EXTRA_SERVICES.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
                  >
                    <Icon className="w-5 h-5 text-orange-600" />
                    <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{item.description}</p>
                  </div>
                );
              })}
            </div>

            {/* Owner Procurement Catalog */}
            <div className="space-y-6 pt-6 border-t border-slate-200">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-orange-600">Procurement Catalog</p>
                  <h2 className="text-2xl font-bold text-slate-900">
                    Ready-to-Ship Verified Equipment &amp; Products
                  </h2>
                </div>
                <span className="text-xs text-slate-500">
                  {products.length} items currently available
                </span>
              </div>

              {products.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                  No catalog equipment is published at the moment. Contact our dispatch desk to
                  request a custom shipment.
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  {products.map((prod) => {
                    const img = sanitizeUrl(prod.imageUrl) || ASSETS.warehouseHub;
                    return (
                      <div
                        key={prod.id}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                      >
                        <div className="h-44 bg-slate-100 overflow-hidden">
                          <img
                            src={img}
                            alt={prod.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                          <div className="space-y-1.5">
                            <div className="text-xs text-slate-500 flex items-center gap-1.5">
                              <span>{prod.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{prod.currentLocation || prod.originCountry}</span>
                            </div>
                            <h3 className="text-sm font-bold text-slate-900 leading-snug">
                              {prod.name}
                            </h3>
                            <p className="text-xs text-slate-600 line-clamp-2">
                              {prod.description}
                            </p>
                          </div>
                          <div className="pt-3 border-t border-slate-100 space-y-3">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-base font-bold text-slate-900 tabular-nums">
                                {formatUsd(prod.priceUsd)}
                              </span>
                              <span className="text-slate-500 tabular-nums">
                                Est. {prod.estimatedWeightKg} kg
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => onOrderProduct(prod)}
                              className="w-full py-2 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                            >
                              Request Quote &amp; Ship
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* SHIPPING RATES & CALCULATOR */}
        {activePage === 'rates' && (
          <section className="max-w-7xl mx-auto px-6 py-16 space-y-14">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold text-orange-600">Live Corridor Tariffs</p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                Shipping Rates &amp; Cost Calculator
              </h1>
              <p className="text-base text-slate-600">
                All per-kilogram rates, minimum charges, and handling fees across our US, European,
                and global corridors are updated directly by {settings.companyName} operations.
              </p>
            </div>

            <div className="grid lg:grid-cols-12 gap-8 items-start">
              {/* Calculator Card */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-lg">
                  <Calculator className="w-5 h-5 text-orange-600" />
                  <h2>Estimate Shipping Cost</h2>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Origin Country
                    </label>
                    <select
                      value={calcOrigin}
                      onChange={(e) => setCalcOrigin(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-600/20 focus:border-orange-600"
                    >
                      {origins.map((orig) => (
                        <option key={orig} value={orig}>
                          {orig}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Destination Country
                    </label>
                    <select
                      value={calcDest}
                      onChange={(e) => setCalcDest(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-600/20 focus:border-orange-600"
                    >
                      {destinations.map((dest) => (
                        <option key={dest} value={dest}>
                          {dest}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Shipping Method
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['air', 'sea', 'express'] as ShippingMethod[]).map((method) => (
                        <button
                          key={method}
                          type="button"
                          onClick={() => setCalcMethod(method)}
                          className={`py-2 px-3 text-xs font-semibold rounded-lg border capitalize transition-colors cursor-pointer ${
                            calcMethod === method
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {method}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Package Weight (kg)
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      step="0.5"
                      value={calcWeight}
                      onChange={(e) => setCalcWeight(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-600/20 focus:border-orange-600"
                    />
                  </div>
                </div>

                {quoteEstimate && (
                  <div className="bg-slate-950 text-white rounded-xl p-5 space-y-4">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>
                        {quoteEstimate.rate.originCountry} → {quoteEstimate.rate.destinationCountry} (
                        {quoteEstimate.rate.method.toUpperCase()})
                      </span>
                      <span className="tabular-nums">
                        {quoteEstimate.rate.transitDaysMin}–{quoteEstimate.rate.transitDaysMax} days
                      </span>
                    </div>
                    <div className="space-y-1.5 text-sm border-y border-slate-800 py-3">
                      <div className="flex justify-between">
                        <span className="text-slate-300">
                          Freight ({quoteEstimate.weight} kg × {formatUsd(quoteEstimate.rate.pricePerKgUsd)}/kg)
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatUsd(quoteEstimate.freightUsd)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-300">Handling &amp; Documentation</span>
                        <span className="font-mono tabular-nums">
                          {formatUsd(quoteEstimate.handlingUsd)}
                        </span>
                      </div>
                      {quoteEstimate.minApplied && (
                        <p className="text-xs text-orange-400">
                          Minimum freight charge ({formatUsd(quoteEstimate.rate.minChargeUsd)}) applied.
                        </p>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between">
                      <div>
                        <p className="text-xs text-slate-400">Estimated Total (USD)</p>
                        <p className="text-2xl font-bold font-mono tabular-nums text-white">
                          {formatUsd(quoteEstimate.totalUsd)}
                        </p>
                      </div>
                      <p className="text-sm font-mono tabular-nums text-slate-300">
                        ≈ {formatEur(quoteEstimate.totalEur)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setContactForm((prev) => ({
                          ...prev,
                          subject: `Shipping Quote: ${quoteEstimate.rate.originCountry} to ${quoteEstimate.rate.destinationCountry} (${quoteEstimate.rate.method.toUpperCase()})`,
                          message: `Route: ${quoteEstimate.rate.originCountry} -> ${quoteEstimate.rate.destinationCountry} via ${quoteEstimate.rate.method.toUpperCase()}\nWeight: ${quoteEstimate.weight} kg\nEstimated Total: ${formatUsd(quoteEstimate.totalUsd)} (approx. ${formatEur(quoteEstimate.totalEur)})`,
                        }));
                        go('contact');
                      }}
                      className="w-full py-2.5 px-4 text-sm font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-lg transition-colors cursor-pointer"
                    >
                      Request This Shipment
                    </button>
                  </div>
                )}
              </div>

              {/* Configured Rate Card Table */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Published Corridor Rate Table</h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {shippingRates.length} active routes
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Corridor</th>
                        <th className="py-3 px-4 font-semibold">Method</th>
                        <th className="py-3 px-4 font-semibold text-right">Per kg</th>
                        <th className="py-3 px-4 font-semibold text-right">Min Charge</th>
                        <th className="py-3 px-4 font-semibold text-right">Handling</th>
                        <th className="py-3 px-4 font-semibold text-right">Transit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {shippingRates.map((rate) => (
                        <tr key={rate.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-medium text-slate-900">
                            {rate.originCountry} → {rate.destinationCountry}
                          </td>
                          <td className="py-3 px-4 capitalize text-slate-600">{rate.method}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {formatUsd(rate.pricePerKgUsd)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {formatUsd(rate.minChargeUsd)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {formatUsd(rate.handlingFeeUsd)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {rate.transitDaysMin}–{rate.transitDaysMax}d
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* TRACK SHIPMENT */}
        {activePage === 'track' && (
          <section className="max-w-5xl mx-auto px-6 py-16 space-y-10">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold text-orange-600">Live Cargo Visibility</p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                Track Your Shipment
              </h1>
              <p className="text-base text-slate-600">
                Enter your Meridian Freight tracking number (<span className="font-mono">TRK-INT-...</span>)
                or order number (<span className="font-mono">MRD-2026-...</span>) to inspect real-time
                customs, transit, and delivery milestones.
              </p>
            </div>

            <form
              onSubmit={handleTrackSubmit}
              className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row gap-3"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={trackInput}
                  onChange={(e) => setTrackInput(e.target.value)}
                  placeholder="Enter tracking or order number (e.g. TRK-INT-884120 or MRD-2026-8761)"
                  className="w-full pl-10 pr-4 py-2.5 text-sm font-mono uppercase bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-600/20 focus:border-orange-600"
                />
              </div>
              <button
                type="submit"
                disabled={trackLoading}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              >
                {trackLoading ? 'Checking...' : 'Track Package'}
              </button>
            </form>

            {trackError && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-900">
                {trackError}
              </div>
            )}

            {trackResult && (
              <div className="space-y-4">
                {trackResult.latestLocation && (
                  <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-sm">
                      <MapPin className="w-4 h-4 text-orange-600 shrink-0" />
                      <span className="text-slate-600">Current Location:</span>
                      <span className="font-bold text-slate-900">{trackResult.latestLocation}</span>
                    </div>
                    <span className="text-xs font-semibold text-orange-600">
                      {trackResult.shipmentStatus}
                    </span>
                  </div>
                )}
                <TrackingTimeline
                  trackingNumber={trackResult.trackingNumber}
                  orderNumber={trackResult.orderNumber}
                  originCountry={trackResult.originCountry}
                  destinationCountry={trackResult.destinationCountry}
                  shippingMethod={trackResult.shippingMethod}
                  currentStatus={trackResult.shipmentStatus}
                  estimatedDeliveryDate={trackResult.estimatedDeliveryDate}
                  history={normalizePublicHistory(trackResult.history)}
                />
              </div>
            )}
          </section>
        )}

        {/* CONTACT US */}
        {activePage === 'contact' && (
          <section className="max-w-7xl mx-auto px-6 py-16 space-y-14">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold text-orange-600">Global Dispatch Offices</p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                Contact Our Operations Desk
              </h1>
              <p className="text-base text-slate-600">
                Reach our New York/Newark headquarters or US &amp; European consolidation hubs by
                phone, email, WhatsApp, or the inquiry form below.
              </p>
            </div>

            <div className="grid lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-5 space-y-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Direct Channels</h2>
                  <div className="space-y-3 text-sm text-slate-600">
                    <div className="flex items-start gap-3">
                      <Phone className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" />
                      <div>
                        <p className="font-medium text-slate-900">Phone &amp; Dispatch</p>
                        <p className="font-mono tabular-nums">{settings.phone}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <Mail className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" />
                      <div>
                        <p className="font-medium text-slate-900">Email</p>
                        <p>{settings.email}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <MapPin className="w-4 h-4 text-orange-600 mt-0.5 shrink-0" />
                      <div>
                        <p className="font-medium text-slate-900">US East Coast HQ (Newark, NJ)</p>
                        <p>{settings.lagosAddress}</p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Send an Inquiry</h2>
                  {contactStatus === 'sent' && (
                    <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Your inquiry has been logged for our operations team.</span>
                    </div>
                  )}
                  {contactStatus === 'error' && contactError && (
                    <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                      {contactError}
                    </div>
                  )}
                  <form onSubmit={handleContactSubmit} className="space-y-3">
                    <input
                      type="text"
                      required
                      placeholder="Full Name"
                      value={contactForm.name}
                      onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="email"
                        required
                        placeholder="Email Address"
                        value={contactForm.email}
                        onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        placeholder="Phone / WhatsApp"
                        value={contactForm.phone}
                        onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="Subject (e.g., US to Germany Air Cargo Quote)"
                      value={contactForm.subject}
                      onChange={(e) => setContactForm({ ...contactForm, subject: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                    />
                    <textarea
                      required
                      rows={4}
                      placeholder="Describe your cargo, weight, or inquiry..."
                      value={contactForm.message}
                      onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                    />
                    <button
                      type="submit"
                      disabled={contactBusy}
                      className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {contactBusy ? 'Submitting...' : 'Send Message'}
                    </button>
                  </form>
                </div>
              </div>

              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    Interactive USA &amp; Europe Gateway Map
                  </h2>
                  <span className="text-xs text-slate-500">Select a hub to inspect location</span>
                </div>
                <HubMap />
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
                  <div>
                    <p className="font-semibold text-slate-900 mb-0.5">Central EU (Frankfurt)</p>
                    <p>{settings.chinaAddress}</p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-0.5">US Gulf (Houston)</p>
                    <p>{settings.usaAddress}</p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-0.5">UK (London Heathrow)</p>
                    <p>{settings.ukAddress}</p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-0.5">France, Italy &amp; Spain</p>
                    <p>Paris CDG · Milan Malpensa · Madrid Barajas</p>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="bg-slate-950 text-slate-400 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-12 grid md:grid-cols-4 gap-8 text-sm">
          <div className="space-y-2 md:col-span-2">
            <p className="text-base font-bold text-white">{settings.companyName}</p>
            <p className="text-xs text-slate-400 max-w-md leading-relaxed">{settings.tagline}</p>
            <p className="text-xs text-slate-500 pt-2">{settings.lagosAddress}</p>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-white">Navigation</p>
            <div className="flex flex-col gap-1.5 text-xs">
              <button type="button" onClick={() => go('home')} className="text-left hover:text-white">
                Home
              </button>
              <button type="button" onClick={() => go('services')} className="text-left hover:text-white">
                Services &amp; Catalog
              </button>
              <button type="button" onClick={() => go('rates')} className="text-left hover:text-white">
                Shipping Rates
              </button>
              <button type="button" onClick={() => go('track')} className="text-left hover:text-white">
                Track Shipment
              </button>
              <button type="button" onClick={() => go('contact')} className="text-left hover:text-white">
                Contact Us
              </button>
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-white">Support Desk</p>
            <p className="text-xs font-mono tabular-nums">{settings.phone}</p>
            <p className="text-xs">{settings.email}</p>
            <button
              type="button"
              onClick={onOpenPortal}
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-orange-400 hover:text-orange-300 cursor-pointer"
            >
              <span>{firebaseUser && isAdmin ? 'Open Admin Dashboard' : 'Admin Login'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="border-t border-slate-900 px-6 py-4 text-center text-xs text-slate-500">
          © {new Date().getFullYear()} {settings.companyName}. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
