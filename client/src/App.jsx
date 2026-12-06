import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  Image,
  ImageBackground,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as Location from "expo-location";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces/600SemiBold";
import { Fraunces_700Bold } from "@expo-google-fonts/fraunces/700Bold";
import { Fraunces_600SemiBold_Italic } from "@expo-google-fonts/fraunces/600SemiBold_Italic";
import axios from "axios";
import { mapsAvailable, MapView, Marker, Circle, Callout, PROVIDER_GOOGLE } from "./components/maps/MapKit";
import logoImage from "../assets/icon.png";
// Vraies photos sous licence libre (Wikimedia Commons), aucune image générée :
// - hero-paris / paris-seine : « Pont des Invalides and the Eiffel Tower », Pierre Blaché, CC0
// - produce : « Fresh Vegetable Produce », Sven Scheuermeier, CC0
// - crate : « Crate of fruit and vegetables », domaine public
import photoParis from "../assets/photos/hero-paris.jpg";
import photoSeine from "../assets/photos/paris-seine.jpg";
import photoProduce from "../assets/photos/produce.jpg";
import photoCrate from "../assets/photos/crate.jpg";

// Vert forêt profond + accent orange, sur fond crème.
const colors = {
  primary: "#1E5B3E",
  primaryDark: "#15402B",
  mintSoft: "#E4EEE6",
  mintSurface: "#C8DCCD",
  background: "#F4F1EA",
  paper: "#F4F1EA",
  sand: "#EAE5DA",
  cardBg: "#FFFFFF",
  clay: "#E07A2F",
  claySoft: "#FBEBDD",
  sun: "#F2B04A",
  sunSoft: "#FCF1DA",
  success: "#2E8B57",
  alert: "#D98A1C",
  info: "#2F6DA8",
  danger: "#D23C2F",
  textPrimary: "#1A2B22",
  textSecondary: "#56625B",
  textMuted: "#8F988F",
  border: "#E4DED2",
  borderLight: "#EDE8DE"
};

// Titres en Fraunces (serif chaleureuse), texte courant en police système.
const fonts = {
  display: "Fraunces_700Bold",
  displaySemi: "Fraunces_600SemiBold",
  displayItalic: "Fraunces_600SemiBold_Italic"
};

const PARIS_REGION = { latitude: 48.8566, longitude: 2.3522, latitudeDelta: 0.08, longitudeDelta: 0.08 };
const urgencyColors = { red: "#D23C2F", yellow: "#D98A1C", green: "#1E5B3E" };
const urgencyLabels = { red: "Critique", yellow: "Important", green: "Stable" };

// "12 Rue X, 75010 Paris" à partir d'un résultat expo-location.
function formatGeocodedAddress(place) {
  if (!place) return "";
  const street = [place.streetNumber, place.street].filter(Boolean).join(" ");
  const city = [place.postalCode, place.city || place.subregion].filter(Boolean).join(" ");
  return [street || place.name, city].filter(Boolean).join(", ");
}

// Sur Android, expo-location refuse de convertir adresse <-> position sans la permission
// de localisation. On la demande une seule fois par session ; si elle est refusée,
// la carte reste utilisable, seule l'adresse automatique est perdue.
let geocodePermissionAsked = false;
async function ensureGeocodePermission() {
  if (Platform.OS === "web") return false;
  try {
    const current = await Location.getForegroundPermissionsAsync();
    if (current.status === "granted") return true;
    if (geocodePermissionAsked || !current.canAskAgain) return false;
    geocodePermissionAsked = true;
    const asked = await Location.requestForegroundPermissionsAsync();
    return asked.status === "granted";
  } catch {
    return false;
  }
}

async function reverseGeocode(latitude, longitude) {
  if (!(await ensureGeocodePermission())) return "";
  try {
    const [place] = await Location.reverseGeocodeAsync({ latitude, longitude });
    return formatGeocodedAddress(place) || place?.formattedAddress || "";
  } catch {
    return "";
  }
}

// Adresse saisie -> [longitude, latitude], ou null si introuvable / non disponible.
async function geocodeAddress(text) {
  const query = (text || "").trim();
  if (!query || !(await ensureGeocodePermission())) return null;
  try {
    const [hit] = await Location.geocodeAsync(query);
    return hit ? [hit.longitude, hit.latitude] : null;
  } catch {
    return null;
  }
}

const API_URL =
  process.env.EXPO_PUBLIC_API_URL || "https://stage-cqe9.onrender.com/api";
// L'hébergement peut mettre jusqu'à une minute à se réveiller après une période d'inactivité.
const api = axios.create({ baseURL: API_URL, timeout: 70000 });
// Réveille le serveur dès l'ouverture de l'app, pendant que l'utilisateur lit l'écran d'accueil.
const warmUpServer = () => api.get("/health", { timeout: 70000 }).catch(() => {});

// Session token: stored encrypted (Android Keystore / iOS Keychain) on mobile.
// The web build has no secure storage, so it falls back to AsyncStorage.
const TOKEN_KEY = "sos-link-token";
const tokenStore = {
  async get() {
    if (Platform.OS === "web") return AsyncStorage.getItem(TOKEN_KEY);
    const secure = await SecureStore.getItemAsync(TOKEN_KEY);
    if (secure) return secure;
    // One-time migration of a token saved in clear text by older app versions.
    const legacy = await AsyncStorage.getItem(TOKEN_KEY);
    if (legacy) {
      await SecureStore.setItemAsync(TOKEN_KEY, legacy);
      await AsyncStorage.removeItem(TOKEN_KEY);
    }
    return legacy;
  },
  async set(token) {
    if (Platform.OS === "web") return AsyncStorage.setItem(TOKEN_KEY, token);
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  },
  async clear() {
    await AsyncStorage.removeItem(TOKEN_KEY);
    if (Platform.OS !== "web") await SecureStore.deleteItemAsync(TOKEN_KEY);
  }
};

api.interceptors.request.use(async (config) => {
  const token = await tokenStore.get();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

const needs = ["food", "shelter", "health", "clothes", "hygiene", "psychological", "other"];
const labels = {
  food: "Alimentation",
  shelter: "Hébergement",
  health: "Soins médicaux",
  clothes: "Vêtements",
  hygiene: "Hygiène",
  psychological: "Soutien psychologique",
  other: "Autre"
};
const needIcons = {
  food: "restaurant",
  shelter: "home",
  health: "medkit",
  clothes: "shirt",
  hygiene: "water",
  psychological: "heart",
  other: "add-circle"
};
const statusLabels = {
  new: "Nouveau",
  in_progress: "En cours",
  resolved: "Résolu",
  removed: "Retiré",
  declared: "En attente",
  assigned: "Assigné",
  collected: "Collecté",
  cancelled: "Annulé"
};
const services = needs.slice(0, -1);
const initialCoords = [2.3522, 48.8566];

function errorMessage(error) {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.code === "ECONNABORTED") return "Le serveur met du temps à répondre. Réessayez dans quelques secondes.";
  if (!error.response) return "Pas de connexion internet. Vérifiez votre réseau puis réessayez.";
  return "Une erreur est survenue. Réessayez dans un instant.";
}
function formatDate(value) {
  return value ? new Date(value).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
}

/* ─────────────────────────────────────────────────────────────
   Composants de base
───────────────────────────────────────────────────────────── */

function BrandLogo({ size = "default" }) {
  const isLarge = size === "large";
  return (
    <View style={styles.brandContainer}>
      <View style={[styles.brandLogoBox, isLarge && { width: 56, height: 56, borderRadius: 18 }]}>
        <Image
          source={logoImage}
          style={[styles.brandLogoImage, isLarge && { width: 50, height: 50 }]}
          resizeMode="contain"
        />
      </View>
      <Text style={[styles.brandText, isLarge && { fontSize: 26 }]}>
        Solid<Text style={{ color: colors.clay }}>'</Text>Aid
      </Text>
    </View>
  );
}

function PrimaryButton({ title, onPress, variant = "primary", disabled = false, icon, arrow = false, style }) {
  const isSecondary = variant === "secondary";
  const isWhite = variant === "white";
  const isDanger = variant === "danger";
  const isClay = variant === "clay";
  const tint = isWhite ? colors.primaryDark : "#FFFFFF";

  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        isSecondary && styles.buttonSecondary,
        isWhite && styles.buttonWhite,
        isDanger && styles.buttonDanger,
        isClay && styles.buttonClay,
        pressed && !disabled && { transform: [{ translateY: 1 }], opacity: 0.92 },
        disabled && { opacity: 0.55 },
        style
      ]}
    >
      <View style={styles.buttonContent}>
        {icon ? <Ionicons name={icon} size={18} color={tint} /> : null}
        <Text style={[styles.primaryButtonText, isWhite && styles.buttonTextSecondary]}>{title}</Text>
        {arrow ? <Ionicons name="arrow-forward" size={17} color={tint} /> : null}
      </View>
    </Pressable>
  );
}

function useKeyboard() {
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [isKeyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
      setKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
      setKeyboardVisible(false);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  return { keyboardHeight, isKeyboardVisible };
}

function InputField({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  multiline,
  keyboardType = "default",
  icon,
  onFocus,
  onBlur,
  returnKeyType,
  onSubmitEditing,
  inputRef
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const isSecure = secureTextEntry && !showPassword;

  return (
    <View style={styles.inputGroup}>
      {label && <Text style={styles.inputLabel}>{label}</Text>}
      <View
        style={[
          styles.inputWrapper,
          multiline && { minHeight: 96, alignItems: "flex-start", paddingTop: 12 },
          isFocused && { borderColor: colors.primary, borderWidth: 1.5, backgroundColor: "#FFFFFF" }
        ]}
      >
        {icon && (
          <Ionicons
            name={icon}
            size={20}
            color={isFocused ? colors.primary : colors.textMuted}
            style={styles.inputIcon}
          />
        )}
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          secureTextEntry={isSecure}
          multiline={multiline}
          keyboardType={keyboardType}
          autoCapitalize={keyboardType === "email-address" || secureTextEntry ? "none" : "sentences"}
          autoCorrect={keyboardType !== "email-address" && !secureTextEntry}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          onFocus={(e) => {
            setIsFocused(true);
            if (onFocus) onFocus(e);
          }}
          onBlur={(e) => {
            setIsFocused(false);
            if (onBlur) onBlur(e);
          }}
          style={[styles.inputField, multiline && { textAlignVertical: "top" }]}
        />
        {secureTextEntry && (
          <Pressable onPress={() => setShowPassword(!showPassword)} style={styles.eyeIcon} hitSlop={8}>
            <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={20} color={colors.textMuted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

function StatCard({ title, value, icon, subtitle, color = colors.primary }) {
  return (
    <View style={styles.kpiCard}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={[styles.kpiIconBox, { backgroundColor: `${color}18` }]}>
          <Ionicons name={icon} size={20} color={color} />
        </View>
        <Text style={[styles.kpiValue, { color }]}>{value}</Text>
      </View>
      <View style={{ marginTop: 8 }}>
        <Text style={styles.kpiTitle} numberOfLines={2}>{title}</Text>
        {subtitle ? (
          <Text style={styles.kpiSubtitle} numberOfLines={1}>{subtitle}</Text>
        ) : null}
      </View>
    </View>
  );
}

function ImageLightboxModal({ visible, image, close }) {
  if (!image) return null;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.lightboxOverlay}>
        <SafeAreaView style={styles.lightboxHeader}>
          <Pressable onPress={close} style={styles.lightboxCloseBtn}>
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </Pressable>
          <Text style={styles.lightboxTitle} numberOfLines={1}>
            {image.title || "Photo"}
          </Text>
          <View style={{ width: 40 }} />
        </SafeAreaView>
        <Pressable onPress={close} style={styles.lightboxBody}>
          <Image source={{ uri: image.url }} style={styles.lightboxImage} />
        </Pressable>
      </View>
    </Modal>
  );
}

/* ─────────────────────────────────────────────────────────────
   Cartes : Leaflet sur le web, Google Maps sur mobile
───────────────────────────────────────────────────────────── */

function ReportsMap({ reports = [], height = 340, isFull = false, onSelectReport }) {
  const isFullMap = height === "100%" || isFull;

  if (Platform.OS === "web") {
    const validReports = reports.filter(
      (r) => r.location?.coordinates && r.location.coordinates.length === 2
    );

    const markersData = validReports.map((r) => ({
      id: r._id,
      lng: r.location.coordinates[0],
      lat: r.location.coordinates[1],
      type: r.type,
      urgency: r.urgency || "yellow",
      status: r.status,
      address: r.addressHint || "Localisation GPS",
      imageUrl: typeof r.imageUrl === "string" && /^(https:\/\/|data:image\/(png|jpe?g|webp);base64,)/i.test(r.imageUrl) ? r.imageUrl : null,
      comment: (r.comment || "").replace(/\n/g, " "),
      needs: (r.needs || []).map((n) => labels[n] || n).join(", ")
    }));

    const leafletHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; }
    body, html { margin: 0; padding: 0; height: 100%; width: 100%; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    #map { height: 100%; width: 100%; position: absolute; top: 0; bottom: 0; left: 0; right: 0; }
    .custom-pin {
      width: 36px; height: 36px; border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg); display: flex; align-items: center; justify-content: center;
      border: 2px solid white; box-shadow: 0 4px 12px rgba(0,0,0,0.3);
      cursor: pointer; transition: transform 0.15s ease;
    }
    .custom-pin:hover { transform: rotate(-45deg) scale(1.15); }
    .custom-pin span { width: 10px; height: 10px; border-radius: 50%; background: white; }
    .leaflet-popup-content-wrapper { border-radius: 16px; box-shadow: 0 10px 25px rgba(0,0,0,0.18); padding: 4px; }
    .leaflet-popup-content { margin: 12px 14px; font-size: 13px; line-height: 1.4; color: #1e293b; }
    .popup-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
    .popup-title { font-weight: 700; font-size: 14px; color: #0B3B2E; }
    .popup-badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 800; color: white; text-transform: uppercase; }
    .popup-meta { color: #64748b; font-size: 12px; margin: 4px 0; }
    .popup-needs { margin-top: 6px; padding: 4px 8px; background: #e4f1ea; border-radius: 8px; color: #0f7d63; font-weight: 700; font-size: 11px; }
    .popup-btn { display: inline-block; margin-top: 10px; background: #0f7d63; color: white; text-decoration: none; padding: 7px 12px; border-radius: 9px; font-size: 12px; font-weight: 700; text-align: center; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const reports = ${JSON.stringify(markersData).replace(/</g, "\\u003c")};
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const center = reports.length > 0 ? [reports[0].lat, reports[0].lng] : [48.8700, 2.3600];
    const map = L.map('map', { zoomControl: true }).setView(center, reports.length > 0 ? 14 : 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    }).addTo(map);

    const colors = { red: '#C63D2F', yellow: '#DB9417', green: '#0F7D63' };
    const bounds = [];

    reports.forEach(r => {
      const bg = colors[r.urgency] || colors.yellow;
      const icon = L.divIcon({
        className: '',
        html: '<div class="custom-pin" style="background:' + bg + ';"><span></span></div>',
        iconSize: [36, 36],
        iconAnchor: [18, 36],
        popupAnchor: [0, -36]
      });
      const marker = L.marker([r.lat, r.lng], { icon }).addTo(map);
      bounds.push([r.lat, r.lng]);
      const statusLabel = r.status === 'resolved' ? 'Résolu' : r.status === 'in_progress' ? 'En cours' : 'Nouveau';
      const gmapsUrl = 'https://www.google.com/maps/dir/?api=1&destination=' + Number(r.lat) + ',' + Number(r.lng);
      marker.bindPopup(
        '<div class="popup-header">' +
          '<span class="popup-title">' + (r.type === 'group' ? 'Groupe' : 'Personne seule') + '</span>' +
          '<span class="popup-badge" style="background:' + bg + ';">' + (r.urgency === 'red' ? 'Critique' : r.urgency === 'yellow' ? 'Important' : 'Stable') + '</span>' +
        '</div>' +
        (r.imageUrl ? '<div style="margin:8px 0;border-radius:10px;overflow:hidden;height:120px;"><img src="' + esc(r.imageUrl) + '" style="width:100%;height:100%;object-fit:cover;" /></div>' : '') +
        '<div class="popup-meta">' + esc(r.address) + '</div>' +
        '<div class="popup-meta">Statut : <b>' + statusLabel + '</b></div>' +
        (r.comment ? '<div style="margin:4px 0;color:#334155;font-style:italic;">« ' + esc(r.comment) + ' »</div>' : '') +
        (r.needs ? '<div class="popup-needs">Besoins : ' + esc(r.needs) + '</div>' : '') +
        '<a href="' + gmapsUrl + '" target="_blank" rel="noopener noreferrer" class="popup-btn">Itinéraire</a>'
      );
    });

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [40, 40] });
    }
    setTimeout(function() {
      map.invalidateSize();
    }, 250);
    window.addEventListener('resize', function() {
      map.invalidateSize();
    });
  </script>
</body>
</html>`;

    return (
      <View
        style={[
          styles.mapContainer,
          isFullMap
            ? { flex: 1, width: "100%", height: "100%", minHeight: "100%", borderRadius: 0, borderWidth: 0 }
            : { height, width: "100%" }
        ]}
      >
        <iframe
          srcDoc={leafletHtml}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          style={{ width: "100%", height: "100%", minHeight: "100%", border: "none", display: "block" }}
          title="Carte interactive Solid'Aid"
        />
      </View>
    );
  }

  return (
    <NativeReportsMap
      reports={reports}
      style={isFullMap ? { flex: 1, width: "100%", borderRadius: 0, borderWidth: 0 } : { height, width: "100%" }}
      onSelectReport={onSelectReport}
    />
  );
}

function openDirections(lat, lng) {
  const url = Platform.select({
    android: `google.navigation:q=${lat},${lng}`,
    ios: `https://maps.apple.com/?daddr=${lat},${lng}`,
    default: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
  });
  Linking.openURL(url).catch(() =>
    Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`)
  );
}

// Carte des signalements : Google Maps sur Android, Plans (Apple) sur iPhone.
function NativeReportsMap({ reports, style, onSelectReport }) {
  const mapRef = useRef(null);
  const points = reports.filter((r) => r.location?.coordinates?.length === 2);
  const pointsKey = points.map((r) => r._id).join(",");

  const fitAll = useCallback(() => {
    if (!mapRef.current || points.length === 0) return;
    if (points.length === 1) {
      const [lng, lat] = points[0].location.coordinates;
      mapRef.current.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: 0.02, longitudeDelta: 0.02 }, 400);
      return;
    }
    mapRef.current.fitToCoordinates(
      points.map((r) => ({ latitude: r.location.coordinates[1], longitude: r.location.coordinates[0] })),
      { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true }
    );
  }, [pointsKey]);

  useEffect(() => {
    const t = setTimeout(fitAll, 300);
    return () => clearTimeout(t);
  }, [fitAll]);

  if (!mapsAvailable) return null;

  return (
    <View style={[styles.mapContainer, style]}>
      <MapView
        ref={mapRef}
        provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
        style={StyleSheet.absoluteFill}
        initialRegion={PARIS_REGION}
        showsUserLocation
        showsMyLocationButton={false}
        toolbarEnabled={false}
        onMapReady={fitAll}
      >
        {points.map((r) => {
          const [lng, lat] = r.location.coordinates;
          const tint = urgencyColors[r.urgency] || urgencyColors.yellow;
          return (
            <Marker
              key={r._id}
              coordinate={{ latitude: lat, longitude: lng }}
              pinColor={tint}
              onPress={() => onSelectReport?.(r)}
            >
              {/* Avec une fiche de sélection (écran Carte), pas de bulle : la fiche suffit. */}
              {onSelectReport ? null : (
              <Callout tooltip={false} onPress={() => openDirections(lat, lng)}>
                <View style={styles.calloutBox}>
                  <Text style={styles.calloutTitle}>
                    {r.type === "group" ? "Groupe" : "Personne seule"}
                    <Text style={{ color: tint }}>  ·  {urgencyLabels[r.urgency] || "Important"}</Text>
                  </Text>
                  <Text style={styles.calloutText} numberOfLines={2}>{r.addressHint || "Position GPS"}</Text>
                  {r.needs?.length ? (
                    <Text style={styles.calloutText} numberOfLines={1}>
                      {r.needs.map((n) => labels[n] || n).join(", ")}
                    </Text>
                  ) : null}
                  <Text style={styles.calloutLink}>Toucher pour l'itinéraire</Text>
                </View>
              </Callout>
              )}
            </Marker>
          );
        })}
      </MapView>

      {points.length === 0 ? (
        <View style={styles.mapEmptyBadge} pointerEvents="none">
          <Text style={styles.mapEmptyText}>Aucun signalement géolocalisé pour l'instant</Text>
        </View>
      ) : (
        <Pressable onPress={fitAll} style={styles.mapFab} hitSlop={6}>
          <Ionicons name="scan-outline" size={20} color={colors.primaryDark} />
        </Pressable>
      )}
    </View>
  );
}

// Sélecteur de position : on touche la carte ou on déplace l'épingle.
function LocationPicker({ coords, onChange, radiusKm, height = 220, hint }) {
  const mapRef = useRef(null);
  const lastPicked = useRef("");
  const [locating, setLocating] = useState(false);
  const [lng, lat] = coords || initialCoords;
  const delta = radiusKm ? Math.max(0.02, radiusKm / 40) : 0.012;

  // Position changée depuis l'extérieur (adresse saisie, profil rouvert) : on recadre la carte dessus.
  useEffect(() => {
    if (lastPicked.current === `${lng},${lat}`) return;
    mapRef.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: delta, longitudeDelta: delta }, 350);
  }, [lat, lng]);

  const moveTo = async (latitude, longitude, animate = true) => {
    lastPicked.current = `${longitude},${latitude}`;
    if (animate) {
      mapRef.current?.animateToRegion({ latitude, longitude, latitudeDelta: delta, longitudeDelta: delta }, 350);
    }
    // L'épingle bouge tout de suite, l'adresse suit quand le géocodage répond.
    onChange({ coordinates: [longitude, latitude], address: "" });
    const address = await reverseGeocode(latitude, longitude);
    if (address) onChange({ coordinates: [longitude, latitude], address });
  };

  const useMyPosition = async () => {
    setLocating(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        Alert.alert("Position non autorisée", "Touchez la carte pour placer le point, ou saisissez l'adresse à la main.");
        return;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await moveTo(loc.coords.latitude, loc.coords.longitude);
    } catch {
      Alert.alert("GPS indisponible", "Impossible de récupérer votre position. Touchez la carte pour placer le point.");
    } finally {
      setLocating(false);
    }
  };

  if (!mapsAvailable) {
    return (
      <Pressable onPress={useMyPosition} style={styles.gpsSelectButton}>
        <View style={styles.gpsIconCircle}>
          <Ionicons name="locate" size={18} color="#FFFFFF" />
        </View>
        <Text style={styles.gpsSelectText}>{locating ? "Recherche de la position…" : "Utiliser ma position actuelle"}</Text>
      </Pressable>
    );
  }

  return (
    <View style={{ gap: 8 }}>
      <View style={[styles.mapContainer, { height }]}>
        <MapView
          ref={mapRef}
          provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
          style={StyleSheet.absoluteFill}
          initialRegion={{ latitude: lat, longitude: lng, latitudeDelta: 0.04, longitudeDelta: 0.04 }}
          onPress={(e) => moveTo(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude, false)}
          showsUserLocation
          showsMyLocationButton={false}
          toolbarEnabled={false}
        >
          <Marker
            coordinate={{ latitude: lat, longitude: lng }}
            draggable
            pinColor={colors.clay}
            onDragEnd={(e) => moveTo(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude, false)}
          />
          {radiusKm ? (
            <Circle
              center={{ latitude: lat, longitude: lng }}
              radius={radiusKm * 1000}
              strokeColor="rgba(15,125,99,0.7)"
              fillColor="rgba(15,125,99,0.12)"
              strokeWidth={2}
            />
          ) : null}
        </MapView>
        <Pressable onPress={useMyPosition} style={styles.mapLocateChip}>
          <Ionicons name={locating ? "hourglass-outline" : "locate"} size={16} color={colors.primaryDark} />
          <Text style={styles.mapLocateChipText}>{locating ? "Recherche…" : "Ma position"}</Text>
        </Pressable>
      </View>
      <Text style={styles.mapHint}>{hint || "Touchez la carte ou faites glisser l'épingle pour ajuster."}</Text>
    </View>
  );
}

/* ─────────────────────────────────────────────────────────────
   APPLICATION PRINCIPALE & SESSIONS
───────────────────────────────────────────────────────────── */

export default function App() {
  const { width } = useWindowDimensions();
  const isLargeScreen = width > 720;
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_600SemiBold,
    Fraunces_700Bold,
    Fraunces_600SemiBold_Italic
  });

  useEffect(() => {
    (async () => {
      warmUpServer();
      const token = await tokenStore.get().catch(() => null);
      const rawUser = await AsyncStorage.getItem("sos-link-user");
      let cachedUser = null;
      try {
        cachedUser = rawUser ? JSON.parse(rawUser) : null;
      } catch {}

      if (!token || !cachedUser) {
        setReady(true);
        return;
      }
      // Session mémorisée affichée tout de suite ; le serveur la confirme en arrière-plan.
      setSession({ token, user: cachedUser });
      setReady(true);
      try {
        const { data } = await api.get("/auth/me");
        setSession({ token, user: data.user });
        await AsyncStorage.setItem("sos-link-user", JSON.stringify(data.user));
      } catch (e) {
        const status = e.response?.status;
        if (status === 401 || status === 403) {
          await tokenStore.clear().catch(() => {});
          await AsyncStorage.removeItem("sos-link-user");
          setSession(null);
          if (status === 403) Alert.alert("Accès impossible", errorMessage(e));
        }
      }
    })();
  }, []);

  const login = async (data) => {
    await tokenStore.set(data.token);
    await AsyncStorage.setItem("sos-link-user", JSON.stringify(data.user));
    setSession(data);
  };

  const updateUser = async (updatedUser) => {
    await AsyncStorage.setItem("sos-link-user", JSON.stringify(updatedUser));
    setSession((s) => ({ ...s, user: updatedUser }));
  };

  const logout = async () => {
    await tokenStore.clear().catch(() => {});
    await AsyncStorage.removeItem("sos-link-user");
    setSession(null);
  };

  if (!ready || (!fontsLoaded && !fontError)) {
    return (
      <SafeAreaView style={styles.loadingScreen}>
        <Image source={logoImage} style={{ width: 72, height: 72 }} resizeMode="contain" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.appContainer}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <View style={[styles.mainShell, isLargeScreen && styles.mainShellLarge]}>
        {session ? (
          <PrivateApp session={session} logout={logout} updateUser={updateUser} />
        ) : (
          <PublicApp login={login} />
        )}
      </View>
    </SafeAreaView>
  );
}

/* ─────────────────────────────────────────────────────────────
   ESPACE PUBLIC (ACCUEIL & AUTH)
───────────────────────────────────────────────────────────── */

function PublicApp({ login }) {
  const [screen, setScreen] = useState("landing");
  const [authIntent, setAuthIntent] = useState({ mode: "login", role: "citizen" });
  const [quickReportOpen, setQuickReportOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  useEffect(() => {
    const handleBack = () => {
      if (privacyOpen || termsOpen) {
        setPrivacyOpen(false);
        setTermsOpen(false);
        return true;
      }
      if (quickReportOpen) {
        setQuickReportOpen(false);
        return true;
      }
      if (screen === "auth") {
        setScreen("landing");
        return true;
      }
      return false;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [screen, quickReportOpen, privacyOpen, termsOpen]);

  const goAuth = (mode = "login", role = "citizen") => {
    setAuthIntent({ mode, role });
    setScreen("auth");
  };

  return (
    <View style={styles.flex}>
      {screen === "auth" ? (
        <AuthScreen
          key={`${authIntent.mode}-${authIntent.role}`}
          login={login}
          back={() => setScreen("landing")}
          initialMode={authIntent.mode}
          initialRole={authIntent.role}
        />
      ) : (
        <LandingScreen
          goAuth={goAuth}
          openQuickReport={() => setQuickReportOpen(true)}
          openPrivacy={() => setPrivacyOpen(true)}
          openTerms={() => setTermsOpen(true)}
        />
      )}
      <QuickReportModal visible={quickReportOpen} close={() => setQuickReportOpen(false)} />
      <PrivacyModal visible={privacyOpen} close={() => setPrivacyOpen(false)} />
      <TermsModal visible={termsOpen} close={() => setTermsOpen(false)} />
    </View>
  );
}

function LandingScreen({ goAuth, openQuickReport, openPrivacy, openTerms }) {
  const { height } = useWindowDimensions();
  const heroHeight = Math.max(280, Math.round(height * 0.42));

  const tiles = [
    { icon: "megaphone-outline", label: "Signaler", onPress: openQuickReport },
    { icon: "restaurant-outline", label: "Donner", onPress: () => goAuth("register", "restaurant") },
    { icon: "people-outline", label: "S'associer", onPress: () => goAuth("register", "association") }
  ];

  return (
    <ScrollView
      style={{ backgroundColor: colors.primaryDark }}
      contentContainerStyle={{ flexGrow: 1 }}
      showsVerticalScrollIndicator={false}
      bounces={false}
    >
      <ImageBackground source={photoParis} style={{ height: heroHeight, width: "100%" }} resizeMode="cover">
        <View style={styles.heroTopBar}>
          <View style={styles.brandPill}>
            <Image source={logoImage} style={{ width: 26, height: 26 }} resizeMode="contain" />
            <Text style={styles.brandPillText}>Solid'Aid</Text>
          </View>
          <Pressable onPress={() => goAuth("login")} style={styles.loginPill} hitSlop={8}>
            <Text style={styles.loginPillText}>Se connecter</Text>
          </Pressable>
        </View>
      </ImageBackground>

      <View style={styles.heroSheet}>
        <View style={styles.heroSheetGlow} />
        <View>
          <Text style={styles.heroTitle}>Solidarité{"\n"}en action</Text>
          <View style={styles.heroSwoosh} />
          <View style={styles.heroSparks} pointerEvents="none">
            <View style={[styles.heroSpark, { transform: [{ rotate: "-35deg" }], top: 0 }]} />
            <View style={[styles.heroSpark, { transform: [{ rotate: "0deg" }], top: 14, left: 6 }]} />
            <View style={[styles.heroSpark, { transform: [{ rotate: "35deg" }], top: 28 }]} />
          </View>
        </View>

        <Text style={styles.heroText}>
          Signalez une situation, partagez des invendus alimentaires et connectez l'aide à ceux qui en ont besoin en Île-de-France.
        </Text>

        <View style={styles.heroTiles}>
          {tiles.map((t) => (
            <Pressable
              key={t.label}
              onPress={t.onPress}
              style={({ pressed }) => [styles.heroTile, pressed && { backgroundColor: "rgba(255,255,255,0.16)" }]}
            >
              <Ionicons name={t.icon} size={28} color="#FFFFFF" />
              <Text style={styles.heroTileText}>{t.label}</Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          onPress={() => goAuth("register", "citizen")}
          style={({ pressed }) => [styles.startBtn, pressed && { opacity: 0.9 }]}
        >
          <Text style={styles.startBtnText}>Commencer</Text>
          <Ionicons name="arrow-forward" size={22} color={colors.primaryDark} style={styles.startBtnArrow} />
        </Pressable>

        <Text style={styles.heroLoginLine}>
          Vous avez déjà un compte ?{"  "}
          <Text style={styles.heroLoginLink} onPress={() => goAuth("login")}>Se connecter</Text>
        </Text>

        <View style={styles.heroSos}>
          <Text style={styles.heroSosTitle}>Danger immédiat ? Appelez directement</Text>
          <View style={styles.heroSosRow}>
            {[
              ["15", "SAMU"],
              ["115", "Samu social"],
              ["112", "Urgences"]
            ].map(([num, label]) => (
              <Pressable key={num} onPress={() => Linking.openURL(`tel:${num}`)} style={styles.heroSosBtn}>
                <Text style={styles.heroSosNum}>{num}</Text>
                <Text style={styles.heroSosLabel}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.heroFooter}>
          <View style={styles.footerLinks}>
            <Pressable onPress={openPrivacy} hitSlop={8}>
              <Text style={styles.heroFooterLink}>Confidentialité</Text>
            </Pressable>
            <Pressable onPress={openTerms} hitSlop={8}>
              <Text style={styles.heroFooterLink}>Conditions d'utilisation</Text>
            </Pressable>
            <Pressable onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`)} hitSlop={8}>
              <Text style={styles.heroFooterLink}>Contact</Text>
            </Pressable>
          </View>
          <Text style={styles.heroFooterMuted}>Solid'Aid · édité par DYNESIS TECH</Text>
        </View>
      </View>
    </ScrollView>
  );
}

/* ─────────────────────────────────────────────────────────────
   Signalement rapide (avec ou sans compte)
───────────────────────────────────────────────────────────── */

function QuickReportModal({ visible, close, user, onSent }) {
  const [step, setStep] = useState(1);
  const [termsOpen, setTermsOpen] = useState(false);
  const [category, setCategory] = useState("social");
  const [urgency, setUrgency] = useState("yellow");
  const [comment, setComment] = useState("");
  const [addressHint, setAddressHint] = useState("");
  const [imageData, setImageData] = useState("");
  const [coords, setCoords] = useState(initialCoords);
  const [busy, setBusy] = useState(false);
  const { keyboardHeight } = useKeyboard();
  const qrScrollRef = useRef(null);

  useEffect(() => {
    if (!visible) return;
    const handleBack = () => {
      if (step > 1) {
        setStep((s) => s - 1);
        return true;
      }
      close();
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [visible, step, close]);

  // `needs` doit rester dans la liste acceptée par le serveur (Report.needs).
  // "other" = besoin non précisé : toutes les associations du secteur sont prévenues.
  const categories = [
    { id: "social", label: "Problème social", icon: "warning", color: colors.alert, needs: ["shelter"] },
    { id: "food", label: "Faim / Alimentation", icon: "restaurant", color: colors.success, needs: ["food"] },
    { id: "shelter", label: "Hébergement", icon: "home", color: colors.info, needs: ["shelter"] },
    { id: "health", label: "Urgence médicale", icon: "medkit", color: colors.danger, needs: ["health"] },
    { id: "individual", label: "Personne seule", icon: "person", color: "#7A5BA8", needs: ["other"] },
    { id: "other", label: "Autre", icon: "ellipsis-horizontal", color: colors.textMuted, needs: ["other"] }
  ];

  const [pinned, setPinned] = useState(false);

  const onPickLocation = ({ coordinates, address }) => {
    setCoords(coordinates);
    setPinned(true);
    if (address) setAddressHint(address);
  };

  const takePhoto = async () => {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return Alert.alert("Caméra", "Autorisez la caméra pour prendre une photo.");
    const res = await ImagePicker.launchCameraAsync({ quality: 0.7, base64: true });
    if (!res.canceled && res.assets?.[0]?.base64) {
      setImageData(`data:image/jpeg;base64,${res.assets[0].base64}`);
    }
  };

  const pickImage = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.7,
      base64: true
    });
    if (!res.canceled && res.assets?.[0]?.base64) {
      setImageData(`data:image/jpeg;base64,${res.assets[0].base64}`);
    }
  };

  const handleSelectCategory = (id) => {
    setCategory(id);
    if (id === "health") {
      setUrgency("red");
      Alert.alert(
        "Urgence médicale",
        "En cas de détresse médicale ou d'urgence vitale, composez immédiatement le 15 (SAMU) ou le 18 (Pompiers).",
        [
          { text: "Appeler le 15 (SAMU)", onPress: () => Linking.openURL("tel:15") },
          { text: "Appeler le 18 (Pompiers)", onPress: () => Linking.openURL("tel:18") },
          { text: "Continuer le signalement", style: "cancel" }
        ]
      );
    }
  };

  const submit = async () => {
    setBusy(true);
    try {
      // Pas de point sur la carte : on retrouve la position à partir de l'adresse saisie.
      let finalCoords = coords;
      if (!pinned) {
        const found = await geocodeAddress(addressHint);
        if (found) {
          finalCoords = found;
        } else if (mapsAvailable) {
          // Sans position fiable, le signalement partirait au mauvais endroit : on s'arrête.
          setStep(2);
          Alert.alert("Adresse introuvable", "Touchez la carte à l'endroit exact pour que l'association sache où aller.");
          return;
        }
      }
      const body = {
        coordinates: finalCoords,
        addressHint: addressHint.trim() || undefined,
        comment: comment.trim() || undefined,
        imageUrl: imageData || undefined,
        urgency,
        needs: (categories.find((c) => c.id === category) || categories[0]).needs
      };
      // Citoyen ou admin connecté : signalement rattaché au compte (visible dans « Mes signalements »).
      // Visiteur, association ou commerce : signalement anonyme.
      const linkedToAccount = user && ["citizen", "admin"].includes(user.role);
      const { data } = linkedToAccount
        ? await api.post("/reports", { ...body, type: "individual" })
        : await api.post("/reports/quick", body);
      if (data?.assignedAssociations > 0) {
        Alert.alert("Merci, c'est envoyé", "Les associations du secteur ont reçu votre signalement.");
      } else {
        Alert.alert(
          "Signalement enregistré",
          "Aucune association ne couvre encore cet endroit. Votre signalement reste visible par l'équipe Solid'Aid."
        );
      }
      onSent?.();
      close();
      setStep(1);
      setComment("");
      setImageData("");
      setAddressHint("");
      setCoords(initialCoords);
      setPinned(false);
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide">
      <SafeAreaView style={styles.modalSafeArea}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {/* Modal Header */}
          <View style={styles.modalTopNav}>
            <Pressable onPress={close} style={styles.modalCloseBtn}>
              <Ionicons name="arrow-back" size={24} color={colors.primaryDark} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={styles.modalHeaderTitle}>Signalement rapide</Text>
              <Text style={styles.modalHeaderSubtitle}>Trois étapes, moins d'une minute.</Text>
            </View>
          </View>

          {/* Stepper (1 - 2 - 3) */}
          <View style={styles.stepperRow}>
            {[1, 2, 3].map((num) => (
              <React.Fragment key={num}>
                <View style={[styles.stepCircle, step >= num && styles.stepCircleActive]}>
                  <Text style={[styles.stepNumber, step >= num && styles.stepNumberActive]}>{num}</Text>
                </View>
                {num < 3 && <View style={[styles.stepLine, step > num && styles.stepLineActive]} />}
              </React.Fragment>
            ))}
          </View>

          <ScrollView
            ref={qrScrollRef}
            contentContainerStyle={[
              styles.modalScrollBody,
              { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 80 : 60 }
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
          {step === 1 && (
            <View style={{ gap: 16 }}>
              <Text style={styles.formSectionLabel}>Que se passe-t-il ?</Text>
              <View style={styles.categoryGrid}>
                {categories.map((c) => {
                  const isSelected = category === c.id;
                  return (
                    <Pressable
                      key={c.id}
                      onPress={() => handleSelectCategory(c.id)}
                      style={[
                        styles.categoryTile,
                        isSelected && { borderColor: c.color, backgroundColor: `${c.color}15`, borderWidth: 2 }
                      ]}
                    >
                      <View style={[styles.categoryIconCircle, { backgroundColor: `${c.color}25` }]}>
                        <Ionicons name={c.icon} size={22} color={c.color} />
                      </View>
                      <Text style={styles.categoryTileText}>{c.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.formSectionLabel}>C'est urgent ?</Text>
              <View style={styles.urgencyRow}>
                {[
                  { id: "green", label: "Stable", desc: "Pas de danger direct", color: colors.success },
                  { id: "yellow", label: "Important", desc: "Besoin d'aide rapide", color: colors.alert },
                  { id: "red", label: "Critique", desc: "Urgence médicale / 15", color: colors.danger }
                ].map((u) => (
                  <Pressable
                    key={u.id}
                    onPress={() => setUrgency(u.id)}
                    style={[
                      styles.urgencyOption,
                      urgency === u.id && { borderColor: u.color, backgroundColor: `${u.color}12`, borderWidth: 2 }
                    ]}
                  >
                    <Text style={[styles.urgencyOptionTitle, { color: u.color }]}>{u.label}</Text>
                    <Text style={styles.urgencyOptionDesc}>{u.desc}</Text>
                  </Pressable>
                ))}
              </View>

              {(category === "health" || urgency === "red") && (
                <View style={styles.emergencyCallBanner}>
                  <View style={styles.emergencyCallHeader}>
                    <Ionicons name="warning" size={20} color="#DC2626" />
                    <Text style={styles.emergencyCallTitle}>Urgence médicale vitale ?</Text>
                  </View>
                  <Text style={styles.emergencyCallText}>
                    En cas de malaise grave ou danger immédiat, contactez directement les secours d'urgence :
                  </Text>
                  <View style={styles.emergencyButtonsRow}>
                    <Pressable onPress={() => Linking.openURL("tel:15")} style={[styles.emergencyBtn, { backgroundColor: "#DC2626" }]}>
                      <Ionicons name="call" size={16} color="#FFFFFF" />
                      <Text style={styles.emergencyBtnText}>Appeler le 15 (SAMU)</Text>
                    </Pressable>
                    <Pressable onPress={() => Linking.openURL("tel:18")} style={[styles.emergencyBtn, { backgroundColor: "#B91C1C" }]}>
                      <Ionicons name="flame" size={16} color="#FFFFFF" />
                      <Text style={styles.emergencyBtnText}>Appeler le 18 (Pompiers)</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              <PrimaryButton title="Suivant" arrow onPress={() => setStep(2)} />
            </View>
          )}

          {step === 2 && (
            <View style={{ gap: 16 }}>
              <InputField
                label="Quelques mots (facultatif)"
                value={comment}
                onChangeText={setComment}
                placeholder="Ex. homme âgé, sans couverture, assis près de l'arrêt de bus"
                multiline
              />

              <View style={{ gap: 6 }}>
                <Text style={styles.inputLabel}>Où se trouve la personne ?</Text>
                <LocationPicker
                  coords={coords}
                  onChange={onPickLocation}
                  height={240}
                  hint={pinned ? "Point placé. Vous pouvez encore le déplacer." : "Touchez la carte à l'endroit exact, ou utilisez « Ma position »."}
                />
              </View>

              <InputField
                label="Adresse ou repère"
                value={addressHint}
                onChangeText={setAddressHint}
                placeholder="Ex. sortie du métro, devant la boulangerie"
                icon="navigate-outline"
              />

              <View style={{ flexDirection: "row", gap: 10 }}>
                <Pressable onPress={() => setStep(1)} style={styles.backStepButton}>
                  <Text style={styles.backStepButtonText}>Retour</Text>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    title="Suivant"
                    arrow
                    onPress={() => {
                      if (!pinned && !addressHint.trim()) {
                        Alert.alert("Il manque l'endroit", "Placez le point sur la carte ou indiquez une adresse, pour que l'association sache où aller.");
                        return;
                      }
                      setStep(3);
                    }}
                  />
                </View>
              </View>
            </View>
          )}

          {step === 3 && (
            <View style={{ gap: 16 }}>
              <Text style={styles.formSectionLabel}>Une photo ? (facultatif)</Text>
              <View style={styles.mediaButtonsRow}>
                <Pressable onPress={takePhoto} style={styles.mediaBtn}>
                  <Ionicons name="camera-outline" size={24} color={colors.primary} />
                  <Text style={styles.mediaBtnText}>Photo</Text>
                </Pressable>
                <Pressable onPress={pickImage} style={styles.mediaBtn}>
                  <Ionicons name="images-outline" size={24} color={colors.primary} />
                  <Text style={styles.mediaBtnText}>Galerie</Text>
                </Pressable>
              </View>

              {imageData ? (
                <View style={styles.imagePreviewWrap}>
                  <Image source={{ uri: imageData }} style={styles.imagePreview} />
                  <Pressable onPress={() => setImageData("")} style={styles.removeImageBadge}>
                    <Ionicons name="close" size={18} color="#FFFFFF" />
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.summaryNotice}>
                <Ionicons name="shield-checkmark" size={20} color={colors.primary} />
                <Text style={styles.summaryNoticeText}>
                  Seules les associations du secteur verront ce signalement. Évitez de photographier les visages.
                </Text>
              </View>

              <Text style={styles.legalSmallText}>
                En envoyant, vous acceptez les{" "}
                <Text style={styles.legalInlineLink} onPress={() => setTermsOpen(true)}>conditions d'utilisation</Text>
                {" "}: pas d'insultes, pas de fausses alertes, pas de photos humiliantes.
              </Text>

              <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <Pressable onPress={() => setStep(2)} style={styles.backStepButton}>
                  <Text style={styles.backStepButtonText}>Retour</Text>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    title={busy ? "Envoi en cours…" : "Envoyer le signalement"}
                    disabled={busy}
                    onPress={submit}
                  />
                </View>
              </View>
            </View>
          )}
        </ScrollView>
        </KeyboardAvoidingView>
        <TermsModal visible={termsOpen} close={() => setTermsOpen(false)} />
      </SafeAreaView>
    </Modal>
  );
}

/* ─────────────────────────────────────────────────────────────
   Connexion & inscription
───────────────────────────────────────────────────────────── */

function AuthScreen({ login, back, initialMode = "login", initialRole = "citizen" }) {
  const [mode, setMode] = useState(initialMode);
  const [role, setRole] = useState(initialRole);
  const [busy, setBusy] = useState(false);
  const [coords, setCoords] = useState(initialCoords);
  const [pinned, setPinned] = useState(false);
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    password: "",
    organizationName: "",
    sirenSiret: "",
    address: "",
    phone: "",
    radiusKm: "5"
  });
  const [selectedServices, setSelectedServices] = useState(["food", "shelter"]);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  const { keyboardHeight, isKeyboardVisible } = useKeyboard();
  const scrollRef = useRef(null);
  const fieldY = useRef({});

  const registerLayout = (key) => (e) => {
    fieldY.current[key] = e.nativeEvent.layout.y;
  };

  const scrollToField = (key) => {
    const y = fieldY.current[key];
    if (typeof y === "number" && scrollRef.current) {
      setTimeout(() => {
        scrollRef.current?.scrollTo({
          y: Math.max(0, y - 50),
          animated: true
        });
      }, 100);
    }
  };

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const isOrg = mode === "register" && role !== "citizen";

  const onPickLocation = ({ coordinates, address }) => {
    setCoords(coordinates);
    setPinned(true);
    if (address) setForm((f) => ({ ...f, address }));
  };

  // Adresse tapée à la main -> on place l'épingle dessus.
  const placeAddressOnMap = async () => {
    if (!form.address.trim()) {
      Alert.alert("Adresse vide", "Saisissez d'abord l'adresse du local.");
      return null;
    }
    const found = await geocodeAddress(form.address);
    if (!found) {
      Alert.alert(
        "Adresse introuvable",
        Platform.OS === "web"
          ? "Sur la version web, utilisez « Utiliser ma position » depuis votre local."
          : "Vérifiez l'adresse, ou touchez directement la carte à l'emplacement du local."
      );
      return null;
    }
    setCoords(found);
    setPinned(true);
    return found;
  };

  const submit = async () => {
    Keyboard.dismiss();
    if (!form.email || !form.password) {
      return Alert.alert("Champs requis", "Saisissez votre e-mail et votre mot de passe.");
    }
    if (mode === "register" && (!form.firstName?.trim() || !form.lastName?.trim())) {
      return Alert.alert("Prénom et nom requis", "Indiquez votre prénom et votre nom pour créer le compte.");
    }
    let center = coords;
    if (isOrg && !pinned) {
      if (!form.address.trim()) {
        return Alert.alert("Où êtes-vous situés ?", "Placez votre local sur la carte pour que les signalements et les dons proches vous arrivent.");
      }
      const found = await placeAddressOnMap();
      if (!found) return;
      center = found;
    }
    setBusy(true);
    try {
      let payload = { email: form.email, password: form.password };
      if (mode === "register") {
        payload = {
          ...payload,
          role,
          consentRgpd: true,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          organizationName: form.organizationName || undefined,
          sirenSiret: form.sirenSiret || undefined,
          address: form.address || undefined,
          phone: form.phone || undefined,
          services: role === "association" ? selectedServices : undefined,
          interventionZone:
            role === "association"
              ? { center: { coordinates: center }, radiusKm: Number(form.radiusKm || 5) }
              : role === "restaurant"
              ? { center: { coordinates: center }, radiusKm: 0 }
              : undefined
        };
      }
      const { data } = await api.post(`/auth/${mode === "login" ? "login" : "register"}`, payload);
      await login(data);
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 10 : 0}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.scrollPage,
          {
            paddingBottom: keyboardHeight > 0
              ? keyboardHeight + 80
              : Platform.select({ android: 110, ios: 100, default: 60 })
          }
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      >
        <Pressable onPress={back} style={styles.backArrowBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.primaryDark} />
        </Pressable>

        <View style={{ alignItems: "center", marginVertical: 12 }}>
          <BrandLogo size="large" />
        </View>

        <Text style={styles.authTitle}>{mode === "login" ? "Content de vous revoir" : "On fait connaissance ?"}</Text>
        <Text style={styles.authSubtitle}>
          {mode === "login"
            ? "Connectez-vous pour suivre vos signalements et votre secteur."
            : "Deux minutes suffisent. Les associations et commerces sont vérifiés avant activation."}
        </Text>

        {/* Tabs Connexion / Inscription */}
        <View style={styles.authTabs}>
          <Pressable
            onPress={() => setMode("login")}
            style={[styles.authTabItem, mode === "login" && styles.authTabItemActive]}
          >
            <Text style={[styles.authTabText, mode === "login" && styles.authTabTextActive]}>Connexion</Text>
          </Pressable>
          <Pressable
            onPress={() => setMode("register")}
            style={[styles.authTabItem, mode === "register" && styles.authTabItemActive]}
          >
            <Text style={[styles.authTabText, mode === "register" && styles.authTabTextActive]}>Inscription</Text>
          </Pressable>
        </View>

        {mode === "register" && (
          <View style={{ marginBottom: 12 }}>
            <Text style={styles.inputLabel}>Type de compte</Text>
            <View style={styles.rolePicker}>
              {[
                ["citizen", "Citoyen", "person-outline"],
                ["association", "Association", "people-outline"],
                ["restaurant", "Commerce", "storefront-outline"]
              ].map(([id, title, icon]) => (
                <Pressable
                  key={id}
                  onPress={() => setRole(id)}
                  style={[styles.roleChip, role === id && styles.roleChipActive]}
                >
                  <Ionicons name={icon} size={16} color={role === id ? "#FFFFFF" : colors.primary} />
                  <Text style={[styles.roleChipText, role === id && styles.roleChipTextActive]}>{title}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {mode === "register" && (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }} onLayout={registerLayout("firstName")}>
              <InputField
                label="Prénom"
                value={form.firstName}
                onChangeText={set("firstName")}
                placeholder="Ex. Jean"
                icon="person-outline"
                returnKeyType="next"
                onFocus={() => scrollToField("firstName")}
              />
            </View>
            <View style={{ flex: 1 }} onLayout={registerLayout("lastName")}>
              <InputField
                label="Nom"
                value={form.lastName}
                onChangeText={set("lastName")}
                placeholder="Ex. Paul"
                icon="person-outline"
                returnKeyType="next"
                onFocus={() => scrollToField("lastName")}
              />
            </View>
          </View>
        )}

        <View onLayout={registerLayout("email")}>
          <InputField
            label="E-mail"
            value={form.email}
            onChangeText={set("email")}
            placeholder="jean.paul@exemple.fr"
            icon="mail-outline"
            keyboardType="email-address"
            returnKeyType="next"
            onFocus={() => scrollToField("email")}
          />
        </View>

        <View onLayout={registerLayout("password")}>
          <InputField
            label="Mot de passe"
            value={form.password}
            onChangeText={set("password")}
            placeholder="8 caractères minimum"
            icon="lock-closed-outline"
            secureTextEntry
            returnKeyType={mode === "register" && role !== "citizen" ? "next" : "done"}
            onFocus={() => scrollToField("password")}
            onSubmitEditing={mode === "login" || role === "citizen" ? submit : undefined}
          />
        </View>

        {mode === "register" && role !== "citizen" && (
          <View style={{ gap: 12, marginTop: 4 }}>
            <View onLayout={registerLayout("organizationName")}>
              <InputField
                label="Nom de la structure"
                value={form.organizationName}
                onChangeText={set("organizationName")}
                placeholder={role === "association" ? "Ex. Entraide Belleville" : "Ex. Boulangerie du Marché"}
                icon="business-outline"
                returnKeyType="next"
                onFocus={() => scrollToField("organizationName")}
              />
            </View>
            <View onLayout={registerLayout("sirenSiret")}>
              <InputField
                label="Numéro SIREN / SIRET"
                value={form.sirenSiret}
                onChangeText={set("sirenSiret")}
                placeholder="14 chiffres"
                keyboardType="numeric"
                icon="card-outline"
                returnKeyType="next"
                onFocus={() => scrollToField("sirenSiret")}
              />
            </View>
            <View onLayout={registerLayout("address")}>
              <InputField
                label="Adresse du local"
                value={form.address}
                onChangeText={(v) => {
                  set("address")(v);
                  setPinned(false);
                }}
                placeholder="Ex. 24 rue d'Hauteville, 75010 Paris"
                icon="location-outline"
                returnKeyType="search"
                onFocus={() => scrollToField("address")}
                onSubmitEditing={placeAddressOnMap}
              />
            </View>

            <View style={{ gap: 8 }}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.inputLabel}>
                  {role === "association" ? "Votre secteur d'intervention" : "Votre commerce sur la carte"}
                </Text>
                {mapsAvailable ? (
                  <Pressable onPress={placeAddressOnMap} hitSlop={8}>
                    <Text style={styles.seeAllLink}>Placer l'adresse</Text>
                  </Pressable>
                ) : null}
              </View>
              <LocationPicker
                coords={coords}
                onChange={onPickLocation}
                radiusKm={role === "association" ? Number(form.radiusKm || 5) : 0}
                height={230}
                hint={
                  pinned
                    ? role === "association"
                      ? "Le cercle montre la zone où vous recevrez les signalements."
                      : "C'est ici que les associations viendront récupérer vos dons."
                    : "Touchez la carte à l'emplacement de votre local."
                }
              />
              {role === "association" ? (
                <View style={styles.radiusRow}>
                  {["2", "5", "10", "20"].map((km) => (
                    <Pressable
                      key={km}
                      onPress={() => set("radiusKm")(km)}
                      style={[styles.radiusChip, form.radiusKm === km && styles.radiusChipActive]}
                    >
                      <Text style={[styles.radiusChipText, form.radiusKm === km && styles.radiusChipTextActive]}>{km} km</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
            <View onLayout={registerLayout("phone")}>
              <InputField
                label="Numéro de téléphone"
                value={form.phone}
                onChangeText={set("phone")}
                placeholder="01 23 45 67 89"
                keyboardType="phone-pad"
                returnKeyType="done"
                onFocus={() => scrollToField("phone")}
                onSubmitEditing={submit}
              />
            </View>
          </View>
        )}

        <View onLayout={registerLayout("submitBtn")}>
          <PrimaryButton
            title={busy ? "Un instant…" : mode === "login" ? "Se connecter" : "Créer mon compte"}
            disabled={busy}
            onPress={submit}
            style={{ marginTop: 12 }}
          />
        </View>

        <Text style={styles.legalSmallText}>
          {mode === "register" ? "En créant un compte, vous acceptez les " : "En vous connectant, vous acceptez les "}
          <Text style={styles.legalInlineLink} onPress={() => setTermsOpen(true)}>conditions d'utilisation</Text>
          {" (tolérance zéro pour les contenus abusifs) et la "}
          <Text style={styles.legalInlineLink} onPress={() => setPrivacyOpen(true)}>politique de confidentialité</Text>.
        </Text>

        <PrivacyModal visible={privacyOpen} close={() => setPrivacyOpen(false)} />
        <TermsModal visible={termsOpen} close={() => setTermsOpen(false)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/* ─────────────────────────────────────────────────────────────
   Espace connecté
───────────────────────────────────────────────────────────── */

function displayNameOf(user) {
  return user.firstName || user.organizationName || user.email.split("@")[0];
}

function initialsOf(user) {
  const fromName = (user.firstName?.[0] || "") + (user.lastName?.[0] || "");
  return (fromName || user.organizationName || user.email).substring(0, 2).toUpperCase();
}

function timeAgo(value) {
  if (!value) return "";
  const minutes = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  return days < 30 ? `il y a ${days} j` : formatDate(value);
}

function Avatar({ user, size = 46, onPress }) {
  const inner = user.avatarUrl ? (
    <Image source={{ uri: user.avatarUrl }} style={{ width: size, height: size, borderRadius: size / 2 }} />
  ) : (
    <Text style={[styles.avatarText, { fontSize: size * 0.36 }]}>{initialsOf(user)}</Text>
  );
  return (
    <Pressable onPress={onPress} hitSlop={6} style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      {inner}
      <View style={styles.avatarDot} />
    </Pressable>
  );
}

// Onglets de la barre du bas selon le rôle (le « + » central ouvre toujours un signalement).
const TABS = {
  citizen: {
    left: [["home", "Accueil", "home"], ["reports", "Signalements", "list"]],
    right: [["urgences", "Urgences", "call"], ["profile", "Profil", "person"]]
  },
  association: {
    left: [["home", "Accueil", "home"], ["map", "Carte", "map"]],
    right: [["reports", "Signalements", "list"], ["donations", "Dons", "cube"]]
  },
  restaurant: {
    left: [["home", "Accueil", "home"], ["donations", "Dons", "cube"]],
    right: [["urgences", "Urgences", "call"], ["profile", "Profil", "person"]]
  },
  admin: {
    left: [["home", "Accueil", "home"], ["map", "Carte", "map"]],
    right: [["reports", "Signalements", "list"], ["admin", "Admin", "shield"]]
  }
};

function TabBar({ role, tab, onSelect, onCenter }) {
  const { left, right } = TABS[role] || TABS.citizen;
  const item = ([id, label, icon]) => {
    const active = tab === id;
    return (
      <Pressable key={id} onPress={() => onSelect(id)} style={[styles.tabItem, active && styles.tabItemActive]}>
        <Ionicons name={active ? icon : `${icon}-outline`} size={21} color={active ? "#FFFFFF" : "rgba(255,255,255,0.6)"} />
        <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={1}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.tabBar}>
      {left.map(item)}
      <Pressable onPress={onCenter} style={({ pressed }) => [styles.tabCenter, pressed && { transform: [{ scale: 0.95 }] }]} accessibilityLabel="Nouveau signalement">
        <Ionicons name="add" size={30} color="#FFFFFF" />
      </Pressable>
      {right.map(item)}
    </View>
  );
}

function PrivateApp({ session, logout, updateUser }) {
  const { user } = session;
  const [tab, setTab] = useState("home");
  const [quickReportOpen, setQuickReportOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const { isKeyboardVisible } = useKeyboard();
  // Carte des signalements : uniquement pour les associations (leurs signalements) et les admins.
  const canSeeMap = ["association", "admin"].includes(user.role);

  useEffect(() => {
    const handleBack = () => {
      if (profileModalOpen) {
        setProfileModalOpen(false);
        return true;
      }
      if (quickReportOpen) {
        setQuickReportOpen(false);
        return true;
      }
      if (tab !== "home") {
        setTab("home");
        return true;
      }
      return false;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [tab, quickReportOpen, profileModalOpen]);

  if (["association", "restaurant"].includes(user.role) && user.status !== "active") {
    return <PendingScreen user={user} logout={logout} />;
  }

  const selectTab = (id) => (id === "profile" ? setProfileModalOpen(true) : setTab(id));
  const openReport = () => setQuickReportOpen(true);

  return (
    <View style={styles.flex}>
      <View style={styles.content} key={refreshKey}>
        {tab === "home" && (
          <HomeScreen user={user} goTab={setTab} openReport={openReport} openProfile={() => setProfileModalOpen(true)} />
        )}
        {tab === "map" && canSeeMap && <MapScreen />}
        {tab === "reports" && <ReportsScreen user={user} openNew={openReport} />}
        {tab === "donations" && <DonationsScreen user={user} />}
        {tab === "urgences" && <EmergencyScreen />}
        {tab === "admin" && <AdminScreen />}
      </View>

      {!isKeyboardVisible && <TabBar role={user.role} tab={tab} onSelect={selectTab} onCenter={openReport} />}

      <QuickReportModal
        visible={quickReportOpen}
        close={() => setQuickReportOpen(false)}
        user={user}
        onSent={() => setRefreshKey((k) => k + 1)}
      />
      <ProfileModal
        visible={profileModalOpen}
        user={user}
        updateUser={updateUser}
        logout={logout}
        close={() => setProfileModalOpen(false)}
      />
    </View>
  );
}

/* ─────────────────────────────────────────────────────────────
   Accueil connecté
───────────────────────────────────────────────────────────── */

function HomeScreen({ user, goTab, openReport, openProfile }) {
  const [reports, setReports] = useState([]);
  const [donations, setDonations] = useState([]);
  const [posts, setPosts] = useState([]);
  const [adminStats, setAdminStats] = useState(null);
  const [lightbox, setLightbox] = useState(null);

  useEffect(() => {
    if (!lightbox) return;
    const handleBack = () => {
      setLightbox(null);
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [lightbox]);

  useEffect(() => {
    api.get("/blog").then(({ data }) => setPosts(data)).catch(() => {});
    if (user.role === "admin") {
      api.get("/admin/dashboard").then(({ data }) => setAdminStats(data)).catch(() => {});
    }
    if (user.role !== "restaurant") {
      api.get("/reports").then(({ data }) => setReports(data)).catch(() => {});
    }
    if (user.role !== "admin") {
      api.get("/donations").then(({ data }) => setDonations(data)).catch(() => {});
    }
  }, [user.role]);

  const open = reports.filter((r) => !["resolved", "removed"].includes(r.status));
  const urgentCount = open.filter((r) => r.urgency === "red").length;
  const inProgressCount = reports.filter((r) => r.status === "in_progress").length;
  const resolvedCount = reports.filter((r) => r.status === "resolved").length;
  const collected = donations.filter((d) => d.status === "collected");
  const toCollect = donations.filter((d) => d.status === "assigned");
  const partnerCount = new Set(
    donations.map((d) => d.assignedAssociation?._id || d.assignedAssociation).filter(Boolean).map(String)
  ).size;

  const hour = new Date().getHours();
  const hello = hour >= 18 || hour < 5 ? "Bonsoir" : "Bonjour";
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

  const hero = {
    citizen: { title: "Vous avez vu\nquelqu'un en\ndifficulté ?", photo: photoSeine, onPress: openReport },
    association: {
      title: open.length ? `${plural(open.length, "signalement", "signalements")}\nà traiter.` : "Votre secteur\nest calme.",
      photo: photoSeine,
      onPress: () => goTab("reports")
    },
    restaurant: { title: "Un invendu\npeut nourrir\nune famille.", photo: photoProduce, onPress: () => goTab("donations") },
    admin: {
      title: adminStats?.pendingOrganizations
        ? `${plural(adminStats.pendingOrganizations, "structure", "structures")}\nà valider.`
        : "Tout est\nà jour.",
      photo: photoSeine,
      onPress: () => goTab("admin")
    }
  }[user.role] || { title: "Vous avez vu\nquelqu'un en\ndifficulté ?", photo: photoSeine, onPress: openReport };

  const stats = {
    citizen: [
      ["megaphone-outline", reports.length, "Signalements"],
      ["time-outline", inProgressCount, "En cours"],
      ["checkmark-circle-outline", resolvedCount, "Résolus"]
    ],
    association: [
      ["alert-circle-outline", urgentCount, "Urgents"],
      ["time-outline", inProgressCount, "En cours"],
      ["cube-outline", toCollect.length, "Dons à collecter"]
    ],
    restaurant: [
      ["cube-outline", donations.length, "Dons partagés"],
      ["bag-check-outline", collected.length, "Collectés"],
      ["heart-outline", partnerCount, "Associations"]
    ],
    admin: [
      ["people-outline", adminStats?.users ?? "—", "Utilisateurs"],
      ["shield-checkmark-outline", adminStats?.pendingOrganizations ?? "—", "À valider"],
      ["map-outline", adminStats?.reports ?? reports.length, "Signalements"]
    ]
  }[user.role] || [];

  const actions = {
    citizen: [
      ["megaphone-outline", "Signaler\nune situation", openReport],
      ["list-outline", "Suivre mes\nsignalements", () => goTab("reports")]
    ],
    association: [
      ["map-outline", "Voir la carte\ndu secteur", () => goTab("map")],
      ["cube-outline", "Collecter\ndes invendus", () => goTab("donations")]
    ],
    restaurant: [
      ["cube-outline", "Déclarer\ndes invendus", () => goTab("donations")],
      ["megaphone-outline", "Signaler\nune situation", openReport]
    ],
    admin: [
      ["shield-outline", "Modération\net comptes", () => goTab("admin")],
      ["map-outline", "Carte des\nsignalements", () => goTab("map")]
    ]
  }[user.role] || [];

  const canSeeMap = ["association", "admin"].includes(user.role);

  return (
    <ScrollView contentContainerStyle={styles.scrollPage} showsVerticalScrollIndicator={false}>
      <View style={styles.homeHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.homeHello} numberOfLines={1}>{hello} {displayNameOf(user)}</Text>
          <Text style={styles.homeSub}>Ensemble pour une Île-de-France plus solidaire.</Text>
        </View>
        <Avatar user={user} onPress={openProfile} />
      </View>

      <Pressable onPress={hero.onPress} style={({ pressed }) => [styles.homeHero, pressed && { opacity: 0.95 }]}>
        <Image source={hero.photo} style={styles.homeHeroPhoto} />
        <View style={styles.homeHeroCurve} />
        <View style={styles.homeHeroBody}>
          <Text style={styles.homeHeroTitle}>{hero.title}</Text>
          <View style={styles.orangeRound}>
            <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
          </View>
        </View>
      </Pressable>

      <View style={styles.statsCard}>
        {stats.map(([icon, value, label], i) => (
          <View key={label} style={[styles.statCol, i > 0 && styles.statColDivider]}>
            <Ionicons name={icon} size={22} color={i === 2 ? colors.clay : colors.primary} />
            <Text style={styles.statValue}>{value}</Text>
            <Text style={styles.statLabel} numberOfLines={2}>{label}</Text>
          </View>
        ))}
      </View>

      <Text style={styles.homeSectionTitle}>Actions rapides</Text>
      <View style={styles.quickRow}>
        {actions.map(([icon, label, onPress]) => (
          <Pressable key={label} onPress={onPress} style={({ pressed }) => [styles.quickCard, pressed && { opacity: 0.9 }]}>
            <Ionicons name={icon} size={26} color={colors.clay} />
            <View style={styles.quickBottom}>
              <Text style={styles.quickText}>{label}</Text>
              <Ionicons name="arrow-forward" size={18} color={colors.textPrimary} />
            </View>
          </Pressable>
        ))}
      </View>

      {canSeeMap ? (
        <Pressable onPress={() => goTab("map")} style={({ pressed }) => [styles.nearCard, pressed && { opacity: 0.92 }]}>
          <Image source={photoSeine} style={styles.nearPhoto} />
          <View style={styles.nearFade} />
          <Ionicons name="location" size={24} color={colors.clay} />
          <View style={{ flex: 1 }}>
            <Text style={styles.nearTitle}>Autour de moi</Text>
            <Text style={styles.nearSub}>
              {urgentCount ? plural(urgentCount, "besoin urgent", "besoins urgents") : plural(open.length, "signalement ouvert", "signalements ouverts")}
            </Text>
          </View>
          <View style={styles.orangeRoundSmall}>
            <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
          </View>
        </Pressable>
      ) : (
        <View style={styles.sosCard}>
          <Text style={styles.sosTitle}>En cas d'urgence</Text>
          <View style={styles.sosRow}>
            {[
              ["15", "SAMU"],
              ["115", "Samu social"],
              ["112", "Urgences"]
            ].map(([num, label]) => (
              <Pressable key={num} onPress={() => Linking.openURL(`tel:${num}`)} style={styles.sosBtn}>
                <Text style={styles.sosBtnNum}>{num}</Text>
                <Text style={styles.sosBtnLabel}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {user.role === "association" && open.length > 0 && (
        <View style={{ gap: 10 }}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.homeSectionTitle}>À traiter en priorité</Text>
            <Pressable onPress={() => goTab("reports")} hitSlop={8}>
              <Text style={styles.seeAllLink}>Voir tout</Text>
            </Pressable>
          </View>
          {[...open]
            .sort((a, b) => (a.urgency === "red" ? -1 : 0) - (b.urgency === "red" ? -1 : 0))
            .slice(0, 3)
            .map((r) => (
              <Pressable key={r._id} onPress={() => goTab("reports")} style={styles.listRow}>
                {r.imageUrl ? (
                  <Pressable onPress={() => setLightbox({ url: r.imageUrl, title: r.addressHint || "Photo du signalement" })}>
                    <Image source={{ uri: r.imageUrl }} style={styles.listThumb} />
                  </Pressable>
                ) : (
                  <View style={[styles.listThumb, styles.listThumbIcon]}>
                    <Ionicons name={r.type === "group" ? "people" : "person"} size={24} color={colors.primary} />
                  </View>
                )}
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={styles.listTitle} numberOfLines={1}>{r.type === "group" ? "Groupe" : "Personne seule"}</Text>
                  <Text style={styles.listMeta} numberOfLines={1}>{r.addressHint || "Position GPS"}</Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 6 }}>
                  <UrgencyBadge urgency={r.urgency} />
                  <Text style={styles.listMeta}>{timeAgo(r.createdAt)}</Text>
                </View>
              </Pressable>
            ))}
        </View>
      )}

      {posts.length > 0 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.homeSectionTitle}>Des nouvelles du terrain</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -18 }} contentContainerStyle={{ paddingHorizontal: 18 }}>
            {posts.slice(0, 6).map((p) => (
              <View key={p._id} style={styles.newsCard}>
                {p.imageUrl ? (
                  <Image source={{ uri: p.imageUrl }} style={styles.newsImage} />
                ) : (
                  <View style={[styles.newsImage, { backgroundColor: colors.mintSoft, justifyContent: "center", alignItems: "center" }]}>
                    <Ionicons name="newspaper-outline" size={26} color={colors.primary} />
                  </View>
                )}
                <View style={{ padding: 12 }}>
                  <Text style={styles.newsCardTitle} numberOfLines={2}>{p.title}</Text>
                  <Text style={styles.newsCardSummary} numberOfLines={2}>{p.summary}</Text>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      <ImageLightboxModal visible={!!lightbox} image={lightbox} close={() => setLightbox(null)} />
    </ScrollView>
  );
}

function UrgencyBadge({ urgency }) {
  const tint = urgencyColors[urgency] || urgencyColors.yellow;
  return (
    <View style={[styles.urgencyBadge, { backgroundColor: `${tint}1A` }]}>
      {urgency === "red" ? <Ionicons name="alert-circle" size={13} color={tint} /> : <View style={[styles.urgencyBadgeDot, { backgroundColor: tint }]} />}
      <Text style={[styles.urgencyBadgeText, { color: tint }]}>{urgency === "red" ? "Urgent" : urgencyLabels[urgency] || "Important"}</Text>
    </View>
  );
}

/* ─────────────────────────────────────────────────────────────
   Carte plein écran
───────────────────────────────────────────────────────────── */

function MapScreen() {
  const [reports, setReports] = useState([]);
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    api.get("/reports").then(({ data }) => setReports(data)).catch(() => {});
  }, []);

  const filtered = reports.filter((r) => {
    if (r.status === "removed") return false;
    if (filter === "red") return r.urgency === "red" && r.status !== "resolved";
    if (filter === "todo") return ["new", "in_progress"].includes(r.status);
    if (filter === "resolved") return r.status === "resolved";
    return true;
  });

  return (
    <View style={[styles.flex, { paddingBottom: 86, minHeight: 0 }]}>
      <View style={styles.screenHeader}>
        <Text style={styles.screenTitle}>Signalements</Text>
        <Text style={styles.screenCount}>{filtered.length}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.chipsRow}>
        {[
          ["all", "Tous"],
          ["red", "Urgents"],
          ["todo", "À traiter"],
          ["resolved", "Résolus"]
        ].map(([id, title]) => (
          <Pressable
            key={id}
            onPress={() => {
              setFilter(id);
              setSelected(null);
            }}
            style={[styles.chip, filter === id && styles.chipActive]}
          >
            <Text style={[styles.chipText, filter === id && styles.chipTextActive]}>{title}</Text>
            {id === "red" ? <View style={styles.chipDot} /> : null}
          </Pressable>
        ))}
      </ScrollView>

      <View style={{ flex: 1, width: "100%", minHeight: 0 }}>
        <ReportsMap reports={filtered} height="100%" isFull onSelectReport={setSelected} />
        {selected ? (
          <View style={styles.mapSheet}>
            <View style={styles.mapSheetHandle} />
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              {selected.imageUrl ? (
                <Image source={{ uri: selected.imageUrl }} style={styles.mapSheetPhoto} />
              ) : (
                <View style={[styles.mapSheetPhoto, styles.listThumbIcon]}>
                  <Ionicons name={selected.type === "group" ? "people" : "person"} size={30} color={colors.primary} />
                </View>
              )}
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <UrgencyBadge urgency={selected.urgency} />
                  <Text style={styles.listMeta}>{timeAgo(selected.createdAt)}</Text>
                </View>
                <Text style={styles.mapSheetTitle} numberOfLines={1}>
                  {(selected.needs || []).length ? labels[selected.needs[0]] || "Signalement" : "Signalement"} · {selected.type === "group" ? "groupe" : "personne seule"}
                </Text>
                <View style={styles.metaRow}>
                  <Ionicons name="location-outline" size={13} color={colors.textMuted} />
                  <Text style={styles.listMeta} numberOfLines={1}>{selected.addressHint || "Position GPS"}</Text>
                </View>
              </View>
              <Pressable
                onPress={() => openDirections(selected.location.coordinates[1], selected.location.coordinates[0])}
                style={styles.mapSheetGo}
                accessibilityLabel="Itinéraire"
              >
                <Ionicons name="navigate" size={18} color="#FFFFFF" />
              </Pressable>
            </View>
            <Pressable onPress={() => setSelected(null)} style={styles.mapSheetClose} hitSlop={8}>
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/* ─────────────────────────────────────────────────────────────
   Numéros d'urgence
───────────────────────────────────────────────────────────── */

function EmergencyScreen() {
  const numbers = [
    ["15", "SAMU", "Malaise, blessure, urgence médicale", colors.danger],
    ["112", "Urgences", "Numéro européen, depuis n'importe quel téléphone", colors.primary],
    ["115", "Samu social", "Mise à l'abri, hébergement d'urgence", colors.clay],
    ["17", "Police", "Danger, violence, agression", colors.info],
    ["18", "Pompiers", "Incendie, accident, personne en péril", colors.danger],
    ["114", "Urgences par SMS", "Pour les personnes sourdes ou qui ne peuvent pas parler", colors.primary]
  ];
  return (
    <ScrollView contentContainerStyle={styles.scrollPage} showsVerticalScrollIndicator={false}>
      <View style={styles.screenHeaderInline}>
        <Text style={styles.screenTitle}>Urgences</Text>
        <Text style={styles.homeSub}>Solid'Aid ne remplace pas les secours. Si une vie est en jeu, appelez.</Text>
      </View>
      {numbers.map(([num, title, desc, tint]) => (
        <Pressable
          key={num}
          onPress={() => Linking.openURL(num === "114" ? "sms:114" : `tel:${num}`)}
          style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.9 }]}
        >
          <View style={[styles.emergencyNumBox, { backgroundColor: `${tint}14` }]}>
            <Text style={[styles.emergencyNumBig, { color: tint }]}>{num}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.listTitle}>{title}</Text>
            <Text style={styles.listMeta}>{desc}</Text>
          </View>
          <Ionicons name={num === "114" ? "chatbubble-outline" : "call-outline"} size={20} color={colors.primary} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

/* ─────────────────────────────────────────────────────────────
   ÉCRAN SIGNALEMENTS (LISTE & WORKFLOW)
───────────────────────────────────────────────────────────── */

function ReportsScreen({ user, openNew }) {
  const [reports, setReports] = useState([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [lightbox, setLightbox] = useState(null);

  useEffect(() => {
    if (!lightbox) return;
    const handleBack = () => {
      setLightbox(null);
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [lightbox]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = filter ? `?status=${filter}` : "";
      const { data } = await api.get(`/reports${qs}`);
      setReports(data);
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const updateStatus = async (id, status) => {
    try {
      await api.patch(`/reports/${id}`, { status });
      Alert.alert("Succès", "Statut du signalement mis à jour.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  // Contenu abusif (insulte, fausse alerte, photo humiliante) : demande de retrait à la modération.
  const reportAbuse = (report) => {
    Alert.alert(
      "Signaler ce contenu ?",
      "Il sera examiné par l'équipe de modération sous 24 heures, retiré s'il enfreint les conditions d'utilisation, et son auteur pourra être bloqué.",
      [
        { text: "Annuler", style: "cancel" },
        {
          text: "Signaler",
          style: "destructive",
          onPress: async () => {
            try {
              await api.patch(`/reports/${report._id}`, {
                status: "removed",
                associationNotes: "Contenu signalé comme abusif par l'association."
              });
              Alert.alert("Merci", "La modération a été prévenue.");
              load();
            } catch (e) {
              Alert.alert("Erreur", errorMessage(e));
            }
          }
        }
      ]
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.scrollPage} showsVerticalScrollIndicator={false}>
      <View style={styles.sectionHeaderRow}>
        <View>
          <Text style={styles.sectionHeaderTitle}>Signalements terrain</Text>
          <Text style={styles.bodyMuted}>{reports.length} situation(s) identifiée(s)</Text>
        </View>
        {["citizen", "admin"].includes(user.role) && (
          <Pressable onPress={openNew} style={styles.smallAddBtn}>
            <Ionicons name="add" size={20} color="#FFFFFF" />
            <Text style={styles.smallAddBtnText}>Nouveau</Text>
          </Pressable>
        )}
      </View>

      {/* Filter Chips */}
      <View style={styles.filterChipsRow}>
        {[
          ["", "Tous"],
          ["new", "Nouveaux"],
          ["in_progress", "En cours"],
          ["resolved", "Résolus"]
        ].map(([id, label]) => (
          <Pressable
            key={id}
            onPress={() => setFilter(id)}
            style={[styles.filterChipItem, filter === id && styles.filterChipItemActive]}
          >
            <Text style={[styles.filterChipText, filter === id && styles.filterChipTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <Text style={styles.loadingText}>Mise à jour des signalements…</Text>
      ) : (
        reports.map((r) => (
          <View key={r._id} style={styles.reportItemCard}>
            <View style={styles.reportCardTop}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={[styles.urgencyDot, { backgroundColor: r.urgency === "red" ? colors.danger : r.urgency === "yellow" ? colors.alert : colors.success }]} />
                <Text style={styles.reportItemTitle}>
                  {r.type === "group" ? "Groupe de personnes" : "Personne seule"}
                </Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: r.status === "resolved" ? "#DCFCE7" : "#FEF3C7" }]}>
                <Text style={[styles.statusPillText, { color: r.status === "resolved" ? "#166534" : "#92400E" }]}>
                  {statusLabels[r.status]}
                </Text>
              </View>
            </View>

            <View style={styles.metaRow}>
              <Ionicons name="location-outline" size={13} color={colors.textMuted} />
              <Text style={styles.reportItemMeta}>{r.addressHint || "Position GPS"} · {formatDate(r.createdAt)}</Text>
            </View>
            {r.comment ? <Text style={styles.reportItemComment}>{r.comment}</Text> : null}

            {/* Needs Chips */}
            <View style={styles.needsWrap}>
              {(r.needs || []).map((n) => (
                <View key={n} style={styles.needTagPill}>
                  <Ionicons name={needIcons[n] || "help-circle"} size={13} color={colors.primary} />
                  <Text style={styles.needTagText}>{labels[n] || n}</Text>
                </View>
              ))}
            </View>

            {r.imageUrl ? (
              <Pressable
                onPress={() => setLightbox({ url: r.imageUrl, title: `${r.type === "group" ? "Groupe" : "Personne"} · ${r.addressHint || "Signalement"}` })}
                style={styles.imageCardWrapper}
              >
                <Image source={{ uri: r.imageUrl }} style={styles.reportCardImage} />
                <View style={styles.imageZoomBadge}>
                  <Ionicons name="scan-outline" size={14} color="#FFFFFF" />
                  <Text style={styles.imageZoomBadgeText}>Agrandir la photo</Text>
                </View>
              </Pressable>
            ) : null}

            {/* Actions pour les associations */}
            {user.role === "association" && r.status !== "resolved" && (
              <View style={styles.reportActionRow}>
                <Pressable onPress={() => updateStatus(r._id, "in_progress")} style={styles.takeActionBtn}>
                  <Text style={styles.takeActionBtnText}>Prendre en charge</Text>
                </Pressable>
                <Pressable onPress={() => updateStatus(r._id, "resolved")} style={styles.resolveActionBtn}>
                  <Text style={styles.resolveActionBtnText}>Marquer résolu</Text>
                </Pressable>
              </View>
            )}

            {user.role === "association" && r.status !== "removed" && (
              <Pressable onPress={() => reportAbuse(r)} style={styles.abuseLink} hitSlop={6}>
                <Ionicons name="flag-outline" size={14} color={colors.textMuted} />
                <Text style={styles.abuseLinkText}>Signaler un contenu abusif</Text>
              </Pressable>
            )}
          </View>
        ))
      )}

      {reports.length === 0 && !loading && (
        <View style={styles.emptyCard}>
          <Ionicons name="checkmark-circle-outline" size={40} color={colors.primary} />
          <Text style={styles.emptyCardTitle}>Aucun signalement</Text>
          <Text style={styles.bodyMuted}>Toutes les situations de cette zone sont actuellement prises en charge.</Text>
        </View>
      )}

      <ImageLightboxModal visible={!!lightbox} image={lightbox} close={() => setLightbox(null)} />
    </ScrollView>
  );
}

/* ─────────────────────────────────────────────────────────────
   ÉCRAN INVENDUS ALIMENTAIRES (RESTAURANTS & ASSOCS)
───────────────────────────────────────────────────────────── */

function DonationsScreen({ user }) {
  const [items, setItems] = useState([]);
  const [formOpen, setFormOpen] = useState(false);
  const [desc, setDesc] = useState("");
  const [qty, setQty] = useState("");
  const [start, setStart] = useState("18:00");
  const [end, setEnd] = useState("20:00");
  const [photoData, setPhotoData] = useState("");
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const { keyboardHeight } = useKeyboard();
  const donScrollRef = useRef(null);

  useEffect(() => {
    const handleBack = () => {
      if (lightbox) {
        setLightbox(null);
        return true;
      }
      if (formOpen) {
        setFormOpen(false);
        return true;
      }
      return false;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [lightbox, formOpen]);

  const load = useCallback(() => {
    api.get("/donations").then(({ data }) => setItems(data)).catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const takePhoto = async () => {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return Alert.alert("Caméra", "Autorisez l'accès à la caméra pour photographier les denrées.");
    const res = await ImagePicker.launchCameraAsync({ quality: 0.7, base64: true });
    if (!res.canceled && res.assets?.[0]?.base64) {
      setPhotoData(`data:image/jpeg;base64,${res.assets[0].base64}`);
    }
  };

  const pickImage = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.7,
      base64: true
    });
    if (!res.canceled && res.assets?.[0]?.base64) {
      setPhotoData(`data:image/jpeg;base64,${res.assets[0].base64}`);
    }
  };

  const sendDonation = async () => {
    if (!desc.trim() || !qty.trim()) {
      return Alert.alert("Erreur", "Saisissez la description et la quantité.");
    }
    setBusy(true);
    try {
      await api.post("/donations", {
        description: desc,
        quantity: qty,
        photoUrl: photoData || undefined,
        availableDate: new Date().toISOString(),
        pickupSlots: [{ start, end }]
      });
      Alert.alert("Don solidaire publié", "Les associations de votre secteur ont été notifiées.");
      setFormOpen(false);
      setDesc("");
      setQty("");
      setPhotoData("");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const markCollected = async (id) => {
    try {
      await api.patch(`/donations/${id}/status`, { status: "collected" });
      Alert.alert("Merci", "Collecte enregistrée avec succès.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const isRestaurant = user.role === "restaurant";
  const donationStatus = {
    declared: ["En attente", colors.clay],
    assigned: ["Affecté", colors.primary],
    collected: ["Collecté", colors.success],
    cancelled: ["Annulé", colors.textMuted]
  };
  const yearValue = Math.round(
    items
      .filter((d) => d.status !== "cancelled" && new Date(d.availableDate || d.createdAt).getFullYear() === new Date().getFullYear())
      .reduce((sum, d) => sum + (d.valuation?.estimatedValueEur || 0), 0)
  );

  return (
    <ScrollView contentContainerStyle={styles.scrollPage} showsVerticalScrollIndicator={false}>
      <View style={styles.screenHeaderInline}>
        <Text style={styles.screenTitle}>Dons alimentaires</Text>
      </View>

      <View style={styles.donHero}>
        <Image source={isRestaurant ? photoProduce : photoCrate} style={styles.donHeroPhoto} />
        <Pressable
          onPress={isRestaurant ? () => setFormOpen(true) : undefined}
          disabled={!isRestaurant}
          style={({ pressed }) => [styles.donHeroCard, pressed && { opacity: 0.95 }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.donHeroTitle}>{isRestaurant ? "Déclarer un invendu" : "Invendus à collecter"}</Text>
            <Text style={styles.donHeroText}>
              {isRestaurant
                ? "Partagez vos surplus alimentaires avec une association locale."
                : items.filter((d) => d.status === "assigned").length
                ? `${items.filter((d) => d.status === "assigned").length} lot(s) vous attendent chez des commerces proches.`
                : "Aucun lot en attente pour le moment."}
            </Text>
          </View>
          {isRestaurant ? (
            <View style={styles.greenSquareBtn}>
              <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
            </View>
          ) : null}
        </Pressable>
      </View>

      <View style={styles.sectionHeaderRow}>
        <Text style={styles.homeSectionTitle}>{isRestaurant ? "Mes dons récents" : "Dons reçus"}</Text>
        <Text style={styles.listMeta}>{items.length} lot(s)</Text>
      </View>

      {items.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="cube-outline" size={36} color={colors.primary} />
          <Text style={styles.emptyCardTitle}>{isRestaurant ? "Aucun don pour l'instant" : "Rien à collecter"}</Text>
          <Text style={[styles.bodyMuted, { textAlign: "center" }]}>
            {isRestaurant ? "Vos invendus déclarés apparaîtront ici avec leur suivi." : "Les dons des commerces de votre secteur apparaîtront ici."}
          </Text>
        </View>
      ) : null}

      {items.map((d) => {
        const [statusText, tint] = donationStatus[d.status] || donationStatus.declared;
        return (
          <View key={d._id} style={styles.listRow}>
            {d.photoUrl ? (
              <Pressable onPress={() => setLightbox({ url: d.photoUrl, title: `${d.description} (${d.quantity})` })}>
                <Image source={{ uri: d.photoUrl }} style={styles.listThumb} />
              </Pressable>
            ) : (
              <View style={[styles.listThumb, styles.listThumbIcon]}>
                <Ionicons name="basket-outline" size={26} color={colors.primary} />
              </View>
            )}
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.listTitle} numberOfLines={1}>{d.description}</Text>
              <Text style={styles.listMeta} numberOfLines={1}>≈ {d.quantity}</Text>
              {!isRestaurant ? (
                <Text style={styles.listMeta} numberOfLines={1}>
                  {d.restaurant?.organizationName || "Commerce"} · {d.pickupSlots?.[0]?.start || "18:00"}–{d.pickupSlots?.[0]?.end || "20:00"}
                </Text>
              ) : null}
              {user.role === "association" && d.status === "assigned" ? (
                <Pressable onPress={() => markCollected(d._id)} hitSlop={6}>
                  <Text style={styles.seeAllLink}>Marquer comme collecté</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={{ alignItems: "flex-end", gap: 6 }}>
              <View style={[styles.statusBadge, { backgroundColor: `${tint}1A` }]}>
                <Text style={[styles.statusBadgeText, { color: tint }]}>{statusText}</Text>
              </View>
              <Text style={styles.listMeta}>
                {new Date(d.availableDate || d.createdAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}
              </Text>
            </View>
          </View>
        );
      })}

      {isRestaurant && yearValue > 0 ? (
        <View style={styles.impactCard}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="leaf" size={20} color={colors.primary} />
            <Text style={styles.impactTitle}>Impact {new Date().getFullYear()}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Text style={styles.impactValue}>≈ {yearValue.toLocaleString("fr-FR")} €</Text>
            <Text style={styles.impactText}>de valeur alimentaire{"\n"}redistribuée</Text>
          </View>
        </View>
      ) : null}

      {/* Modal Créer Don */}
      <Modal visible={formOpen} animationType="slide">
        <SafeAreaView style={styles.modalSafeArea}>
          <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View style={styles.modalTopNav}>
              <Pressable onPress={() => setFormOpen(false)} style={styles.modalCloseBtn}>
                <Ionicons name="close" size={24} color={colors.primaryDark} />
              </Pressable>
              <Text style={styles.modalHeaderTitle}>Déclarer un don d'invendus</Text>
            </View>
            <ScrollView
              ref={donScrollRef}
              contentContainerStyle={[
                styles.modalScrollBody,
                { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 80 : 60 }
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
            <InputField
              label="Description des denrées"
              value={desc}
              onChangeText={setDesc}
              placeholder="Ex. 20 paniers repas chauds, 15 barquettes de légumes..."
              multiline
            />
            <InputField
              label="Quantité estimée"
              value={qty}
              onChangeText={setQty}
              placeholder="Ex. 20 repas / 15 kg"
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ flex: 1 }}>
                <InputField label="Début créneau" value={start} onChangeText={setStart} placeholder="18:00" />
              </View>
              <View style={{ flex: 1 }}>
                <InputField label="Fin créneau" value={end} onChangeText={setEnd} placeholder="20:00" />
              </View>
            </View>

            {/* Photo Upload Options */}
            <View style={{ gap: 8 }}>
              <Text style={styles.inputLabel}>Photo des denrées (recommandé)</Text>
              <View style={styles.mediaButtonsRow}>
                <Pressable onPress={takePhoto} style={styles.mediaBtn}>
                  <Ionicons name="camera-outline" size={22} color={colors.primary} />
                  <Text style={styles.mediaBtnText}>Prendre une photo</Text>
                </Pressable>
                <Pressable onPress={pickImage} style={styles.mediaBtn}>
                  <Ionicons name="images-outline" size={22} color={colors.primary} />
                  <Text style={styles.mediaBtnText}>Depuis la galerie</Text>
                </Pressable>
              </View>
              {photoData ? (
                <View style={styles.imagePreviewWrap}>
                  <Image source={{ uri: photoData }} style={styles.imagePreview} />
                  <Pressable onPress={() => setPhotoData("")} style={styles.removeImageBadge}>
                    <Ionicons name="close" size={18} color="#FFFFFF" />
                  </Pressable>
                </View>
              ) : null}
            </View>

            <PrimaryButton
              title={busy ? "Publication en cours…" : "Publier le don solidaire"}
              disabled={busy}
              onPress={sendDonation}
              style={{ marginTop: 12 }}
            />
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      <ImageLightboxModal visible={!!lightbox} image={lightbox} close={() => setLightbox(null)} />
    </ScrollView>
  );
}

/* ─────────────────────────────────────────────────────────────
   ÉCRAN ADMINISTRATION
───────────────────────────────────────────────────────────── */

function AdminScreen() {
  const [stats, setStats] = useState(null);
  const [pending, setPending] = useState([]);
  const [organizations, setOrganizations] = useState([]);
  const [reports, setReports] = useState([]);
  const [donations, setDonations] = useState([]);
  const [users, setUsers] = useState([]);
  const [posts, setPosts] = useState([]);
  const [section, setSection] = useState("overview");
  const [reportStatus, setReportStatus] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedReport, setSelectedReport] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);
  const [userDraft, setUserDraft] = useState(null);
  const [userComposerVisible, setUserComposerVisible] = useState(false);
  const [newUserDraft, setNewUserDraft] = useState({ email: "", password: "", role: "citizen", consentRgpd: true });
  const [reportDraft, setReportDraft] = useState(null);
  const [postComposerVisible, setPostComposerVisible] = useState(false);
  const [postDraft, setPostDraft] = useState({ title: "", summary: "", content: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const requests = await Promise.allSettled([
      api.get("/admin/dashboard"),
      api.get("/admin/organizations/pending"),
      api.get("/admin/organizations"),
      api.get(`/admin/reports?${reportStatus ? `status=${reportStatus}&` : ""}${pendingOnly ? "pending=true&" : ""}${search ? `search=${encodeURIComponent(search)}` : ""}`),
      api.get("/admin/donations"),
      api.get(`/admin/users${search ? `?search=${encodeURIComponent(search)}` : ""}`),
      api.get("/blog")
    ]);

    const failures = [];
    const data = (index, label) => {
      const request = requests[index];
      if (request.status === "fulfilled") return request.value.data;
      const status = request.reason?.response?.status;
      failures.push(status === 401 ? `${label} : session administrateur expirée` : `${label} : ${errorMessage(request.reason)}`);
      return null;
    };

    const statsData = data(0, "Tableau de bord");
    const pendingData = data(1, "Organisations en attente");
    const organizationsData = data(2, "Organisations");
    const reportsData = data(3, "Signalements");
    const donationsData = data(4, "Dons");
    const usersData = data(5, "Utilisateurs");
    const postsData = data(6, "Blog");

    if (statsData) setStats(statsData);
    if (pendingData) setPending(pendingData);
    if (organizationsData) setOrganizations(organizationsData);
    if (reportsData) setReports(reportsData);
    if (donationsData) setDonations(donationsData);
    if (usersData) setUsers(usersData);
    if (postsData) setPosts(postsData);
    setError(failures.length ? failures.join("\n") : "");
    setLoading(false);
  }, [reportStatus, pendingOnly, search]);

  useEffect(() => {
    load();
  }, [load]);

  const createUser = async () => {
    if (!newUserDraft.email.trim() || newUserDraft.password.length < 8) {
      Alert.alert("Champs invalides", "Un e-mail et un mot de passe de 8 caractères minimum sont requis.");
      return;
    }
    try {
      await api.post("/admin/users", newUserDraft);
      setUserComposerVisible(false);
      setNewUserDraft({ email: "", password: "", role: "citizen", consentRgpd: true });
      Alert.alert("Succès", "Utilisateur créé.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const editReport = (report) => {
    setReportDraft({
      ...report,
      adminNotes: report.adminNotes || "",
      fulfilledNeeds: report.fulfilledNeeds || []
    });
  };

  const saveReport = async () => {
    try {
      await api.patch(`/reports/${reportDraft._id}`, {
        adminNotes: reportDraft.adminNotes,
        fulfilledNeeds: reportDraft.fulfilledNeeds
      });
      setSelectedReport({ ...selectedReport, adminNotes: reportDraft.adminNotes, fulfilledNeeds: reportDraft.fulfilledNeeds });
      setReportDraft(null);
      Alert.alert("Succès", "Signalement mis à jour.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const setStatus = async (id, status) => {
    try {
      const rejectionReason = status === "rejected"
        ? await new Promise((resolve) => Alert.alert(
            "Motif du refus",
            "Sélectionnez le motif applicable.",
            [
              { text: "Informations incomplètes", onPress: () => resolve("Informations incomplètes.") },
              { text: "Documents non conformes", onPress: () => resolve("Documents non conformes.") },
              { text: "Annuler", style: "cancel", onPress: () => resolve("") }
            ]
          ))
        : undefined;
      if (status === "rejected" && !rejectionReason?.trim()) return;
      await api.patch(`/admin/organizations/${id}/status`, { status, rejectionReason });
      Alert.alert("Succès", `Structure ${status === "active" ? "validée" : "refusée"}.`);
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const decideReport = async (id, action) => {
    const rejectionReason = action === "reject"
      ? "Demande rejetée après vérification administrative."
      : undefined;
    try {
      await api.patch(`/reports/${id}/confirm-status`, { action, rejectionReason });
      Alert.alert("Succès", action === "approve" ? "Statut confirmé." : "Demande rejetée.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const removeReport = async (id) => {
    Alert.alert("Retirer le signalement", "Le signalement sera marqué comme retiré.", [
      { text: "Annuler", style: "cancel" },
      {
        text: "Retirer",
        style: "destructive",
        onPress: async () => {
          try {
            await api.delete(`/reports/${id}`);
            load();
          } catch (e) {
            Alert.alert("Erreur", errorMessage(e));
          }
        }
      }
    ]);
  };

  const createPost = () => {
    setPostDraft({ title: "", summary: "", content: "" });
    setPostComposerVisible(true);
  };

  const submitPost = async () => {
    if (!postDraft.title.trim() || !postDraft.summary.trim() || !postDraft.content.trim()) {
      Alert.alert("Champs obligatoires", "Renseignez le titre, le résumé et le contenu.");
      return;
    }
    try {
      await api.post("/blog", { ...postDraft, category: "Actualité" });
      setPostComposerVisible(false);
      Alert.alert("Succès", "Article créé.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const deletePost = (id) => {
    Alert.alert("Supprimer l'article", "Cette action est irréversible.", [
      { text: "Annuler", style: "cancel" },
      {
        text: "Supprimer",
        style: "destructive",
        onPress: async () => {
          try {
            await api.delete(`/blog/${id}`);
            load();
          } catch (e) {
            Alert.alert("Erreur", errorMessage(e));
          }
        }
      }
    ]);
  };

  const editUser = (user) => {
    setSelectedUser(user);
    setUserDraft({
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      organizationName: user.organizationName || "",
      phone: user.phone || "",
      address: user.address || "",
      status: user.status || "active"
    });
  };

  const saveUser = async () => {
    try {
      await api.patch(`/admin/users/${selectedUser._id}`, userDraft);
      setSelectedUser(null);
      setUserDraft(null);
      Alert.alert("Succès", "Utilisateur mis à jour.");
      load();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  const removeUser = (user) => {
    Alert.alert("Retirer l'utilisateur", "Le compte sera désactivé sans supprimer ses historiques.", [
      { text: "Annuler", style: "cancel" },
      {
        text: "Retirer",
        style: "destructive",
        onPress: async () => {
          try {
            await api.delete(`/admin/users/${user._id}`);
            Alert.alert("Succès", "Utilisateur retiré.");
            load();
          } catch (e) {
            Alert.alert("Erreur", errorMessage(e));
          }
        }
      }
    ]);
  };

  const tabs = [
    ["overview", "Vue d'ensemble"],
    ["organizations", "Organisations"],
    ["reports", "Signalements"],
    ["donations", "Dons"],
    ["users", "Utilisateurs"],
    ["blog", "Blog"]
  ];

  return (
    <ScrollView contentContainerStyle={styles.scrollPage} showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={styles.sectionHeaderTitle}>Administration Solid'Aid</Text>
        <Pressable onPress={load} disabled={loading}>
          <Ionicons name="refresh" size={22} color={colors.primary} />
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 12 }}>
        {tabs.map(([id, label]) => (
          <Pressable
            key={id}
            onPress={() => setSection(id)}
            style={[styles.filterChipItem, section === id && styles.filterChipItemActive]}
          >
            <Text style={[styles.filterChipText, section === id && styles.filterChipTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {error ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{error}</Text> : null}
      {loading && <Text style={styles.bodyMuted}>Actualisation des données...</Text>}

      {section === "overview" && stats && (
        <View>
          <Text style={{ color: colors.textSecondary, marginBottom: 10 }}>
            Supervision de la plateforme · {new Date().toLocaleDateString("fr-FR")}
          </Text>
          <View style={styles.kpiGrid}>
          <StatCard title="Utilisateurs" value={stats.users} icon="people" />
          <StatCard title="Citoyens" value={stats.citizens} icon="person" />
          <StatCard title="Associations" value={stats.associations} icon="people-circle" color={colors.info} />
          <StatCard title="Restaurants" value={stats.restaurants} icon="restaurant" color={colors.info} />
          <StatCard title="Signalements" value={stats.reports} icon="map" color={colors.danger} />
          <StatCard title="Nouveaux" value={stats.newReports} icon="alert-circle" color={colors.alert} />
          <StatCard title="En cours" value={stats.inProgressReports} icon="time" color={colors.alert} />
          <StatCard title="Résolus" value={stats.resolvedReports} icon="checkmark-circle" color={colors.success} />
          <StatCard title="À valider" value={stats.pendingOrganizations} icon="shield" color={colors.alert} />
          <StatCard title="Statuts en attente" value={stats.pendingStatusReports} icon="time" color={colors.alert} />
          <StatCard title="Dons" value={stats.donations} icon="storefront" color={colors.success} />
          <StatCard title="Dons affectés" value={stats.assignedDonations} icon="arrow-forward-circle" color={colors.info} />
          <StatCard title="Dons collectés" value={stats.collectedDonations} icon="checkmark-done" color={colors.success} />
          </View>
        </View>
      )}

      {section === "organizations" && (
        <>
          <Text style={styles.sectionHeaderTitle}>Organisations ({organizations.length})</Text>
          {organizations.map((org) => (
            <View key={org._id} style={styles.priorityCard}>
              <Text style={styles.priorityCardTitle}>{org.organizationName || org.email}</Text>
              <Text style={styles.priorityCardAddress}>Rôle : {org.role} · SIREN : {org.sirenSiret || "—"}</Text>
              <Text style={styles.bodyMuted}>{org.email} · {org.phone || "Téléphone non renseigné"}</Text>
              <Text style={{ color: org.status === "active" ? colors.success : org.status === "rejected" ? colors.danger : colors.alert, fontWeight: "800" }}>
                {org.status === "active" ? "Approuvée" : org.status === "rejected" ? "Refusée" : "En attente"}
              </Text>
              {org.status === "pending" && <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <PrimaryButton title="Valider" onPress={() => setStatus(org._id, "active")} style={{ flex: 1 }} />
                <PrimaryButton title="Refuser" variant="danger" onPress={() => setStatus(org._id, "rejected")} style={{ flex: 1 }} />
              </View>}
            </View>
          ))}
          {!organizations.length && <Text style={styles.bodyMuted}>Aucune organisation.</Text>}
        </>
      )}

      {section === "reports" && (
        <>
          <Text style={styles.sectionHeaderTitle}>Modération des signalements ({reports.length})</Text>
          <View style={styles.filterChipsRow}>
            {[
              ["", "Tous"],
              ["new", "Nouveaux"],
              ["in_progress", "En cours"],
              ["resolved", "Résolus"],
              ["pending", "À modérer"]
            ].map(([value, label]) => (
              <Pressable key={value || "all"} onPress={() => value === "pending" ? setPendingOnly((current) => !current) : (setPendingOnly(false), setReportStatus(value))} style={[styles.filterChipItem, (value === "pending" ? pendingOnly : reportStatus === value) && styles.filterChipItemActive]}>
                <Text style={[styles.filterChipText, (value === "pending" ? pendingOnly : reportStatus === value) && styles.filterChipTextActive]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <InputField label="Recherche adresse ou description" value={search} onChangeText={setSearch} placeholder="Rechercher..." icon="search-outline" />
          {reports.map((report) => (
            <View key={report._id} style={styles.priorityCard}>
              <View style={styles.priorityCardHeader}>
                <Text style={styles.priorityCardTitle}>{report.type === "group" ? "Signalement groupe" : "Signalement individuel"}</Text>
                <Text style={styles.bodyMuted}>{report.status}</Text>
              </View>
              <Text style={styles.priorityCardAddress}>{report.addressHint || "Localisation GPS"} · urgence {report.urgency}</Text>
              {report.comment ? <Text style={styles.priorityCardComment}>« {report.comment} »</Text> : null}
              <Pressable
                onPress={() => setSelectedReport(report)}
                style={{ marginTop: 10, alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, backgroundColor: colors.mintSoft }}
              >
                <Text style={{ color: colors.primary, fontWeight: "800", fontSize: 12 }}>Voir tous les détails</Text>
              </Pressable>
              {report.pendingStatus?.status && (
                <View style={{ marginTop: 8, padding: 8, backgroundColor: colors.mintSoft, borderRadius: 8 }}>
                  <Text style={styles.bodyMuted}>Demande : {report.status} → {report.pendingStatus.status}</Text>
                  <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                    <PrimaryButton title="Approuver" onPress={() => decideReport(report._id, "approve")} style={{ flex: 1 }} />
                    <PrimaryButton title="Rejeter" variant="danger" onPress={() => decideReport(report._id, "reject")} style={{ flex: 1 }} />
                  </View>
                </View>
              )}
              <Pressable onPress={() => removeReport(report._id)} style={{ marginTop: 10 }}>
                <Text style={{ color: colors.danger, fontWeight: "700" }}>Retirer le signalement</Text>
              </Pressable>
            </View>
          ))}
        </>
      )}

      {section === "donations" && (
        <>
          <Text style={styles.sectionHeaderTitle}>Dons alimentaires ({donations.length})</Text>
          {donations.map((donation) => (
            <View key={donation._id} style={styles.priorityCard}>
              <Text style={styles.priorityCardTitle}>{donation.description}</Text>
              <Text style={styles.priorityCardAddress}>{donation.quantity} · {donation.status}</Text>
              <Text style={styles.bodyMuted}>{donation.restaurant?.organizationName || donation.restaurant?.email || "Restaurateur"} · {donation.valuation?.estimatedValueEur || 0} EUR</Text>
            </View>
          ))}
        </>
      )}

      {section === "users" && (
        <>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.sectionHeaderTitle}>Utilisateurs ({users.length})</Text>
            <PrimaryButton title="Créer" onPress={() => setUserComposerVisible(true)} style={{ paddingHorizontal: 14 }} />
          </View>
          <InputField label="Rechercher un utilisateur" value={search} onChangeText={setSearch} placeholder="Email, nom, organisation..." icon="search-outline" />
          {users.map((item) => (
            <View key={item._id} style={styles.priorityCard}>
              <Text style={styles.priorityCardTitle}>{item.organizationName || `${item.firstName || ""} ${item.lastName || ""}`.trim() || item.email}</Text>
              <Text style={styles.priorityCardAddress}>{item.role} · {item.status}</Text>
              <Text style={styles.bodyMuted}>{item.email}</Text>
              <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <PrimaryButton title="Modifier" onPress={() => editUser(item)} style={{ flex: 1 }} />
                {item.role !== "admin" && <PrimaryButton title="Retirer" variant="danger" onPress={() => removeUser(item)} style={{ flex: 1 }} />}
              </View>
            </View>
          ))}
        </>
      )}

      {section === "blog" && (
        <>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.sectionHeaderTitle}>Articles publiés ({posts.length})</Text>
            <PrimaryButton title="Créer" onPress={createPost} style={{ paddingHorizontal: 14 }} />
          </View>
          {posts.map((post) => (
            <View key={post._id} style={styles.priorityCard}>
              <Text style={styles.priorityCardTitle}>{post.title}</Text>
              <Text style={styles.bodyMuted}>{post.category} · {post.author}</Text>
              <Text style={styles.priorityCardComment}>{post.summary}</Text>
              <Pressable onPress={() => deletePost(post._id)} style={{ marginTop: 8 }}>
                <Text style={{ color: colors.danger, fontWeight: "800" }}>Supprimer</Text>
              </Pressable>
            </View>
          ))}
        </>
      )}

      <Modal visible={!!selectedReport} animationType="slide" onRequestClose={() => setSelectedReport(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 18, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: "#FFFFFF" }}>
            <Text style={styles.sectionHeaderTitle}>Détails du signalement</Text>
            <Pressable onPress={() => setSelectedReport(null)} accessibilityLabel="Fermer les détails">
              <Ionicons name="close-circle" size={28} color={colors.primaryDark} />
            </Pressable>
          </View>
          {selectedReport && (
            <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }}>
              <View style={styles.priorityCard}>
                <Text style={styles.priorityCardTitle}>
                  {selectedReport.type === "group" ? "Groupe de personnes" : "Personne seule"}
                </Text>
                <Text style={styles.priorityCardAddress}>
                  Statut : {selectedReport.status} · Urgence : {selectedReport.urgency}
                </Text>
                <Text style={styles.bodyMuted}>
                  Créé le {selectedReport.createdAt ? new Date(selectedReport.createdAt).toLocaleString("fr-FR") : "—"}
                </Text>
              </View>

              {selectedReport.imageUrl ? (
                <Image
                  source={{ uri: selectedReport.imageUrl }}
                  style={{ width: "100%", height: 210, borderRadius: 14, backgroundColor: colors.border }}
                  resizeMode="cover"
                />
              ) : null}

              <View style={styles.priorityCard}>
                <Text style={styles.cardTitle}>Localisation</Text>
                <Text style={styles.bodyMuted}>{selectedReport.addressHint || "Adresse non renseignée"}</Text>
                {selectedReport.location?.coordinates?.length === 2 ? (
                  <>
                    <ReportsMap reports={[selectedReport]} height={180} />
                    <Pressable
                      onPress={() => openDirections(selectedReport.location.coordinates[1], selectedReport.location.coordinates[0])}
                      hitSlop={6}
                    >
                      <Text style={styles.seeAllLink}>Ouvrir l'itinéraire</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>

              <View style={styles.priorityCard}>
                <Text style={styles.cardTitle}>Description et besoins</Text>
                <Text style={styles.bodyMuted}>{selectedReport.comment || "Aucune description."}</Text>
                <Text style={styles.bodyMuted}>
                  Besoins : {selectedReport.needs?.length ? selectedReport.needs.join(", ") : "Non renseignés"}
                </Text>
                {selectedReport.otherNeed ? <Text style={styles.bodyMuted}>Autre besoin : {selectedReport.otherNeed}</Text> : null}
                {selectedReport.fulfilledNeeds?.length ? (
                  <Text style={styles.bodyMuted}>Besoins couverts : {selectedReport.fulfilledNeeds.join(", ")}</Text>
                ) : null}
              </View>

              <View style={styles.priorityCard}>
                <Text style={styles.cardTitle}>Personne ou groupe</Text>
                {selectedReport.type === "group" ? (
                  <Text style={styles.bodyMuted}>
                    Nombre : {selectedReport.group?.peopleCount || "—"} · Genre : {selectedReport.group?.majorityGender || "—"} · Âge moyen : {selectedReport.group?.averageAgeRange || "—"}
                  </Text>
                ) : (
                  <Text style={styles.bodyMuted}>
                    Genre apparent : {selectedReport.individual?.apparentGender || "—"} · Âge : {selectedReport.individual?.ageRange || "—"}
                  </Text>
                )}
                {selectedReport.individual ? (
                  <Text style={styles.bodyMuted}>
                    Barrière linguistique : {selectedReport.individual.languageBarrier ? "Oui" : "Non"} · A demandé de l'aide : {selectedReport.individual.requestedHelp ? "Oui" : "Non"}
                  </Text>
                ) : null}
              </View>

              <View style={styles.priorityCard}>
                <Text style={styles.cardTitle}>Acteurs et notes</Text>
                <Text style={styles.bodyMuted}>
                  Créateur : {selectedReport.isAnonymous ? "Signalement anonyme" : selectedReport.createdBy?.email || selectedReport.createdBy?.organizationName || "—"}
                </Text>
                <Text style={styles.bodyMuted}>
                  Associations affectées : {selectedReport.assignedAssociations?.length
                    ? selectedReport.assignedAssociations.map((association) => association.organizationName || association.email).join(", ")
                    : "Aucune"}
                </Text>
                <Text style={styles.bodyMuted}>Note association : {selectedReport.associationNotes || "—"}</Text>
                <Text style={styles.bodyMuted}>Note administration : {selectedReport.adminNotes || "—"}</Text>
                <PrimaryButton title="Modifier les notes" onPress={() => editReport(selectedReport)} style={{ marginTop: 10 }} />
              </View>

              <View style={styles.priorityCard}>
                <Text style={styles.cardTitle}>Historique des statuts</Text>
                {selectedReport.statusChangeHistory?.length ? selectedReport.statusChangeHistory.map((entry, index) => (
                  <Text key={`${entry.requestedAt || "history"}-${index}`} style={styles.bodyMuted}>
                    {entry.decision === "approved" ? "Approuvé" : "Rejeté"} : {entry.proposedStatus} · {entry.requestedAt ? new Date(entry.requestedAt).toLocaleString("fr-FR") : "—"}
                    {entry.rejectionReason ? ` · Motif : ${entry.rejectionReason}` : ""}
                  </Text>
                )) : <Text style={styles.bodyMuted}>Aucun historique de décision.</Text>}
                {selectedReport.pendingStatus?.status ? (
                  <Text style={{ color: colors.alert, fontWeight: "800", marginTop: 6 }}>
                    Demande en attente : {selectedReport.status} → {selectedReport.pendingStatus.status}
                  </Text>
                ) : null}
              </View>
            </ScrollView>
          )}
        </SafeAreaView>
      </Modal>
      <Modal visible={!!selectedUser} animationType="slide" onRequestClose={() => setSelectedUser(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 18, backgroundColor: "#FFFFFF" }}>
            <Text style={styles.sectionHeaderTitle}>Modifier l'utilisateur</Text>
            <Pressable onPress={() => setSelectedUser(null)}><Ionicons name="close-circle" size={28} color={colors.primaryDark} /></Pressable>
          </View>
          {userDraft && (
            <ScrollView contentContainerStyle={{ padding: 18, gap: 10 }}>
              <Text style={styles.bodyMuted}>{selectedUser.email} · {selectedUser.role}</Text>
              <InputField label="Prénom" value={userDraft.firstName} onChangeText={(firstName) => setUserDraft((draft) => ({ ...draft, firstName }))} placeholder="Prénom" />
              <InputField label="Nom" value={userDraft.lastName} onChangeText={(lastName) => setUserDraft((draft) => ({ ...draft, lastName }))} placeholder="Nom" />
              <InputField label="Organisation" value={userDraft.organizationName} onChangeText={(organizationName) => setUserDraft((draft) => ({ ...draft, organizationName }))} placeholder="Organisation" />
              <InputField label="Téléphone" value={userDraft.phone} onChangeText={(phone) => setUserDraft((draft) => ({ ...draft, phone }))} placeholder="Téléphone" />
              <InputField label="Adresse" value={userDraft.address} onChangeText={(address) => setUserDraft((draft) => ({ ...draft, address }))} placeholder="Adresse" />
              <View style={styles.filterChipsRow}>
                {[
                  ["active", "Actif"],
                  ["pending", "En attente"],
                  ["rejected", "Bloqué"]
                ].map(([status, label]) => (
                  <Pressable key={status} onPress={() => setUserDraft((draft) => ({ ...draft, status }))} style={[styles.filterChipItem, userDraft.status === status && styles.filterChipItemActive]}>
                    <Text style={[styles.filterChipText, userDraft.status === status && styles.filterChipTextActive]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.bodyMuted}>« Bloqué » coupe immédiatement l'accès du compte à l'application (modération).</Text>
              <PrimaryButton title="Enregistrer" onPress={saveUser} />
            </ScrollView>
          )}
        </SafeAreaView>
      </Modal>
      <Modal visible={postComposerVisible} animationType="slide" onRequestClose={() => setPostComposerVisible(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 18, backgroundColor: "#FFFFFF" }}>
            <Text style={styles.sectionHeaderTitle}>Créer un article</Text>
            <Pressable onPress={() => setPostComposerVisible(false)}><Ionicons name="close-circle" size={28} color={colors.primaryDark} /></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }}>
            <InputField label="Titre" value={postDraft.title} onChangeText={(title) => setPostDraft((draft) => ({ ...draft, title }))} placeholder="Titre de l'article" />
            <InputField label="Résumé" value={postDraft.summary} onChangeText={(summary) => setPostDraft((draft) => ({ ...draft, summary }))} placeholder="Résumé court" multiline />
            <InputField label="Contenu" value={postDraft.content} onChangeText={(content) => setPostDraft((draft) => ({ ...draft, content }))} placeholder="Contenu complet" multiline />
            <PrimaryButton title="Publier l'article" onPress={submitPost} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <Modal visible={!!reportDraft} animationType="slide" onRequestClose={() => setReportDraft(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 18, backgroundColor: "#FFFFFF" }}>
            <Text style={styles.sectionHeaderTitle}>Modifier le signalement</Text>
            <Pressable onPress={() => setReportDraft(null)}><Ionicons name="close-circle" size={28} color={colors.primaryDark} /></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }}>
            <Text style={styles.bodyMuted}>Statut confirmé : {reportDraft?.status}</Text>
            <InputField label="Notes de modération" value={reportDraft?.adminNotes || ""} onChangeText={(adminNotes) => setReportDraft((draft) => ({ ...draft, adminNotes }))} placeholder="Notes internes..." multiline />
            <InputField label="Besoins couverts (séparés par des virgules)" value={(reportDraft?.fulfilledNeeds || []).join(", ")} onChangeText={(value) => setReportDraft((draft) => ({ ...draft, fulfilledNeeds: value.split(",").map((item) => item.trim()).filter(Boolean) }))} placeholder="food, shelter" />
            <PrimaryButton title="Enregistrer" onPress={saveReport} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <Modal visible={userComposerVisible} animationType="slide" onRequestClose={() => setUserComposerVisible(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 18, backgroundColor: "#FFFFFF" }}>
            <Text style={styles.sectionHeaderTitle}>Créer un utilisateur</Text>
            <Pressable onPress={() => setUserComposerVisible(false)}><Ionicons name="close-circle" size={28} color={colors.primaryDark} /></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 18, gap: 12 }}>
            <InputField label="E-mail" value={newUserDraft.email} onChangeText={(email) => setNewUserDraft((draft) => ({ ...draft, email }))} placeholder="email@exemple.fr" keyboardType="email-address" />
            <InputField label="Mot de passe" value={newUserDraft.password} onChangeText={(password) => setNewUserDraft((draft) => ({ ...draft, password }))} placeholder="8 caractères minimum" secureTextEntry />
            <View style={styles.filterChipsRow}>
              {["citizen", "association", "restaurant"].map((role) => (
                <Pressable key={role} onPress={() => setNewUserDraft((draft) => ({ ...draft, role }))} style={[styles.filterChipItem, newUserDraft.role === role && styles.filterChipItemActive]}>
                  <Text style={[styles.filterChipText, newUserDraft.role === role && styles.filterChipTextActive]}>{role}</Text>
                </Pressable>
              ))}
            </View>
            <PrimaryButton title="Créer l'utilisateur" onPress={createUser} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}

/* ─────────────────────────────────────────────────────────────
   MODAL PROFIL & PARAMÈTRES (AVEC SUPPRESSION DE COMPTE)
───────────────────────────────────────────────────────────── */

function ProfileModal({ visible, user, updateUser, logout, close }) {
  const [subTab, setSubTab] = useState("info"); // "info" | "security" | "legal"
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const { keyboardHeight } = useKeyboard();
  const profileScrollRef = useRef(null);
  const profileFieldY = useRef({});

  const registerProfileLayout = (key) => (e) => {
    profileFieldY.current[key] = e.nativeEvent.layout.y;
  };

  const scrollToProfileField = (key) => {
    const y = profileFieldY.current[key];
    if (typeof y === "number" && profileScrollRef.current) {
      setTimeout(() => {
        profileScrollRef.current?.scrollTo({
          y: Math.max(0, y - 50),
          animated: true
        });
      }, 100);
    }
  };

  useEffect(() => {
    if (!visible) return;
    const handleBack = () => {
      if (privacyOpen || termsOpen) {
        setPrivacyOpen(false);
        setTermsOpen(false);
        return true;
      }
      if (deleteConfirm) {
        setDeleteConfirm(false);
        return true;
      }
      close();
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => sub.remove();
  }, [visible, deleteConfirm, privacyOpen, termsOpen, close]);

  // Profil & Coordonnées
  const [email, setEmail] = useState(user.email || "");
  const [organizationName, setOrganizationName] = useState(user.organizationName || "");
  const [phone, setPhone] = useState(user.phone || "");
  const [address, setAddress] = useState(user.address || "");
  const [radiusKm, setRadiusKm] = useState(user.interventionZone?.radiusKm ? String(user.interventionZone.radiusKm) : "15");
  const [helloAssoUrl, setHelloAssoUrl] = useState(user.helloAssoUrl || "");
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || "");
  const [savingProfile, setSavingProfile] = useState(false);
  // Position du local (associations et commerces), modifiable sur la carte.
  const hasZone = ["association", "restaurant"].includes(user.role);
  const savedCenter = user.interventionZone?.center?.coordinates;
  const [zoneCoords, setZoneCoords] = useState(savedCenter?.length === 2 ? savedCenter : initialCoords);
  const [zoneTouched, setZoneTouched] = useState(false);

  // Sécurité & Mot de passe
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  // Réinitialiser les champs quand l'utilisateur change ou quand la modale s'ouvre
  useEffect(() => {
    if (visible && user) {
      setEmail(user.email || "");
      setOrganizationName(user.organizationName || "");
      setPhone(user.phone || "");
      setAddress(user.address || "");
      setRadiusKm(user.interventionZone?.radiusKm ? String(user.interventionZone.radiusKm) : "15");
      setHelloAssoUrl(user.helloAssoUrl || "");
      setAvatarUrl(user.avatarUrl || "");
      setZoneCoords(user.interventionZone?.center?.coordinates?.length === 2 ? user.interventionZone.center.coordinates : initialCoords);
      setZoneTouched(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    }
  }, [visible, user]);

  // Choisir un avatar depuis la galerie
  const pickAvatar = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.6,
        base64: true
      });
      if (!res.canceled && res.assets?.[0]) {
        const asset = res.assets[0];
        const dataUri = asset.base64
          ? `data:${asset.mimeType || "image/jpeg"};base64,${asset.base64}`
          : asset.uri;
        setAvatarUrl(dataUri);
      }
    } catch (e) {
      Alert.alert("Erreur", "Impossible de charger l'image.");
    }
  };

  // Enregistrer le profil & les coordonnées
  const handleSaveProfile = async () => {
    if (!email.trim()) {
      Alert.alert("Champ obligatoire", "Veuillez renseigner une adresse email valide.");
      return;
    }
    setSavingProfile(true);
    try {
      const payload = {
        email: email.trim(),
        organizationName: organizationName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        avatarUrl: avatarUrl || undefined
      };
      if (user.role === "association") {
        payload.radiusKm = Math.min(100, Math.max(1, Number(radiusKm) || 5));
        payload.helloAssoUrl = helloAssoUrl.trim();
      }
      if (hasZone && zoneTouched) payload.interventionCenter = zoneCoords;
      const { data } = await api.patch("/auth/profile", payload);
      setZoneTouched(false);
      if (updateUser) {
        await updateUser(data.user);
      }
      Alert.alert("Succès", "Vos coordonnées et votre profil ont été mis à jour.");
    } catch (e) {
      Alert.alert("Erreur de mise à jour", errorMessage(e));
    } finally {
      setSavingProfile(false);
    }
  };

  // Modifier le mot de passe
  const handleSavePassword = async () => {
    if (!currentPassword) {
      Alert.alert("Champ manquant", "Veuillez saisir votre mot de passe actuel.");
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert("Mot de passe trop court", "Le nouveau mot de passe doit comporter au moins 8 caractères.");
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert("Erreur", "La confirmation ne correspond pas au nouveau mot de passe.");
      return;
    }

    setSavingPassword(true);
    try {
      await api.patch("/auth/password", { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      Alert.alert("Succès", "Votre mot de passe a été modifié avec succès.");
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    } finally {
      setSavingPassword(false);
    }
  };

  const deleteAccount = async () => {
    try {
      await api.delete("/auth/me");
      await logout();
      Alert.alert("Compte supprimé", "Votre compte, ses signalements et ses dons associés ont été supprimés.");
      close();
    } catch (e) {
      Alert.alert("Erreur", errorMessage(e));
    }
  };

  return (
    <Modal visible={visible} animationType="slide">
      <SafeAreaView style={styles.modalSafeArea}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.modalTopNav}>
            <Pressable onPress={close} style={styles.modalCloseBtn}>
              <Ionicons name="arrow-back" size={24} color={colors.primaryDark} />
            </Pressable>
            <Text style={styles.modalHeaderTitle}>Mon compte & Paramètres</Text>
          </View>

          <ScrollView
            ref={profileScrollRef}
            contentContainerStyle={[
              styles.modalScrollBody,
              { paddingBottom: keyboardHeight > 0 ? keyboardHeight + 80 : 60 }
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
          {/* Hero Profil avec Photo modifiable */}
          <View style={styles.profileHeroBox}>
            <View style={{ position: "relative" }}>
              <Pressable onPress={pickAvatar} style={styles.profileBigAvatar}>
                {avatarUrl ? (
                  <Image source={{ uri: avatarUrl }} style={{ width: 68, height: 68, borderRadius: 34 }} />
                ) : (
                  <Text style={styles.profileBigAvatarText}>
                    {(organizationName || user.organizationName || email).substring(0, 2).toUpperCase()}
                  </Text>
                )}
              </Pressable>
              <Pressable
                onPress={pickAvatar}
                style={{
                  position: "absolute",
                  bottom: -2,
                  right: -2,
                  backgroundColor: colors.primary,
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 2,
                  borderColor: "#FFFFFF"
                }}
              >
                <Ionicons name="camera" size={13} color="#FFFFFF" />
              </Pressable>
            </View>

            <Text style={styles.profileHeroName}>{organizationName || user.organizationName || email}</Text>
            <View style={styles.zoneBadge}>
              <Ionicons name="shield-checkmark" size={14} color={colors.primary} />
              <Text style={styles.zoneBadgeText}>
                Compte {user.role === "association" ? "Association agréée" : user.role === "restaurant" ? "Commerce" : user.role === "admin" ? "Administrateur" : "Citoyen"} actif
              </Text>
            </View>
          </View>

          {/* Onglets de navigation dans le profil */}
          <View style={{ flexDirection: "row", gap: 6, marginVertical: 8, backgroundColor: "#E6F4EE", padding: 4, borderRadius: 14 }}>
            {[
              ["info", "Coordonnées", "person-outline"],
              ["security", "Sécurité", "lock-closed-outline"],
              ["legal", "RGPD & Compte", "shield-outline"]
            ].map(([id, label, icon]) => (
              <Pressable
                key={id}
                onPress={() => setSubTab(id)}
                style={{
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 4,
                  paddingVertical: 9,
                  borderRadius: 10,
                  backgroundColor: subTab === id ? "#FFFFFF" : "transparent",
                  shadowColor: subTab === id ? "#000" : "transparent",
                  shadowOpacity: subTab === id ? 0.06 : 0,
                  shadowRadius: 4,
                  elevation: subTab === id ? 1 : 0
                }}
              >
                <Ionicons name={icon} size={15} color={subTab === id ? colors.primaryDark : colors.textMuted} />
                <Text style={{ fontSize: 11, fontWeight: subTab === id ? "800" : "600", color: subTab === id ? colors.primaryDark : colors.textMuted }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>

          {/* ONGLET 1 : COORDONNÉES & INFOS */}
          {subTab === "info" && (
            <View style={{ gap: 14 }}>
              <InputField
                label="Adresse e-mail"
                icon="mail-outline"
                value={email}
                onChangeText={setEmail}
                placeholder="votre.email@exemple.fr"
                keyboardType="email-address"
              />

              <InputField
                label={user.role === "association" ? "Nom de l'association" : user.role === "restaurant" ? "Nom de l'établissement" : "Nom ou Pseudo"}
                icon="person-outline"
                value={organizationName}
                onChangeText={setOrganizationName}
                placeholder="Ex. Jean Paul"
              />

              <InputField
                label="Numéro de téléphone"
                icon="call-outline"
                value={phone}
                onChangeText={setPhone}
                placeholder="06 12 34 56 78"
                keyboardType="phone-pad"
              />

              <InputField
                label="Adresse postale / Siège"
                icon="location-outline"
                value={address}
                onChangeText={setAddress}
                placeholder="Ex : 12 rue de la Paix, 75002 Paris"
              />

              {hasZone && (
                <View style={{ gap: 6 }}>
                  <Text style={styles.inputLabel}>
                    {user.role === "association" ? "Votre secteur sur la carte" : "Votre commerce sur la carte"}
                  </Text>
                  {!savedCenter && !zoneTouched ? (
                    <Text style={[styles.mapHint, { color: colors.clay }]}>
                      Position pas encore définie : placez votre local pour recevoir les {user.role === "association" ? "signalements" : "collectes"} proches.
                    </Text>
                  ) : null}
                  <LocationPicker
                    coords={zoneCoords}
                    onChange={({ coordinates, address: found }) => {
                      setZoneCoords(coordinates);
                      setZoneTouched(true);
                      if (found) setAddress(found);
                    }}
                    radiusKm={user.role === "association" ? Math.min(100, Math.max(1, Number(radiusKm) || 5)) : 0}
                    height={220}
                    hint={zoneTouched ? "Nouvelle position : pensez à enregistrer." : "Touchez la carte ou déplacez l'épingle pour corriger la position."}
                  />
                </View>
              )}

              {user.role === "association" && (
                <>
                  <InputField
                    label="Rayon d'intervention (km, de 1 à 100)"
                    icon="compass-outline"
                    value={radiusKm}
                    onChangeText={setRadiusKm}
                    placeholder="5"
                    keyboardType="numeric"
                  />
                  <InputField
                    label="Page de dons en ligne (HelloAsso / Site)"
                    icon="globe-outline"
                    value={helloAssoUrl}
                    onChangeText={setHelloAssoUrl}
                    placeholder="https://www.helloasso.com/associations/..."
                  />
                </>
              )}

              {user.sirenSiret && (
                <View style={{ backgroundColor: "#F8FAFC", padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.borderLight }}>
                  <Text style={{ fontSize: 11, color: colors.textMuted, fontWeight: "700" }}>Numéro SIREN / SIRET (certifié)</Text>
                  <Text style={{ fontSize: 13, fontWeight: "800", color: colors.primaryDark, marginTop: 2 }}>{user.sirenSiret}</Text>
                </View>
              )}

              <PrimaryButton
                title={savingProfile ? "Enregistrement en cours…" : "Enregistrer mes coordonnées"}
                icon="save-outline"
                onPress={handleSaveProfile}
                disabled={savingProfile}
                style={{ marginTop: 6 }}
              />
            </View>
          )}

          {/* ONGLET 2 : SÉCURITÉ & MOT DE PASSE */}
          {subTab === "security" && (
            <View style={{ gap: 14 }}>
              <View style={{ backgroundColor: "#F0FDF4", padding: 14, borderRadius: 14, borderWidth: 1, borderColor: "#BBF7D0", gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: "800", color: "#166534" }}>Changement de mot de passe</Text>
                <Text style={{ fontSize: 11, color: "#15803D", lineHeight: 16 }}>
                  Pour des raisons de sécurité, votre nouveau mot de passe doit comporter au moins 8 caractères.
                </Text>
              </View>

              <InputField
                label="Mot de passe actuel"
                icon="key-outline"
                secureTextEntry
                value={currentPassword}
                onChangeText={setCurrentPassword}
                placeholder="Votre mot de passe actuel"
              />

              <InputField
                label="Nouveau mot de passe (min. 8 car.)"
                icon="lock-closed-outline"
                secureTextEntry
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="Nouveau mot de passe"
              />

              <InputField
                label="Confirmer le nouveau mot de passe"
                icon="checkmark-circle-outline"
                secureTextEntry
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="Retapez le nouveau mot de passe"
              />

              <PrimaryButton
                title={savingPassword ? "Modification en cours…" : "Mettre à jour mon mot de passe"}
                icon="shield-checkmark-outline"
                onPress={handleSavePassword}
                disabled={savingPassword}
                style={{ marginTop: 6 }}
              />
            </View>
          )}

          {/* ONGLET 3 : LÉGAL & RGPD */}
          {subTab === "legal" && (
            <View style={{ gap: 12 }}>
              <Pressable onPress={() => setPrivacyOpen(true)} style={styles.settingsMenuBtn}>
                <Ionicons name="shield-outline" size={20} color={colors.primary} />
                <Text style={styles.settingsMenuBtnText}>Politique de confidentialité</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>

              <Pressable onPress={() => setTermsOpen(true)} style={styles.settingsMenuBtn}>
                <Ionicons name="document-text-outline" size={20} color={colors.primary} />
                <Text style={styles.settingsMenuBtnText}>Conditions d'utilisation</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>

              <Pressable onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`)} style={styles.settingsMenuBtn}>
                <Ionicons name="mail-outline" size={20} color={colors.primary} />
                <Text style={styles.settingsMenuBtnText}>Nous contacter · {CONTACT_EMAIL}</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </Pressable>

              <Pressable onPress={() => setDeleteConfirm(true)} style={styles.settingsMenuBtnDanger}>
                <Ionicons name="trash-outline" size={20} color={colors.danger} />
                <Text style={styles.settingsMenuBtnTextDanger}>Supprimer mon compte et mes données</Text>
              </Pressable>
            </View>
          )}

          {/* Bouton de Déconnexion universel */}
          <PrimaryButton
            title="Déconnexion"
            variant="white"
            icon="log-out-outline"
            onPress={logout}
            style={{ marginTop: 24, marginBottom: 12 }}
          />
        </ScrollView>

        {/* Confirmation Modal Suppression */}
        {deleteConfirm && (
          <Modal transparent visible animationType="fade">
            <View style={styles.confirmOverlay}>
              <View style={styles.confirmBox}>
                <Ionicons name="alert-circle" size={44} color={colors.danger} />
                <Text style={styles.confirmBoxTitle}>Supprimer définitivement le compte ?</Text>
                <Text style={styles.confirmBoxText}>
                  Cette action est irréversible. L'ensemble de vos données, informations et signalements associés seront immédiatement supprimés conformément au RGPD.
                </Text>
                <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
                  <Pressable onPress={() => setDeleteConfirm(false)} style={styles.backStepButton}>
                    <Text style={styles.backStepButtonText}>Annuler</Text>
                  </Pressable>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton title="Confirmer la suppression" variant="danger" onPress={deleteAccount} />
                  </View>
                </View>
              </View>
            </View>
          </Modal>
        )}

        <PrivacyModal visible={privacyOpen} close={() => setPrivacyOpen(false)} />
        <TermsModal visible={termsOpen} close={() => setTermsOpen(false)} />
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function PendingScreen({ user, logout }) {
  return (
    <SafeAreaView style={styles.loadingScreen}>
      <Ionicons name="time" size={60} color={colors.alert} />
      <Text style={styles.authTitle}>Compte en cours de vérification</Text>
      <Text style={[styles.authSubtitle, { textAlign: "center" }]}>
        Votre structure ({user.organizationName || user.email}) est en cours d'examen par notre équipe. Vous recevrez un e-mail dès validation.
      </Text>
      <PrimaryButton title="Déconnexion" variant="white" onPress={logout} />
    </SafeAreaView>
  );
}

const CONTACT_EMAIL = "contact@dynesistech.fr";
const PRIVACY_URL = "https://solidaid.fr/privacy.html";
const TERMS_URL = "https://solidaid.fr/conditions.html";

function LegalSection({ title, children }) {
  return (
    <View style={styles.legalSection}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.legalText}>{children}</Text>
    </View>
  );
}

function LegalModal({ visible, close, title, url, children }) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.modalSafeArea}>
        <View style={styles.modalTopNav}>
          <Pressable onPress={close} style={styles.modalCloseBtn} accessibilityLabel="Fermer">
            <Ionicons name="close" size={24} color={colors.primaryDark} />
          </Pressable>
          <Text style={[styles.modalHeaderTitle, { flex: 1 }]} numberOfLines={1}>{title}</Text>
        </View>
        <ScrollView contentContainerStyle={styles.modalScrollBody}>
          <Text style={styles.bodyMuted}>Solid'Aid est édité par DYNESIS TECH, 25 rue de Ponthieu, 75008 Paris.</Text>
          {children}
          <View style={styles.legalSection}>
            <Text style={styles.cardTitle}>Nous contacter</Text>
            <Pressable onPress={() => Linking.openURL(`mailto:${CONTACT_EMAIL}`)} hitSlop={6}>
              <Text style={styles.seeAllLink}>{CONTACT_EMAIL}</Text>
            </Pressable>
          </View>
          <Pressable onPress={() => Linking.openURL(url)} hitSlop={6}>
            <Text style={[styles.seeAllLink, { textAlign: "center" }]}>Lire la version complète en ligne</Text>
          </Pressable>
          <PrimaryButton title="Fermer" variant="white" onPress={close} style={{ marginTop: 8 }} />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function PrivacyModal({ visible, close }) {
  return (
    <LegalModal visible={visible} close={close} title="Confidentialité" url={PRIVACY_URL}>
      <LegalSection title="Ce que nous collectons">
        Compte : e-mail, mot de passe (chiffré), prénom, nom. Pour les associations et commerces : nom de la structure, SIREN, téléphone, adresse et position du local.{"\n"}
        Signalements et dons : description, besoins, position choisie sur la carte, photo facultative.{"\n"}
        Aucune donnée n'est utilisée pour de la publicité ou du pistage. Pas d'identifiant publicitaire, pas d'outil d'analyse d'audience.
      </LegalSection>
      <LegalSection title="Position, appareil photo, photos">
        La position n'est utilisée que lorsque l'application est ouverte, pour placer un signalement ou votre local sur la carte. Jamais en arrière-plan.{"\n"}
        L'appareil photo et les photos ne servent qu'à joindre l'image que vous choisissez. Ces autorisations sont facultatives : vous pouvez toujours saisir une adresse à la main.
      </LegalSection>
      <LegalSection title="Qui voit vos données">
        Un signalement n'est jamais public : seuls son auteur, l'association du secteur et les administrateurs y ont accès.{"\n"}
        Prestataires techniques : hébergement (Render, MongoDB Atlas), envoi d'e-mails, et service de cartes (Plans d'Apple sur iPhone, Google Maps sur les autres téléphones).
      </LegalSection>
      <LegalSection title="Vos droits">
        Accès, rectification, suppression, portabilité, opposition : écrivez-nous. Vous pouvez aussi saisir la CNIL (cnil.fr).{"\n"}
        Supprimer votre compte : Profil, onglet « RGPD & Compte », « Supprimer mon compte et mes données ». La suppression est immédiate.
      </LegalSection>
    </LegalModal>
  );
}

function TermsModal({ visible, close }) {
  return (
    <LegalModal visible={visible} close={close} title="Conditions d'utilisation" url={TERMS_URL}>
      <LegalSection title="À quoi sert Solid'Aid">
        Signaler une personne en difficulté ou proposer des invendus, pour qu'une association proche puisse agir. Solid'Aid ne remplace pas les secours : en cas de danger immédiat, appelez le 15, le 112 ou le 115.
      </LegalSection>
      <LegalSection title="Tolérance zéro">
        Sont interdits : insultes, propos haineux ou discriminatoires, harcèlement, contenus violents, sexuels ou humiliants, fausses alertes, et toute photo portant atteinte à la dignité d'une personne. Évitez de photographier les visages.{"\n"}
        Les textes sont filtrés automatiquement et chaque contenu peut être signalé. Nous traitons les signalements sous 24 heures : le contenu est retiré et son auteur peut être bloqué définitivement.
      </LegalSection>
      <LegalSection title="Comptes">
        Vous êtes responsable de votre compte et des informations que vous publiez. Les associations et commerces sont vérifiés avant activation. Vous pouvez supprimer votre compte à tout moment depuis l'application.
      </LegalSection>
      <LegalSection title="Crédits photo">
        Photos réelles sous licence libre, via Wikimedia Commons : Pierre Blaché (Paris, CC0), Sven Scheuermeier (légumes, CC0), cagette de légumes (domaine public).
      </LegalSection>
    </LegalModal>
  );
}

/* ─────────────────────────────────────────────────────────────
   Styles
───────────────────────────────────────────────────────────── */

const styles = StyleSheet.create({
  flex: { flex: 1 },
  appContainer: {
    flex: 1,
    backgroundColor: Platform.OS === "web" ? colors.sand : colors.background,
    alignItems: "center",
    paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight || 28) : 0
  },
  mainShell: {
    flex: 1,
    width: "100%",
    backgroundColor: colors.background,
    position: "relative"
  },
  mainShellLarge: {
    maxWidth: 680,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
    shadowColor: "#063D2E",
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 8
  },
  content: {
    flex: 1,
    width: "100%",
    minHeight: 0,
    position: "relative"
  },
  scrollPage: {
    padding: 18,
    paddingTop: 14,
    paddingBottom: Platform.select({ android: 120, ios: 124, default: 110 }),
    gap: 18,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center"
  },
  loadingScreen: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  loadingText: { color: colors.textSecondary, fontSize: 14, fontWeight: "600" },

  // Brand Header
  brandContainer: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandLogoBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden"
  },
  brandLogoImage: { width: 38, height: 38 },
  brandText: { fontSize: 22, fontFamily: fonts.display, color: colors.primaryDark, letterSpacing: -0.3 },


  // CTAs
  primaryButton: { minHeight: 54, borderRadius: 28, backgroundColor: colors.primary, justifyContent: "center", paddingHorizontal: 22 },
  buttonSecondary: { backgroundColor: colors.primaryDark },
  buttonWhite: { backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border },
  buttonDanger: { backgroundColor: colors.danger },
  buttonContent: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  primaryButtonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700", letterSpacing: 0.1 },
  buttonTextSecondary: { color: colors.primaryDark },



  // Actualités
  newsCard: { width: 230, backgroundColor: "#FFFFFF", borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: colors.borderLight, marginRight: 12 },
  newsImage: { width: "100%", height: 105, resizeMode: "cover" },
  newsCardTitle: { fontSize: 15, fontFamily: fonts.displaySemi, color: colors.textPrimary, lineHeight: 20 },
  newsCardSummary: { fontSize: 12, color: colors.textSecondary, marginTop: 4, lineHeight: 17 },

  // Inputs
  inputGroup: { gap: 6 },
  inputLabel: { fontSize: 13, fontWeight: "700", color: colors.textPrimary },
  inputWrapper: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    minHeight: 54
  },
  inputIcon: { marginRight: 10 },
  inputField: { flex: 1, fontSize: 15, color: colors.textPrimary, paddingVertical: 10 },
  eyeIcon: { padding: 4 },

  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
    columnGap: 8,
    marginVertical: 4
  },
  kpiCard: { width: "48%", minHeight: 118, backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, borderWidth: 1, borderColor: colors.borderLight, justifyContent: "space-between" },
  kpiIconBox: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  kpiValue: { fontSize: 28, fontFamily: fonts.display, letterSpacing: -0.5 },
  kpiTitle: { fontSize: 13, fontWeight: "700", color: colors.textPrimary, marginTop: 4 },
  kpiSubtitle: { fontSize: 11, color: colors.textMuted, marginTop: 2 },

  // Welcome Hero
  zoneBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.mintSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    alignSelf: "center",
    marginTop: 4
  },
  zoneBadgeText: { fontSize: 12, fontWeight: "600", color: colors.primary },

  // Map Container
  mapContainer: { width: "100%", borderRadius: 22, overflow: "hidden", borderWidth: 1, borderColor: colors.borderLight, backgroundColor: colors.sand },

  // Priority Reports
  priorityCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
    marginBottom: 10
  },
  priorityCardHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  urgencyDot: { width: 10, height: 10, borderRadius: 5 },
  priorityCardTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary, flex: 1 },
  priorityCardAddress: { fontSize: 12, color: colors.textSecondary },
  priorityCardComment: { fontSize: 13, color: colors.textSecondary, fontStyle: "italic", lineHeight: 19 },

  // Citizen Action

  // Modals & Stepper
  modalSafeArea: {
    flex: 1,
    backgroundColor: colors.background,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight || 28) : 0
  },
  modalTopNav: { flexDirection: "row", alignItems: "center", padding: 18, gap: 12, borderBottomWidth: 1, borderBottomColor: colors.borderLight, backgroundColor: colors.paper },
  modalCloseBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  modalHeaderTitle: { fontSize: 22, fontFamily: fonts.display, color: colors.primaryDark },
  modalHeaderSubtitle: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  modalScrollBody: { padding: 20, gap: 18, paddingBottom: 40 },

  stepperRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 14, backgroundColor: colors.paper },
  stepCircle: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.sand, alignItems: "center", justifyContent: "center" },
  stepCircleActive: { backgroundColor: colors.primaryDark },
  stepNumber: { fontSize: 13, fontWeight: "800", color: colors.textMuted },
  stepNumberActive: { color: "#FFFFFF" },
  stepLine: { width: 46, height: 2, backgroundColor: colors.sand, marginHorizontal: 6 },
  stepLineActive: { backgroundColor: colors.primaryDark },

  categoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  categoryTile: {
    flexGrow: 1,
    flexBasis: "29%",
    minWidth: 92,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 92
  },
  categoryIconCircle: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  categoryTileText: { fontSize: 12, fontWeight: "700", color: colors.textPrimary, textAlign: "center" },

  // Urgency Selector - Responsive Flex Basis
  urgencyRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  urgencyOption: {
    flexGrow: 1,
    flexBasis: "29%",
    minWidth: 92,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 10,
    alignItems: "center"
  },
  urgencyOptionTitle: { fontSize: 12, fontWeight: "800" },
  urgencyOptionDesc: { fontSize: 10, color: colors.textMuted, textAlign: "center", marginTop: 2 },

  gpsSelectButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
    gap: 10
  },
  gpsIconCircle: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.clay, alignItems: "center", justifyContent: "center" },
  gpsSelectText: { flex: 1, fontSize: 13, fontWeight: "700", color: colors.primaryDark },
  backStepButton: {
    minHeight: 54,
    paddingHorizontal: 20,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center"
  },
  backStepButtonText: { fontSize: 15, fontWeight: "700", color: colors.textSecondary },

  mediaButtonsRow: { flexDirection: "row", gap: 12 },
  mediaBtn: {
    flex: 1,
    minHeight: 72,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: colors.mintSurface,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    gap: 4
  },
  mediaBtnText: { fontSize: 12, fontWeight: "800", color: colors.primary },
  imagePreviewWrap: { position: "relative", height: 160, borderRadius: 16, overflow: "hidden" },
  imagePreview: { width: "100%", height: "100%", resizeMode: "cover" },
  removeImageBadge: { position: "absolute", top: 8, right: 8, backgroundColor: colors.danger, borderRadius: 14, padding: 4 },
  summaryNotice: { flexDirection: "row", gap: 10, backgroundColor: colors.mintSoft, borderRadius: 14, padding: 14, alignItems: "center" },
  summaryNoticeText: { fontSize: 12, color: colors.primaryDark, flex: 1, lineHeight: 17 },

  authTitle: { fontSize: 30, lineHeight: 36, fontFamily: fonts.display, color: colors.primaryDark, textAlign: "center" },
  authSubtitle: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: "center", marginTop: 6, marginBottom: 16, paddingHorizontal: 12 },
  authTabs: { flexDirection: "row", backgroundColor: colors.sand, borderRadius: 14, padding: 4, marginBottom: 16 },
  authTabItem: { flex: 1, paddingVertical: 11, borderRadius: 11, alignItems: "center" },
  authTabItemActive: { backgroundColor: "#FFFFFF", elevation: 1, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  authTabText: { fontSize: 14, fontWeight: "600", color: colors.textMuted },
  authTabTextActive: { color: colors.primaryDark, fontWeight: "700" },
  rolePicker: { flexDirection: "row", gap: 8, marginTop: 6, flexWrap: "wrap" },
  roleChip: {
    flexGrow: 1,
    flexBasis: "30%",
    minWidth: 95,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border
  },
  roleChipActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  roleChipText: { fontSize: 12, fontWeight: "700", color: colors.textPrimary },
  roleChipTextActive: { color: "#FFFFFF" },
  backArrowBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, marginBottom: 6 },

  // Topbar


  // Map Filter Bar

  // Report Items List
  sectionHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sectionHeaderTitle: { fontSize: 24, fontFamily: fonts.display, color: colors.textPrimary },
  seeAllLink: { fontSize: 13, fontWeight: "700", color: colors.primary },
  smallAddBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12 },
  smallAddBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  filterChipsRow: { flexDirection: "row", gap: 8, marginVertical: 4, flexWrap: "wrap" },
  filterChipItem: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.borderLight },
  filterChipItemActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterChipText: { fontSize: 13, fontWeight: "600", color: colors.textPrimary },
  filterChipTextActive: { color: "#FFFFFF" },

  reportItemCard: { backgroundColor: "#FFFFFF", borderRadius: 22, padding: 16, borderWidth: 1, borderColor: colors.borderLight, gap: 8, marginBottom: 8 },
  reportCardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  reportItemTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12 },
  statusPillText: { fontSize: 10, fontWeight: "800" },
  reportItemMeta: { fontSize: 12, color: colors.textMuted },
  reportItemComment: { fontSize: 14, color: colors.textSecondary, lineHeight: 20 },
  needsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  needTagPill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.mintSoft, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  needTagText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  imageCardWrapper: { position: "relative", width: "100%", height: 180, borderRadius: 14, overflow: "hidden", marginTop: 6 },
  reportCardImage: { width: "100%", height: "100%", resizeMode: "cover" },
  imageZoomBadge: { position: "absolute", bottom: 8, right: 8, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "rgba(6,61,46,0.85)", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20 },
  imageZoomBadgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  reportActionRow: { flexDirection: "row", gap: 8, marginTop: 8 },
  takeActionBtn: { flex: 1, backgroundColor: colors.mintSoft, paddingVertical: 10, minHeight: 44, justifyContent: "center", borderRadius: 10, alignItems: "center" },
  takeActionBtnText: { color: colors.primary, fontSize: 12, fontWeight: "800" },
  resolveActionBtn: { flex: 1, backgroundColor: colors.primary, paddingVertical: 10, minHeight: 44, justifyContent: "center", borderRadius: 10, alignItems: "center" },
  resolveActionBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },

  // Donations

  // Lightbox Modal
  lightboxOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "space-between" },
  lightboxHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingVertical: 14 },
  lightboxCloseBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  lightboxTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "700", flex: 1, textAlign: "center", marginHorizontal: 12 },
  lightboxBody: { flex: 1, justifyContent: "center", alignItems: "center", padding: 12 },
  lightboxImage: { width: "100%", height: "85%", resizeMode: "contain" },

  // Profile Modal
  profileHeroBox: { alignItems: "center", paddingVertical: 16, gap: 8 },
  profileBigAvatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.clay, alignItems: "center", justifyContent: "center" },
  profileBigAvatarText: { color: "#FFFFFF", fontSize: 24, fontWeight: "900" },
  profileHeroName: { fontSize: 24, fontFamily: fonts.display, color: colors.primaryDark },
  settingsMenuBtn: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FFFFFF", padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border },
  settingsMenuBtnText: { flex: 1, fontSize: 13, fontWeight: "800", color: colors.primaryDark },
  settingsMenuBtnDanger: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FEF2F2", padding: 14, borderRadius: 14, borderWidth: 1, borderColor: "#FECACA", marginTop: 8 },
  settingsMenuBtnTextDanger: { fontSize: 13, fontWeight: "800", color: colors.danger },

  // Confirm Modal
  confirmOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 24, alignItems: "center" },
  confirmBox: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    padding: 24,
    alignItems: "center",
    gap: 10,
    width: "100%",
    maxWidth: 480
  },
  confirmBoxTitle: { fontSize: 21, fontFamily: fonts.display, color: colors.primaryDark, textAlign: "center" },
  confirmBoxText: { fontSize: 13, color: colors.textSecondary, textAlign: "center", lineHeight: 19 },

  // Common Helpers
  bodyMuted: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
  emptyCard: { backgroundColor: "#FFFFFF", borderRadius: 22, padding: 24, alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.borderLight },
  emptyCardTitle: { fontSize: 18, fontFamily: fonts.displaySemi, color: colors.textPrimary },
  formSectionLabel: { fontSize: 17, fontFamily: fonts.displaySemi, color: colors.textPrimary },

  // Emergency Call Banner (Urgence médicale / 15 & 18)
  emergencyCallBanner: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1.5,
    borderColor: "#FCA5A5",
    borderRadius: 16,
    padding: 14,
    gap: 8
  },
  emergencyCallHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  emergencyCallTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#991B1B"
  },
  emergencyCallText: {
    fontSize: 12,
    color: "#7F1D1D",
    lineHeight: 17
  },
  emergencyButtonsRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4
  },
  emergencyBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 12
  },
  emergencyBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800"
  },

  // Emergency Numbers Grid (Espace Citoyen)

  // Accueil public, cartes et éléments ajoutés
  buttonClay: { backgroundColor: colors.clay },
  calloutBox: { width: 220, padding: 4, gap: 3 },
  calloutTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary },
  calloutText: { fontSize: 12, color: colors.textSecondary },
  calloutLink: { fontSize: 12, fontWeight: "700", color: colors.primary, marginTop: 4 },
  mapEmptyBadge: { position: "absolute", left: 12, right: 12, bottom: 12, backgroundColor: "rgba(255,255,255,0.95)", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  mapEmptyText: { fontSize: 12, color: colors.textSecondary, textAlign: "center", fontWeight: "600" },
  mapFab: { position: "absolute", right: 12, top: 12, width: 40, height: 40, borderRadius: 12, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, elevation: 2 },
  mapLocateChip: { position: "absolute", right: 10, bottom: 10, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFFFFF", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border, elevation: 2 },
  mapLocateChipText: { fontSize: 12, fontWeight: "700", color: colors.primaryDark },
  mapHint: { fontSize: 12, color: colors.textMuted, lineHeight: 17 },
  radiusRow: { flexDirection: "row", gap: 8 },
  radiusChip: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 10, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border },
  radiusChipActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  radiusChipText: { fontSize: 13, fontWeight: "700", color: colors.textSecondary },
  radiusChipTextActive: { color: "#FFFFFF" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  sosCard: { backgroundColor: colors.primaryDark, borderRadius: 24, padding: 18, gap: 6 },
  sosTitle: { fontSize: 20, fontFamily: fonts.display, color: "#FFFFFF" },
  sosRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  sosBtn: { flex: 1, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)", borderRadius: 14, paddingVertical: 12, alignItems: "center" },
  sosBtnNum: { fontSize: 24, fontFamily: fonts.display, color: colors.clay },
  sosBtnLabel: { fontSize: 11, color: "#DCEDE5", fontWeight: "600", marginTop: 2 },
  cardTitle: { fontSize: 17, fontFamily: fonts.displaySemi, color: colors.textPrimary },
  legalSection: { backgroundColor: "#FFFFFF", borderRadius: 16, padding: 16, gap: 6, borderWidth: 1, borderColor: colors.border },
  legalText: { fontSize: 14, lineHeight: 21, color: colors.textSecondary },
  legalSmallText: { fontSize: 12, lineHeight: 18, color: colors.textMuted, textAlign: "center", marginTop: 14 },
  legalInlineLink: { color: colors.primary, fontWeight: "700", textDecorationLine: "underline" },
  footerLinks: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 16, rowGap: 6 },
  abuseLink: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", marginTop: 4, paddingVertical: 4 },
  abuseLinkText: { fontSize: 12, color: colors.textMuted, textDecorationLine: "underline" },

  // Maquette : accueil, barre du bas, carte, dons
  heroTopBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 18, paddingTop: 14 },
  brandPill: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "rgba(255,255,255,0.94)", paddingLeft: 6, paddingRight: 14, paddingVertical: 6, borderRadius: 22 },
  brandPillText: { fontFamily: fonts.display, fontSize: 17, color: colors.primaryDark },
  loginPill: { backgroundColor: "rgba(255,255,255,0.94)", paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20 },
  loginPillText: { fontSize: 13, fontWeight: "700", color: colors.primaryDark },
  heroSheet: { flexGrow: 1, backgroundColor: colors.primaryDark, marginTop: -46, borderTopLeftRadius: 46, borderTopRightRadius: 46, paddingHorizontal: 24, paddingTop: 34, paddingBottom: 28, gap: 18, overflow: "hidden" },
  heroSheetGlow: { position: "absolute", width: 300, height: 300, borderRadius: 150, backgroundColor: "rgba(255,255,255,0.04)", right: -170, top: 470 },
  heroTitle: { fontFamily: fonts.display, fontSize: 46, lineHeight: 50, color: "#FFFFFF", letterSpacing: -0.8 },
  heroSwoosh: { width: 118, height: 5, borderRadius: 3, backgroundColor: colors.clay, marginTop: 6, marginLeft: 64, transform: [{ rotate: "-3deg" }] },
  heroSparks: { position: "absolute", left: 222, top: 56, width: 24, height: 40 },
  heroSpark: { position: "absolute", left: 0, width: 16, height: 4, borderRadius: 2, backgroundColor: colors.clay },
  heroText: { fontSize: 16, lineHeight: 24, color: "rgba(255,255,255,0.86)" },
  heroTiles: { flexDirection: "row", gap: 12 },
  heroTile: { flex: 1, minHeight: 98, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.09)", borderWidth: 1, borderColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center", gap: 8 },
  heroTileText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  startBtn: { height: 60, borderRadius: 30, backgroundColor: "#F3EEE2", alignItems: "center", justifyContent: "center", flexDirection: "row", marginTop: 4 },
  startBtnText: { fontSize: 19, fontWeight: "700", color: colors.primaryDark },
  startBtnArrow: { position: "absolute", right: 26 },
  heroLoginLine: { textAlign: "center", color: "rgba(255,255,255,0.78)", fontSize: 14 },
  heroLoginLink: { color: "#FFFFFF", fontWeight: "700", textDecorationLine: "underline" },
  heroSos: { marginTop: 8, gap: 10, paddingTop: 18, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.12)" },
  heroSosTitle: { color: "rgba(255,255,255,0.8)", fontSize: 13, fontWeight: "600" },
  heroSosRow: { flexDirection: "row", gap: 8 },
  heroSosBtn: { flex: 1, borderRadius: 16, paddingVertical: 10, alignItems: "center", backgroundColor: "rgba(255,255,255,0.06)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  heroSosNum: { fontFamily: fonts.display, fontSize: 22, color: colors.clay },
  heroSosLabel: { fontSize: 11, color: "rgba(255,255,255,0.75)", marginTop: 2 },
  heroFooter: { alignItems: "center", gap: 6, paddingTop: 6 },
  heroFooterLink: { fontSize: 13, color: "#FFFFFF", fontWeight: "600", textDecorationLine: "underline" },
  heroFooterMuted: { fontSize: 12, color: "rgba(255,255,255,0.55)" },
  tabBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    backgroundColor: colors.primaryDark,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 8,
    paddingTop: 10,
    paddingBottom: Platform.select({ ios: 26, android: 14, default: 12 }),
    elevation: 14,
    shadowColor: "#1A2B22", shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: -4 },
    zIndex: 100
  },
  tabItem: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, paddingVertical: 8, borderRadius: 18, marginHorizontal: 2 },
  tabItemActive: { backgroundColor: "rgba(255,255,255,0.12)" },
  tabText: { fontSize: 10.5, color: "rgba(255,255,255,0.6)", fontWeight: "600" },
  tabTextActive: { color: "#FFFFFF", fontWeight: "700" },
  tabCenter: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.clay, alignItems: "center", justifyContent: "center", marginTop: -34, marginHorizontal: 4, borderWidth: 5, borderColor: colors.background, elevation: 8, shadowColor: colors.clay, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  avatar: { backgroundColor: colors.clay, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#FFFFFF" },
  avatarText: { color: "#FFFFFF", fontWeight: "800" },
  avatarDot: { position: "absolute", right: -1, bottom: -1, width: 13, height: 13, borderRadius: 7, backgroundColor: colors.success, borderWidth: 2, borderColor: colors.background },
  homeHeader: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 4 },
  homeHello: { fontFamily: fonts.display, fontSize: 30, color: colors.textPrimary, letterSpacing: -0.5 },
  homeSub: { fontSize: 14, color: colors.textSecondary, marginTop: 2, lineHeight: 20 },
  homeHero: { height: 188, borderRadius: 28, backgroundColor: colors.primaryDark, overflow: "hidden" },
  homeHeroPhoto: { position: "absolute", right: 0, top: 0, bottom: 0, width: "56%", height: "100%", resizeMode: "cover" },
  homeHeroCurve: { position: "absolute", left: 0, top: 0, bottom: 0, width: "60%", backgroundColor: colors.primaryDark, borderTopRightRadius: 46, borderBottomRightRadius: 150 },
  homeHeroBody: { flex: 1, padding: 22, justifyContent: "space-between" },
  homeHeroTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 29, color: "#FFFFFF", maxWidth: "66%" },
  orangeRound: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.clay, alignItems: "center", justifyContent: "center" },
  orangeRoundSmall: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.clay, alignItems: "center", justifyContent: "center" },
  statsCard: { flexDirection: "row", backgroundColor: "#FFFFFF", borderRadius: 24, paddingVertical: 16, borderWidth: 1, borderColor: colors.borderLight, shadowColor: "#1A2B22", shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  statCol: { flex: 1, alignItems: "center", gap: 3, paddingHorizontal: 6 },
  statColDivider: { borderLeftWidth: 1, borderLeftColor: colors.borderLight },
  statValue: { fontFamily: fonts.display, fontSize: 26, color: colors.textPrimary, marginTop: 2 },
  statLabel: { fontSize: 12, color: colors.textSecondary, textAlign: "center" },
  homeSectionTitle: { fontFamily: fonts.display, fontSize: 20, color: colors.textPrimary },
  quickRow: { flexDirection: "row", gap: 12, marginTop: -6 },
  quickCard: { flex: 1, backgroundColor: "#FFFFFF", borderRadius: 22, padding: 16, minHeight: 116, justifyContent: "space-between", borderWidth: 1, borderColor: colors.borderLight },
  quickBottom: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 6, marginTop: 14 },
  quickText: { fontSize: 14, fontWeight: "600", color: colors.textPrimary, lineHeight: 19, flex: 1 },
  nearCard: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FFFFFF", borderRadius: 22, padding: 16, minHeight: 86, overflow: "hidden", borderWidth: 1, borderColor: colors.borderLight },
  nearPhoto: { position: "absolute", right: 0, top: 0, bottom: 0, width: "46%", height: "100%", resizeMode: "cover" },
  nearFade: { position: "absolute", right: "30%", top: -30, bottom: -30, width: 110, backgroundColor: "#FFFFFF", borderTopRightRadius: 80, borderBottomRightRadius: 80 },
  nearTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  nearSub: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  listRow: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FFFFFF", borderRadius: 20, padding: 12, borderWidth: 1, borderColor: colors.borderLight },
  listThumb: { width: 64, height: 64, borderRadius: 14 },
  listThumbIcon: { backgroundColor: colors.mintSoft, alignItems: "center", justifyContent: "center" },
  listTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  listMeta: { fontSize: 12, color: colors.textMuted },
  urgencyBadge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  urgencyBadgeDot: { width: 7, height: 7, borderRadius: 4 },
  urgencyBadgeText: { fontSize: 11, fontWeight: "700" },
  statusBadge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  statusBadgeText: { fontSize: 11, fontWeight: "700" },
  screenHeader: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingTop: 14, paddingBottom: 10, backgroundColor: colors.background },
  screenHeaderInline: { gap: 4, paddingTop: 4 },
  screenTitle: { fontFamily: fonts.display, fontSize: 26, color: colors.textPrimary },
  screenCount: { fontSize: 13, fontWeight: "700", color: colors.primary, backgroundColor: colors.mintSoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: "hidden" },
  chipsRow: { gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.borderLight },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.textPrimary },
  chipTextActive: { color: "#FFFFFF" },
  chipDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.danger },
  mapSheet: { position: "absolute", left: 12, right: 12, bottom: 12, backgroundColor: "#FFFFFF", borderRadius: 24, padding: 14, paddingTop: 24, elevation: 8, shadowColor: "#1A2B22", shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  mapSheetHandle: { position: "absolute", top: 8, alignSelf: "center", width: 38, height: 4, borderRadius: 2, backgroundColor: colors.border },
  mapSheetPhoto: { width: 86, height: 86, borderRadius: 16 },
  mapSheetTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  mapSheetGo: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  mapSheetClose: { position: "absolute", top: 6, right: 10, padding: 4 },
  emergencyNumBox: { width: 60, height: 60, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  emergencyNumBig: { fontFamily: fonts.display, fontSize: 24 },
  donHero: { borderRadius: 28, overflow: "hidden", backgroundColor: colors.mintSoft },
  donHeroPhoto: { width: "100%", height: 150, resizeMode: "cover" },
  donHeroCard: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FFFFFF", margin: 12, marginTop: -42, borderRadius: 22, padding: 16, elevation: 4, shadowColor: "#1A2B22", shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  donHeroTitle: { fontFamily: fonts.display, fontSize: 21, color: colors.textPrimary },
  donHeroText: { fontSize: 13, color: colors.textSecondary, marginTop: 4, lineHeight: 18 },
  greenSquareBtn: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.primaryDark, alignItems: "center", justifyContent: "center" },
  impactCard: { backgroundColor: colors.mintSoft, borderRadius: 24, padding: 18, gap: 10 },
  impactTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  impactValue: { fontFamily: fonts.display, fontSize: 32, color: colors.primaryDark },
  impactText: { fontSize: 13, color: colors.textSecondary, lineHeight: 18 }
});

