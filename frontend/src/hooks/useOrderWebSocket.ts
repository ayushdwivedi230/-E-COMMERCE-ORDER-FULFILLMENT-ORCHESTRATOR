import { useEffect, useRef, useState } from "react";

export interface WebSocketMessage {
  type: "ORDER_PROCESSED" | "ORDER_OVERRIDDEN" | "ORDER_REJECTED" | string;
  data: unknown;
}

function getWebSocketUrl(): string {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL;
  }
  if (import.meta.env.VITE_API_URL) {
    const wsProto = import.meta.env.VITE_API_URL.startsWith("https") ? "wss" : "ws";
    const host = import.meta.env.VITE_API_URL.replace(/^https?:\/\//, "").replace(/\/$/, "");
    return `${wsProto}://${host}/ws/orders`;
  }
  return "ws://localhost:8000/ws/orders";
}

export function useOrderWebSocket(onEvent?: (msg: WebSocketMessage) => void) {
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [lastEvent, setLastEvent] = useState<WebSocketMessage | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const callbackRef = useRef(onEvent);

  useEffect(() => {
    callbackRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    let cancelled = false;
    let reconnectTimer: number | null = null;

    function openSocket() {
      if (cancelled) return;
      try {
        const ws = new WebSocket(getWebSocketUrl());
        wsRef.current = ws;

        ws.onopen = () => {
          if (!cancelled) setIsConnected(true);
        };

        ws.onmessage = (event) => {
          try {
            const parsed: WebSocketMessage = JSON.parse(event.data);
            setLastEvent(parsed);
            if (callbackRef.current) {
              callbackRef.current(parsed);
            }
          } catch {
            // ignore keepalive frames
          }
        };

        ws.onclose = () => {
          if (!cancelled) {
            setIsConnected(false);
            reconnectTimer = window.setTimeout(openSocket, 4000);
          }
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        if (!cancelled) setIsConnected(false);
      }
    }

    openSocket();
    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  return { isConnected, lastEvent };
}
