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
  CircleDot,
  Timer,
  ListOrdered,
  MoveRight,
  LoaderCircle,
} from "lucide-react";
import MapView, { clock, letter, levels, colors } from "./Map";
import "./style.css";

function nextHour(hours = 1) {
  const d = new Date(Date.now() + hours * 3600000);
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

function reason(trip) {
  const best = trip.routes[trip.best];
  const others = trip.routes.filter((a) => a.id !== trip.best && a.peak < 4);
  if (!others.length)
    return trip.routes.length === 1
      ? "Only available route."
      : "Every other route includes a No Travel checkpoint.";
  const runner = others.sort(
    (a, b) =>
      a.exposure[3] - b.exposure[3] ||
      a.exposure[2] - b.exposure[2] ||
      a.average - b.average ||
      a.seconds - b.seconds,
  )[0];
  const compared = " than Route " + letter(runner.id) + ".";
  for (const i of [3, 2]) {
    const diff = runner.exposure[i] - best.exposure[i];
    if (diff > 0)
      return (
        miles(diff) +
        " fewer " +
        levels[i].toLowerCase() +
        "-risk miles" +
        compared
      );
  }
  if (best.average < runner.average)
    return "Lower average weather risk" + compared;
  if (best.seconds < runner.seconds)
    return "Same risk score, shorter drive" + compared;
  return "Tied with Route " + letter(runner.id) + " on risk and time.";
}

function jump(target) {
  document.querySelector(target)?.scrollIntoView({ block: "start" });
}

function Routes({ trip, active, select, focus }) {
  const r = trip.routes[active];
  const ordered = [...trip.routes].sort(
    (a, b) => Number(b.id === trip.best) - Number(a.id === trip.best),
  );
  return (
    <section id="results">
      <div className="row">
        <h2>Route comparison</h2>
        <small>
          {trip.load.toLocaleString("en-US")} lb · {trip.spacing} mi
        </small>
      </div>
      <p>
        {trip.names.join(" → ")}
        <br />
        {trip.demo ? "Sample � " : ""}Depart {clock(trip.departure)}
        <button className="edit" onClick={() => jump("#planner")}>
          Edit trip
        </button>
      </p>
      {trip.routes.length < 3 && (
        <p role="alert">
          Only {trip.routes.length} distinct option(s) available.
        </p>
      )}
      {trip.best === null && (
        <p role="alert">No Travel on every route. Change departure.</p>
      )}
      {ordered.map((a) => (
        <React.Fragment key={a.id}>
          <button
            key={a.id}
            aria-pressed={active === a.id}
            className="card"
            onClick={() => {
              select(a.id);
              focus(null);
            }}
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
              <b>
                <Timer size={15} />
                {duration(a.seconds)}
              </b>{" "}
              · {Math.round(a.miles)} mi · ETA {clock(a.points.at(-1).eta)}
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
            {a.id === trip.best && (
              <span className="why">
                <ShieldCheck size={16} />
                {reason(trip)}
              </span>
            )}
          </button>
          {a.id === active && (
            <button
              className="inspect"
              onClick={(e) => {
                e.stopPropagation();
                const list = document.querySelector("#stops");
                list.open = true;
                jump("#stops");
              }}
            >
              <ListOrdered size={15} /> View {a.points.length} checkpoints{" "}
              <MoveRight size={15} />
            </button>
          )}
        </React.Fragment>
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
      <details key={r.id} id="stops">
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
    if (!demo) {
      if (
        values.origin.trim().toLowerCase() ===
        values.destination.trim().toLowerCase()
      ) {
        warn("Choose two different cities.");
        return;
      }
      const delay = +new Date(values.date) - Date.now();
      if (delay < -300000 || delay > 48 * 3600000) {
        warn("Choose a departure within 48 hours. Use Now to reset the time.");
        return;
      }
    }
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
      save({ ...data, inputs: values });
      select(data.best ?? 0);
      slide(0);
      toggle(true);
      if (!demo) requestAnimationFrame(() => jump("#results"));
    } catch {
      warn("Connection interrupted. Please try again.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    run(true);
  }, []);
  const changed =
    trip && Object.keys(initial).some((key) => form[key] !== trip.inputs[key]);
  const input = (key, type = "text", props = {}) => (
    <input
      required
      type={type}
      value={form[key]}
      onChange={(e) => {
        warn("");
        set({ ...form, [key]: e.target.value });
      }}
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
            id="planner"
            onSubmit={(e) => {
              e.preventDefault();
              run(false);
            }}
          >
            <div className="row">
              <h2>
                <Route size={19} /> Plan a trip
              </h2>
              <small>US cities · Next 48h</small>
            </div>
            <div className="places">
              {["origin", "destination"].map((k) => (
                <label key={k}>
                  {k === "origin" ? (
                    <CircleDot size={17} />
                  ) : (
                    <MapPin size={17} />
                  )}
                  <span>{k === "origin" ? "From" : "To"}</span>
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
            <div className="quick">
              <small>Depart</small>
              {[0, 1, 3, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    warn("");
                    set({ ...form, date: nextHour(n) });
                  }}
                >
                  {n ? "+" + n + "h" : "Now"}
                </button>
              ))}
            </div>
            <div className="row">
              Check every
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
              {busy ? (
                <>
                  <LoaderCircle className="spin" size={17} />
                  Comparing routes…
                </>
              ) : (
                <>
                  Compare live routes
                  <ArrowRight size={17} />
                </>
              )}
            </button>
            {busy && trip && (
              <p role="status">
                Checking roads and forecasts. Previous results stay visible.
              </p>
            )}
            {changed && !busy && !error && (
              <div className="pending" role="status">
                Changes haven’t been applied.
                <button type="button" onClick={() => set(trip.inputs)}>
                  Undo
                </button>
              </div>
            )}
            {error && (
              <p role="alert">
                {error} {trip && "Previous results remain visible."}
              </p>
            )}
          </form>
          {trip && (
            <nav aria-label="Trip sections">
              {[
                ["#planner", "Plan"],
                ["main", "Map"],
                ["#results", "Routes"],
              ].map(([to, label]) => (
                <button key={to} onClick={() => jump(to)}>
                  {label}
                </button>
              ))}
            </nav>
          )}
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
                  {["Now", "12h", "24h", "36h", "48h"].map((s, i) => (
                    <button
                      key={s}
                      aria-pressed={hour === i * 12}
                      onClick={() => {
                        slide(i * 12);
                        toggle(true);
                      }}
                    >
                      {s}
                    </button>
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
