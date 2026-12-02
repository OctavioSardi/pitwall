import type { RaceControlMessage, WeatherSample } from "@pitwall/contracts";

export interface TrackBanner {
  trackStatus: string;
  trackMessage: string | null;
  sector: number | null;
  safetyCarDeployments: number;
}

export function trackBanner(messages: RaceControlMessage[]): TrackBanner {
  const ordered = [...messages].sort((left, right) => (left.date ?? "").localeCompare(right.date ?? ""));
  let status = "GREEN";
  let text: string | null = null;
  let sector: number | null = null;
  let finished = false;
  for (const message of ordered) {
    const kind = classify(message);
    if (!kind) continue;
    if (finished && (kind === "YELLOW" || kind === "DOUBLE YELLOW" || kind === "CLEAR" || kind === "GREEN")) {
      continue;
    }
    if (kind === "CHEQUERED") {
      finished = true;
      status = "CHEQUERED";
      text = message.message || "CHEQUERED FLAG";
      sector = null;
      continue;
    }
    if (kind === "CLEAR") {
      if (status === "YELLOW" || status === "DOUBLE YELLOW" || status === "SC" || status === "VSC") {
        status = "GREEN";
        text = message.message;
        sector = null;
      }
      continue;
    }
    status = kind;
    text = message.message;
    sector = kind === "YELLOW" || kind === "DOUBLE YELLOW" ? message.sector : null;
  }
  const safetyCarDeployments = messages.filter(
    (message) => message.category.toUpperCase() === "SAFETYCAR" && message.message.toUpperCase().includes("DEPLOYED"),
  ).length;
  return { trackStatus: status, trackMessage: text, sector, safetyCarDeployments };
}

export function latestWeather(samples: WeatherSample[]): WeatherSample | null {
  if (!samples.length) return null;
  return [...samples].sort((left, right) => (left.date ?? "").localeCompare(right.date ?? ""))[samples.length - 1] ?? null;
}

function classify(message: RaceControlMessage): string | null {
  const flag = (message.flag ?? "").toUpperCase();
  const text = message.message.toUpperCase();
  const category = message.category.toUpperCase();
  if (text.includes("VIRTUAL SAFETY CAR DEPLOYED")) return "VSC";
  if (text.includes("SAFETY CAR DEPLOYED") || text.includes("SAFETY CAR IN THIS LAP")) return "SC";
  if (flag === "CHEQUERED" || text.startsWith("CHEQUERED") || text.includes("SESSION FINISHED")) return "CHEQUERED";
  if (category === "SESSIONSTATUS" && text.includes("FINISHED")) return "CHEQUERED";
  if (flag === "RED" || text === "RED FLAG" || text.startsWith("RED FLAG")) return "RED";
  if (flag === "DOUBLE YELLOW") return "DOUBLE YELLOW";
  if (flag === "YELLOW") return "YELLOW";
  if (flag === "CLEAR" || flag === "GREEN") return flag === "CLEAR" ? "CLEAR" : "GREEN";
  if (text.includes("VIRTUAL SAFETY CAR ENDING")) return "CLEAR";
  return null;
}
