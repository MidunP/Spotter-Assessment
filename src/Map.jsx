import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed } from "lucide-react";

export const levels = ["Low", "Moderate", "High", "Severe", "No Travel"];
export const colors = ["#099574", "#eab51a", "#ef7625", "#db3649", "#842196"];
export const clock = (t) =>
  new Date(t * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const latlng = ([x, y]) => [y, x];
export const letter = (id) => "ABC"[id];

function popup(p, id) {
  const [wind, rain, snow] = p.weather;
  return (
    "<strong>Route " +
    letter(id) +
    " · Mile " +
    p.mile.toFixed(1) +
    "</strong><br>ETA " +
    clock(p.eta) +
    '<br><b style="color:' +
    colors[p.risk] +
    '">' +
    levels[p.risk] +
    "</b><br>Wind " +
    wind.toFixed(1) +
    " mph<br>Rain " +
    rain.toFixed(3) +
    " in/hr<br>Snow " +
    snow.toFixed(3) +
    " in/hr"
  );
}

export default function MapView({ trip, active, select, hour, heat, focus }) {
  const host = useRef(),
    map = useRef(),
    bounds = useRef(),
    paint = useRef(),
    markers = useRef({});
  const fit = () =>
    map.current.fitBounds(bounds.current, {
      paddingTopLeft: [48, 65],
      paddingBottomRight: [48, 155],
    });
  useEffect(() => {
    const m = (map.current = L.map(host.current, {
      zoomControl: false,
      preferCanvas: true,
      zoomSnap: 0.25,
    }));
    L.control.zoom({ position: "topright" }).addTo(m);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      maxZoom: 19,
    }).addTo(m);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      m.remove();
    };
  }, []);
  useEffect(() => {
    const m = map.current;
    bounds.current = L.latLngBounds(
      trip.routes.flatMap((r) => r.geometry.map(latlng)),
    );
    fit();
    const canvas = L.DomUtil.create("canvas", "wash", m.getPanes().overlayPane);
    canvas.style.zIndex = "-1";
    const ctx = canvas.getContext("2d");
    let frame;
    function draw() {
      const size = m.getSize();
      canvas.width = size.x;
      canvas.height = size.y;
      L.DomUtil.setPosition(canvas, m.containerPointToLayerPoint([0, 0]));
      const radius = Math.min(
        115,
        Math.max(
          32,
          (trip.spacing * 1609) /
            m.distance(
              m.containerPointToLatLng([0, 0]),
              m.containerPointToLatLng([1, 0]),
            ),
        ),
      );
      for (const { coord, levels } of trip.heat) {
        const { x, y } = m.latLngToContainerPoint(latlng(coord));
        if (
          x < -radius ||
          y < -radius ||
          x > size.x + radius ||
          y > size.y + radius
        )
          continue;
        const c = colors[levels[paint.current.hour]];
        const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
        g.addColorStop(0, c + "99");
        g.addColorStop(1, c + "00");
        ctx.fillStyle = g;
        ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
      }
    }
    function refresh() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    }
    paint.current = { canvas, refresh, hour: 0 };
    m.on("moveend resize", refresh);
    return () => {
      cancelAnimationFrame(frame);
      m.off("moveend resize", refresh);
      canvas.remove();
    };
  }, [trip]);
  useEffect(() => {
    paint.current.hour = hour;
    paint.current.canvas.hidden = !heat;
    paint.current.refresh();
  }, [hour, heat, trip]);
  useEffect(() => {
    const m = map.current,
      group = L.layerGroup().addTo(m);
    const ordered = [...trip.routes].sort(
      (a, b) => Number(a.id === active) - Number(b.id === active),
    );
    for (const r of ordered) {
      const chosen = r.id === active;
      const path = r.geometry.map(latlng);
      L.polyline(path, {
        color: "white",
        weight: chosen ? 9 : 7,
        interactive: false,
      }).addTo(group);
      L.polyline(path, {
        color: chosen ? "#2454cb" : "#697a98",
        weight: chosen ? 5 : 4,
        opacity: chosen ? 1 : 0.85,
      })
        .bindTooltip(
          "Route " +
            letter(r.id) +
            " · " +
            Math.round(r.miles) +
            " mi · " +
            levels[r.peak],
        )
        .on("click", () => select(r.id))
        .addTo(group);
      r.points.forEach((p, i) => {
        const marker = L.circleMarker(latlng(p.coord), {
          radius: chosen ? 6 : 4,
          color: "white",
          weight: 2,
          fillColor: colors[p.risk],
          fillOpacity: 1,
        })
          .bindPopup(popup(p, r.id))
          .addTo(group);
        markers.current[r.id + "-" + i] = marker;
      });
      const mid = r.points[Math.floor(r.points.length / 2)];
      if (r.points.length > 2)
        L.marker(latlng(mid.coord), {
          icon: L.divIcon({
            className: "routePin " + (chosen ? "chosen" : ""),
            html: letter(r.id) + " · " + Math.round(r.miles) + " mi",
            iconSize: [85, 25],
            iconAnchor: [42, 39],
          }),
        })
          .on("click", () => select(r.id))
          .addTo(group);
    }
    const pts = trip.routes[active].points;
    [pts[0], pts.at(-1)].forEach((p, i) =>
      L.marker(latlng(p.coord), {
        icon: L.divIcon({
          className: "city",
          html: i ? "Finish" : "Start",
          iconSize: [54, 23],
          iconAnchor: [27, 34],
        }),
      })
        .bindPopup(popup(p, active))
        .addTo(group),
    );
    return () => group.remove();
  }, [trip, active, select]);
  useEffect(() => {
    if (focus) {
      const marker = markers.current[focus.key];
      map.current.setView(marker.getLatLng(), 8);
      marker.openPopup();
    }
  }, [focus]);
  return (
    <>
      <div className="map" ref={host} />
      <button className="fit" aria-label="Fit all routes" onClick={fit}>
        <LocateFixed size={18} />
      </button>
    </>
  );
}
