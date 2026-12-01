import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicSite, type PublicPage } from './components/PublicSite';
import { AdminDashboard } from './components/AdminDashboard';
import { WhatsAppFloatingButton } from './components/WhatsAppFloatingButton';
import { ADMIN_BOOTSTRAP_EMAIL } from './lib/constants';
import type { Product } from './types/logistics';

type AppView = 'public' | 'admin-login' | 'admin';

function AdminLoginGate({
  onBack,
  onSuccess,
}: {
  onBack: () => void;
  onSuccess: () => void;
}) {
  const {
    firebaseUser,
    isAdmin,
    isAuthReady,
    authError,
    signInWithGoogle,
    logout,
    clearAuthError,
    settings,
  } = useAuth();

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (firebaseUser && firebaseUser.emailVerified && isAdmin) {
      onSuccess();
    }
  }, [firebaseUser, isAdmin, onSuccess]);

  const handleGoogleLogin = async () => {
    setBusy(true);
    clearAuthError();
    try {
      await signInWithGoogle();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-center items-center p-6">
      <div className="max-w-md w-full bg-white text-slate-900 border border-slate-200 rounded-xl p-8 space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to {settings.companyName}</span>
        </button>

        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-orange-600">{settings.companyName}</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Admin Operations Login
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Passwordless Google sign-in for{' '}
            <strong className="font-mono text-slate-900">{ADMIN_BOOTSTRAP_EMAIL}</strong> to
            manage orders, shipments, and product locations.
          </p>
        </div>

        {authError && (
          <div className="p-3.5 rounded-lg border bg-red-50 border-red-200 text-xs text-red-900 flex items-start justify-between gap-2">
            <span>{authError}</span>
            <button
              type="button"
              onClick={clearAuthError}
              className="underline font-semibold shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {firebaseUser && !isAdmin && isAuthReady && (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>
                Signed in as <strong>{firebaseUser.email}</strong>. This account does not have
                admin access. Sign out and continue with{' '}
                <strong className="font-mono">{ADMIN_BOOTSTRAP_EMAIL}</strong>.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-white border border-amber-300 font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out &amp; Switch Account</span>
            </button>
          </div>
        )}

        <button
          type="button"
          disabled={!isAuthReady || busy}
          onClick={() => void handleGoogleLogin()}
          className="w-full py-3 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 text-orange-400" />
          <span>
            {busy ? 'Opening Google Sign-In...' : `Continue with Google (${ADMIN_BOOTSTRAP_EMAIL})`}
          </span>
        </button>

        <p className="text-xs text-slate-500 text-center">
          No password required. Customers can track shipments directly on the public website without creating an account.
        </p>
      </div>
    </div>
  );
}

function AppShell() {
  const { firebaseUser, isAdmin } = useAuth();
  const [view, setView] = useState<AppView>(() => {
    if (
      typeof window !== 'undefined' &&
      (window.location.hash === '#/admin' || window.location.pathname === '/admin')
    ) {
      return 'admin-login';
    }
    return 'public';
  });
  const [publicPage, setPublicPage] = useState<PublicPage>('home');
  const [inquiryPrefill, setInquiryPrefill] = useState<{ subject: string; message: string } | null>(
    null
  );
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handler = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === '#/admin' || window.location.pathname === '/admin') {
        if (firebaseUser && firebaseUser.emailVerified && isAdmin) {
          setView('admin');
        } else {
          setView('admin-login');
        }
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [firebaseUser, isAdmin]);

  const openAdmin = () => {
    if (firebaseUser && firebaseUser.emailVerified && isAdmin) {
      setView('admin');
    } else {
      setView('admin-login');
    }
  };

  const handleOrderProduct = (product: Product) => {
    setInquiryPrefill({
      subject: `Shipment Inquiry: ${product.name}`,
      message: `Hello, I would like to order and ship "${product.name}" (Current location: ${
        product.currentLocation || product.originCountry
      }, Est. weight: ${product.estimatedWeightKg} kg). Please share next steps.`,
    });
    setPublicPage('contact');
    setView('public');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeContent = () => {
    if (view === 'admin-login') {
      return (
        <AdminLoginGate
          onBack={() => setView('public')}
          onSuccess={() => setView('admin')}
        />
      );
    }

    if (view === 'admin') {
      if (!firebaseUser || !firebaseUser.emailVerified || !isAdmin) {
        return (
          <AdminLoginGate
            onBack={() => setView('public')}
            onSuccess={() => setView('admin')}
          />
        );
      }
      return (
        <AdminDashboard
          onBackToSite={() => setView('public')}
        />
      );
    }

    return (
      <PublicSite
        activePage={publicPage}
        onNavigate={setPublicPage}
        onOpenPortal={openAdmin}
        onOrderProduct={handleOrderProduct}
        inquiryPrefill={inquiryPrefill}
        onClearInquiryPrefill={() => setInquiryPrefill(null)}
      />
    );
  };

  return (
    <>
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {activeContent()}
      <WhatsAppFloatingButton />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
