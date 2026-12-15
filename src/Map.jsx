import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Maximize2, Minimize2 } from "lucide-react";

import { letter, clock, levels, colors, measurement } from "./format";
const latlng = ([x, y]) => [y, x];
function routeLabel(path, fraction) {
  const distances = [0];
  for (let i = 1; i < path.length; i++)
    distances.push(
      distances[i - 1] + L.latLng(path[i - 1]).distanceTo(path[i]),
    );
  const target = distances.at(-1) * fraction;
  const i = distances.findIndex((n) => n >= target);
  if (i <= 0) return path[0];
  const ratio = (target - distances[i - 1]) / (distances[i] - distances[i - 1]);
  return path[i].map((v, j) => path[i - 1][j] + ratio * (v - path[i - 1][j]));
}

function popup(p, id) {
  if (!p.weather)
    return (
      "Route " +
      letter(id) +
      " · Mile " +
      p.mile.toFixed(1) +
      "<br>ETA " +
      clock(p.eta) +
      "<br>Weather unavailable"
    );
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
    measurement(wind, "wind") +
    " mph<br>Rain " +
    measurement(rain, "rain") +
    " in/hr<br>Snow " +
    measurement(snow, "snow") +
    " in/hr"
  );
}

// One reusable, transparent brush per risk level. Scale at draw time.
function heatBrush(color) {
  const brush = document.createElement("canvas");
  brush.width = brush.height = 232;
  const ctx = brush.getContext("2d");
  const gradient = ctx.createRadialGradient(116, 116, 0, 116, 116, 116);
  gradient.addColorStop(0, color + "99");
  gradient.addColorStop(1, color + "00");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 232, 232);
  return brush;
}

export default function MapView({ trip, active, select, hour, heat, focus }) {
  const [expanded, expand] = useState(false);
  const [aerial, setAerial] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const host = useRef(),
    map = useRef(),
    bounds = useRef(),
    paint = useRef(),
    markers = useRef({});
  const fit = () =>
    map.current.fitBounds(bounds.current, {
      paddingTopLeft: [48, 65],
      paddingBottomRight: [48, Math.min(225, map.current.getSize().y * 0.39)],
      maxZoom: 17,
    });
  useEffect(() => {
    const m = (map.current = L.map(host.current, {
      zoomControl: false,
      preferCanvas: true,
      zoomSnap: 0.25,
      minZoom: 2,
      maxZoom: 19,
    }));
    L.control.zoom({ position: "topright" }).addTo(m);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      m.remove();
    };
  }, []);
  useEffect(() => {
    const m = map.current;
    const service = aerial ? "USGSImageryOnly" : "USGSTopo";
    setFailed(false);
    const tiles = L.tileLayer(
      "https://basemap.nationalmap.gov/arcgis/rest/services/" +
        service +
        "/MapServer/tile/{z}/{y}/{x}",
      {
        attribution:
          '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a> · <a href="https://www.openstreetmap.org/copyright">© OSM routes</a>',
        maxNativeZoom: 16,
        maxZoom: 19,
        updateWhenIdle: true,
        keepBuffer: 2,
      },
    );
    let errors = 0;
    tiles.on("loading", () => {
      errors = 0;
    });
    tiles.on("tileerror", ({ tile }) => {
      tile.style.visibility = "hidden";
      errors++;
    });
    tiles.on("load", () => setFailed(errors > 0));
    tiles.addTo(m);
    return () => {
      tiles.remove();
      tiles.off();
    };
  }, [aerial, attempt]);
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e) => {
      if (e.key === "Escape") expand(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);
  useEffect(() => {
    const m = map.current;
    bounds.current = L.latLngBounds(
      trip.routes.flatMap((r) => r.geometry.map(latlng)),
    );
    fit();
    const canvas = L.DomUtil.create("canvas", "wash", m.getPanes().overlayPane);
    canvas.style.zIndex = "-1";
    const ctx = canvas.getContext("2d");
    const brushes = colors.map(heatBrush);
    const buckets = colors.map(() => []);
    let previousHour;
    let frame,
      radius,
      visible = [];
    function project() {
      const size = m.getSize();
      if (canvas.width !== size.x) canvas.width = size.x;
      if (canvas.height !== size.y) canvas.height = size.y;
      previousHour = undefined;
      visible = [];
      L.DomUtil.setPosition(canvas, m.containerPointToLayerPoint([0, 0]));
      radius = Math.min(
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
        visible.push({ x, y, levels });
      }
      refresh();
    }
    function draw() {
      frame = null;
      if (canvas.hidden) return;
      const hour = paint.current.hour;
      // A stationary forecast needs no redraw, even when the clock changes.
      if (
        previousHour !== undefined &&
        visible.every((p) => p.levels[previousHour] === p.levels[hour])
      )
        return;
      previousHour = hour;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Paint danger last so lower-risk routes cannot cover it.
      for (const bucket of buckets) bucket.length = 0;
      for (const point of visible)
        buckets[point.levels[paint.current.hour]].push(point);
      for (const bucket of buckets)
        for (const { x, y, levels } of bucket) {
          const brush = brushes[levels[paint.current.hour]];
          ctx.drawImage(brush, x - radius, y - radius, 2 * radius, 2 * radius);
        }
    }
    function refresh() {
      if (frame == null) frame = requestAnimationFrame(draw);
    }
    paint.current = { canvas, refresh, hour: 0 };
    project();
    m.on("moveend resize", project);
    return () => {
      cancelAnimationFrame(frame);
      m.off("moveend resize", project);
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
            (levels[r.peak] ?? "Unrated"),
        )
        .on("click", () => select(r.id))
        .addTo(group);
      r.points.forEach((p, i) => {
        const marker = L.circleMarker(latlng(p.coord), {
          radius: chosen ? 6 : 4,
          color: "white",
          weight: 2,
          fillColor: colors[p.risk] ?? "#64748b",
          fillOpacity: 1,
        })
          .bindPopup(popup(p, r.id))
          .addTo(group);
        markers.current[r.id + "-" + i] = marker;
      });
      // Place labels by distance along the road even on two-checkpoint trips.
      const mid = routeLabel(path, [0.38, 0.52, 0.66][r.id]);
      L.marker(mid, {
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
      <div className={"map" + (aerial ? " aerial" : "")} ref={host} />
      <button
        className="fit expand"
        title={expanded ? "Exit full map (Esc)" : "Full map"}
        aria-label={expanded ? "Exit full map" : "Full map"}
        aria-pressed={expanded}
        onClick={() => expand(!expanded)}
      >
        {expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
      </button>
      <div className="basemap" aria-label="Base map" role="group">
        <button aria-pressed={!aerial} onClick={() => setAerial(false)}>
          Map
        </button>
        <button aria-pressed={aerial} onClick={() => setAerial(true)}>
          Aerial
        </button>
      </div>
      {failed && (
        <div className="tileWarning" role="status">
          Some map tiles failed to load.
          <button onClick={() => retry((n) => n + 1)}>Retry</button>
        </div>
      )}
      <button className="fit" aria-label="Fit all routes" onClick={fit}>
        <LocateFixed size={18} />
      </button>
    </>
  );
}
