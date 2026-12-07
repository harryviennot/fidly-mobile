import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import * as Location from "expo-location";
import { useAuth } from "./auth-context";
import { useBusiness } from "./business-context";
import { getScannableLocations } from "../api/locations";
import { identityStore } from "@/lib/auth/native-identity";
import { loadScannableLocations, type LoadFailure } from "@/lib/offline/identity/load-with-cache";
import { haversineMeters } from "../utils/geo";
import type { ScannerLocation } from "../types/api";

const SELECTED_LOCATION_KEY_PREFIX = "selected_location_id:";

export type PermissionStatus = "granted" | "denied" | "undetermined";

export interface ProximitySuggestion {
  location: ScannerLocation;
  distanceMeters: number;
}

interface LocationContextType {
  scannableLocations: ScannerLocation[];
  requiresLocation: boolean;
  /** The owner's name, when this scanner is stranded without a location. */
  managerName: string | null;
  scope: "all" | "assigned" | null;
  selectedLocation: ScannerLocation | null;
  loading: boolean;
  /** Why the last load failed, as a kind (never a transport code); the remembered locations are used when the connection is down. */
  error: LoadFailure | null;
  /** Pro multi-location business where this user has zero accessible locations. */
  isStranded: boolean;
  selectLocation: (locationId: string) => void;
  // ── GPS (assistive, never blocks scanning) ──
  proximitySuggestion: ProximitySuggestion | null;
  dismissSuggestion: () => void;
  /** Read the current OS permission state WITHOUT prompting. */
  getPermissionStatus: () => Promise<PermissionStatus>;
  /** Request permission (may show the OS prompt) then run a proximity check. */
  requestLocationAndCheck: () => Promise<void>;
}

const LocationContext = createContext<LocationContextType | undefined>(undefined);

// Per-business storage so each business remembers its own last-used location.
async function getStoredLocationId(businessId: string): Promise<string | null> {
  const key = `${SELECTED_LOCATION_KEY_PREFIX}${businessId}`;
  if (Platform.OS === "web") return localStorage.getItem(key);
  return AsyncStorage.getItem(key);
}

async function setStoredLocationId(businessId: string, locationId: string): Promise<void> {
  const key = `${SELECTED_LOCATION_KEY_PREFIX}${businessId}`;
  if (Platform.OS === "web") {
    localStorage.setItem(key, locationId);
    return;
  }
  await AsyncStorage.setItem(key, locationId);
}

// GPS over the web requires a secure context (HTTPS). When the hosted app is
// served over plain HTTP, skip location entirely — scanning + the manual picker
// still work fully.
function gpsUnavailableOnWeb(): boolean {
  return (
    Platform.OS === "web" &&
    typeof globalThis !== "undefined" &&
    globalThis.isSecureContext === false
  );
}

export function LocationProvider({ children }: { children: ReactNode }) {
  const { user, isOfflineSession } = useAuth();
  const { currentBusiness } = useBusiness();
  const userId = user?.id ?? null;
  const businessId = currentBusiness?.id ?? null;

  const [scannableLocations, setScannableLocations] = useState<ScannerLocation[]>([]);
  const [requiresLocation, setRequiresLocation] = useState(false);
  // Who to ask when stranded. Server-side, because the app has no other way to
  // know which of the people around them runs Stampeo.
  const [managerName, setManagerName] = useState<string | null>(null);
  const [scope, setScope] = useState<"all" | "assigned" | null>(null);
  const [selectedLocation, setSelectedLocation] = useState<ScannerLocation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadFailure | null>(null);
  const [proximitySuggestion, setProximitySuggestion] =
    useState<ProximitySuggestion | null>(null);

  // Latest values mirrored into refs so the proximity check reads them without
  // being a dependency — otherwise switching location would change the callback
  // identity, re-fire the lobby GPS effect, and re-open the suggestion sheet in
  // a loop.
  const scannableRef = useRef(scannableLocations);
  scannableRef.current = scannableLocations;
  const selectedLocationRef = useRef(selectedLocation);
  selectedLocationRef.current = selectedLocation;

  const isStranded = requiresLocation && scannableLocations.length === 0;

  const selectLocation = useCallback(
    (locationId: string) => {
      const loc = scannableLocations.find((l) => l.id === locationId);
      if (!loc || !businessId) return;
      setSelectedLocation(loc);
      setStoredLocationId(businessId, loc.id);
      // Clear any stale suggestion once the user has a deliberate choice.
      setProximitySuggestion(null);
    },
    [scannableLocations, businessId]
  );

  const dismissSuggestion = useCallback(() => setProximitySuggestion(null), []);

  // Fetch the scannable set whenever the active business changes.
  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!businessId || !userId) {
        setScannableLocations([]);
        setRequiresLocation(false);
        setManagerName(null);
        setScope(null);
        setSelectedLocation(null);
        setProximitySuggestion(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const result = await loadScannableLocations({
          userId,
          businessId,
          offline: isOfflineSession,
          fetch: () => getScannableLocations(businessId),
          identity: identityStore,
          canRecord: () => !cancelled,
        });
        if (cancelled) return;
        if (!result.ok) {
          setError(result.failure);
          setScannableLocations([]);
          setRequiresLocation(false);
          setManagerName(null);
          setScope(null);
          setSelectedLocation(null);
          return;
        }
        const data = result.data;

        setScannableLocations(data.locations);
        setRequiresLocation(data.requires_location);
        setManagerName(data.manager_name ?? null);
        setScope(data.scope);

        // Auto-select: previously-stored → primary → first. Never blocks.
        const stored = await getStoredLocationId(businessId);
        if (cancelled) return;
        const chosen =
          data.locations.find((l) => l.id === stored) ??
          data.locations.find((l) => l.is_primary) ??
          data.locations[0] ??
          null;
        setSelectedLocation(chosen);
        if (chosen) setStoredLocationId(businessId, chosen.id);
      } catch {
        if (cancelled) return;
        setError("other");
        setScannableLocations([]);
        setRequiresLocation(false);
        setManagerName(null);
        setScope(null);
        setSelectedLocation(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [businessId, userId, isOfflineSession]);

  const getPermissionStatus = useCallback(async (): Promise<PermissionStatus> => {
    if (gpsUnavailableOnWeb()) return "denied";
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      return status as PermissionStatus;
    } catch {
      return "denied";
    }
  }, []);

  const requestLocationAndCheck = useCallback(async () => {
    // Everything here is best-effort: any failure leaves scanning untouched.
    // The position never leaves the device — the nearest location is computed
    // here, on-device, against the locations the user can already scan at.
    if (gpsUnavailableOnWeb()) return;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return;

      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = pos.coords;

      // Nearest accessible location with coordinates (read from refs so this
      // callback stays stable and doesn't re-fire on every selection change).
      let nearest: ScannerLocation | null = null;
      let nearestDist = Infinity;
      for (const loc of scannableRef.current) {
        if (loc.latitude == null || loc.longitude == null) continue;
        const d = haversineMeters(latitude, longitude, loc.latitude, loc.longitude);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = loc;
        }
      }

      // Suggest a switch only when the nearest differs from the current pick.
      if (nearest && nearest.id !== selectedLocationRef.current?.id) {
        setProximitySuggestion({
          location: nearest,
          distanceMeters: Math.round(nearestDist),
        });
      }
    } catch {
      // GPS unavailable / timed out / denied mid-flow — silently ignore.
    }
  }, []);

  return (
    <LocationContext.Provider
      value={{
        scannableLocations,
        requiresLocation,
        managerName,
        scope,
        selectedLocation,
        loading,
        error,
        isStranded,
        selectLocation,
        proximitySuggestion,
        dismissSuggestion,
        getPermissionStatus,
        requestLocationAndCheck,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
}

export function useLocation() {
  const context = useContext(LocationContext);
  if (context === undefined) {
    throw new Error("useLocation must be used within a LocationProvider");
  }
  return context;
}
