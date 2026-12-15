export const levels = ["Low", "Moderate", "High", "Severe", "No Travel"];
export const colors = ["#099574", "#eab51a", "#ef7625", "#db3649", "#842196"];
export const clock = (t) =>
  new Date(t * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export const letter = (id) => "ABC"[id];

// Preserve the side of a threshold when rounding for a driver.
export function measurement(value, kind) {
  const limits = {
    wind: [25, 35, 45, 55],
    rain: [0.1, 0.25, 0.5, 1],
    snow: [0.5, 1, 2, 3],
  }[kind];
  const label = value.toFixed(kind === "wind" ? 1 : 3);
  const rounded = Number(label);
  if (limits.includes(rounded)) {
    if (value < rounded && (kind === "wind" || rounded !== limits.at(-1)))
      return "＜" + rounded;
    if (value > rounded && kind !== "wind" && rounded === limits.at(-1))
      return "＞" + rounded;
  }
  return label;
}
export function jump(target) {
  document.querySelector(target)?.scrollIntoView({ block: "start" });
}
export function nextHour(hours = 1) {
  const d = new Date(Date.now() + hours * 3600000);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
