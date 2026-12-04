import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  EmailAuthProvider,
  User,
  createUserWithEmailAndPassword,
  linkWithCredential,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  DEFAULT_PRODUCTS,
  DEFAULT_SHIPPING_RATES,
  DEFAULT_WEBSITE_SETTINGS,
  isBootstrapAdminEmail,
} from '../lib/constants';
import type {
  AdminSetupState,
  AppNotification,
  Product,
  ShippingRate,
  UserProfile,
  WebsiteSettings,
} from '../types/logistics';

interface RegisterPayload {
  displayName: string;
  email: string;
  phone: string;
  password: string;
}

interface CreateAdminPayload {
  displayName: string;
  email: string;
  password: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  adminConfigured: boolean;
  adminSetupChecked: boolean;
  isAuthReady: boolean;
  needsVerification: boolean;
  authError: string | null;
  settings: WebsiteSettings;
  products: Product[];
  shippingRates: ShippingRate[];
  notifications: AppNotification[];
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (payload: RegisterPayload) => Promise<{ needsVerification: boolean }>;
  createAdminWithEmail: (
    payload: CreateAdminPayload
  ) => Promise<{ needsVerification: boolean }>;
  completeAdminSetupForCurrentUser: () => Promise<void>;
  linkEmailPasswordToCurrentUser: (password: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshAuthUser: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  seedDefaultCatalog: () => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PENDING_REG_STORAGE_KEY = 'meridian_pending_reg';
const PENDING_ADMIN_SETUP_KEY = 'meridian_pending_admin_setup';

function savePendingReg(uid: string, displayName: string, phone: string) {
  try {
    sessionStorage.setItem(
      PENDING_REG_STORAGE_KEY,
      JSON.stringify({ uid, displayName, phone })
    );
  } catch {
    // Ignore storage unavailability
  }
}

function consumePendingReg(uid: string): { displayName?: string; phone?: string } {
  try {
    const raw = sessionStorage.getItem(PENDING_REG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { uid?: string; displayName?: string; phone?: string };
    if (parsed.uid === uid) {
      sessionStorage.removeItem(PENDING_REG_STORAGE_KEY);
      return { displayName: parsed.displayName, phone: parsed.phone };
    }
  } catch {
    // Ignore storage parse error
  }
  return {};
}

function savePendingAdminSetup(uid: string, displayName: string, email: string) {
  try {
    sessionStorage.setItem(
      PENDING_ADMIN_SETUP_KEY,
      JSON.stringify({ uid, displayName, email })
    );
  } catch {
    // Ignore storage unavailability
  }
}

function peekPendingAdminSetup(uid: string): { displayName?: string; email?: string } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_ADMIN_SETUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: string; displayName?: string; email?: string };
    if (parsed.uid === uid) {
      return { displayName: parsed.displayName, email: parsed.email };
    }
  } catch {
    // Ignore storage parse error
  }
  return null;
}

function clearPendingAdminSetup() {
  try {
    sessionStorage.removeItem(PENDING_ADMIN_SETUP_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in Firebase Authentication. Enable "Email/Password" in your Firebase Console (Authentication -> Sign-in method) or use "Continue with Google".';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Switch to Sign In instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password. Please check your credentials and try again.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminConfigured, setAdminConfigured] = useState(false);
  const [adminSetupChecked, setAdminSetupChecked] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [settings, setSettings] = useState<WebsiteSettings>(DEFAULT_WEBSITE_SETTINGS);
  const [products, setProducts] = useState<Product[]>(
    DEFAULT_PRODUCTS.map((p) => ({ ...p }))
  );
  const [shippingRates, setShippingRates] = useState<ShippingRate[]>(
    DEFAULT_SHIPPING_RATES.map((r) => ({ ...r }))
  );
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  async function ensureInitialCatalogSeed() {
    try {
      const settingsRef = doc(db, 'settings', 'site');
      const settingsSnap = await getDoc(settingsRef);
      const settingsData = settingsSnap.exists() ? (settingsSnap.data() as WebsiteSettings) : null;
      const isLegacySiteSeed =
        !settingsData ||
        String(settingsData.email || '') === 'dispatch@meridianfreight.ng' ||
        !Array.isArray(settingsData.destinations) ||
        !settingsData.destinations.some((d) => d.country === 'Italy');

      if (!settingsSnap.exists() || isLegacySiteSeed) {
        await setDoc(settingsRef, {
          ...DEFAULT_WEBSITE_SETTINGS,
          ...(settingsData && String(settingsData.email || '') !== 'dispatch@meridianfreight.ng'
            ? {
                companyName: settingsData.companyName || DEFAULT_WEBSITE_SETTINGS.companyName,
                email: settingsData.email || DEFAULT_WEBSITE_SETTINGS.email,
                phone: settingsData.phone || DEFAULT_WEBSITE_SETTINGS.phone,
                whatsappNumber:
                  settingsData.whatsappNumber || DEFAULT_WEBSITE_SETTINGS.whatsappNumber,
                lagosAddress: settingsData.lagosAddress || DEFAULT_WEBSITE_SETTINGS.lagosAddress,
                chinaAddress: settingsData.chinaAddress || DEFAULT_WEBSITE_SETTINGS.chinaAddress,
                usaAddress: settingsData.usaAddress || DEFAULT_WEBSITE_SETTINGS.usaAddress,
                ukAddress: settingsData.ukAddress || DEFAULT_WEBSITE_SETTINGS.ukAddress,
              }
            : {}),
          updatedAt: serverTimestamp(),
        });
      }

      const ratesSnap = await getDocs(collection(db, 'shippingRates'));
      const hasOnlyLegacyNgRates =
        !ratesSnap.empty && ratesSnap.docs.every((d) => d.id.includes('_ng_'));

      if (ratesSnap.empty || hasOnlyLegacyNgRates) {
        if (hasOnlyLegacyNgRates) {
          await Promise.all(
            ratesSnap.docs.map((d) => deleteDoc(doc(db, 'shippingRates', d.id)))
          );
        }
        await Promise.all(
          DEFAULT_SHIPPING_RATES.map((rate) =>
            setDoc(doc(db, 'shippingRates', rate.id), {
              ...rate,
              updatedAt: serverTimestamp(),
            })
          )
        );
      } else {
        const existingRateIds = new Set(ratesSnap.docs.map((d) => d.id));
        const missingRates = DEFAULT_SHIPPING_RATES.filter((r) => !existingRateIds.has(r.id));
        if (missingRates.length > 0) {
          await Promise.all(
            missingRates.map((rate) =>
              setDoc(doc(db, 'shippingRates', rate.id), {
                ...rate,
                updatedAt: serverTimestamp(),
              })
            )
          );
        }
      }

      const productsSnap = await getDocs(collection(db, 'products'));
      const defaultById = new Map(DEFAULT_PRODUCTS.map((p) => [p.id, p]));
      if (productsSnap.empty) {
        await Promise.all(
          DEFAULT_PRODUCTS.map((prod) =>
            setDoc(doc(db, 'products', prod.id), {
              ...prod,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          )
        );
      } else {
        await Promise.all(
          productsSnap.docs.map(async (d) => {
            const match = defaultById.get(d.id);
            const data = d.data();
            if (match && String(data?.currentLocation || '') === 'Guangzhou Hub') {
              await setDoc(
                doc(db, 'products', d.id),
                {
                  ...match,
                  createdAt: data.createdAt || serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }
              );
            }
          })
        );
      }
    } catch (err) {
      console.warn('Initial seed check skipped:', err);
    }
  }

  async function syncSignedInUser(user: User) {
    if (!user.emailVerified) {
      setProfile(null);
      setIsAdmin(false);
      setNeedsVerification(true);
      return;
    }

    setNeedsVerification(false);

    const pendingAdmin = peekPendingAdminSetup(user.uid);
    const setupRef = doc(db, 'adminSetup', 'primary');
    const setupSnap = await getDoc(setupRef);
    const setupData = setupSnap.exists() ? (setupSnap.data() as AdminSetupState) : null;
    const setupExists = Boolean(setupData?.initialized);
    setAdminConfigured(setupExists);
    setAdminSetupChecked(true);

    let adminFlag = isBootstrapAdminEmail(user.email);

    if (pendingAdmin && !setupExists) {
      const cleanEmail = (user.email || pendingAdmin.email || '').toLowerCase().slice(0, 160);
      const cleanName = (
        pendingAdmin.displayName ||
        user.displayName ||
        cleanEmail.split('@')[0] ||
        'Administrator'
      ).slice(0, 120);
      const batch = writeBatch(db);
      batch.set(setupRef, {
        initialized: true,
        primaryAdminUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'admins', user.uid), {
        email: cleanEmail,
        displayName: cleanName,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      const existingUserSnap = await getDoc(doc(db, 'users', user.uid));
      if (!existingUserSnap.exists()) {
        batch.set(doc(db, 'users', user.uid), {
          uid: user.uid,
          displayName: cleanName,
          email: cleanEmail,
          phone: user.phoneNumber || '',
          role: 'admin',
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      clearPendingAdminSetup();
      setAdminConfigured(true);
      adminFlag = true;
    } else if (pendingAdmin && setupExists) {
      clearPendingAdminSetup();
    }

    if (!adminFlag) {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (adminSnap.exists()) {
        adminFlag = true;
      }
    } else {
      const adminRef = doc(db, 'admins', user.uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          email: (user.email || '').toLowerCase(),
          displayName: (user.displayName || user.email?.split('@')[0] || 'Administrator').slice(
            0,
            120
          ),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    }

    const userRef = doc(db, 'users', user.uid);
    const userSnap = await getDoc(userRef);

    if (!userSnap.exists()) {
      const pending = consumePendingReg(user.uid);
      const newProfile: UserProfile = {
        uid: user.uid,
        displayName:
          pending.displayName ||
          user.displayName ||
          user.email?.split('@')[0] ||
          'Client',
        email: user.email || '',
        phone: pending.phone || user.phoneNumber || '',
        role: adminFlag ? 'admin' : 'customer',
        status: 'active',
      };
      await setDoc(userRef, {
        ...newProfile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setProfile(newProfile);
    } else {
      const data = userSnap.data() as UserProfile;
      setProfile(data);
      if (data.role === 'admin') {
        adminFlag = true;
      }
    }

    setIsAdmin(adminFlag);

    if (adminFlag) {
      void ensureInitialCatalogSeed();
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setIsAdmin(false);
        setNeedsVerification(false);
        setNotifications([]);
        setIsAuthReady(true);
        return;
      }

      try {
        await syncSignedInUser(user);
      } catch (err) {
        console.error('Auth profile sync error:', err);
        setAuthError(
          err instanceof Error ? err.message : 'Unable to load account profile.'
        );
      } finally {
        setIsAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  // Subscribe to single-admin setup lock document
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'adminSetup', 'primary'),
      (snap) => {
        const data = snap.exists() ? (snap.data() as AdminSetupState) : null;
        setAdminConfigured(Boolean(data?.initialized));
        setAdminSetupChecked(true);
      },
      (err) => {
        console.warn('Admin setup check notice:', err.message);
        setAdminSetupChecked(true);
      }
    );
    return () => unsub();
  }, []);

  // Subscribe to public website settings
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'site'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as WebsiteSettings;
          if (data.email === 'dispatch@meridianfreight.ng') {
            setSettings(DEFAULT_WEBSITE_SETTINGS);
          } else {
            const hasItaly =
              Array.isArray(data.destinations) &&
              data.destinations.some((d) => d.country === 'Italy');
            setSettings({
              ...data,
              destinations: hasItaly ? data.destinations : DEFAULT_WEBSITE_SETTINGS.destinations,
              tagline:
                data.tagline && !data.tagline.includes('Nigeria')
                  ? hasItaly
                    ? data.tagline
                    : DEFAULT_WEBSITE_SETTINGS.tagline
                  : DEFAULT_WEBSITE_SETTINGS.tagline,
            });
          }
        }
      },
      (err) => {
        console.warn('Settings subscription notice:', err.message);
      }
    );
    return () => unsub();
  }, []);

  // Subscribe to products (all for admin, available only for public/customers)
  useEffect(() => {
    const q = isAdmin
      ? query(collection(db, 'products'))
      : query(collection(db, 'products'), where('isAvailable', '==', true));

    const defaultById = new Map(DEFAULT_PRODUCTS.map((p) => [p.id, p]));
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (!snap.empty) {
          setProducts(
            snap.docs.map((d) => {
              const data = d.data() as Omit<Product, 'id'>;
              const fallback = defaultById.get(d.id);
              if (fallback && String(data.currentLocation || '') === 'Guangzhou Hub') {
                return { ...fallback, id: d.id };
              }
              return {
                ...data,
                id: d.id,
                imageUrl:
                  fallback && String(data.imageUrl || '').includes('17960751')
                    ? fallback.imageUrl
                    : data.imageUrl,
              };
            })
          );
        } else if (isAdmin) {
          setProducts([]);
        }
      },
      (err) => {
        console.warn('Products listener notice:', err.message);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // Subscribe to shipping rates (all for admin, active only for public/customers)
  useEffect(() => {
    const q = isAdmin
      ? query(collection(db, 'shippingRates'))
      : query(collection(db, 'shippingRates'), where('isActive', '==', true));

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (!snap.empty) {
          const allLegacyNg = snap.docs.every((d) => d.id.includes('_ng_'));
          if (allLegacyNg) {
            setShippingRates(DEFAULT_SHIPPING_RATES.map((r) => ({ ...r })));
          } else {
            setShippingRates(
              snap.docs.map((d) => ({ ...(d.data() as Omit<ShippingRate, 'id'>), id: d.id }))
            );
          }
        } else if (isAdmin) {
          setShippingRates([]);
        }
      },
      (err) => {
        console.warn('Shipping rates listener notice:', err.message);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // Subscribe to user notifications (only when verified)
  useEffect(() => {
    if (!isAuthReady || !firebaseUser || !firebaseUser.emailVerified) {
      setNotifications([]);
      return;
    }

    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', firebaseUser.uid)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map((d) => ({
          ...(d.data() as Omit<AppNotification, 'id'>),
          id: d.id,
        }));
        items.sort((a, b) => {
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
        setNotifications(items);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'notifications');
      }
    );

    return () => unsub();
  }, [isAuthReady, firebaseUser, needsVerification]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (!cred.user.emailVerified) {
        setNeedsVerification(true);
      }
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      throw err;
    }
  };

  const registerWithEmail = async ({
    displayName,
    email,
    phone,
    password,
  }: RegisterPayload): Promise<{ needsVerification: boolean }> => {
    setAuthError(null);
    try {
      const cleanName = displayName.trim().slice(0, 120);
      const cleanPhone = phone.trim().slice(0, 40);
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName });
      }
      savePendingReg(cred.user.uid, cleanName, cleanPhone);
      await sendEmailVerification(cred.user);
      setNeedsVerification(!cred.user.emailVerified);
      return { needsVerification: !cred.user.emailVerified };
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      throw err;
    }
  };

  const createAdminWithEmail = async ({
    displayName,
    email,
    password,
  }: CreateAdminPayload): Promise<{ needsVerification: boolean }> => {
    setAuthError(null);
    const setupSnap = await getDoc(doc(db, 'adminSetup', 'primary'));
    if (setupSnap.exists()) {
      const msg = 'An administrator account is already registered. Please sign in with email and password.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      const cleanName = displayName.trim().slice(0, 120) || 'Administrator';
      const cleanEmail = email.trim().toLowerCase().slice(0, 160);
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(cred.user, { displayName: cleanName });
      savePendingAdminSetup(cred.user.uid, cleanName, cleanEmail);
      await sendEmailVerification(cred.user);
      setNeedsVerification(!cred.user.emailVerified);
      return { needsVerification: !cred.user.emailVerified };
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      throw err;
    }
  };

  const completeAdminSetupForCurrentUser = async () => {
    setAuthError(null);
    const current = auth.currentUser;
    if (!current || !current.emailVerified) {
      const msg = 'Please sign in with a verified email address first.';
      setAuthError(msg);
      throw new Error(msg);
    }
    const setupRef = doc(db, 'adminSetup', 'primary');
    try {
      const setupSnap = await getDoc(setupRef);
      if (setupSnap.exists()) {
        const msg = 'An administrator account is already configured.';
        setAuthError(msg);
        throw new Error(msg);
      }
      const cleanEmail = (current.email || '').toLowerCase().slice(0, 160);
      const cleanName = (
        current.displayName ||
        cleanEmail.split('@')[0] ||
        'Administrator'
      ).slice(0, 120);
      const batch = writeBatch(db);
      batch.set(setupRef, {
        initialized: true,
        primaryAdminUid: current.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'admins', current.uid), {
        email: cleanEmail,
        displayName: cleanName,
        createdBy: current.uid,
        createdAt: serverTimestamp(),
      });
      const userSnap = await getDoc(doc(db, 'users', current.uid));
      if (!userSnap.exists()) {
        batch.set(doc(db, 'users', current.uid), {
          uid: current.uid,
          displayName: cleanName,
          email: cleanEmail,
          phone: current.phoneNumber || '',
          role: 'admin',
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(doc(db, 'users', current.uid), {
          role: 'admin',
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      clearPendingAdminSetup();
      setAdminConfigured(true);
      await syncSignedInUser(current);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'adminSetup/primary');
    }
  };

  const linkEmailPasswordToCurrentUser = async (password: string) => {
    const current = auth.currentUser;
    if (!current || !current.email) {
      throw new Error('No active user with an email address.');
    }
    try {
      const credential = EmailAuthProvider.credential(current.email, password);
      await linkWithCredential(current, credential);
      await current.reload();
      setFirebaseUser(auth.currentUser);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const resendVerificationEmail = async () => {
    setAuthError(null);
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      throw err;
    }
  };

  const refreshAuthUser = async (): Promise<boolean> => {
    setAuthError(null);
    if (!auth.currentUser) return false;
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      setFirebaseUser(auth.currentUser);
      await syncSignedInUser(auth.currentUser);
      return auth.currentUser.emailVerified;
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      return false;
    }
  };

  const sendPasswordReset = async (email: string) => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      throw err;
    }
  };

  const logout = async () => {
    await signOut(auth);
    setProfile(null);
    setIsAdmin(false);
    setNeedsVerification(false);
  };

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      profile,
      isAdmin,
      adminConfigured,
      adminSetupChecked,
      isAuthReady,
      needsVerification,
      authError,
      settings,
      products,
      shippingRates,
      notifications,
      signInWithGoogle,
      signInWithEmail,
      registerWithEmail,
      createAdminWithEmail,
      completeAdminSetupForCurrentUser,
      linkEmailPasswordToCurrentUser,
      resendVerificationEmail,
      refreshAuthUser,
      sendPasswordReset,
      seedDefaultCatalog: ensureInitialCatalogSeed,
      logout,
      clearAuthError: () => setAuthError(null),
    }),
    [
      firebaseUser,
      profile,
      isAdmin,
      adminConfigured,
      adminSetupChecked,
      isAuthReady,
      needsVerification,
      authError,
      settings,
      products,
      shippingRates,
      notifications,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
