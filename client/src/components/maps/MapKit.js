// Native build (Android / iOS): Google Maps on Android through react-native-maps.
// The API key is injected at build time by the react-native-maps plugin (app.json).
import MapView, { Marker, Circle, Callout, PROVIDER_GOOGLE } from "react-native-maps";

export const mapsAvailable = true;
export { MapView, Marker, Circle, Callout, PROVIDER_GOOGLE };
