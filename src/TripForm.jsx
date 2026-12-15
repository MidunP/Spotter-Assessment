import React, { useState, useEffect } from "react";
import {
  CircleDot,
  MapPin,
  ArrowDownUp,
  ArrowRight,
  Route,
  LoaderCircle,
} from "lucide-react";
import { nextHour } from "./format";

function CityField({ name, value, onChange }) {
  const [choices, show] = useState([]);
  const [editing, edit] = useState(false);
  useEffect(() => {
    show([]);
    if (!editing || value.trim().length < 3 || value.includes(",")) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          "/api/cities?q=" + encodeURIComponent(value.trim()),
          { signal: controller.signal },
        );
        if (response.ok) show((await response.json()).choices);
      } catch {
        /* Typing a city and state still works when suggestions are offline. */
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [editing, value]);
  return (
    <>
      {name === "origin" ? <CircleDot size={17} /> : <MapPin size={17} />}
      <span>{name === "origin" ? "From" : "To"}</span>
      <input
        required
        aria-label={name}
        placeholder="US city, state"
        maxLength={90}
        value={value}
        list={name + "-choices"}
        autoComplete="off"
        onFocus={() => edit(true)}
        onBlur={() => edit(false)}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={name + "-choices"}>
        {choices.map((c) => (
          <option value={c} key={c} />
        ))}
      </datalist>
    </>
  );
}

export function TripForm({ form, set, trip, run, busy, error, warn }) {
  const changed =
    trip && Object.keys(form).some((key) => form[key] !== trip.inputs[key]);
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
            <CityField
              name={k}
              value={form[k]}
              onChange={(value) => {
                warn("");
                set({ ...form, [k]: value });
              }}
            />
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
        <label>Departure · local time{input("date", "datetime-local")}</label>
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
  );
}
