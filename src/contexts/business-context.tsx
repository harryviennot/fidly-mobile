import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState, Platform } from "react-native";
import { useAuth } from "./auth-context";
import { getScannableLocations } from "../api/locations";
import { getUserMemberships } from "../api/memberships";
import { createSelectionOwner, isMembershipsResolved, shouldRefreshMemberships } from "./business-selection";
import { getIsOnline } from "@/hooks/useConnectivity";
import { identityStore } from "@/lib/auth/native-identity";
import {
  loadMemberships,
  prefetchScannableLocations,
  type LoadFailure,
} from "@/lib/offline/identity/load-with-cache";
import type { Business, Membership } from "../types/api";

const SELECTED_BUSINESS_KEY = "selected_business_id";

interface BusinessContextType {
  memberships: Membership[];
  currentBusiness: Business | null;
  currentMembership: Membership | null;
  loading: boolean;
  /**
   * True once the membership list has actually been fetched for the current
   * user. An empty `memberships` only means "on no team" when this is true:
   * before the first fetch it means "not asked yet", and routing on the
   * difference is what stranded scanners on the join screen.
   */
  membershipsResolved: boolean;
  /**
   * Why the last load failed, as a kind the screen translates. Never a raw
   * transport code: when the connection is down the remembered shops are used
   * instead, so a "network" failure here means there was nothing remembered.
   */
  error: LoadFailure | null;
  selectBusiness: (businessId: string) => void;
  /** `silent` reloads in the background: no loading state, and a failure keeps what is shown. */
  refreshMemberships: (options?: { silent?: boolean }) => Promise<void>;
}

const BusinessContext = createContext<BusinessContextType | undefined>(
  undefined
);

// Storage helpers for cross-platform support (non-sensitive data uses AsyncStorage)
async function getStoredBusinessId(): Promise<string | null> {
  if (Platform.OS === "web") {
    return localStorage.getItem(SELECTED_BUSINESS_KEY);
  }
  return AsyncStorage.getItem(SELECTED_BUSINESS_KEY);
}

async function setStoredBusinessId(businessId: string): Promise<void> {
  if (Platform.OS === "web") {
    localStorage.setItem(SELECTED_BUSINESS_KEY, businessId);
    return;
  }
  await AsyncStorage.setItem(SELECTED_BUSINESS_KEY, businessId);
}

async function removeStoredBusinessId(): Promise<void> {
  if (Platform.OS === "web") {
    localStorage.removeItem(SELECTED_BUSINESS_KEY);
    return;
  }
  await AsyncStorage.removeItem(SELECTED_BUSINESS_KEY);
}

export function BusinessProvider({ children }: { children: ReactNode }) {
  const { user, isOfflineSession } = useAuth();
  const userId = user?.id;
  const email = user?.email;
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [currentBusiness, setCurrentBusiness] = useState<Business | null>(null);
  const [currentMembership, setCurrentMembership] =
    useState<Membership | null>(null);
  const [loading, setLoading] = useState(true);
  // The user whose memberships the state currently reflects.
  const [resolvedFor, setResolvedFor] = useState<string | null>(null);
  const [error, setError] = useState<LoadFailure | null>(null);

  // When the shop list was last asked for, and when it last came from the
  // server: coming back to the foreground reloads a stale one.
  const lastAttemptAt = useRef<number | null>(null);
  const lastLoadedAt = useRef<number | null>(null);

  // Latest values for the loader, which must not change identity with them.
  const latest = useRef({ userId, email, isOfflineSession });
  latest.current = { userId, email, isOfflineSession };

  // The list `selectBusiness` looks in, kept in a ref rather than read out of
  // state. Joining a shop refreshes the memberships and then selects the new
  // one in the same tick, and state does not exist yet at that point: the
  // callback still closed over the list from before the fetch, found no
  // membership for the shop just joined, and silently did nothing. An employee
  // adding a second shop stayed on the first one's lobby.
  const membershipsRef = useRef<Membership[]>([]);

  const applyMemberships = useCallback((data: Membership[]) => {
    membershipsRef.current = data;
    setMemberships(data);
  }, []);

  const selectBusiness = useCallback((businessId: string) => {
    const membership = membershipsRef.current.find(
      (m) => m.business_id === businessId
    );
    if (membership) {
      setCurrentMembership(membership);
      setCurrentBusiness(membership.business ?? null);
      setStoredBusinessId(businessId);
    }
  }, []);

  const refreshMemberships = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true;
    if (!userId) {
      applyMemberships([]);
      setCurrentBusiness(null);
      setCurrentMembership(null);
      setResolvedFor(null);
      setLoading(false);
      return;
    }

    if (!silent) {
      setLoading(true);
      setError(null);
    }

    lastAttemptAt.current = Date.now();
    try {
      const result = await loadMemberships({
        userId,
        email: latest.current.email,
        offline: latest.current.isOfflineSession,
        fetch: () => getUserMemberships(userId),
        identity: identityStore,
        canRecord: () => latest.current.userId === userId,
      });
      if (!result.ok) {
        if (!silent) setError(result.failure);
        return;
      }
      const data = result.data;
      if (result.source === "network") lastLoadedAt.current = Date.now();
      applyMemberships(data);

      // Try to restore previously selected business
      const storedBusinessId = await getStoredBusinessId();
      const storedMembership = storedBusinessId
        ? data.find((m) => m.business_id === storedBusinessId)
        : null;

      let selectedId: string | null = null;
      if (storedMembership) {
        selectedId = storedMembership.business_id;
        setCurrentMembership(storedMembership);
        setCurrentBusiness(storedMembership.business ?? null);
      } else if (data.length === 1) {
        // Auto-select if only one business
        selectedId = data[0].business_id;
        setCurrentMembership(data[0]);
        setCurrentBusiness(data[0].business ?? null);
        if (data[0].business_id) {
          setStoredBusinessId(data[0].business_id);
        }
      } else {
        // Clear selection if no valid stored business
        setCurrentBusiness(null);
        setCurrentMembership(null);
        await removeStoredBusinessId();
      }

      // The other shops' locations are remembered too (up to the prefetch's
      // cap), so those shops scan offline later. The selected shop's are
      // loaded by the location screen.
      if (result.source === "network") {
        void prefetchScannableLocations({
          userId,
          memberships: data,
          except: selectedId,
          fetch: getScannableLocations,
          identity: identityStore,
          canRecord: () => latest.current.userId === userId,
        });
      }
    } catch {
      if (!silent) setError("other");
    } finally {
      // Resolved either way: a failed fetch is still an answer, and leaving it
      // unresolved would freeze routing behind a transient network error.
      setResolvedFor(userId);
      setLoading(false);
    }
  }, [userId, applyMemberships]);

  // Fetch memberships when user changes
  useEffect(() => {
    refreshMemberships();
  }, [refreshMemberships]);

  // Coming back to the foreground reloads a stale shop list, quietly, so the
  // owner's offline-scanning switches reach a phone that stayed open.
  useEffect(() => {
    if (Platform.OS === "web" || !userId) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      const online = getIsOnline() && !latest.current.isOfflineSession;
      const due = shouldRefreshMemberships({
        now: Date.now(),
        lastLoadedAt: lastLoadedAt.current,
        lastAttemptAt: lastAttemptAt.current,
        online,
      });
      if (due) void refreshMemberships({ silent: true });
    });
    return () => subscription.remove();
  }, [userId, refreshMemberships]);

  // Leaving an offline session: reload the real list in the background.
  const wasOffline = useRef(isOfflineSession);
  useEffect(() => {
    if (wasOffline.current && !isOfflineSession && userId) void refreshMemberships({ silent: true });
    wasOffline.current = isOfflineSession;
  }, [isOfflineSession, userId, refreshMemberships]);

  const selectionOwner = useRef(createSelectionOwner(userId));
  // Reset on sign-out; drop the stored shop when its user leaves or changes.
  useEffect(() => {
    if (!userId) {
      applyMemberships([]);
      setCurrentBusiness(null);
      setCurrentMembership(null);
      setResolvedFor(null);
    }
    if (selectionOwner.current.userIs(userId)) {
      void removeStoredBusinessId();
    }
  }, [userId, applyMemberships]);

  return (
    <BusinessContext.Provider
      value={{
        memberships,
        membershipsResolved: isMembershipsResolved({
          userId,
          resolvedFor,
          loading,
          membershipCount: memberships.length,
        }),
        currentBusiness,
        currentMembership,
        loading,
        error,
        selectBusiness,
        refreshMemberships,
      }}
    >
      {children}
    </BusinessContext.Provider>
  );
}

export function useBusiness() {
  const context = useContext(BusinessContext);
  if (context === undefined) {
    throw new Error("useBusiness must be used within a BusinessProvider");
  }
  return context;
}
