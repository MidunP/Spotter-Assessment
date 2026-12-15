import { scoreRoads } from "./forecast";
import { useEffect, useState } from "react";
import { jump, nextHour } from "./format";
const initial = {
  origin: "Chicago, IL",
  destination: "Detroit, MI",
  load: "32000",
  spacing: 25,
  date: nextHour(),
};
export function useTripPlanner() {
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
      if (!demo) params.set("mode", "roads");
      params.delete("date");
      const response = await fetch("/api/plan?" + params, {
        signal: AbortSignal.timeout(95000),
      });
      let data = await response.json();
      if (!response.ok) {
        warn(data.error);
        return;
      }
      if (data.token) data = await scoreRoads(data);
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
  return {
    initial,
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
  };
}
