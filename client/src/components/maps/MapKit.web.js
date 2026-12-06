// react-native-maps has no web implementation: the web build keeps its Leaflet map
// and the location pickers fall back to GPS + manual address.
export const mapsAvailable = false;
export const MapView = null;
export const Marker = null;
export const Circle = null;
export const Callout = null;
export const PROVIDER_GOOGLE = undefined;
