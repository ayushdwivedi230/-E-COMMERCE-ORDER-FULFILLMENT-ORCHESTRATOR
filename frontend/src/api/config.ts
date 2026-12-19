type ApiConfiguration =
  | { origin: string; problem: null }
  | { origin: null; problem: string };

export function resolveApiConfiguration(raw: string | undefined, production: boolean): ApiConfiguration {
  const value = raw?.trim();
  if (value === "/" || (!value && !production)) return { origin: "", problem: null };
  if (!value) return { origin: null, problem: "This build is missing VITE_API_URL. Set the HTTPS API origin and rebuild." };
  try {
    const url = new URL(value);
    const isLoopback = /^(localhost|.+\.localhost|127\..*|0\.0\.0\.0|\[::1\])$/i.test(url.hostname);
    const path = url.pathname.replace(/\/+$/, "");
    if (
      (url.protocol !== "https:" && (production || url.protocol !== "http:")) ||
      (production && isLoopback) ||
      url.username || url.password || url.search || url.hash ||
      (path && path !== "/api")
    ) throw new Error("Invalid API origin");
    return { origin: url.origin, problem: null };
  } catch {
    return { origin: null, problem: "VITE_API_URL must be an HTTPS backend origin or / for a same-origin proxy." };
  }
}

export const apiConfiguration = resolveApiConfiguration(import.meta.env.VITE_API_URL, import.meta.env.PROD);

export function orderStreamUrl(origin: string, pageOrigin: string): string {
  const url = new URL("/ws/orders", origin || pageOrigin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}
