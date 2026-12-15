import React from "react";
import { createRoot } from "react-dom/client";
import { Truck } from "lucide-react";
import { jump, clock, nextHour } from "./format";
import { TripForm } from "./TripForm";
import { Routes } from "./Routes";
import { ForecastPanel } from "./ForecastPanel";
import { useTripPlanner } from "./useTripPlanner";
import MapView from "./Map";
import "./style.css";
function App() {
  const {
    form,
    set,
    trip,
    run,
    busy,
    error,
    warn,
    active,
    select,
    hour,
    slide,
    heat,
    toggle,
    focus,
    pin,
    initial,
  } = useTripPlanner();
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
          <TripForm {...{ form, set, trip, run, busy, error, warn }} />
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
                {trip.weatherError
                  ? "Roads only · Weather unavailable"
                  : trip.demo
                    ? "Sample · Simulated weather"
                    : "Live trip · Forecast at " + clock(trip.now)}
              </div>
              {!trip.weatherError && (
                <ForecastPanel {...{ trip, hour, slide, heat, toggle }} />
              )}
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
