import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { CAMPUS, RADIUS_METERS, hasGoogleKey, hasLocation, loadGoogleMaps, onGoogleAuthFailure } from "../lib/maps.js";
import { rupiah } from "../lib/format.js";
import { pinIcon } from "../lib/leafletPin.js";

const escape = (text) =>
  String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Isi popup saat penanda kos diklik. Link ditangani onClick di bawah supaya tidak reload halaman.
function popupHtml(kos) {
  return `<div style="font-family:Poppins,sans-serif;min-width:170px">
    <strong style="font-size:14px">${escape(kos.name)}</strong>
    <div style="font-size:12px;color:#555;margin-top:2px">${escape(kos.address || kos.area || "")}</div>
    <div style="font-size:12px;margin-top:4px">${kos.price == null ? "" : `Mulai ${rupiah(kos.price)}/bulan`}</div>
    <a href="/kos/${kos.id}" data-kos-link style="display:inline-block;margin-top:6px;padding:3px 12px;border-radius:999px;background:#000;color:#fff;font-size:12px;text-decoration:none">Lihat Detail</a>
  </div>`;
}

function createLeafletMap(el, { interactive }) {
  const map = L.map(el, { scrollWheelZoom: interactive }).setView([CAMPUS.lat, CAMPUS.lng], 15);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  L.circle([CAMPUS.lat, CAMPUS.lng], { radius: RADIUS_METERS, color: "#000", weight: 1.5, fillOpacity: 0.06 }).addTo(map);
  L.marker([CAMPUS.lat, CAMPUS.lng], { icon: pinIcon("#d62828"), title: CAMPUS.name }).addTo(map).bindPopup(`<strong>${CAMPUS.name}</strong>`);
  const layer = L.layerGroup().addTo(map);
  return {
    setKos(list) {
      layer.clearLayers();
      list.filter(hasLocation).forEach((kos) => {
        L.marker([kos.lat, kos.lng], { icon: pinIcon("#000"), title: kos.name }).addTo(layer).bindPopup(popupHtml(kos));
      });
    },
    map,
    destroy: () => map.remove(),
  };
}

function createGoogleMap(el, maps, { interactive }) {
  const map = new maps.Map(el, {
    center: CAMPUS,
    zoom: 15,
    gestureHandling: interactive ? "greedy" : "cooperative",
    mapTypeControl: false,
    streetViewControl: false,
  });
  new maps.Circle({ map, center: CAMPUS, radius: RADIUS_METERS, strokeColor: "#000", strokeWeight: 1.5, fillOpacity: 0.06 });
  new maps.Marker({ map, position: CAMPUS, title: CAMPUS.name, label: { text: "K", color: "#fff", fontWeight: "700", fontSize: "13px" } });
  const info = new maps.InfoWindow();
  let markers = [];
  return {
    setKos(list) {
      markers.forEach((m) => m.setMap(null));
      markers = list.filter(hasLocation).map((kos) => {
        const marker = new maps.Marker({ map, position: { lat: kos.lat, lng: kos.lng }, title: kos.name });
        marker.addListener("click", () => {
          info.setContent(popupHtml(kos));
          info.open({ map, anchor: marker });
        });
        return marker;
      });
    },
    destroy() {
      markers.forEach((m) => m.setMap(null));
      maps.event.clearInstanceListeners(map);
    },
  };
}

// Peta persebaran kos. Pakai Google Maps kalau VITE_GOOGLE_MAPS_API_KEY diisi,
// kalau tidak (atau gagal dimuat) otomatis memakai OpenStreetMap.
export default function KosMap({ kos = [], interactive = false, className = "" }) {
  const el = useRef(null);
  const mapRef = useRef(null);
  const kosRef = useRef(kos);
  const navigate = useNavigate();
  const [engine, setEngine] = useState(hasGoogleKey ? "google" : "leaflet");

  useEffect(() => {
    let cancelled = false;
    const mount = (instance) => {
      if (cancelled) return instance.destroy();
      mapRef.current = instance;
      instance.setKos(kosRef.current);
    };
    if (engine === "google") {
      loadGoogleMaps()
        .then((maps) => mount(createGoogleMap(el.current, maps, { interactive })))
        .catch((err) => {
          console.warn(`${err.message}, peta memakai OpenStreetMap.`);
          if (!cancelled) setEngine("leaflet");
        });
    } else {
      mount(createLeafletMap(el.current, { interactive }));
    }
    return () => {
      cancelled = true;
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, [engine, interactive]);

  useEffect(
    () =>
      onGoogleAuthFailure(() => {
        console.warn("API key Google Maps ditolak, peta memakai OpenStreetMap.");
        setEngine("leaflet");
      }),
    []
  );

  useEffect(() => {
    kosRef.current = kos;
    mapRef.current?.setKos(kos);
  }, [kos]);

  const onClick = (e) => {
    const link = e.target.closest("a[data-kos-link]");
    if (!link) return;
    e.preventDefault();
    navigate(link.getAttribute("href"));
  };

  // key: div peta dibuat ulang saat ganti mesin peta (Google → OpenStreetMap)
  return <div key={engine} ref={el} onClick={onClick} className={`z-0 ${className}`} />;
}

// Form pemilik: tandai lokasi kos dengan klik peta, atau pakai GPS saat berada di kos.
// value = { lat, lng } (null kalau belum ditandai), onChange({ lat, lng })
export function LocationPicker({ label, value, onChange }) {
  const el = useRef(null);
  const view = useRef(null);
  const [gpsError, setGpsError] = useState("");
  const pick = useEffectEvent((lat, lng) => onChange({ lat, lng }));

  useEffect(() => {
    const instance = createLeafletMap(el.current, { interactive: true });
    const marker = L.marker([CAMPUS.lat, CAMPUS.lng], { icon: pinIcon("#000"), title: "Lokasi kos" });
    instance.map.on("click", (e) => pick(e.latlng.lat, e.latlng.lng));
    view.current = { map: instance.map, marker };
    return instance.destroy;
  }, []);

  useEffect(() => {
    const { map, marker } = view.current;
    if (value.lat == null) return void marker.remove();
    marker.setLatLng([value.lat, value.lng]).addTo(map);
    if (!map.getBounds().contains(marker.getLatLng())) map.panTo(marker.getLatLng());
  }, [value.lat, value.lng]);

  const useGps = () => {
    setGpsError("");
    if (!navigator.geolocation) return setGpsError("Browser tidak mendukung lokasi.");
    navigator.geolocation.getCurrentPosition(
      (pos) => onChange({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setGpsError("Lokasi tidak bisa diambil. Izinkan akses lokasi atau klik peta."),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-steel-ink">{label}</span>
        <button type="button" onClick={useGps} className="text-[13px] font-semibold text-steel hover:underline">
          Pakai lokasi saya
        </button>
      </div>
      <div ref={el} className="z-0 h-56 overflow-hidden rounded-xl border border-steel-line" />
      <p className="text-[12px] text-steel-muted" aria-live="polite">
        {gpsError ||
          (value.lat == null
            ? "Klik peta tepat di posisi kos, atau tekan \"Pakai lokasi saya\" saat berada di kos."
            : `Lokasi ditandai (${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}). Klik peta untuk mengubah.`)}
      </p>
    </div>
  );
}
