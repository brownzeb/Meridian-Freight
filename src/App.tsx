import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicSite, type PublicPage } from './components/PublicSite';
import { AdminDashboard } from './components/AdminDashboard';
import { ADMIN_BOOTSTRAP_EMAIL } from './lib/constants';
import type { Product } from './types/logistics';

type AppView = 'public' | 'admin-login' | 'admin';
type AdminGateMode = 'login' | 'create-admin' | 'forgot-password';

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
    adminConfigured,
    adminSetupChecked,
    authError,
    signInWithEmail,
    signInWithGoogle,
    createAdminWithEmail,
    completeAdminSetupForCurrentUser,
    resendVerificationEmail,
    refreshAuthUser,
    sendPasswordReset,
    logout,
    clearAuthError,
    settings,
  } = useAuth();

  const [mode, setMode] = useState<AdminGateMode>('login');
  const [email, setEmail] = useState(ADMIN_BOOTSTRAP_EMAIL);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (firebaseUser && firebaseUser.emailVerified && isAdmin) {
      onSuccess();
    }
  }, [firebaseUser, isAdmin, onSuccess]);

  useEffect(() => {
    if (adminConfigured && mode === 'create-admin') {
      setMode('login');
    }
  }, [adminConfigured, mode]);

  const switchMode = (nextMode: AdminGateMode) => {
    setMode(nextMode);
    setLocalError(null);
    setNotice(null);
    clearAuthError();
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setNotice(null);
    clearAuthError();

    if (!email.trim() || !password) {
      setLocalError('Please enter both your email address and password.');
      return;
    }

    setBusy(true);
    try {
      await signInWithEmail(email, password);
    } catch {
      // Handled in AuthContext authError
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setNotice(null);
    clearAuthError();

    if (!fullName.trim()) {
      setLocalError('Please enter your full name.');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await createAdminWithEmail({
        displayName: fullName,
        email,
        password,
      });
      if (res.needsVerification) {
        setNotice(
          `Verification email sent to ${email.trim()}. Open the link in your inbox, then click "I've Verified — Continue".`
        );
      }
    } catch {
      // Handled in AuthContext authError
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setNotice(null);
    clearAuthError();

    if (!email.trim() || !email.includes('@')) {
      setLocalError('Enter your admin email address to receive a password reset link.');
      return;
    }

    setBusy(true);
    try {
      await sendPasswordReset(email);
      setNotice(`Password reset link sent to ${email.trim()}. Check your inbox and spam folder.`);
    } catch {
      // Handled in AuthContext authError
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setBusy(true);
    setLocalError(null);
    setNotice(null);
    clearAuthError();
    try {
      await signInWithGoogle();
    } finally {
      setBusy(false);
    }
  };

  const handleCheckVerified = async () => {
    setBusy(true);
    setLocalError(null);
    setNotice(null);
    try {
      const verified = await refreshAuthUser();
      if (!verified) {
        setLocalError(
          'Your email is not verified yet. Please click the verification link sent to your inbox first.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setBusy(true);
    setLocalError(null);
    setNotice(null);
    try {
      await resendVerificationEmail();
      setNotice('A fresh verification email has been sent. Please check your inbox.');
    } catch {
      // Handled by AuthContext
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteAdminSetup = async () => {
    setBusy(true);
    setLocalError(null);
    setNotice(null);
    try {
      await completeAdminSetupForCurrentUser();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to activate admin access.');
    } finally {
      setBusy(false);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-[#0b0d12] text-white flex flex-col justify-center items-center p-6">
      <div className="max-w-md w-full bg-[#14171f] text-white border border-slate-800/90 rounded-2xl p-8 space-y-6 shadow-2xl">
        {/* Console Brand Header */}
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5 stroke-[2.2]" />
          </div>
          <div className="min-w-0">
            <p className="text-base font-bold text-white leading-tight truncate">
              {settings.companyName} Admin Console
            </p>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {settings.companyName} Operations · Real-Time Database
            </p>
          </div>
        </div>

        <div className="border-t border-slate-800/80" />

        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-white">
            {mode === 'forgot-password'
              ? 'Reset Password'
              : mode === 'create-admin'
              ? 'First-Time Admin Setup'
              : 'Admin Sign In'}
          </h1>
          <p className="text-xs text-slate-400">
            {mode === 'forgot-password'
              ? 'Receive a password reset link by email'
              : mode === 'create-admin'
              ? 'Register your single administrator login'
              : 'Access your admin dashboard'}
          </p>
        </div>

        {activeError && (
          <div className="p-3.5 rounded-lg border bg-red-950/60 border-red-800/70 text-xs text-red-200 flex items-start justify-between gap-2">
            <span>{activeError}</span>
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                clearAuthError();
              }}
              className="underline font-semibold shrink-0 cursor-pointer text-red-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {notice && (
          <div className="p-3.5 rounded-lg border bg-emerald-950/60 border-emerald-800/70 text-xs text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {/* Email verification gate for newly created Email/Password accounts */}
        {firebaseUser && !firebaseUser.emailVerified ? (
          <div className="p-4 rounded-xl bg-[#1c202a] border border-slate-700/80 space-y-4 text-xs">
            <div className="flex items-start gap-2.5">
              <Mail className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-white text-sm">Verify Your Admin Email</p>
                <p className="text-slate-300 leading-relaxed">
                  We sent a verification link to{' '}
                  <strong className="text-white">{firebaseUser.email}</strong>. Click the link in
                  your email, then click below to activate your admin access.
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCheckVerified()}
                className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{busy ? 'Checking...' : "I've Verified — Continue"}</span>
              </button>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleResendVerification()}
                  className="text-slate-300 hover:text-white font-semibold underline cursor-pointer"
                >
                  Resend verification email
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-white font-semibold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>
        ) : firebaseUser && firebaseUser.emailVerified && !isAdmin && isAuthReady ? (
          <div className="p-4 rounded-lg bg-amber-950/40 border border-amber-800/60 text-xs text-amber-100 space-y-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Signed in as <strong>{firebaseUser.email}</strong>.{' '}
                {!adminConfigured && adminSetupChecked
                  ? 'No administrator account is set up yet. You can activate this verified account as the platform admin or sign out.'
                  : 'This account does not have administrator privileges.'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!adminConfigured && adminSetupChecked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCompleteAdminSetup()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-400 hover:bg-amber-300 font-semibold text-slate-950 cursor-pointer disabled:opacity-60"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{busy ? 'Activating...' : 'Activate Admin Account'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1c202a] border border-slate-700 font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out &amp; Switch Account</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {mode === 'login' && (
              <form onSubmit={handleEmailSignIn} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-200">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    placeholder={ADMIN_BOOTSTRAP_EMAIL}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-medium text-slate-200">Password</label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot-password')}
                      className="text-xs font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!isAuthReady || busy}
                  className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                </button>
              </form>
            )}

            {mode === 'forgot-password' && (
              <form onSubmit={handlePasswordReset} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-200">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    placeholder={ADMIN_BOOTSTRAP_EMAIL}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{busy ? 'Sending...' : 'Send Password Reset Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="w-full text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                >
                  Back to Sign In
                </button>
              </form>
            )}

            {mode === 'create-admin' && !adminConfigured && (
              <form onSubmit={handleCreateAdmin} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-200">Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Meridian Operations"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-200">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    placeholder={ADMIN_BOOTSTRAP_EMAIL}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-200">
                    Password (min. 6 characters)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      placeholder="Create a strong password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-200">
                    Confirm Password
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#1c202a] border border-slate-700/80 text-white placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-400/50 focus:border-amber-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!isAuthReady || busy}
                  className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{busy ? 'Creating Account...' : 'Create Admin Account'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="w-full text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                >
                  Back to Sign In
                </button>
              </form>
            )}

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-800" />
              </div>
              <div className="relative flex justify-center text-[11px] uppercase">
                <span className="bg-[#14171f] px-3 text-slate-500 font-semibold">Or</span>
              </div>
            </div>

            <button
              type="button"
              disabled={!isAuthReady || busy}
              onClick={() => void handleGoogleLogin()}
              className="w-full py-2.5 px-4 rounded-lg bg-[#1c202a] hover:bg-slate-800 border border-slate-700/80 text-slate-200 text-xs font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-amber-400" />
              <span>Continue with Google</span>
            </button>
          </>
        )}

        <div className="flex items-center justify-between gap-3 pt-1 text-xs">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to {settings.companyName}</span>
          </button>

          {!adminConfigured && adminSetupChecked && mode === 'login' && (
            <button
              type="button"
              onClick={() => switchMode('create-admin')}
              className="text-slate-400 hover:text-amber-300 font-medium cursor-pointer"
            >
              First-time setup
            </button>
          )}
        </div>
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
