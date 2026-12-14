import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Truck,
  ArrowRight,
  ShieldCheck,
  CloudSun,
  Route,
  MapPin,
  ChevronDown,
  Layers,
  ArrowDownUp,
} from "lucide-react";
import MapView, { clock, letter, levels, colors } from "./Map";
import "./style.css";

function nextHour() {
  const d = new Date(Date.now() + 3600000);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
const initial = {
  origin: "Chicago, IL",
  destination: "Detroit, MI",
  load: "32000",
  spacing: 25,
  date: nextHour(),
};
const duration = (s) =>
  Math.floor(Math.round(s / 60) / 60) + "h " + (Math.round(s / 60) % 60) + "m";
const miles = (n) => (n > 0 && n < 0.05 ? "<0.1" : +n.toFixed(1));

function Routes({ trip, active, select, focus }) {
  const r = trip.routes[active];
  return (
    <section>
      <div className="row">
        <h2>Route comparison</h2>
        <small>
          {trip.load.toLocaleString("en-US")} lb · {trip.spacing} mi
        </small>
      </div>
      <p>
        {trip.names.join(" → ")}
        <br />
        Depart {clock(trip.departure)}
      </p>
      {trip.routes.length < 3 && (
        <p role="alert">
          Only {trip.routes.length} distinct option(s) available.
        </p>
      )}
      {trip.best === null && (
        <p role="alert">No Travel on every route. Change departure.</p>
      )}
      {trip.routes.map((a) => (
        <button
          key={a.id}
          aria-pressed={active === a.id}
          className="card"
          onClick={() => select(a.id)}
        >
          <div className="row">
            <b>Route {letter(a.id)}</b>
            {trip.best === a.id && (
              <strong>
                <ShieldCheck size={14} /> Recommended
              </strong>
            )}
            <span className="status">
              <i style={{ background: colors[a.peak] }} />
              {levels[a.peak]}
            </span>
          </div>
          <div className="metrics">
            <b>{duration(a.seconds)}</b> · {Math.round(a.miles)} mi · ETA{" "}
            {clock(a.points.at(-1).eta)}
          </div>
          <div className="bar">
            {a.exposure.map((d, i) => (
              <div
                key={i}
                style={{
                  width: (d / a.miles) * 100 + "%",
                  background: colors[i],
                }}
              />
            ))}
          </div>
          <small>
            {a.peak === 4
              ? miles(a.exposure[4]) + " no travel mi"
              : miles(a.exposure[3]) + " severe mi"}{" "}
            · {miles(a.exposure[2])} high mi · Avg {a.average.toFixed(2)}/4
          </small>
        </button>
      ))}
      <details>
        <summary>
          How we rank routes <ChevronDown size={15} />
        </summary>
        <p>
          Any No Travel checkpoint rules a route out. We compare severe miles
          first, then high miles, then distance-weighted risk (0–4), then time.
          Each checkpoint represents half the distance to its neighbors.
        </p>
      </details>
      <details key={r.id}>
        <summary>
          Route {letter(r.id)} · {r.points.length} checkpoints{" "}
          <ChevronDown size={15} />
        </summary>
        {r.points.map((p, i) => (
          <button
            className="point"
            key={i}
            onClick={() => {
              focus({ key: r.id + "-" + i });
              if (innerWidth < 800)
                document.querySelector("main").scrollIntoView();
            }}
          >
            <div className="row">
              <b>
                <i style={{ background: colors[p.risk] }} />
                {levels[p.risk]} · mi {miles(p.mile)}
              </b>
              {clock(p.eta)}
            </div>
            <small>
              Wind {p.weather[0].toFixed(1)} mph · Rain{" "}
              {p.weather[1].toFixed(3)} · Snow {p.weather[2].toFixed(3)} in/hr
            </small>
          </button>
        ))}
      </details>
      <p>
        Road estimates exclude truck restrictions, stops and traffic. Check
        official road advisories before driving.
      </p>
    </section>
  );
}

function App() {
  const [form, set] = useState(initial),
    [trip, save] = useState(),
    [active, select] = useState(0),
    [hour, slide] = useState(0),
    [heat, toggle] = useState(true),
    [focus, pin] = useState(),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  async function run(demo, values = form) {
    wait(true);
    warn("");
    try {
      const params = new URLSearchParams({
        ...values,
        departure: Math.floor(new Date(values.date) / 1000),
        demo: +demo,
      });
      params.delete("date");
      const response = await fetch("/api/plan?" + params, {
        signal: AbortSignal.timeout(95000),
      });
      const data = await response.json();
      if (!response.ok) {
        warn(data.error);
        return;
      }
      pin(null);
      save(data);
      select(data.best ?? 0);
      slide(0);
      toggle(true);
    } catch {
      warn("Connection interrupted. Please try again.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    run(true);
  }, []);
  const input = (key, type = "text", props = {}) => (
    <input
      required
      type={type}
      value={form[key]}
      onChange={(e) => set({ ...form, [key]: e.target.value })}
      {...props}
    />
  );
  return (
    <>
      <header>
        <div>
          <Truck size={26} />
          <b>
            Haul<span>Cast</span>
          </b>
        </div>
        <small>Weather-aware routing</small>
        <button
          disabled={busy}
          onClick={() => {
            const v = {
              ...initial,
              load: form.load || initial.load,
              spacing: form.spacing,
              date: nextHour(),
            };
            set(v);
            run(true, v);
          }}
        >
          Sample trip
        </button>
      </header>
      <div className="layout">
        <aside>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(false);
            }}
          >
            <h2>
              <Route size={19} /> Plan a trip
            </h2>
            <div className="places">
              {["origin", "destination"].map((k) => (
                <label key={k}>
                  <MapPin size={16} />
                  {input(k, "text", {
                    "aria-label": k,
                    placeholder: "US city, state",
                    maxLength: 90,
                  })}
                </label>
              ))}
              <button
                type="button"
                aria-label="Swap cities"
                onClick={() =>
                  set({
                    ...form,
                    origin: form.destination,
                    destination: form.origin,
                  })
                }
              >
                <ArrowDownUp size={15} />
              </button>
            </div>
            <div className="fields">
              <label>
                Departure · local time{input("date", "datetime-local")}
              </label>
              <label>
                Load (lb){input("load", "number", { min: 0, max: 200000 })}
              </label>
            </div>
            <div className="row">
              Checkpoints
              <div className="segments">
                {[10, 25, 50].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={form.spacing === n}
                    onClick={() => set({ ...form, spacing: n })}
                  >
                    {n} mi
                  </button>
                ))}
              </div>
            </div>
            <button className="submit" disabled={busy}>
              {busy ? "Calculating…" : "Compare live routes"}
              <ArrowRight size={17} />
            </button>
            {error && (
              <p role="alert">
                {error} {trip && "Previous results remain visible."}
              </p>
            )}
          </form>
          {trip && <Routes {...{ trip, active, select, focus: pin }} />}
        </aside>
        <main>
          {trip && (
            <>
              <MapView {...{ trip, active, select, hour, heat, focus }} />
              <div className="badge">
                {trip.demo
                  ? "Sample · Simulated weather"
                  : "Live trip · Forecast at " + clock(trip.now)}
              </div>
              <div className="panel">
                <div className="row">
                  <b>
                    <CloudSun size={19} /> Corridor forecast
                  </b>
                  <button aria-pressed={heat} onClick={() => toggle(!heat)}>
                    <Layers size={15} /> Heatmap {heat ? "on" : "off"}
                  </button>
                </div>
                <div className="row time">
                  <span>
                    +{hour}h · {clock(trip.now + hour * 3600)}
                  </span>
                  <small>Dots show risk at ETA</small>
                </div>
                <input
                  type="range"
                  aria-label="Forecast hour"
                  min="0"
                  max="48"
                  value={hour}
                  onChange={(e) => {
                    slide(+e.target.value);
                    toggle(true);
                  }}
                />
                <div className="row ticks">
                  {["Now", "12h", "24h", "36h", "48h"].map((s) => (
                    <span key={s}>{s}</span>
                  ))}
                </div>
                <div className="legend">
                  {levels.map((s, i) => (
                    <span key={s}>
                      <i style={{ background: colors[i] }} />
                      {s}
                    </span>
                  ))}
                </div>
              </div>
              <a className="source" href="https://open-meteo.com/">
                Open-Meteo
              </a>
            </>
          )}
        </main>
      </div>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
